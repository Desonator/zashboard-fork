import { probeClashChannel } from '@/api/clash'
import { getRequestErrorMessage } from '@/helper/request-error'
import { recordCoreResponse, recordSessionConnection } from '@/store/backend-diagnostics'
import { nextBackendLinkEpoch, rejectedClashBackend } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import type { Backend } from '@/types'
import { watch } from 'vue'
import { can } from './backend'
import { fetchConfigs } from './config'
import { initConnections, stopConnections } from './connections'
import { fetchDaeRuntime } from './dae'
import { driver } from './driver'
import { initLogs, stopLogs } from './logs'
import { initSatistic, stopSatistic } from './overview'
import { fetchProxies } from './proxies'
import { fetchRules } from './rules'
import {
  backendProbe,
  probeActiveBackend,
  resetBackendProbe,
  setClashVersion,
  trackCoreProbe,
} from './version'

const EVENT_DEBOUNCE = 400
const HEARTBEAT_INTERVAL = 10000
const PROBE_TIMEOUT = 3500
const MAX_RETRY_INTERVAL = 16000

let events: { close: () => void } | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let cancelRecovery: (() => void) | undefined
let sessionId = 0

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

  const clearTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const fail = (message: string, reason: 'unreachable' | 'unauthorized' = 'unreachable') => {
    if (!ownsSession()) return
    ready = false
    recordSessionConnection(backend, false)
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
      recordCoreResponse(backend, 'unauthorized')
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
          recordCoreResponse(backend, 'unreachable')
          fail(result.message)
          retryLater()
        }
        return
      }

      recordCoreResponse(backend, 'reachable', result.version)
      if (!ready) {
        setClashVersion(result.version ?? '')
        await refreshSnapshot()
        if (!ownsSession() || stop.signal.aborted) return
        startStreams(disconnected)
        ready = true
        stale = true
      }
      recordSessionConnection(backend, true)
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
  const backend = activeBackend.value
  const previous = backendProbe.value
  cancelRecovery?.()
  cancelRecovery = undefined
  rejectedClashBackend.value = undefined
  stopStreams()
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
