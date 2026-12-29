import { can } from '@/assembly/backend'
import { driver } from '@/assembly/driver'
import { IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE, SPEEDTEST_MODE } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { dismissNotification, showNotification } from '@/helper/notification'
import { compatibleCoreSample, createProbeCache, pingProfileKey } from '@/helper/probe-cache'
import { classifyNewProbe, normalizeExpectedStatus, type ProxyHealth } from '@/helper/proxy-health'
import { notifyRequestError } from '@/helper/request-error'
import { i18n } from '@/i18n'
import { independentLatencyTest, IPv6test, speedtestMode, speedtestTimeout } from '@/store/settings'
import pLimit from 'p-limit'
import { shallowReactive, shallowRef } from 'vue'
import { fetchProxies } from './actions'
import {
  getNowProxyNodeName,
  getProvider,
  getProviderNameByProxy,
  getProviderProxy,
  getProxyHealthForUrl,
  getProxyTestSpec,
  getTestUrl,
  ipv6Key,
  IPv6Map,
  isLatencyTestable,
  proxyGroupList,
  proxyMap,
} from './state'

type ProbeSpec = {
  name: string
  provider: string
  url: string
  expected?: string
  timeout: number
  scoped: boolean
  group?: string
  profile: string
  revision?: string
}
type ProbeResult = { delay?: number; error?: true; measured?: number }
type Verdict = ProxyHealth['state']
export const massModes = {
  all: 'massAll',
  offline: 'massOffline',
  stale: 'massStale',
  full: 'massFull',
} as const
export type MassMode = keyof typeof massModes
export const lastMassProbe = shallowRef<{
  mode: MassMode
  time: number
  tested: number
  cached: number
  joined: number
  success: number
  failed: number
  unknown: number
}>()

const scopedHealth = () => independentLatencyTest && can('independentLatency')
const probeKey = (probe: ProbeSpec) =>
  JSON.stringify([
    probe.provider,
    probe.name,
    probe.url,
    probe.expected,
    probe.timeout,
    probe.revision,
    probe.scoped,
    probe.profile,
  ])
const healthKey = (probe: ProbeSpec) => JSON.stringify([probe.provider, probe.name, probe.url])
const revisionOf = (name: string, provider: string) => {
  const p = getProvider(provider)
  const node = provider ? getProviderProxy(provider, name) : proxyMap.value[name]
  return JSON.stringify([p?.updatedAt, p?.id, !!node, node?.id, IPv6test.value])
}
const createProbe = (
  proxyName: string,
  groupName?: string,
  providerName?: string,
  timeout = speedtestTimeout.value,
): ProbeSpec => {
  const scoped = scopedHealth()
  const name = scoped ? proxyName : getNowProxyNodeName(proxyName)
  const provider = providerName || getProviderNameByProxy(name)
  return {
    name,
    provider,
    group: groupName,
    profile: pingProfileKey(proxyMap.value[groupName ?? name]?.pingConfig),
    revision: revisionOf(name, provider),
    ...getProxyTestSpec(name, groupName, providerName),
    timeout,
    scoped,
  }
}

const healthSnapshot = (probe: ProbeSpec) =>
  getProxyHealthForUrl(probe.name, probe.scoped ? probe.url : undefined, probe.provider)

const testNodeLatency = (probe: ProbeSpec) => {
  const { provider, name, url, timeout, expected } = probe
  return provider
    ? driver().proxies.testProviderNode(provider, name, url, timeout, expected)
    : driver().proxies.testNode(name, url, timeout, expected)
}

const TIP_KEY = 'testLatencyOneByOneWithTip'
const limiter = pLimit(5)
let latencyRunId = 0

const showSummary = (key: string, name: string, results: Verdict[]) => {
  const success = results.filter((result) => result === 'passed').length
  const failed = results.filter((result) => result === 'failed').length
  const unknown = results.length - success - failed
  showNotification({
    content: results.length ? 'healthTestResultTip' : 'massEmpty',
    key,
    params: { name, success: String(success), failed: String(failed), unknown: String(unknown) },
    type: !results.length ? 'alert-info' : failed || unknown ? 'alert-warning' : 'alert-success',
    timeout: 3000,
  })
  return { success, failed, unknown }
}

const verdictFor = (probe: ProbeSpec, before: ProxyHealth, result: ProbeResult) => {
  if (!probe.scoped) {
    return result.error || !(Number(result.delay) > NOT_CONNECTED) ? 'failed' : 'passed'
  }
  if (result.error || !Number.isFinite(result.delay)) return 'unknown'
  const after = healthSnapshot(probe)
  const verdict = classifyNewProbe(before, after)
  // Only a matching positive delay corroborates a success. A zero history
  // sample can still mean an expected-status rejection despite a positive delay.
  return verdict === 'passed' && result.delay !== after.latency ? 'unknown' : verdict
}

const refreshHealth = async (owns: () => boolean) => {
  if (!owns()) return false
  try {
    // Explicit test completion needs provider members too. One refresh per
    // batch; never manufacture optimistic samples in the core's history.
    return (await fetchProxies(false)) && owns()
  } catch {
    return false
  }
}

const cache = createProbeCache()
const ipv6Cache = createProbeCache()
const pendingIPv6 = new Map<string, Promise<void>>()
// Keep the reservation through history publication, including time in the limiter.
const pending = shallowReactive(new Map<string, Promise<Verdict>>())
let refreshQueue = Promise.resolve(false)
export const probeCacheStats = () => ({
  latency: cache.size(),
  ipv6: ipv6Cache.size(),
  pending: pending.size,
  pendingIPv6: pendingIPv6.size,
})
export const resetLatencyTests = () => {
  lastMassProbe.value = undefined
  pending.clear()
  pendingIPv6.clear()
  ipv6Cache.clear()
  IPv6Map.value = {}
  cache.clear()
  refreshQueue = Promise.resolve(false)
}
export const isLatencyPending = (name: string, group?: string, provider?: string) =>
  pending.size > 0 && pending.has(probeKey(createProbe(name, group, provider)))

const testIndividualBatch = async (
  name: string,
  input: ProbeSpec[],
  owns = captureBackendOperation(),
  force = false,
  mode?: MassMode,
) => {
  if (!owns()) return
  const unique = [...new Map(input.map((probe) => [probeKey(probe), probe])).values()]
  const now = Date.now()
  const probes =
    mode === 'offline' || mode === 'stale'
      ? unique.filter((probe) => {
          const sample = healthSnapshot(probe)
          if (mode === 'offline') return sample.alive === false
          // This is a display-age filter. It does not certify a cache hit.
          const age = now - Date.parse(sample.lastAttempt?.time ?? '')
          return !(age >= 0 && age < 60_000)
        })
      : unique
  const notifyKey = TIP_KEY + name + ':' + ++latencyRunId
  const expectations = new Map<string, Set<string | undefined>>()
  for (const probe of probes) {
    const key = healthKey(probe)
    const values = expectations.get(key) ?? new Set()
    values.add(JSON.stringify([probe.expected, probe.profile]))
    expectations.set(key, values)
  }
  // A core stores only one health history per node+URL. Conflicting expected
  // contracts cannot both be represented; do not poison that shared history
  // with conflicting manual checks in a batch.
  const ambiguous = (probe: ProbeSpec) => (expectations.get(healthKey(probe))?.size ?? 0) > 1
  const fresh: ProbeSpec[] = []
  let cached = 0
  let joined = 0
  // Register synchronously so even another click in this tick joins this batch.
  const run = Promise.resolve().then(() => runBatch(fresh, owns, notifyKey, name, force))
  const verdicts = await Promise.all(
    probes.map((probe) => {
      if (ambiguous(probe)) return 'unknown' as const
      const key = probeKey(probe)
      const existing = pending.get(key)
      if (existing) {
        joined++
        return existing
      }
      if (!force && probe.scoped && !proxyMap.value[probe.name]?.all) {
        const sample = healthSnapshot(probe)
        const known =
          cache.read(key, sample) ??
          (!IPv6test.value ? compatibleCoreSample(probe, sample) : undefined)
        if (known) {
          cached++
          return known
        }
      }
      cache.forget(key)
      fresh.push(probe)
      const task = run
        .then((map) => map.get(key) ?? ('unknown' as const))
        .finally(() => {
          if (pending.get(key) === task) pending.delete(key)
        })
      pending.set(key, task)
      return task
    }),
  )
  if (!owns()) return dismissNotification(notifyKey)
  const detail =
    cached || joined
      ? '\n' + i18n.global.t('healthReuseTip', { tested: fresh.length, cached, joined })
      : ''
  const summary = showSummary(notifyKey, name + detail, verdicts)
  if (mode)
    lastMassProbe.value = {
      mode,
      time: Date.now(),
      tested: fresh.length,
      cached,
      joined,
      ...summary,
    }
}

const runBatch = async (
  probes: ProbeSpec[],
  owns: () => boolean,
  notifyKey: string,
  name: string,
  force: boolean,
) => {
  const verdicts = new Map<string, Verdict>()
  if (!probes.length || !owns()) return verdicts
  const current = (p: ProbeSpec) =>
    owns() &&
    p.revision === revisionOf(p.name, p.provider) &&
    p.profile === pingProfileKey(proxyMap.value[p.group ?? p.name]?.pingConfig)
  const before = new Map<string, ProxyHealth>()
  const results = new Map<string, ProbeResult>()
  const ownedIPv6 = new Map<
    string,
    { task: Promise<void>; probe: ProbeSpec; before: ProxyHealth; result: ProbeResult }
  >()
  const ipv6NodeKey = (probe: ProbeSpec) => JSON.stringify([probe.provider, probe.name])
  const explicitIpv6 = new Set(
    probes.filter((probe) => probe.url === IPV6_TEST_URL).map(ipv6NodeKey),
  )
  const checkIPv6 = (probe: ProbeSpec) => {
    if (!IPv6test.value || probe.url === IPV6_TEST_URL || explicitIpv6.has(ipv6NodeKey(probe)))
      return Promise.resolve()
    const now = getNowProxyNodeName(probe.name)
    const provider = now === probe.name ? probe.provider : getProviderNameByProxy(now)
    const aux: ProbeSpec = {
      name: now,
      provider,
      url: IPV6_TEST_URL,
      timeout: 2000,
      scoped: true,
      profile: pingProfileKey(proxyMap.value[now]?.pingConfig),
      revision: revisionOf(now, provider),
    }
    const key = probeKey(aux)
    const existing = pendingIPv6.get(key)
    if (existing) return existing
    const previous = healthSnapshot(aux)
    if (!force && ipv6Cache.read(key, previous)) return Promise.resolve()
    ipv6Cache.forget(key)
    const result: ProbeResult = {}
    const task = (async () => {
      try {
        result.delay = await testNodeLatency(aux)
      } catch {
        result.error = true
      }
      result.measured = Date.now()
      if (current(aux)) IPv6Map.value[ipv6Key(now, provider)] = Number(result.delay) > NOT_CONNECTED
    })()
    pendingIPv6.set(key, task)
    ownedIPv6.set(key, { task, probe: aux, before: previous, result })
    return task
  }

  let done = 0
  await Promise.allSettled(
    probes.map((probe) =>
      limiter(async () => {
        if (!owns()) return
        try {
          if (!current(probe)) return
          await checkIPv6(probe)
          if (!current(probe)) return
          before.set(probeKey(probe), healthSnapshot(probe))
          const delay = await testNodeLatency(probe)
          if (current(probe)) {
            results.set(probeKey(probe), { delay, measured: Date.now() })
            if (IPv6test.value && probe.url === IPV6_TEST_URL) {
              IPv6Map.value[ipv6Key(getNowProxyNodeName(probe.name), probe.provider || undefined)] =
                delay > NOT_CONNECTED
            }
          }
        } catch {
          if (current(probe) && before.has(probeKey(probe))) {
            results.set(probeKey(probe), { error: true, measured: Date.now() })
            if (IPv6test.value && probe.url === IPV6_TEST_URL)
              IPv6Map.value[ipv6Key(getNowProxyNodeName(probe.name), probe.provider || undefined)] =
                false
          }
        } finally {
          if (owns()) {
            showNotification({
              content: 'testFinishedTip',
              key: notifyKey,
              params: { name, total: String(probes.length), number: String(++done) },
              type: 'alert-info',
              timeout: 0,
            })
          }
        }
      }),
    ),
  )
  if (!owns()) return verdicts
  // Avoid two simultaneous snapshots superseding one another.
  const refreshed = await (refreshQueue = refreshQueue.then(() => refreshHealth(owns)))
  for (const [key, entry] of ownedIPv6) {
    if (pendingIPv6.get(key) !== entry.task) continue
    pendingIPv6.delete(key)
    if (!refreshed || !current(entry.probe) || !entry.result.measured) continue
    const sample = healthSnapshot(entry.probe)
    const verdict = verdictFor(entry.probe, entry.before, entry.result)
    if (verdict === 'failed' || (verdict === 'passed' && sample.latency === entry.result.delay))
      ipv6Cache.remember(key, sample, entry.result.measured)
  }
  for (const probe of probes) {
    const key = probeKey(probe)
    const result = results.get(key)
    if (current(probe) && result && (!probe.scoped || refreshed)) {
      const verdict = verdictFor(probe, before.get(key)!, result)
      verdicts.set(key, verdict)
      const sample = healthSnapshot(probe)
      // A background check may have replaced this probe before the snapshot.
      if (
        probe.scoped &&
        !proxyMap.value[probe.name]?.all &&
        result.measured &&
        (verdict === 'failed' || (verdict === 'passed' && result.delay === sample.latency))
      ) {
        cache.remember(key, sample, result.measured)
      }
    }
  }
  return verdicts
}

export const proxyLatencyTest = async (
  proxyName: string,
  groupName?: string,
  providerName?: string,
  timeout = speedtestTimeout.value,
) => {
  if (!can('latencyTest')) return
  const probe = createProbe(proxyName, groupName, providerName, timeout)
  return testIndividualBatch(
    `${proxyName}\n@${probe.url}`,
    [probe],
    captureBackendOperation(),
    true,
  )
}

const testGroupThroughCore = async (groupName: string, owns: () => boolean) => {
  const group = proxyMap.value[groupName]
  if (!group || !owns()) return
  const timeout = Math.max(5000, speedtestTimeout.value)
  const url = getTestUrl(groupName)
  const expected = normalizeExpectedStatus(group.expectedStatus)
  const all = (group.all ?? []).filter(isLatencyTestable)
  const probes = all.map((name) => createProbe(name, groupName, undefined, timeout))
  const before = probes.map(healthSnapshot)
  if (IPv6test.value && url !== IPV6_TEST_URL) {
    try {
      const ipv6 = await driver().proxies.testGroup(groupName, IPV6_TEST_URL, timeout)
      if (owns())
        all.forEach((name) => {
          IPv6Map.value[ipv6Key(getNowProxyNodeName(name))] = ipv6[name] > NOT_CONNECTED
        })
    } catch {
      if (owns())
        all.forEach((name) => {
          IPv6Map.value[ipv6Key(getNowProxyNodeName(name))] = false
        })
    }
  }
  if (!owns()) return
  let response: Record<string, number> | undefined
  try {
    response = await driver().proxies.testGroup(groupName, url, timeout, expected)
    if (owns() && IPv6test.value && url === IPV6_TEST_URL) {
      all.forEach((name) => {
        IPv6Map.value[ipv6Key(getNowProxyNodeName(name))] = (response?.[name] ?? 0) > NOT_CONNECTED
      })
    }
  } catch (error) {
    if (owns()) notifyRequestError(error)
  }
  const refreshed = await refreshHealth(owns)
  if (!owns()) return
  showSummary(
    TIP_KEY + groupName,
    `${groupName}\n@${url}`,
    probes.map((probe, i) =>
      probe.scoped && !refreshed
        ? 'unknown'
        : verdictFor(probe, before[i], {
            delay: response?.[probe.name],
            error: response ? undefined : true,
          }),
    ),
  )
}

const mustPreserveSelection = (type: string, fixed?: string) =>
  !!fixed ||
  [PROXY_TYPE.Smart, PROXY_TYPE.Fallback, PROXY_TYPE.URLTest].includes(
    type.toLowerCase() as PROXY_TYPE,
  )

export const proxyGroupLatencyTest = async (
  proxyGroupName: string,
  owns = captureBackendOperation(),
) => {
  if (!owns() || !can('latencyTest')) return
  const group = proxyMap.value[proxyGroupName]
  if (!group) return
  const probes = (group.all ?? [])
    .filter(isLatencyTestable)
    .map((name) => createProbe(name, proxyGroupName))
  const needsPerNode =
    mustPreserveSelection(group.type, group.fixed) ||
    probes.some((probe) => probe.expected !== normalizeExpectedStatus(group.expectedStatus))
  // /group/.../delay itself clears pins on URLTest/Fallback/Smart in
  // compatible cores. Use per-node calls for such groups even in "core"
  // mode. Never DELETE a fixed selection as a side effect of a measurement.
  if (
    can('nodeLatencyTest') &&
    (needsPerNode || speedtestMode.value === SPEEDTEST_MODE.DASHBOARD)
  ) {
    return testIndividualBatch(`${proxyGroupName}\n@${getTestUrl(proxyGroupName)}`, probes, owns)
  }
  if (group.fixed) {
    showNotification({ content: 'healthPinTestUnsupported', type: 'alert-warning' })
    return
  }
  return testGroupThroughCore(proxyGroupName, owns)
}

// A group probe measures its current route and can select a different exit.
// Keep it available explicitly without testing it again on every mass click.
const routeTypes = new Set<string>([
  PROXY_TYPE.Direct,
  PROXY_TYPE.Pass,
  PROXY_TYPE.PassRule,
  PROXY_TYPE.Compatible,
  PROXY_TYPE.Rematch,
  PROXY_TYPE.Dns,
  PROXY_TYPE.Relay,
])
const isServer = (name: string) => {
  const proxy = proxyMap.value[name]
  return !!proxy && !proxy.all && !routeTypes.has(proxy.type?.toLowerCase())
}

export const allProxiesLatencyTest = async (mode: MassMode = 'all') => {
  if (!can('latencyTest')) return
  if ((mode === 'offline' || mode === 'stale') && !scopedHealth()) return
  const force = mode === 'full'
  const owns = captureBackendOperation()
  if (can('nodeLatencyTest')) {
    const probes = proxyGroupList.value.flatMap((groupName) =>
      (proxyMap.value[groupName]?.all ?? [])
        .filter((name) => isLatencyTestable(name) && (force || isServer(name)))
        .map((name) => createProbe(name, groupName)),
    )
    return testIndividualBatch(i18n.global.t(massModes[mode]), probes, owns, force, mode)
  }
  // Legacy backends that only support testing groups still use a bounded
  // concurrency path (the DAE driver is one example).
  const limit = pLimit(3)
  return Promise.all(
    proxyGroupList.value.map((name) => limit(() => proxyGroupLatencyTest(name, owns))),
  )
}
