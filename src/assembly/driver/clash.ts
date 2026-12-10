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
import { proxyMap } from '@/assembly/proxies/state'
import { PROXY_TYPE } from '@/constant'
import { observeProviderRequest, type ProviderFeature } from '@/store/backend-diagnostics'
import { activeBackend } from '@/store/setup'
import type { Backend, ClashConnectionRawMessage, Connection, Log, NodeRank } from '@/types'
import { head } from 'lodash'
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

const getNetwork = (c: ClashConnectionRawMessage) => {
  const { destinationPort, sniffHost, network } = c.metadata

  if ((destinationPort === '443' || sniffHost) && network === 'udp') {
    return 'quic'
  }

  return network
}

const getHostname = (c: ClashConnectionRawMessage) =>
  c.metadata.host || c.metadata.sniffHost || c.metadata.destinationIP

const getFinalProxyType = (c: ClashConnectionRawMessage) =>
  proxyMap.value[head(c.chains) || '']?.type.toLowerCase()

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

    if (getFinalProxyType(clash) === PROXY_TYPE.Direct && clash.metadata.remoteDestination) {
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
  isDirect: (connection) => getFinalProxyType(asClash(connection)) === PROXY_TYPE.Direct,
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
    if (!raw) return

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

const readProviders = async <T>(
  feature: ProviderFeature,
  read: () => Promise<{ data: { providers: Record<string, T> } }>,
  include: (provider: T) => boolean = () => true,
) => {
  const report = observeProviderRequest(feature, activeBackend.value)
  try {
    const response = await readOptionalClashApi(read())
    if (!response) {
      report('unsupported')
      return []
    }
    const value = response.data?.providers
    if (!value || Array.isArray(value) || typeof value !== 'object') {
      report('unavailable')
      return []
    }
    const providers = Object.values(value).filter(include)
    report(providers.length ? 'ready' : 'empty')
    return providers
  } catch (error) {
    report('unavailable')
    throw error
  }
}

const withoutBulkSmartWeights = new WeakSet<Backend>()
const smartWeightLimit = pLimit(3)

const fetchCompatibleSmartWeights = async (): Promise<Record<string, NodeRank[]>> => {
  const backend = activeBackend.value
  if (!backend) return {}

  if (!withoutBulkSmartWeights.has(backend)) {
    const bulk = await readOptionalClashApi(fetchSmartWeightsAPI())
    if (bulk) return bulk.data.weights ?? {}
    withoutBulkSmartWeights.add(backend)
  }

  const groups = Object.values(proxyMap.value)
    .filter((proxy) => proxy.type?.toLowerCase() === PROXY_TYPE.Smart)
    .map((proxy) => proxy.name)
  const weights = await Promise.all(
    groups.map(async (group) => {
      return smartWeightLimit(async () => {
        if (activeBackend.value !== backend) return undefined
        const result = await readOptionalClashApi(fetchOneSmartGroupWeightsAPI(group))
        return result ? ([group, result.data.weights ?? []] as const) : undefined
      })
    }),
  )
  const available = weights.filter((entry) => entry !== undefined)
  if (groups.length && !available.length && activeBackend.value === backend) {
    throw new SmartWeightsUnsupportedError('Smart weights endpoints are not available')
  }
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
    fetch: async () => {
      const [proxyRes, providers] = await Promise.all([
        fetchProxiesAPI(),
        readProviders(
          'proxyProviders',
          fetchProxyProviderAPI,
          (provider) => provider.name !== 'default' && provider.vehicleType !== 'Compatible',
        ),
      ])

      return {
        proxies: proxyRes.data.proxies,
        providers,
      }
    },
    select: (group, name) => done(selectProxyAPI(group, name)),
    clearFixed: (group) => done(deleteFixedProxyAPI(group)),
    testNode: async (name, url, timeout) =>
      (await fetchProxyLatencyAPI(name, url, timeout)).data.delay,
    testProviderNode: async (provider, name, url, timeout) =>
      (await fetchProxyProviderLatencyAPI(provider, name, url, timeout)).data.delay,
    testGroup: async (group, url, timeout) =>
      (await fetchProxyGroupLatencyAPI(group, url, timeout)).data,
    updateProvider: (name) => done(updateProxyProviderAPI(name)),
    healthCheckProvider: (name) => done(proxyProviderHealthCheckAPI(name)),
    fetchSmartWeights: fetchCompatibleSmartWeights,
    flushSmartWeights: () => done(flushSmartGroupWeightsAPI()),
  },

  rules: {
    fetch: async () => {
      const [ruleRes, providers] = await Promise.all([
        fetchRulesAPI(),
        readProviders('ruleProviders', fetchRuleProvidersAPI),
      ])

      return {
        rules: ruleRes.data.rules.map((rule) => {
          const proxy = rule.proxy

          return {
            ...rule,
            proxy: proxy.startsWith('route(') ? proxy.slice(6, -1) : proxy,
          }
        }),
        providers,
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
