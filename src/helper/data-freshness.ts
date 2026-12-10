const MINUTE = 60_000
export const MEASUREMENT_STALE_MINUTES = 5
export const PROVIDER_STALE_HOURS = 48

export const parseFreshnessTime = (raw: unknown, now = Date.now()): number | undefined => {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(raw)) return
  const time = Date.parse(raw)
  if (Number.isFinite(time) && time > 0 && time <= now + 5 * MINUTE) return time
}

export const describeLatencyEvidence = (
  history: ReadonlyArray<{ time?: string; delay?: number }> | undefined,
  now = Date.now(),
) => {
  const sample = history?.at(-1)
  const timestamp = parseFreshnessTime(sample?.time, now)
  const delay = sample?.delay
  const outcome = !sample
    ? 'missing'
    : delay === 0
      ? 'failed'
      : typeof delay === 'number' && Number.isFinite(delay) && delay > 0
        ? 'success'
        : 'unknown'
  return {
    outcome,
    timestamp,
    stale: timestamp !== undefined && now - timestamp >= MEASUREMENT_STALE_MINUTES * MINUTE,
  }
}

export const describeProviderEvidence = (updatedAt: unknown, now = Date.now()) => {
  const timestamp = parseFreshnessTime(updatedAt, now)
  return {
    timestamp,
    stale: timestamp !== undefined && now - timestamp >= PROVIDER_STALE_HOURS * 60 * MINUTE,
  }
}
