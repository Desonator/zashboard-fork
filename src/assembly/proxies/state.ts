import { can } from '@/assembly/backend'
import { IPV6_TEST_URL, PROXY_TYPE, TEST_URL } from '@/constant'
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

const resolveHealth = (
  proxyName: string,
  groupName: string | undefined,
  providerName: string | undefined,
  followSelection: boolean,
) => {
  if (independentLatencyTest && can('independentLatency') && (groupName || providerName)) {
    const group = groupName ? proxyMap.value[groupName] : undefined
    if (followSelection && group && !group.testUrl && !providerName) {
      const selected = getNowProxyNodeName(proxyName)
      const node = proxyMap.value[selected]
      // Unresolved Smart choices, missing members and cyclic groups have no known endpoint.
      if (node && !node.all && !node.now) {
        const sample = latestNodeHealth(node, IPV6_TEST_URL)
        if (sample.lastAttempt) return { ...sample, sourceNode: selected }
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
