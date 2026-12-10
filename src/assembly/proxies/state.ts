import { can } from '@/assembly/backend'
import { useStorage } from '@/composables/use-storage'
import { NOT_CONNECTED, PROXY_TYPE, TEST_URL } from '@/constant'
import { independentLatencyTest } from '@/store/settings'
import type { Proxy, ProxyProvider } from '@/types'
import { last } from 'lodash'
import { computed, effectScope, ref, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'

export const proxyGroupList = ref<string[]>([])
export const proxyMap = ref<Record<string, Proxy>>({})
export const IPv6Map = useStorage<Record<string, boolean>>('cache/ipv6-map', {})
export const proxyProviederList = ref<ProxyProvider[]>([])

export type LatencyMap = Map<string, number>

export const getTestUrl = (groupName?: string) => {
  if (!groupName) return TEST_URL

  const proxyNode =
    proxyMap.value[groupName] ||
    proxyProviederList.value.find((provider) => provider.name === groupName)

  return proxyNode?.testUrl || TEST_URL
}

export const getLatencyFromHistory = (history?: Proxy['history']) => {
  return last(history)?.delay ?? NOT_CONNECTED
}

const DEFAULT_TEST_URL_BUCKET = ''

const latencyMapCache = new Map<string, ComputedRef<LatencyMap>>()

const readHistory = (proxyName: string, testUrl: string) => {
  const proxyNode = proxyMap.value[proxyName]

  if (testUrl !== DEFAULT_TEST_URL_BUCKET) {
    if (!proxyNode) {
      return undefined
    }

    const testUrlHistory = proxyNode.extra?.[testUrl]?.history

    if (proxyNode.all?.length && proxyNode.history?.length) return proxyNode.history
    if (testUrlHistory?.length) return testUrlHistory

    const nowNode = proxyMap.value[getNowProxyNodeName(proxyName)]
    const nowTestUrlHistory = nowNode?.extra?.[testUrl]?.history

    if (nowTestUrlHistory?.length) return nowTestUrlHistory
    if (nowNode?.history?.length) return nowNode.history

    return testUrlHistory
  }

  return proxyMap.value[getNowProxyNodeName(proxyName)]?.history
}

const latencyScope = effectScope(true)

const getLatencyMap = (testUrl: string) => {
  let latencyMap = latencyMapCache.get(testUrl)

  if (!latencyMap) {
    latencyMap = latencyScope.run(() =>
      computed(() => {
        const result: LatencyMap = new Map()

        for (const name of Object.keys(proxyMap.value)) {
          result.set(name, getLatencyFromHistory(readHistory(name, testUrl)))
        }

        return result
      }),
    )!
    latencyMapCache.set(testUrl, latencyMap)
  }

  return latencyMap
}

const getTestUrlBucket = (groupName?: string) => {
  if (groupName && independentLatencyTest && can('independentLatency')) {
    return getTestUrl(groupName)
  }

  return DEFAULT_TEST_URL_BUCKET
}

export const latencyMapOf = (groupName?: MaybeRefOrGetter<string | undefined>) =>
  computed(() => getLatencyMap(getTestUrlBucket(toValue(groupName))).value)

export const getLatencyByName = (proxyName: string, groupName?: string) => {
  return getLatencyMap(getTestUrlBucket(groupName)).value.get(proxyName) ?? NOT_CONNECTED
}

// Read exactly the history used by the badge without initializing empty API buckets.
export const getDisplayedLatencyHistory = (proxyName: string, groupName?: string) =>
  readHistory(proxyName, getTestUrlBucket(groupName))

export const getHistoryByName = (proxyName: string, groupName?: string) => {
  if (groupName && independentLatencyTest && can('independentLatency')) {
    const proxyNode = proxyMap.value[proxyName]
    const url = getTestUrl(groupName)

    if (!proxyNode) {
      return []
    }

    const testUrlHistory = proxyNode.extra?.[url]?.history

    if (proxyNode.all?.length && proxyNode.history?.length) return proxyNode.history
    if (testUrlHistory?.length) return testUrlHistory

    const nowNode = proxyMap.value[getNowProxyNodeName(proxyName)]
    const nowTestUrlHistory = nowNode?.extra?.[url]?.history

    if (nowTestUrlHistory?.length) return nowTestUrlHistory
    if (nowNode?.history?.length) return nowNode.history

    if (proxyNode.all?.length) return []

    if (!proxyNode.extra?.[url]) {
      proxyNode.extra ||= {}
      proxyNode.extra[url] = {
        history: [],
        alive: true,
      }
    }

    return proxyNode?.extra?.[url]?.history
  }

  const nowNode = proxyMap.value[getNowProxyNodeName(proxyName)]

  return nowNode?.history
}

export const getIPv6ByName = (proxyName: string) => {
  return IPv6Map.value[getNowProxyNodeName(proxyName)]
}

export const getNowProxyNodeName = (name: string) => {
  let node = proxyMap.value[name]

  if (!name || !node) {
    return name
  }

  while (node.now && node.now !== node.name) {
    const nextNode = proxyMap.value[node.now]

    if (!nextNode) {
      return node.name
    }

    node = nextNode
  }

  return node.name
}

export const getProxyGroupChains = (name: string) => {
  let proxyNode = proxyMap.value[name]

  if (!proxyNode) {
    return []
  }

  const result = [name]

  while (
    proxyNode.now &&
    proxyNode.now !== proxyNode.name &&
    proxyGroupList.value.includes(proxyNode.now)
  ) {
    result.push(proxyNode.now)
    proxyNode = proxyMap.value[proxyNode.now]
  }
  return result
}

export const hasSmartGroup = computed(() => {
  return Object.values(proxyMap.value).some(
    (proxy) => proxy.type.toLowerCase() === PROXY_TYPE.Smart,
  )
})

const untestableProxyTypes = new Set([PROXY_TYPE.Reject, PROXY_TYPE.RejectDrop, PROXY_TYPE.Block])

export const isLatencyTestable = (name: string) => {
  const type = proxyMap.value[name]?.type.toLowerCase() as PROXY_TYPE | undefined

  return !type || !untestableProxyTypes.has(type)
}

export const getProviderNameByProxy = (proxyName: string) => {
  const hinted = proxyMap.value[proxyName]?.['provider-name']

  if (hinted) {
    return proxyProviederList.value.some((provider) => provider.name === hinted) ? hinted : ''
  }

  return (
    proxyProviederList.value.find((provider) =>
      provider.proxies.some((proxy) => proxy.name === proxyName),
    )?.name ?? ''
  )
}
