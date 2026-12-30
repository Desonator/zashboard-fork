import { can } from '@/assembly/backend'
import { activeConnections, closedConnections } from '@/assembly/connections'
import { IPV6_TEST_URL, PROXY_TYPE, TEST_URL } from '@/constant'
import { inspectClashEgress, observedClashEgress } from '@/helper/clash-egress'
import { countSmartGroups } from '@/helper/clash-runtime'
import { walkProxyChain } from '@/helper/proxy-chain'
import { latestNodeHealth, normalizeExpectedStatus, readProxyHealth } from '@/helper/proxy-health'
import { independentLatencyTest } from '@/store/settings'
import type { Proxy, ProxyProvider } from '@/types'
import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'

export const proxyGroupList = ref<string[]>([])
export const proxyMap = ref<Record<string, Proxy>>({})
export const IPv6Map = ref<Record<string, boolean>>({})
export const proxyProviederList = ref<ProxyProvider[]>([])
export const groupsNeedProviderHistory = ref(false)

export type LatencyMap = Map<string, number>

const providerIndex = computed(
  () =>
    new Map(
      proxyProviederList.value.map((provider) => [
        provider.name,
        { provider, nodes: new Map(provider.proxies.map((node) => [node.name, node])) },
      ]),
    ),
)
export const getProvider = (name?: string) =>
  name ? providerIndex.value.get(name)?.provider : undefined
export const getProviderProxy = (provider: string, name: string) =>
  providerIndex.value.get(provider)?.nodes.get(name)

export const getTestUrl = (groupName?: string, providerName?: string) => {
  const context = groupName ? proxyMap.value[groupName] : getProvider(providerName)
  return context?.testUrl || TEST_URL
}

export const getProxyTestSpec = (proxyName: string, groupName?: string, providerName?: string) => {
  const group = groupName ? proxyMap.value[groupName] : undefined
  const provider = getProvider(providerName || getProviderNameByProxy(proxyName))
  const url = group ? group.testUrl || TEST_URL : provider?.testUrl || TEST_URL

  return {
    url,
    expected:
      normalizeExpectedStatus(group?.expectedStatus) ??
      (provider?.testUrl === url ? normalizeExpectedStatus(provider.expectedStatus) : undefined),
  }
}

export const getLatencyFromHistory = (history?: Proxy['history']) =>
  readProxyHealth({ history }).latency

export const getProxyHealthForUrl = (proxyName: string, url?: string, providerName?: string) => {
  const node = providerName ? getProviderProxy(providerName, proxyName) : proxyMap.value[proxyName]
  return readProxyHealth(node, url)
}

// Lazy, shared across cards. Only a reported proxy exit with return traffic
// identifies a working route. A Smart weight or the first member does not.
const recentRoutes = computed(() => {
  const routes = new Map<string, { time: number; chain: string[] }>()
  for (const flows of [activeConnections.value, closedConnections.value]) {
    for (const flow of flows) {
      if (
        !('metadata' in flow) ||
        !(flow.download > 0) ||
        !Array.isArray(flow.chains) ||
        flow.chains.length < 2
      )
        continue
      const { exit } = observedClashEgress(flow, proxyMap.value)
      // The stream may arrive before the provider list. Recheck only the
      // reported leaf, without changing the saved connection classification.
      if (
        exit.kind !== 'proxy' &&
        (exit.kind !== 'unknown' ||
          inspectClashEgress(flow.chains, proxyMap.value).kind !== 'proxy')
      )
        continue
      const time = typeof flow.start === 'number' ? flow.start : Date.parse(flow.start)
      if (!Number.isFinite(time)) continue
      for (let i = 1; i < flow.chains.length; i++) {
        const name = flow.chains[i]
        if (time > (routes.get(name)?.time ?? 0)) routes.set(name, { time, chain: flow.chains })
      }
    }
  }
  return routes
})

export const groupLatencyTarget = (group: Proxy) => {
  const selected = group.fixed || group.now
  if (group.type.toLowerCase() === PROXY_TYPE.Smart) return group.name
  return selected && group.all?.includes(selected) ? selected : group.name
}

const latencyEndpoint = (name: string, parent: string) => {
  const nodes = proxyMap.value
  if (!nodes[name]?.all) return nodes[name]?.now ? undefined : nodes[name]
  const seen = new Set<string>()
  let current = name
  while (current && Object.hasOwn(nodes, current) && !seen.has(current)) {
    const node = nodes[current]
    if (!node.all) return node.now ? undefined : node
    seen.add(current)
    const target = node.fixed || node.now
    if (target && node.all.includes(target)) {
      current = target
      continue
    }
    if (node.fixed) return
    // For an automatic group, prefer the route through this particular
    // parent over a newer connection from another policy sharing the group.
    const routes = recentRoutes.value
    const outer = routes.get(parent)?.chain
    const branch = outer?.includes(name) ? outer : routes.get(name)?.chain
    const chain = branch?.includes(current) ? branch : routes.get(current)?.chain
    if (!chain) return
    const member = chain[chain.indexOf(current) - 1]
    if (!member || !node.all.includes(member)) return
    current = member
  }
}

const resolveHealth = (
  proxyName: string,
  groupName: string | undefined,
  providerName: string | undefined,
  followSelection: boolean,
) => {
  if (independentLatencyTest && can('independentLatency') && (groupName || providerName)) {
    const group = groupName ? proxyMap.value[groupName] : undefined
    if (
      followSelection &&
      group &&
      !providerName &&
      (!group.testUrl || proxyMap.value[proxyName]?.all)
    ) {
      const node = latencyEndpoint(proxyName, group.name)
      if (node) {
        const sample = latestNodeHealth(node, IPV6_TEST_URL)
        if (sample.lastAttempt) return { ...sample, sourceNode: node.name }
      }
    }
    return getProxyHealthForUrl(proxyName, getTestUrl(groupName, providerName), providerName)
  }
  return getProxyHealthForUrl(getNowProxyNodeName(proxyName), undefined, providerName)
}

export const getProxyHealth = (proxyName: string, groupName?: string, providerName?: string) =>
  resolveHealth(proxyName, groupName, providerName, true)

// The selected server's sample does not establish the group's own eligibility.
export const getProxyEligibility = (proxyName: string, groupName?: string, providerName?: string) =>
  resolveHealth(proxyName, groupName, providerName, false).alive

// Build the map only for the visible group's/provider's members. This also
// avoids retaining an unbounded computed cache for old profile URLs.
export const latencyMapOf = (
  groupName?: MaybeRefOrGetter<string | undefined>,
  providerName?: MaybeRefOrGetter<string | undefined>,
) =>
  computed(() => {
    const group = toValue(groupName)
    const provider = toValue(providerName)
    const names =
      (group ? proxyMap.value[group]?.all : undefined) ??
      getProvider(provider)?.proxies.map((proxy) => proxy.name) ??
      Object.keys(proxyMap.value)
    const result: LatencyMap = new Map()
    for (const name of names) result.set(name, getProxyHealth(name, group, provider).latency)
    return result
  })

export const getLatencyByName = (proxyName: string, groupName?: string, providerName?: string) =>
  getProxyHealth(proxyName, groupName, providerName).latency

export const getHistoryByName = (proxyName: string, groupName?: string, providerName?: string) =>
  getProxyHealth(proxyName, groupName, providerName).history

export const canPinProxyGroup = (name: string) => {
  const group = proxyMap.value[name]
  // Advertised fixed field + compatible group semantics, without probing
  // support by issuing a mutating request on an unknown backend.
  return (
    can('independentLatency') &&
    typeof group?.fixed === 'string' &&
    [PROXY_TYPE.Smart, PROXY_TYPE.Fallback, PROXY_TYPE.URLTest].includes(
      group.type.toLowerCase() as PROXY_TYPE,
    )
  )
}

export const ipv6Key = (name: string, provider = getProviderNameByProxy(name)) =>
  JSON.stringify([provider, name])

export const getIPv6ByName = (proxyName: string, provider?: string) =>
  IPv6Map.value[ipv6Key(getNowProxyNodeName(proxyName), provider)]

export const getNowProxyNodeName = (name: string) =>
  walkProxyChain(name, proxyMap.value).at(-1) ?? name

export const getProxyGroupChains = (name: string) =>
  walkProxyChain(name, proxyMap.value, (next) => proxyGroupList.value.includes(next))

export const smartGroupCount = computed(() => countSmartGroups(proxyMap.value))
export const hasSmartGroup = computed(() => smartGroupCount.value > 0)

const untestableProxyTypes = new Set([PROXY_TYPE.Reject, PROXY_TYPE.RejectDrop, PROXY_TYPE.Block])

export const isLatencyTestable = (name: string) => {
  const type = proxyMap.value[name]?.type.toLowerCase() as PROXY_TYPE | undefined

  return !type || !untestableProxyTypes.has(type)
}

export const getProviderNameByProxy = (proxyName: string) => {
  const hinted = proxyMap.value[proxyName]?.['provider-name']

  if (typeof hinted === 'string') {
    return providerIndex.value.has(hinted) ? hinted : ''
  }

  return (
    proxyProviederList.value.find((provider) =>
      provider.proxies.some((proxy) => proxy.name === proxyName),
    )?.name ?? ''
  )
}
