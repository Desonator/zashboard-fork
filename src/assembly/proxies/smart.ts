import { SmartWeightsUnsupportedError } from '@/api/clash'
import { driver } from '@/assembly/driver'
import { PROXY_TYPE } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend, activeUuid } from '@/store/setup'
import type { NodeRank } from '@/types'
import { ref, watch } from 'vue'
import { proxyMap } from './state'

export const smartWeightsMap = ref<Record<string, Record<string, NodeRank>>>({})
export const smartOrderMap = ref<Record<string, Record<string, number>>>({})
let smartWeightsRequestId = 0
let inFlight: { epoch: number; request: Promise<void> } | undefined
export const smartWeightGroupStatus = ref<
  Record<string, 'ready' | 'empty' | 'unsupported' | 'unavailable'>
>({})
export const smartWeightUpdatedAt = ref<Record<string, number>>({})
export const smartWeightsLastAttempt = ref(0)
export const smartWeightsStatus = ref<'idle' | 'ready' | 'empty' | 'unsupported' | 'unavailable'>(
  'idle',
)

export const clearSmartWeights = () => {
  smartWeightsRequestId++
  inFlight = undefined
  smartWeightsLastAttempt.value = 0
  smartWeightGroupStatus.value = {}
  smartWeightUpdatedAt.value = {}
  smartWeightsStatus.value = 'idle'
  smartWeightsMap.value = {}
  smartOrderMap.value = {}
}

export type SmartWeightHistoryEntry = {
  groupName: string
  nodeName: string
  time: number
  rank: string
  weight: number
}

const SMART_WEIGHT_HISTORY_PREFIX = 'cache/smart-weight-history:'
const SMART_WEIGHT_HISTORY_MAX_ENTRIES = 10_000
const SMART_WEIGHT_HISTORY_MAX_AGE = 90 * 24 * 60 * 60 * 1000

export const smartWeightHistory = ref<SmartWeightHistoryEntry[]>([])
let historyBackendId = ''
let lastWeightByNode = new Map<string, SmartWeightHistoryEntry>()

const historyNodeKey = (groupName: string, nodeName: string) => `${groupName}\u0000${nodeName}`

const isSmartWeightHistoryEntry = (entry: unknown): entry is SmartWeightHistoryEntry => {
  if (!entry || typeof entry !== 'object') return false

  const item = entry as Partial<SmartWeightHistoryEntry>

  return (
    typeof item.groupName === 'string' &&
    typeof item.nodeName === 'string' &&
    Number.isFinite(item.time) &&
    typeof item.rank === 'string' &&
    Number.isFinite(item.weight)
  )
}

const loadSmartWeightHistory = () => {
  const backendId = activeUuid.value || 'default'
  if (historyBackendId === backendId) return

  historyBackendId = backendId
  lastWeightByNode = new Map()

  try {
    const saved = localStorage.getItem(`${SMART_WEIGHT_HISTORY_PREFIX}${backendId}`)
    const parsed: unknown = saved ? JSON.parse(saved) : []
    const entries = Array.isArray(parsed) ? parsed.filter(isSmartWeightHistoryEntry) : []

    smartWeightHistory.value = entries
      .filter((entry) => Date.now() - entry.time <= SMART_WEIGHT_HISTORY_MAX_AGE)
      .slice(-SMART_WEIGHT_HISTORY_MAX_ENTRIES)

    for (const entry of smartWeightHistory.value) {
      lastWeightByNode.set(historyNodeKey(entry.groupName, entry.nodeName), entry)
    }
  } catch {
    smartWeightHistory.value = []
  }
}

watch(
  activeBackend,
  () => {
    clearSmartWeights()
    loadSmartWeightHistory()
  },
  { flush: 'sync' },
)

const recordSmartWeightHistory = (weights: Record<string, NodeRank[]>) => {
  loadSmartWeightHistory()

  let changed = false
  const time = Date.now()

  for (const [groupName, groupWeights] of Object.entries(weights)) {
    for (const weight of groupWeights ?? []) {
      const key = historyNodeKey(groupName, weight.Name)
      const previous = lastWeightByNode.get(key)

      if (previous && previous.weight === weight.Weight && previous.rank === weight.Rank) continue

      const entry: SmartWeightHistoryEntry = {
        groupName,
        nodeName: weight.Name,
        time,
        rank: weight.Rank,
        weight: weight.Weight,
      }

      smartWeightHistory.value.push(entry)
      lastWeightByNode.set(key, entry)
      changed = true
    }
  }

  if (!changed) return

  smartWeightHistory.value = smartWeightHistory.value
    .filter((entry) => time - entry.time <= SMART_WEIGHT_HISTORY_MAX_AGE)
    .slice(-SMART_WEIGHT_HISTORY_MAX_ENTRIES)

  // Bound the deduplication index as well as the stored history.
  lastWeightByNode = new Map(
    smartWeightHistory.value.map((entry) => [
      historyNodeKey(entry.groupName, entry.nodeName),
      entry,
    ]),
  )
  try {
    localStorage.setItem(
      `${SMART_WEIGHT_HISTORY_PREFIX}${historyBackendId}`,
      JSON.stringify(smartWeightHistory.value),
    )
  } catch {
    // Keep the in-memory history when storage is unavailable or full.
  }
}

export const getSmartWeightHistory = (groupName: string, nodeName: string) =>
  smartWeightHistory.value
    .filter((entry) => entry.groupName === groupName && entry.nodeName === nodeName)
    .slice(-10)

const restructWeights = (proxyName: string, weights: NodeRank[]) => {
  const smartWeights: Record<string, NodeRank> = {}
  const smartOrder: Record<string, number> = {}

  weights.forEach((weight, index) => {
    smartWeights[weight.Name] = weight
    smartOrder[weight.Name] = index
  })

  smartWeightsMap.value[proxyName] = smartWeights
  smartOrderMap.value[proxyName] = smartOrder
}

const validRank = (weight: NodeRank) =>
  !!weight &&
  typeof weight.Name === 'string' &&
  typeof weight.Rank === 'string' &&
  Number.isFinite(weight.Weight)

const refreshSmartWeights = async (requestId: number) => {
  const owns = captureBackendOperation()
  const groups = Object.values(proxyMap.value)
    .filter((proxy) => proxy.type?.toLowerCase() === PROXY_TYPE.Smart)
    .map((proxy) => proxy.name)
  if (!groups.length) return
  let weights: Record<string, NodeRank[]> | null = null
  let status: 'unsupported' | 'unavailable' = 'unavailable'
  try {
    weights = await driver().proxies.fetchSmartWeights()
  } catch (error) {
    status = error instanceof SmartWeightsUnsupportedError ? 'unsupported' : 'unavailable'
  }
  if (requestId !== smartWeightsRequestId || !owns()) return

  // A failed group must not continue showing old rankings as if current.
  smartWeightsMap.value = {}
  smartOrderMap.value = {}
  const groupStatus: typeof smartWeightGroupStatus.value = {}
  const updatedAt: typeof smartWeightUpdatedAt.value = {}
  const history: Record<string, NodeRank[]> = {}
  for (const group of groups) {
    if (proxyMap.value[group]?.type?.toLowerCase() !== PROXY_TYPE.Smart) continue
    const groupWeights = weights && Object.hasOwn(weights, group) ? weights[group] : undefined
    if (!Array.isArray(groupWeights) || !groupWeights.every(validRank)) {
      groupStatus[group] = status
      continue
    }
    groupStatus[group] = groupWeights.length ? 'ready' : 'empty'
    updatedAt[group] = Date.now()
    const members = new Set(proxyMap.value[group]?.all ?? [])
    const current = groupWeights.filter((weight) => members.has(weight.Name))
    if (current.length) restructWeights(group, current)
    history[group] = current
  }
  smartWeightGroupStatus.value = groupStatus
  smartWeightUpdatedAt.value = updatedAt
  const states = Object.values(groupStatus)
  smartWeightsStatus.value = states.includes('unavailable')
    ? 'unavailable'
    : states.includes('unsupported')
      ? 'unsupported'
      : states.includes('ready')
        ? 'ready'
        : 'empty'
  recordSmartWeightHistory(history)
}

// One in-flight request per current backend session with a minimum cadence for
// automatic calls. Explicit refresh callers can use force after a user action.
export const initSmartWeights = (force = false): Promise<void> => {
  if (!activeBackend.value) return Promise.resolve()
  const epoch = backendLinkEpoch
  if (inFlight?.epoch === epoch) return inFlight.request
  if (
    !force &&
    smartWeightsLastAttempt.value &&
    Date.now() - smartWeightsLastAttempt.value < 30_000
  ) {
    return Promise.resolve()
  }
  const requestId = ++smartWeightsRequestId
  smartWeightsLastAttempt.value = Date.now()
  const request = refreshSmartWeights(requestId).finally(() => {
    if (inFlight?.request === request) inFlight = undefined
  })
  inFlight = { epoch, request }
  return request
}
