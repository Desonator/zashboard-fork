import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import type { Backend } from '@/types'
import { shallowRef, watch } from 'vue'

export type CoreResponseState = 'unknown' | 'reachable' | 'unreachable' | 'unauthorized'
export type ProviderFeature = 'proxyProviders' | 'ruleProviders'
export type DiagnosticState = 'idle' | 'ready' | 'empty' | 'unsupported' | 'unavailable'
export type DiagnosticEntry = {
  state: DiagnosticState
  checkedAt: number | null
  usingCache?: boolean
}
type SessionEvent = { state: 'interrupted' | 'restored'; at: number }

const newDiagnostics = () => ({
  coreResponse: 'unknown' as CoreResponseState,
  lastAnsweredAt: null as number | null,
  coreVersion: '',
  sessionEvents: [] as SessionEvent[],
  providers: {
    proxyProviders: { state: 'idle', checkedAt: null },
    ruleProviders: { state: 'idle', checkedAt: null },
  } as Record<ProviderFeature, DiagnosticEntry>,
})

export const backendDiagnostics = shallowRef(newDiagnostics())
let lastSessionState: 'online' | 'interrupted' | undefined
const providerRequestId = { proxyProviders: 0, ruleProviders: 0 }

watch(
  activeBackend,
  () => {
    backendDiagnostics.value = newDiagnostics()
    lastSessionState = undefined
  },
  { flush: 'sync' },
)

export const recordCoreResponse = (
  backend: Backend,
  state: CoreResponseState,
  version?: string,
) => {
  if (activeBackend.value !== backend) return
  const old = backendDiagnostics.value
  backendDiagnostics.value = {
    ...old,
    coreResponse: state,
    ...(state === 'reachable'
      ? { lastAnsweredAt: Date.now(), coreVersion: version || old.coreVersion }
      : {}),
  }
}

export const recordSessionConnection = (backend: Backend, online: boolean) => {
  if (activeBackend.value !== backend) return
  const next = online ? 'online' : 'interrupted'
  if (lastSessionState === next) return
  const old = backendDiagnostics.value
  if (lastSessionState) {
    const event: SessionEvent = { state: online ? 'restored' : 'interrupted', at: Date.now() }
    backendDiagnostics.value = {
      ...old,
      sessionEvents: [event, ...old.sessionEvents].slice(0, 5),
    }
  }
  lastSessionState = next
}

export const observeProviderRequest = (feature: ProviderFeature, backend: Backend | undefined) => {
  const request = ++providerRequestId[feature]
  const epoch = backendLinkEpoch
  return (state: DiagnosticState, usingCache = false) => {
    if (
      !backend ||
      activeBackend.value !== backend ||
      epoch !== backendLinkEpoch ||
      request !== providerRequestId[feature]
    )
      return false
    const old = backendDiagnostics.value
    backendDiagnostics.value = {
      ...old,
      providers: { ...old.providers, [feature]: { state, checkedAt: Date.now(), usingCache } },
    }
    return true
  }
}
