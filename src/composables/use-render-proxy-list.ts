import {
  getProxyEligibility,
  latencyMapOf,
  proxyMap,
  smartOrderMap,
  type LatencyMap,
} from '@/assembly/proxies'
import { NOT_CONNECTED, PROXY_SORT_TYPE, PROXY_TYPE } from '@/constant'
import { isProxyGroup } from '@/helper'
import {
  isProxyNodeSearchMode,
  matchProxySearchKeyword,
  proxySearchKeyword,
} from '@/helper/proxy-search'
import {
  hideUnavailableProxies,
  proxyGroupFilterMap,
  proxySortType,
  useSmartGroupSort,
} from '@/store/settings'
import { computed, type ComputedRef } from 'vue'

export function useRenderProxyList(
  proxies: ComputedRef<string[]>,
  groupName?: string,
  providerName?: string,
) {
  const latencyMap = latencyMapOf(groupName, providerName)

  const renderProxies = computed(() => {
    const filtered = filterProxies(proxies.value, groupName, providerName)

    return sortProxies(filtered, groupName, latencyMap.value)
  })

  const proxiesCount = computed(() => {
    let available = 0

    for (const proxy of proxies.value) {
      if (getProxyEligibility(proxy, groupName, providerName) === true) {
        available++
      }
    }

    return `${available}/${proxies.value.length}`
  })

  return { renderProxies, proxiesCount }
}

const filterProxies = (proxies: string[], groupName: string | undefined, providerName?: string) => {
  let result = proxies

  if (hideUnavailableProxies.value) {
    result = result.filter(
      (name) => isProxyGroup(name) || getProxyEligibility(name, groupName, providerName) !== false,
    )
  }

  if (isProxyNodeSearchMode.value && proxySearchKeyword.value) {
    const keyword = proxySearchKeyword.value
    result = result.filter((name) => matchProxySearchKeyword(name, keyword))
  }

  const groupKeyword = groupName ? proxyGroupFilterMap.value[groupName] : ''
  if (groupKeyword) {
    result = result.filter((name) => matchProxySearchKeyword(name, groupKeyword))
  }

  return result
}

const sortProxies = (proxies: string[], groupName: string | undefined, latencyMap: LatencyMap) => {
  if (
    groupName &&
    proxyMap.value[groupName]?.type.toLowerCase() === PROXY_TYPE.Smart &&
    useSmartGroupSort.value &&
    smartOrderMap.value[groupName]
  ) {
    return sortBySmartOrder(proxies, smartOrderMap.value[groupName])
  }

  if (proxySortType.value === PROXY_SORT_TYPE.DEFAULT) {
    return proxies
  }

  const groups: string[] = []
  const nodes: string[] = []
  proxies.forEach((proxy) => {
    ;(isProxyGroup(proxy) ? groups : nodes).push(proxy)
  })

  const sortFunc = getSortFunc(proxySortType.value, latencyMap)
  return groups.concat(nodes.sort(sortFunc))
}

const sortBySmartOrder = (proxies: string[], orderMap: Record<string, number>) => {
  return [...proxies].sort((a, b) => {
    const ia = orderMap[a] ?? Number.MAX_SAFE_INTEGER
    const ib = orderMap[b] ?? Number.MAX_SAFE_INTEGER
    return ia - ib
  })
}

const getSortFunc = (sortType: PROXY_SORT_TYPE, latencyMap: LatencyMap) => {
  const latencyFor = (name: string) => {
    const latency = latencyMap.get(name) ?? NOT_CONNECTED

    return latency === NOT_CONNECTED ? Infinity : latency
  }
  switch (sortType) {
    case PROXY_SORT_TYPE.NAME_ASC:
      return (a: string, b: string) => a.localeCompare(b)
    case PROXY_SORT_TYPE.NAME_DESC:
      return (a: string, b: string) => b.localeCompare(a)
    case PROXY_SORT_TYPE.LATENCY_ASC:
      return (a: string, b: string) => latencyFor(a) - latencyFor(b)
    case PROXY_SORT_TYPE.LATENCY_DESC:
      return (a: string, b: string) => latencyFor(b) - latencyFor(a)
    default:
      return undefined
  }
}
