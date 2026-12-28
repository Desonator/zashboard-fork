type Sample = { id: string; network: string; download: number; upload: number }
type IdleState = { download: number; upload: number; since: number; requested: boolean }

// Time since opening is not proof of inactivity. Only consecutive observations
// with unchanged counters count; gaps, resets and reconnects restart the timer.
export const createIdleUdpTracker = (maxGapMs = 5000) => {
  let states = new Map<string, IdleState>()
  let previousTime: number | undefined
  return (samples: Sample[], now: number, idleMs: number): string[] => {
    if (!(idleMs > 0 && Number.isFinite(idleMs))) {
      states.clear()
      previousTime = undefined
      return []
    }
    if (previousTime === undefined || now < previousTime || now - previousTime > maxGapMs) {
      states.clear()
    }
    previousTime = now
    const next = new Map<string, IdleState>()
    const idle: string[] = []
    for (const sample of samples) {
      if (!['udp', 'quic'].includes(sample.network.toLowerCase())) continue
      if (!Number.isFinite(sample.download) || !Number.isFinite(sample.upload)) continue
      const before = states.get(sample.id)
      const state =
        before?.download === sample.download && before.upload === sample.upload
          ? before
          : { download: sample.download, upload: sample.upload, since: now, requested: false }
      if (!state.requested && now - state.since >= idleMs) {
        state.requested = true
        idle.push(sample.id)
      }
      next.set(sample.id, state)
    }
    states = next
    return idle
  }
}

export const bytesPerSecond = (current: number, previous: number, elapsedMs: number) => {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || elapsedMs <= 0) return 0
  return Math.max(0, ((current - previous) * 1000) / elapsedMs)
}
