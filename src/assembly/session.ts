import { probeClashChannel } from '@/api/clash'
import { clearConnectionDetails } from '@/composables/use-connections'
import { getRequestErrorMessage } from '@/helper/request-error'
import { nextBackendLinkEpoch, rejectedClashBackend } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import type { Backend } from '@/types'
import { watch } from 'vue'
import { can } from './backend'
import { proxyProviderSupport, resetClashRuntime, ruleProviderSupport } from './clash-runtime'
import { configs, defaultConfig, fetchConfigs } from './config'
import { initConnections, stopConnections } from './connections'
import { fetchDaeRuntime } from './dae'
import { driver } from './driver'
import { initLogs, stopLogs } from './logs'
import { initSatistic, stopSatistic } from './overview'
import {
  clearSmartWeights,
  fetchProxies,
  groupsNeedProviderHistory,
  proxyGroupList,
  proxyMap,
  proxyProviederList,
  resetLatencyTests,
} from './proxies'
import { fetchRules, ruleProviderList, rules } from './rules'
import {
  backendProbe,
  probeActiveBackend,
  resetBackendProbe,
  setClashVersion,
  trackCoreProbe,
  version,
} from './version'

const EVENT_DEBOUNCE = 400
const HEARTBEAT_INTERVAL = 10000
const PROBE_TIMEOUT = 3500
const MAX_RETRY_INTERVAL = 16000

let events: { close: () => void } | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let cancelRecovery: (() => void) | undefined
let sessionId = 0
let sessionBackend: Backend | undefined

const refreshSnapshot = async () => {
  await Promise.all([fetchConfigs(), fetchProxies(), fetchRules()])
}

const scheduleRefresh = () => {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    void refreshSnapshot().catch(() => {})
  }, EVENT_DEBOUNCE)
}

const stopStreams = () => {
  clearConnectionDetails()
  clearTimeout(refreshTimer)
  refreshTimer = undefined
  events?.close()
  events = undefined
  stopConnections()
  stopLogs()
  stopSatistic()
}

const startStreams = (onDisconnect?: () => void) => {
  initConnections(onDisconnect)
  initLogs()
  initSatistic()

  const subscribe = driver().events?.subscribe
  if (subscribe && can('backendEvents')) {
    events = subscribe((kind) => {
      if (kind === 'generation.changed') scheduleRefresh()
    })
  }
}

const startClashRecovery = (backend: Backend, id: number, previouslyReady: boolean) => {
  const ownsSession = () => id === sessionId && activeBackend.value === backend
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let probing = false
  let ready = false
  let stale = previouslyReady
  let retryMs = 1000
  let nextProviderRetry = 0

  const clearTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const fail = (message: string, reason: 'unreachable' | 'unauthorized' = 'unreachable') => {
    if (!ownsSession()) return
    if (ready || backendProbe.value?.status !== 'failed') {
      nextBackendLinkEpoch()
      resetLatencyTests()
      clearSmartWeights()
      resetClashRuntime()
    }
    ready = false
    stopStreams()
    backendProbe.value = {
      uuid: backend.uuid,
      status: 'failed',
      latency: 0,
      message,
      reason,
      stale,
    }
  }

  const unwatch = watch(
    rejectedClashBackend,
    (rejected) => {
      if (rejected !== backend || !ownsSession()) return
      clearTimer()
      stop.abort()
      fail('', 'unauthorized')
    },
    { flush: 'sync' },
  )

  const schedule = (ms: number) => {
    clearTimer()
    if (!stop.signal.aborted && ownsSession()) timer = setTimeout(poll, ms)
  }

  const retryLater = () => {
    schedule(retryMs)
    retryMs = Math.min(MAX_RETRY_INTERVAL, retryMs * 2)
  }

  const disconnected = () => {
    if (!ready || !ownsSession() || stop.signal.aborted) return
    fail('')
    schedule(0)
  }

  async function poll() {
    if (!ownsSession() || probing || stop.signal.aborted) return
    probing = true
    try {
      const result = await probeClashChannel(backend, PROBE_TIMEOUT, stop.signal)
      if (!ownsSession() || stop.signal.aborted) return
      if (!result.ok) {
        if (result.kind === 'unauthorized') rejectedClashBackend.value = backend
        else {
          fail(result.message)
          retryLater()
        }
        return
      }

      const versionChanged = version.value !== (result.version ?? '')
      if (versionChanged && ready) {
        // A core can be replaced at the same endpoint between heartbeats.
        // Invalidate queued requests and cached capabilities before new snapshots.
        ready = false
        nextBackendLinkEpoch()
        resetLatencyTests()
        clearSmartWeights()
        resetClashRuntime()
        stopStreams()
      }
      if (versionChanged || !ready) setClashVersion(result.version ?? '')
      if (!ready) {
        await refreshSnapshot()
        if (!ownsSession() || stop.signal.aborted) return
        startStreams(disconnected)
        ready = true
        stale = true
        nextProviderRetry = 0
      } else if (Date.now() >= nextProviderRetry) {
        // Use the existing heartbeat. Unsupported endpoints are explicitly false.
        nextProviderRetry = Date.now() + 30_000
        if (proxyProviderSupport.value === undefined)
          void fetchProxies(false, true, true).catch(() => {})
        if (ruleProviderSupport.value === undefined) void fetchRules().catch(() => {})
      }
      backendProbe.value = {
        uuid: backend.uuid,
        status: 'connected',
        latency: result.latency,
        message: '',
      }
      retryMs = 1000
      schedule(HEARTBEAT_INTERVAL)
    } catch (error) {
      if (!ownsSession() || stop.signal.aborted) return
      fail(getRequestErrorMessage(error))
      retryLater()
    } finally {
      probing = false
    }
  }

  const checkOnReturn = () => {
    if (!document.hidden && !probing) schedule(0)
  }

  window.addEventListener('online', checkOnReturn)
  document.addEventListener('visibilitychange', checkOnReturn)
  cancelRecovery = () => {
    stop.abort()
    clearTimer()
    unwatch()
    window.removeEventListener('online', checkOnReturn)
    document.removeEventListener('visibilitychange', checkOnReturn)
  }
  trackCoreProbe(poll())
}

export const startBackendSession = async () => {
  const id = (sessionId = nextBackendLinkEpoch())
  resetLatencyTests()
  resetClashRuntime()
  clearSmartWeights()
  const backend = activeBackend.value
  const previous = backendProbe.value
  cancelRecovery?.()
  cancelRecovery = undefined
  rejectedClashBackend.value = undefined
  stopStreams()
  if (sessionBackend !== backend) {
    // A different profile must never expose actionable data from the old controller.
    proxyGroupList.value = []
    groupsNeedProviderHistory.value = false
    proxyMap.value = {}
    proxyProviederList.value = []
    rules.value = []
    ruleProviderList.value = []
    configs.value = { ...defaultConfig, tun: { ...defaultConfig.tun } }
    sessionBackend = backend
  }
  driver().reset?.()

  if (backend?.type === 'clash') {
    resetBackendProbe()
    const previouslyReady =
      previous?.uuid === backend.uuid && (previous.status === 'connected' || !!previous.stale)
    startClashRecovery(backend, id, previouslyReady)
    return
  }

  await probeActiveBackend()
  if (!backend || id !== sessionId || activeBackend.value !== backend) return

  void refreshSnapshot().catch(() => {})
  startStreams()
  void fetchDaeRuntime().catch(() => {})
}

watch(activeBackend, startBackendSession, { immediate: true })
