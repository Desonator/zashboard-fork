type ProbeHistory = { time: string; delay: number }[]
type HealthRecord = { history?: ProbeHistory; alive?: boolean }

export type ProxyHealthSource = HealthRecord & {
  extra?: Record<string, HealthRecord>
}

export type ProxyHealth = {
  sourceNode?: string
  url?: string
  history: ProbeHistory
  lastAttempt?: ProbeHistory[number]
  lastSuccess?: ProbeHistory[number]
  alive?: boolean
  latency: number
  state: 'unknown' | 'failed' | 'passed'
}

// Core histories are keyed by the exact test URL. Generic history is not
// evidence for a specific URL: the node may have been checked elsewhere.
export const readProxyHealth = (node?: ProxyHealthSource, url?: string): ProxyHealth => {
  const record = url ? node?.extra?.[url] : node
  const raw = Array.isArray(record?.history) ? record.history : []
  const valid = (row: ProbeHistory[number]) => Number.isFinite(row?.delay) && row.delay >= 0
  const history = raw.every(valid) ? raw : raw.filter(valid)
  const latest = raw.at(-1)
  const lastAttempt = latest && valid(latest) ? latest : undefined
  let lastSuccess: ProbeHistory[number] | undefined
  for (let i = history.length - 1; i >= 0; i--) {
    if (Number.isFinite(history[i].delay) && history[i].delay > 0) {
      lastSuccess = history[i]
      break
    }
  }
  const passed = Number.isFinite(lastAttempt?.delay) && lastAttempt!.delay > 0
  return {
    url,
    history,
    lastAttempt,
    lastSuccess,
    // Generic alive without any measurements is often only the core's
    // initial optimistic default. URL-specific health is authoritative.
    alive:
      record && (url || lastAttempt)
        ? typeof record.alive === 'boolean'
          ? record.alive
          : lastAttempt
            ? passed
            : undefined
        : undefined,
    latency: passed ? lastAttempt!.delay : 0,
    state: !lastAttempt ? 'unknown' : passed ? 'passed' : 'failed',
  }
}

// Display only. Never use a different destination to confirm an active test.
export const latestNodeHealth = (node: ProxyHealthSource, ipv6Url: string) => {
  let latest = readProxyHealth(node)
  for (const url of Object.keys(node.extra ?? {})) {
    if (!url || url === ipv6Url) continue
    const candidate = readProxyHealth(node, url)
    if (!candidate.lastAttempt) continue
    if (
      !latest.lastAttempt ||
      Date.parse(candidate.lastAttempt.time) > Date.parse(latest.lastAttempt.time)
    )
      latest = candidate
  }
  return latest
}

// Computed on demand for the open tooltip. The age of a measurement says
// nothing about eligibility, particularly with randomized ping-config slots.
export const summarizeProbeHistory = (health: ProxyHealth, now = Date.now()) => {
  const rows = health.history
    .slice(-12)
    .filter((row) => Number.isFinite(row?.delay) && row.delay >= 0)
  const passed = rows.filter((row) => row.delay > 0).length
  const age = now - Date.parse(health.lastAttempt?.time ?? '')
  return {
    rows,
    passed,
    percent: rows.length ? Math.round((100 * passed) / rows.length) : undefined,
    ageSeconds: age >= 0 ? Math.floor(age / 1000) : undefined,
  }
}

export const normalizeExpectedStatus = (expected?: string | number) => {
  const value =
    typeof expected === 'number' || typeof expected === 'string' ? String(expected).trim() : ''
  return value || undefined
}

// A positive HTTP delay response is not proof of health. An expected-status
// rejection can still return HTTP 200 and a positive delay, while ping-config
// can keep alive=true after a failed last sample. Use a new core history entry;
// an unchanged history may be a suppressed check, not a successful probe.
export const classifyNewProbe = (before: ProxyHealth, after: ProxyHealth): ProxyHealth['state'] => {
  const current = after.lastAttempt
  if (!current) return 'unknown'
  const previous = before.lastAttempt
  if (previous && previous.time === current.time && previous.delay === current.delay) {
    return 'unknown'
  }
  return after.state
}
