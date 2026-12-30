import type { ProbeResult } from '@/helper/connectivity'
import { trackChannel, type ClashChannel } from '@/helper/stream-diagnostics'
import { getUrlFromBackend } from '@/helper/utils'
import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import type {
  Backend,
  Config,
  DNSQuery,
  HonkStats,
  NodeRank,
  Proxy,
  ProxyProvider,
  Rule,
  RuleProvider,
} from '@/types'
import axios from 'axios'
import debounce from 'lodash/debounce.js'
import ReconnectingWebSocket from 'reconnectingwebsocket'
import { shallowRef } from 'vue'
import './http'

export class SmartWeightsUnsupportedError extends Error {}

export const isMissingClashEndpoint = (error: unknown) =>
  axios.isAxiosError(error) && [404, 405, 501].includes(error.response?.status ?? error.status ?? 0)

const SNAPSHOT_TIMEOUT = 8000

export const fetchClashVersion = () => axios.get<{ version: string }>('/version')

export const fetchProxiesAPI = () => {
  return axios.get<{ proxies: Record<string, Proxy> }>('/proxies', { timeout: SNAPSHOT_TIMEOUT })
}

export const selectProxyAPI = (proxyGroup: string, name: string) => {
  return axios.put(`/proxies/${encodeURIComponent(proxyGroup)}`, { name })
}

export const deleteFixedProxyAPI = (proxyGroup: string) => {
  return axios.delete(`/proxies/${encodeURIComponent(proxyGroup)}`)
}

export const fetchProxyLatencyAPI = (
  proxyName: string,
  url: string,
  timeout: number,
  expected?: string,
) => {
  return axios.get<{ delay: number }>(`/proxies/${encodeURIComponent(proxyName)}/delay`, {
    timeout: timeout + 3000,
    params: {
      url,
      timeout,
      expected,
    },
  })
}

export const fetchProxyProviderLatencyAPI = (
  providerName: string,
  proxyName: string,
  url: string,
  timeout: number,
  expected?: string,
) => {
  return axios.get<{ delay: number }>(
    `/providers/proxies/${encodeURIComponent(providerName)}/${encodeURIComponent(proxyName)}/healthcheck`,
    {
      timeout: timeout + 3000,
      params: {
        url,
        timeout,
        expected,
      },
    },
  )
}

export const fetchProxyGroupLatencyAPI = (
  proxyName: string,
  url: string,
  timeout: number,
  expected?: string,
) => {
  return axios.get<Record<string, number>>(`/group/${encodeURIComponent(proxyName)}/delay`, {
    timeout: timeout + 3000,
    params: {
      url,
      timeout,
      expected,
    },
  })
}

export const fetchProxyProviderAPI = () => {
  return axios.get<{ providers: Record<string, ProxyProvider> }>('/providers/proxies', {
    timeout: SNAPSHOT_TIMEOUT,
  })
}

export const updateProxyProviderAPI = (name: string) => {
  return axios.put(`/providers/proxies/${encodeURIComponent(name)}`)
}

export const proxyProviderHealthCheckAPI = (name: string) => {
  return axios.get<Record<string, number>>(
    `/providers/proxies/${encodeURIComponent(name)}/healthcheck`,
    {
      timeout: 15000,
    },
  )
}

export const fetchRulesAPI = () => {
  return axios.get<{ rules: Rule[] }>('/rules', { timeout: SNAPSHOT_TIMEOUT })
}

export const fetchRuleProvidersAPI = () => {
  return axios.get<{ providers: Record<string, RuleProvider> }>('/providers/rules', {
    timeout: SNAPSHOT_TIMEOUT,
  })
}

export const updateRuleProviderAPI = (name: string) => {
  return axios.put(`/providers/rules/${encodeURIComponent(name)}`)
}

export const disconnectClashByIdAPI = (id: string) => {
  return axios.delete(`/connections/${id}`)
}

export const disconnectAllClashAPI = () => {
  return axios.delete('/connections')
}

export const getConfigsAPI = () => {
  return axios.get<Config>('/configs', { timeout: SNAPSHOT_TIMEOUT })
}

export const patchConfigsAPI = (configs: Record<string, string | boolean | object | number>) => {
  return axios.patch('/configs', configs)
}

export const flushFakeIPAPI = () => {
  return axios.post('/cache/fakeip/flush')
}

export const flushDNSCacheAPI = () => {
  return axios.post('/cache/dns/flush')
}

export const queryDNSAPI = (params: { name: string; type: string }) => {
  return axios.get<DNSQuery>('/dns/query', {
    params,
  })
}

export const createClashWebSocket = <T>(
  url: ClashChannel,
  searchParams?: Record<string, string>,
  onDisconnect?: () => void,
) => {
  const backend = activeBackend.value!
  const resurl = new URL(`${getUrlFromBackend(backend).replace('http', 'ws')}/${url}`)

  resurl.searchParams.append('token', backend.password || '')

  if (searchParams) {
    Object.entries(searchParams).forEach(([key, value]) => {
      resurl.searchParams.append(key, value)
    })
  }

  const data = shallowRef<T>()
  const websocket = new ReconnectingWebSocket(resurl.toString())

  const channel = trackChannel(url, () => websocket.readyState)
  let opened = false
  let closed = false
  websocket.onopen = () => {
    channel.opened()
    opened = !closed
  }
  websocket.onclose = () => {
    if (opened && !closed) onDisconnect?.()
    opened = false
  }

  const messageHandler = ({ data: message }: { data: string }) => {
    if (closed) return
    try {
      const parsed = JSON.parse(message)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        channel.received()
        data.value = parsed
      }
    } catch {
      // A malformed frame must not crash the UI or replace the last valid snapshot.
    }
  }
  const debounced = debounce(messageHandler, 100)
  websocket.onmessage = url === 'logs' ? messageHandler : debounced

  const close = () => {
    closed = true
    channel.dispose()
    debounced.cancel()
    // reconnectingwebsocket can call open(true) from a pending retry even
    // after close(), including when this session is disposed inside onclose.
    websocket.open = () => undefined
    websocket.close()
  }

  return {
    data,
    close,
  }
}

export const probeClashChannel = async (
  backend: Backend,
  timeout: number,
  signal?: AbortSignal,
): Promise<ProbeResult & { version?: string }> => {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout)
  const onAbort = () => controller.abort()

  signal?.addEventListener('abort', onAbort, { once: true })

  const startAt = Date.now()
  const latency = () => Date.now() - startAt

  try {
    const res = await fetch(`${getUrlFromBackend(backend)}/version`, {
      method: 'GET',
      headers: backend.password ? { Authorization: `Bearer ${backend.password}` } : {},
      cache: 'no-store',
      signal: controller.signal,
    })

    if (res.ok) {
      const data = await res.json().catch((error) => {
        if (controller.signal.aborted) throw error
        return null
      })

      if (typeof data?.version === 'string' && data.version.length > 0) {
        return { ok: true, latency: latency(), version: data.version }
      }

      return {
        ok: false,
        latency: latency(),
        kind: 'http',
        message: 'Invalid Clash API version response',
      }
    }

    return {
      ok: false,
      latency: latency(),
      kind: [401, 403].includes(res.status) ? 'unauthorized' : 'http',
      message: `HTTP ${res.status}`,
    }
  } catch (e) {
    return {
      ok: false,
      latency: latency(),
      kind: controller.signal.aborted ? 'timeout' : 'network',
      message: e instanceof Error ? e.message : String(e),
    }
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onAbort)
  }
}

export const toggleRuleDisabledAPI = (data: Record<number, boolean>) => {
  return axios.patch(`/rules/disable`, data)
}

export const reloadConfigsAPI = () => {
  return axios.put('/configs?reload=true', { path: '', payload: '' })
}

export const updateGeoDataAPI = () => {
  return axios.post('/configs/geo')
}

export const upgradeCoreAPI = (type: 'release' | 'alpha' | 'auto') => {
  const url = type === 'auto' ? '/upgrade' : `/upgrade?channel=${type}`

  return axios.post(url)
}

export const restartCoreAPI = () => {
  return axios.post('/restart')
}

export const upgradeUIAPI = () => {
  return axios.post('/upgrade/ui', undefined, {
    dashboardBackendUuid: activeBackend.value?.uuid,
    dashboardLinkEpoch: backendLinkEpoch,
    timeout: 120000,
  })
}

export const getStorageAPI = () => {
  return axios.get<Record<string, unknown>>(`/storage/zashboard`)
}

export const setStorageAPI = (value: Record<string, string>) => {
  return axios.put(`/storage/zashboard`, value)
}

export const deleteStorageAPI = () => {
  return axios.delete(`/storage/zashboard`)
}

export const fetchSmartWeightsAPI = () => {
  return axios.get<{
    message: string
    weights: Record<string, NodeRank[] | null>
    errors?: Record<string, unknown>
  }>(`/group/weights`, { timeout: SNAPSHOT_TIMEOUT })
}

export const fetchOneSmartGroupWeightsAPI = (group: string) =>
  axios.get<{ weights: NodeRank[] | null }>(`/group/${encodeURIComponent(group)}/weights`, {
    timeout: SNAPSHOT_TIMEOUT,
  })

export const flushSmartGroupWeightsAPI = () => {
  return axios.post(`/cache/smart/flush`)
}

export const blockConnectionByIdAPI = (id: string) => {
  return axios.delete(`/connections/smart/${id}`)
}

export const fetchHonkStatsAPI = () => axios.get<HonkStats>('/stats')

export const toggleRuleDisabledRefindAPI = (uuid: string) => {
  return axios.put(`/rules/${encodeURIComponent(uuid)}`)
}
