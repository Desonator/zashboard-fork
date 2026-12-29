import type { ProxyHealth } from './proxy-health'

const lifetime = (delay: number) => (delay > 0 ? 60000 : 5000)

// Keep extension fields in the identity too. A different destination or
// sampling profile can change eligibility even when the main URL is unchanged.
export const pingProfileKey = (profile: unknown) => {
  if (profile == null) return ''
  if (typeof profile !== 'object' || Array.isArray(profile)) return 'invalid'
  return JSON.stringify(Object.entries(profile).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

type ProbeContract = { url: string; timeout: number; expected?: string; profile: string }
type ExtendedSample = NonNullable<ProxyHealth['lastAttempt']> & {
  timeout?: number
  expectedStatus?: string | number
  httpMethod?: string
  pingConfig?: unknown
}

// Standard time/delay records cannot attest to the request parameters.
// Only use additional evidence attached to the actual sample by a backend.
export const compatibleCoreSample = (
  probe: ProbeContract,
  health: ProxyHealth,
  now = Date.now(),
) => {
  const sample: ExtendedSample | undefined = health.lastAttempt
  if (
    !sample ||
    health.url !== probe.url ||
    sample.timeout !== probe.timeout ||
    sample.httpMethod !== 'HEAD' ||
    sample.expectedStatus == null ||
    String(sample.expectedStatus).trim() !== probe.expected ||
    !Object.hasOwn(sample, 'pingConfig') ||
    probe.profile === 'invalid' ||
    pingProfileKey(sample.pingConfig) !== probe.profile ||
    !Number.isFinite(sample.delay) ||
    sample.delay < 0
  )
    return
  const age = now - Date.parse(sample.time)
  if (age >= 0 && age < lifetime(sample.delay)) return health.state
}

// A core sample alone doesn't identify the timeout or expected HTTP status.
// Reuse it only while it still matches an observed, fully specified probe.
export const createProbeCache = (capacity = 2048) => {
  const entries = new Map<string, { time: string; delay: number; measured: number }>()
  return {
    size: () => entries.size,
    clear: () => entries.clear(),
    forget: (key: string) => entries.delete(key),
    remember(key: string, health: ProxyHealth, measured: number) {
      entries.delete(key)
      const sample = health.lastAttempt
      if (!sample?.time || !Number.isFinite(sample.delay) || sample.delay < 0) return
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!)
      entries.set(key, { time: sample.time, delay: sample.delay, measured })
    },
    read(key: string, health: ProxyHealth, now = Date.now()) {
      const entry = entries.get(key)
      if (!entry) return
      const age = now - entry.measured
      if (
        age < 0 ||
        age >= lifetime(entry.delay) ||
        health.lastAttempt?.time !== entry.time ||
        health.lastAttempt.delay !== entry.delay
      ) {
        entries.delete(key)
        return
      }
      return health.state
    },
  }
}
