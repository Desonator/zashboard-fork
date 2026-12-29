import { streamSnapshot } from '@/helper/stream-diagnostics'
import { activeBackend } from '@/store/setup'
import { activeConnections, closedConnections, isPaused as connectionsPaused } from './connections'
import { logs, isPaused as logsPaused } from './logs'
import { probeCacheStats, smartWeightsMap } from './proxies'
import { backendProbe } from './version'

const storageCount = (name: 'localStorage' | 'sessionStorage') => {
  try {
    return window[name].length
  } catch {
    return null
  }
}

// Build the export from fixed fields only. Never serialize a store, API error,
// channel object, profile, storage key or sample.
export const diagnosticReport = () => {
  const backend = activeBackend.value
  const probe =
    backend && backendProbe.value?.uuid === backend.uuid ? backendProbe.value : undefined
  const clash = backend?.type === 'clash'
  return {
    schema: 1,
    panel: __APP_VERSION__,
    driver: clash ? 'clash' : backend?.type === 'dae' ? 'dae' : 'unknown',
    api: {
      status:
        probe?.status === 'failed' && probe.reason === 'unauthorized'
          ? 'unauthorized'
          : (probe?.status ?? 'unknown'),
      latencyMs:
        probe?.status === 'connected' && Number.isFinite(probe.latency)
          ? Math.round(probe.latency)
          : null,
      stale: probe?.stale === true,
    },
    streams: clash ? streamSnapshot() : null,
    buffers: {
      active: activeConnections.value.length,
      closed: closedConnections.value.length,
      logs: logs.value.length,
      connectionsPaused: connectionsPaused.value,
      logsPaused: logsPaused.value,
    },
    cache: { ...probeCacheStats(), smartGroups: Object.keys(smartWeightsMap.value).length },
    storage: { local: storageCount('localStorage'), session: storageCount('sessionStorage') },
  } as const
}
