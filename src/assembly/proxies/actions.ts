import { proxyProviderSupport } from '@/assembly/clash-runtime'
import { activeConnections, connectionAccessor, disconnectById } from '@/assembly/connections'
import { driver } from '@/assembly/driver'
import { GLOBAL, IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { notifyRequestError } from '@/helper/request-error'
import { automaticDisconnection, iconReflectList, IPv6test } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Proxy } from '@/types'
import last from 'lodash/last.js'
import { clearSmartWeights, initSmartWeights } from './smart'
import {
  canPinProxyGroup,
  getProviderProxy,
  groupsNeedProviderHistory,
  ipv6Key,
  IPv6Map,
  proxyGroupList,
  proxyMap,
  proxyProviederList,
} from './state'

const getIPv6FromExtra = (proxy: Proxy) => {
  const ipv6History = proxy.extra?.[IPV6_TEST_URL]?.history

  const delay = last(ipv6History)?.delay
  return delay === undefined ? undefined : delay > NOT_CONNECTED
}

let fetchRequestId = 0
let snapshotRequests = 0

export const fetchProxies = async (
  refreshSmartWeights = true,
  refreshProviders = true,
  background = false,
) => {
  if (background && snapshotRequests) return false
  const backend = activeBackend.value
  const requestId = ++fetchRequestId
  const owns = captureBackendOperation()

  snapshotRequests++
  try {
    let payload = await driver().proxies.fetch(refreshProviders)
    let { proxies, providers } = payload
    if (!refreshProviders && owns() && requestId === fetchRequestId) {
      const knownMembers = new Set(Object.keys(proxies))
      for (const provider of providers)
        for (const node of provider.proxies) knownMembers.add(node.name)
      // A changed provider topology must not publish groups pointing at absent
      // node records. Refresh the provider data immediately on this transition.
      if (
        Object.values(proxies).some((group) => group.all?.some((name) => !knownMembers.has(name)))
      ) {
        payload = await driver().proxies.fetch(true)
        ;({ proxies, providers } = payload)
      }
    }

    if (requestId !== fetchRequestId || activeBackend.value !== backend || !owns()) {
      return false
    }

    const sortIndex = proxies[GLOBAL]?.all ?? []
    const allProviderProxies: Record<string, Proxy> = {}
    const previousProviders = new Map(proxyProviederList.value.map((p) => [p.name, p]))
    const nextIPv6: Record<string, boolean> = {}

    for (const provider of providers) {
      const previous = previousProviders.get(provider.name)
      const changed =
        previous && (previous.updatedAt !== provider.updatedAt || previous.id !== provider.id)
      for (const proxy of provider.proxies) {
        if (IPv6test.value) {
          const key = ipv6Key(proxy.name, provider.name)
          const same = !changed && getProviderProxy(provider.name, proxy.name)?.id === proxy.id
          const supported = getIPv6FromExtra(proxy) ?? (same ? IPv6Map.value[key] : undefined)
          if (supported !== undefined) nextIPv6[key] = supported
        }
        proxy['provider-name'] ||= provider.name
        allProviderProxies[proxy.name] = proxy
      }
    }

    proxyMap.value = {
      ...allProviderProxies,
      ...proxies,
    }
    proxyGroupList.value = Object.values(proxies)
      .filter((proxy) => proxy.all?.length && proxy.name !== GLOBAL)
      .sort((prev, next) => {
        const prevIndex = sortIndex.indexOf(prev.name)
        const nextIndex = sortIndex.indexOf(next.name)

        if (prevIndex === -1 && nextIndex === -1) {
          return 0
        }
        if (prevIndex === -1) {
          return 1
        }
        if (nextIndex === -1) {
          return -1
        }
        return prevIndex - nextIndex
      })
      .map((proxy) => proxy.name)

    // Some cores omit provider members from /proxies. Polling only group
    // snapshots would leave their cards and cache unaware of automatic tests.
    groupsNeedProviderHistory.value = proxyGroupList.value.some((group) =>
      proxies[group]?.all?.some((name) => !proxies[name] && !!allProviderProxies[name]),
    )
    if ('providerSupport' in payload) proxyProviderSupport.value = payload.providerSupport
    proxyProviederList.value = providers

    let includesSmartGroup = false

    Object.entries(proxyMap.value).forEach(([name, proxy]) => {
      const iconReflect = iconReflectList.value.find((icon) => icon.name === name)

      if (iconReflect) {
        proxyMap.value[name].icon = iconReflect.icon
      }
      if (IPv6test.value) {
        const key = ipv6Key(name)
        const supported =
          getIPv6FromExtra(proxy) ?? (!allProviderProxies[name] ? IPv6Map.value[key] : undefined)
        if (supported !== undefined && !Object.hasOwn(nextIPv6, key)) nextIPv6[key] = supported
      }

      if (proxy.type?.toLowerCase() === PROXY_TYPE.Smart) {
        includesSmartGroup = true
      }
    })

    IPv6Map.value = nextIPv6
    if (includesSmartGroup) {
      if (refreshSmartWeights) void initSmartWeights()
    } else {
      clearSmartWeights()
    }
    return true
  } finally {
    snapshotRequests--
  }
}

export const handlerProxySelect = async (
  proxyGroupName: string,
  proxyName: string,
  pinSmart = false,
) => {
  const backend = activeBackend.value
  const owns = captureBackendOperation()
  try {
    const group = proxyMap.value[proxyGroupName]
    if (!backend || !group || !group.all?.includes(proxyName)) return
    const type = group.type.toLowerCase() as PROXY_TYPE
    if (
      type === PROXY_TYPE.LoadBalance ||
      (type === PROXY_TYPE.Smart && (!pinSmart || !canPinProxyGroup(proxyGroupName)))
    )
      return
    if (group.selectable === false && type !== PROXY_TYPE.Smart) return

    const selected = (current: Proxy) =>
      canPinProxyGroup(proxyGroupName) ? current.fixed === proxyName : current.now === proxyName

    if (selected(group)) {
      await fetchProxies(false)
      const refreshed = proxyMap.value[proxyGroupName]
      if (!owns() || !refreshed || selected(refreshed)) return
    }

    await driver().proxies.select(proxyGroupName, proxyName)
    const currentGroup = proxyMap.value[proxyGroupName]
    if (!owns() || !currentGroup) return
    // For a pin-capable group wait for the authoritative fixed value; do
    // not pretend an automatic Smart rank is the selected/pinned node.
    if (!canPinProxyGroup(proxyGroupName)) currentGroup.now = proxyName

    if (automaticDisconnection.value) {
      activeConnections.value
        .filter((c) => connectionAccessor().chains(c).includes(proxyGroupName))
        .forEach((c) => disconnectById(c.id).catch(() => {}))
    }
    await fetchProxies(false)
  } catch (e) {
    if (owns()) notifyRequestError(e)
  }
}

export const clearProxyGroupPin = async (name: string) => {
  const owns = captureBackendOperation()
  if (!canPinProxyGroup(name) || !proxyMap.value[name]?.fixed) return
  try {
    await driver().proxies.clearFixed(name)
    if (owns()) await fetchProxies(false)
  } catch (error) {
    if (owns()) notifyRequestError(error)
  }
}

export const updateProxyProvider = (name: string) => driver().proxies.updateProvider(name)

export const proxyProviderHealthCheck = (name: string) => driver().proxies.healthCheckProvider(name)

export const fetchSmartWeights = () => driver().proxies.fetchSmartWeights()

export const flushSmartGroupWeights = () => driver().proxies.flushSmartWeights()
