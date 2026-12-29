import type { ProxyHealth } from './proxy-health'

// A core sample alone doesn't identify the timeout or expected HTTP status.
// Reuse it only while it still matches an observed, fully specified probe.
export const createProbeCache = (capacity = 2048) => {
  const entries = new Map<string, { time: string; delay: number; measured: number }>()
  return {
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
        age >= (entry.delay > 0 ? 60000 : 5000) ||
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
