import {
  blockConnectionByIdAPI,
  createClashWebSocket,
  deleteFixedProxyAPI,
  deleteStorageAPI,
  disconnectAllClashAPI,
  disconnectClashByIdAPI,
  fetchClashVersion,
  fetchHonkStatsAPI,
  fetchOneSmartGroupWeightsAPI,
  fetchProxiesAPI,
  fetchProxyGroupLatencyAPI,
  fetchProxyLatencyAPI,
  fetchProxyProviderAPI,
  fetchProxyProviderLatencyAPI,
  fetchRuleProvidersAPI,
  fetchRulesAPI,
  fetchSmartWeightsAPI,
  flushDNSCacheAPI,
  flushFakeIPAPI,
  flushSmartGroupWeightsAPI,
  getConfigsAPI,
  getStorageAPI,
  isMissingClashEndpoint,
  patchConfigsAPI,
  probeClashChannel,
  proxyProviderHealthCheckAPI,
  queryDNSAPI,
  reloadConfigsAPI,
  restartCoreAPI,
  selectProxyAPI,
  setStorageAPI,
  SmartWeightsUnsupportedError,
  toggleRuleDisabledAPI,
  toggleRuleDisabledRefindAPI,
  updateGeoDataAPI,
  updateProxyProviderAPI,
  updateRuleProviderAPI,
  upgradeCoreAPI,
  upgradeUIAPI,
} from '@/api/clash'
import { proxyMap, proxyProviederList } from '@/assembly/proxies/state'
import { PROXY_TYPE } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { captureClashEgress, observedClashEgress } from '@/helper/clash-egress'
import { providerSupport } from '@/helper/clash-runtime'
import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import type { Backend, ClashConnectionRawMessage, Connection, Log, NodeRank } from '@/types'
import axios from 'axios'
import pLimit from 'p-limit'
import { shallowRef, watch } from 'vue'
import type {
  ConnectionAccessor,
  ConnectionsPayload,
  Driver,
  MemorySample,
  Stream,
  TrafficSample,
} from './types'

const done = (request: Promise<unknown>): Promise<void> => request.then(() => undefined)

const asClash = (connection: Connection) => connection as ClashConnectionRawMessage

// The API reports a transport network; UDP/443 and sniffed names alone do
// not establish QUIC. Preserve the reported protocol.
const getNetwork = (c: ClashConnectionRawMessage) => c.metadata.network

const getHostname = (c: ClashConnectionRawMessage) =>
  c.metadata.host || c.metadata.sniffHost || c.metadata.destinationIP

const getEgress = (c: ClashConnectionRawMessage) => observedClashEgress(c, proxyMap.value).kind

const accessor: ConnectionAccessor = {
  chains: (connection) => asClash(connection).chains,
  download: (connection) => asClash(connection).download,
  upload: (connection) => asClash(connection).upload,
  start: (connection) => asClash(connection).start,
  rule: (connection) => {
    const clash = asClash(connection)

    return clash.rulePayload ? `${clash.rule}: ${clash.rulePayload}` : clash.rule
  },
  rulePayload: (connection) => asClash(connection).rulePayload,
  sourceIP: (connection) => asClash(connection).metadata.sourceIP,
  sourcePort: (connection) => asClash(connection).metadata.sourcePort,
  network: (connection) => getNetwork(asClash(connection)),
  networkType: (connection) => {
    const clash = asClash(connection)

    return `${clash.metadata.type} | ${getNetwork(clash)}`
  },
  hostname: (connection) => getHostname(asClash(connection)),
  host: (connection) => {
    const clash = asClash(connection)
    const host = getHostname(clash)

    if (host.includes(':')) {
      return `[${host}]:${clash.metadata.destinationPort}`
    }
    return `${host}:${clash.metadata.destinationPort}`
  },
  process: (connection) => {
    const { metadata } = asClash(connection)

    return metadata.process || metadata.processPath?.replace(/^.*[/\\](.*)$/, '$1') || '-'
  },
  destination: (connection) => {
    const clash = asClash(connection)

    if (getEgress(clash) === 'direct' && clash.metadata.remoteDestination) {
      return clash.metadata.remoteDestination
    }

    return clash.metadata.destinationIP || clash.metadata.host
  },
  inboundUser: (connection) => {
    const { metadata } = asClash(connection)

    return metadata.inboundUser || metadata.inboundName || metadata.inboundPort || '-'
  },
  sniffHost: (connection) => asClash(connection).metadata.sniffHost,
  remoteAddress: (connection) => asClash(connection).metadata.remoteDestination,
  egress: (connection) => getEgress(asClash(connection)),
  captureEgress: (connection, previous) =>
    captureClashEgress(asClash(connection), proxyMap.value, previous && asClash(previous)),
  smartBlock: (connection) => asClash(connection).metadata.smartBlock,
}

const subscribeConnections = (onDisconnect?: () => void): Stream<ConnectionsPayload> => {
  const ws = createClashWebSocket<{
    connections: ClashConnectionRawMessage[]
    downloadTotal: number
    uploadTotal: number
  }>('connections', undefined, onDisconnect)
  const data = shallowRef<ConnectionsPayload>()

  const unwatch = watch(ws.data, (raw) => {
    if (!raw || (raw.connections != null && !Array.isArray(raw.connections))) return
    if (
      raw.connections === undefined &&
      raw.downloadTotal === undefined &&
      raw.uploadTotal === undefined
    )
      return

    data.value = {
      connections: raw.connections ?? [],
      downloadTotal: raw.downloadTotal,
      uploadTotal: raw.uploadTotal,
    }
  })

  return {
    data,
    close: () => {
      unwatch()
      ws.close()
    },
  }
}

const readOptionalClashApi = async <T>(read: Promise<T>) => {
  try {
    return await read
  } catch (error) {
    if (!isMissingClashEndpoint(error)) throw error
  }
}

// undefined means missing API, null means a transient outage. Authentication
// and cancelled requests must still reach the session error handling.
const readProviderSnapshot = async <T>(read: Promise<T>) => {
  try {
    return await readOptionalClashApi(read)
  } catch (error) {
    if (!axios.isAxiosError(error) || axios.isCancel(error)) throw error
    const status = error.response?.status
    if (status && status < 500 && status !== 408 && status !== 429) throw error
    return null
  }
}

// Retry the optional bulk endpoint periodically, including after a core change
// or reconnect on the same saved profile. Never infer supported APIs from version.
const missingBulkUntil = new WeakMap<Backend, { epoch: number; until: number }>()
const smartWeightLimit = pLimit(3)

const fetchCompatibleSmartWeights = async (): Promise<Record<string, NodeRank[]>> => {
  const backend = activeBackend.value
  if (!backend) return {}
  const owns = captureBackendOperation()
  const epoch = backendLinkEpoch
  const groups = Object.values(proxyMap.value)
    .filter((proxy) => proxy.type?.toLowerCase() === PROXY_TYPE.Smart)
    .map((proxy) => proxy.name)
  if (!groups.length) return {}

  const missing = missingBulkUntil.get(backend)
  if (!missing || missing.epoch !== epoch || missing.until <= Date.now()) {
    const bulk = await readOptionalClashApi(fetchSmartWeightsAPI())
    if (!owns()) return {}
    if (bulk) {
      missingBulkUntil.delete(backend)
      return Object.fromEntries(
        Object.entries(bulk.data.weights ?? {})
          .filter(
            ([group, weights]) =>
              !(group in (bulk.data.errors ?? {})) && (weights === null || Array.isArray(weights)),
          )
          .map(([group, weights]) => [group, weights ?? []]),
      )
    }
    missingBulkUntil.set(backend, { epoch, until: Date.now() + 120_000 })
  }

  // Do not let a broken optional API occupy requests forever on a small router.
  const deadline = Date.now() + 15_000
  const results = await Promise.allSettled(
    groups.map((group) =>
      smartWeightLimit(async () => {
        if (!owns() || Date.now() >= deadline) throw new Error('Smart weight refresh expired')
        const result = await readOptionalClashApi(fetchOneSmartGroupWeightsAPI(group))
        if (!result) return undefined
        if (result.data.weights !== null && !Array.isArray(result.data.weights)) {
          throw new Error('Malformed Smart weights')
        }
        return [group, result.data.weights ?? []] as const
      }),
    ),
  )
  if (!owns()) return {}
  const available = results.flatMap((entry) =>
    entry.status === 'fulfilled' && entry.value ? [entry.value] : [],
  )
  if (!available.length && results.every((entry) => entry.status === 'fulfilled')) {
    throw new SmartWeightsUnsupportedError('Smart weights endpoints are not available')
  }
  if (!available.length) throw new Error('Smart weights unavailable')
  return Object.fromEntries(available)
}

export const clashDriver: Driver = {
  type: 'clash',

  system: {
    probe: (backend, timeout, signal) => probeClashChannel(backend, timeout, signal),
    fetchVersion: async () => (await fetchClashVersion()).data?.version || '',
    upgradeCore: (channel) => done(upgradeCoreAPI(channel)),
    restartCore: () => done(restartCoreAPI()),
    upgradeUI: () => done(upgradeUIAPI()),
    getStorage: async () => (await getStorageAPI()).data,
    setStorage: (value) => done(setStorageAPI(value)),
    deleteStorage: () => done(deleteStorageAPI()),
  },

  metrics: {
    traffic: () => createClashWebSocket<TrafficSample>('traffic'),
    memory: () => createClashWebSocket<MemorySample>('memory'),
    fetchRuntimeStats: async () => (await fetchHonkStatsAPI()).data,
  },

  proxies: {
    fetch: async (refreshProviders = true) => {
      const [proxyRes, providerRes] = await Promise.all([
        fetchProxiesAPI(),
        refreshProviders ? readProviderSnapshot(fetchProxyProviderAPI()) : undefined,
      ])

      const supported = providerRes === null ? undefined : providerSupport(providerRes)
      return {
        proxies: proxyRes.data.proxies,
        ...(refreshProviders ? { providerSupport: supported } : {}),
        providers: refreshProviders
          ? Object.values(supported ? (providerRes?.data?.providers ?? {}) : {}).filter(
              (provider) =>
                provider &&
                Array.isArray(provider.proxies) &&
                provider.name !== 'default' &&
                provider.vehicleType !== 'Compatible',
            )
          : proxyProviederList.value,
      }
    },
    select: (group, name) => done(selectProxyAPI(group, name)),
    clearFixed: (group) => done(deleteFixedProxyAPI(group)),
    testNode: async (name, url, timeout, expected) =>
      (await fetchProxyLatencyAPI(name, url, timeout, expected)).data.delay,
    testProviderNode: async (provider, name, url, timeout, expected) =>
      (await fetchProxyProviderLatencyAPI(provider, name, url, timeout, expected)).data.delay,
    testGroup: async (group, url, timeout, expected) =>
      (await fetchProxyGroupLatencyAPI(group, url, timeout, expected)).data,
    updateProvider: (name) => done(updateProxyProviderAPI(name)),
    healthCheckProvider: (name) => done(proxyProviderHealthCheckAPI(name)),
    fetchSmartWeights: fetchCompatibleSmartWeights,
    flushSmartWeights: () => done(flushSmartGroupWeightsAPI()),
  },

  rules: {
    fetch: async () => {
      const [ruleRes, providerRes] = await Promise.all([
        fetchRulesAPI(),
        readProviderSnapshot(fetchRuleProvidersAPI()),
      ])

      const supported = providerRes === null ? undefined : providerSupport(providerRes)
      return {
        rules: ruleRes.data.rules.map((rule) => {
          const proxy = rule.proxy

          return {
            ...rule,
            proxy: proxy.startsWith('route(') ? proxy.slice(6, -1) : proxy,
          }
        }),
        providerSupport: supported,
        providers: Object.values(supported ? (providerRes?.data?.providers ?? {}) : {}),
      }
    },
    updateProvider: (name) => done(updateRuleProviderAPI(name)),
    toggleDisabled: async (rule, disabled) => {
      if (rule.uuid) {
        await toggleRuleDisabledRefindAPI(rule.uuid)
        return
      }

      await toggleRuleDisabledAPI({ [rule.index]: disabled })
    },
  },

  config: {
    fetch: async () => (await getConfigsAPI()).data,
    patch: (config) => done(patchConfigsAPI(config)),
    reload: () => done(reloadConfigsAPI()),
    updateGeoData: () => done(updateGeoDataAPI()),
    flushFakeIP: () => done(flushFakeIPAPI()),
    flushDNSCache: () => done(flushDNSCacheAPI()),
    queryDNS: async (params) => (await queryDNSAPI(params)).data,
  },

  logs: {
    subscribe: (level, onBatch) => {
      const ws = createClashWebSocket<Log>('logs', { level })
      const unwatch = watch(ws.data, (data) => {
        if (data) onBatch([data])
      })

      return {
        close: () => {
          unwatch()
          ws.close()
        },
      }
    },
  },

  connections: {
    accessor,
    subscribe: subscribeConnections,
    disconnect: (id) => done(disconnectClashByIdAPI(id)),
    disconnectAll: () => done(disconnectAllClashAPI()),
    block: (id) => done(blockConnectionByIdAPI(id)),
  },
}
