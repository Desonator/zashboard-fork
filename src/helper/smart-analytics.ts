import type { Connection, Proxy } from '@/types'

type Observation = Pick<Connection, 'id' | 'chains' | 'upload' | 'download'>
const bytes = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0)

export const smartUsage = (
  group: string,
  members: readonly string[],
  active: readonly Observation[],
  closed: readonly Observation[],
) => {
  const usage = new Map(members.map((name) => [name, { active: 0, closed: 0, bytes: 0 }]))
  const seen = new Set<string>()
  let total = 0
  let unmatched = 0
  const add = (row: Observation, live: boolean) => {
    if (!row.id || seen.has(row.id) || !Array.isArray(row.chains)) return
    seen.add(row.id)
    const index = row.chains.indexOf(group)
    if (index < 0) return
    total++
    // Chains are leaf first. A nested group is itself the selected member.
    const member = index > 0 ? usage.get(row.chains[index - 1]) : undefined
    if (!member || row.chains.lastIndexOf(group) !== index) {
      unmatched++
      return
    }
    if (live) member.active++
    else member.closed++
    member.bytes += bytes(row.upload) + bytes(row.download)
  }
  for (const row of active) add(row, true)
  for (const row of closed) add(row, false)
  return { usage, total, unmatched }
}

// The last attempt and sampling eligibility are independent on Prizrak.
// Use only the exact group test URL. The global history can refer to another target.
const validSamples = (record?: NonNullable<Proxy['extra']>[string]) =>
  Array.isArray(record?.history)
    ? record.history.slice(-60).filter((entry) => Number.isFinite(entry?.delay) && entry.delay >= 0)
    : []

export const smartProbes = (node: Pick<Proxy, 'extra'> | undefined, url: string) => {
  const record = node?.extra?.[url]
  const samples = validSamples(record)
  const passed = samples
    .map((s) => s.delay)
    .filter((delay) => delay > 0)
    .sort((a, b) => a - b)
  const quantile = (p: number) => passed[Math.ceil(passed.length * p) - 1] as number | undefined
  return {
    samples,
    alive: typeof record?.alive === 'boolean' ? record.alive : undefined,
    last: samples.at(-1)?.delay,
    success: samples.length ? Math.round((100 * passed.length) / samples.length) : undefined,
    median: quantile(0.5),
    p95: quantile(0.95),
  }
}

const windowStats = (delays: number[]) => {
  const passed = delays.filter((delay) => delay > 0).sort((a, b) => a - b)
  return {
    success: delays.length ? Math.round((100 * passed.length) / delays.length) : undefined,
    median: passed.length ? passed[Math.ceil(passed.length / 2) - 1] : undefined,
  }
}

// Pair attempts by position within each member's URL history, not by wall time.
export const smartGroupTrend = (
  names: readonly string[],
  proxies: Record<string, Pick<Proxy, 'extra'>>,
  url: string,
) => {
  const members = new Set(names.filter((name) => typeof name === 'string' && name))
  const recent: number[] = []
  const before: number[] = []
  const after: number[] = []
  let covered = 0
  for (const name of members) {
    const samples = validSamples(proxies[name]?.extra?.[url])
    if (samples.length) covered++
    for (const sample of samples.slice(-5)) recent.push(sample.delay)
    if (samples.length < 10) continue
    for (const sample of samples.slice(-10, -5)) before.push(sample.delay)
    for (const sample of samples.slice(-5)) after.push(sample.delay)
  }
  return {
    members: members.size,
    covered,
    attempts: recent.length,
    recent: windowStats(recent),
    paired: after.length / 5,
    before: windowStats(before),
    after: windowStats(after),
  }
}
