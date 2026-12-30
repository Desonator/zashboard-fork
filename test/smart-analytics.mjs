import assert from 'node:assert/strict'
import { smartGroupTrend, smartProbes, smartUsage } from '../src/helper/smart-analytics.ts'

const row = (id, ...chains) => ({ id, chains, download: 30, upload: 10 })
const active = [
  row('a', 'leaf', 'nested', 'smart', 'outer'),
  row('b', 'leaf', 'smart'),
  row('c', 'other'),
  row('d', 'smart'),
  row('e', 'leaf', 'smart', 'smart'),
  row('f', 'removed', 'smart'),
  { id: 'empty', chains: null },
]
const closed = [
  row('a', 'leaf', 'smart'),
  row('g', 'nested', 'smart'),
  { ...row('h', 'leaf', 'smart'), upload: -5, download: NaN },
]
const { usage, total, unmatched } = smartUsage('smart', ['leaf', 'nested', 'idle'], active, closed)
assert.equal(total, 7)
assert.equal(unmatched, 3)
assert.deepEqual(usage.get('nested'), { active: 1, closed: 1, bytes: 80 })
assert.deepEqual(usage.get('leaf'), { active: 1, closed: 1, bytes: 40 })
assert.deepEqual(usage.get('idle'), { active: 0, closed: 0, bytes: 0 })
assert.equal(smartUsage('smart', [], active, closed).unmatched, total)
assert.equal(smartUsage('smart', ['leaf'], [], []).total, 0)
const node = {
  alive: true,
  history: [{ delay: 999 }],
  extra: {
    target: {
      alive: true,
      history: [{ delay: 35 }, { delay: 25 }, null, { delay: NaN }, { delay: 500 }, { delay: 0 }],
    },
  },
}
const stats = smartProbes(node, 'target')
assert.equal(stats.last, 0)
assert.equal(stats.alive, true)
assert.equal(stats.success, 75)
assert.equal(stats.median, 35)
assert.equal(stats.p95, 500)
assert.equal(smartProbes(node, 'other').success, undefined)
assert.equal(smartProbes(undefined, 'target').last, undefined)
assert.equal(smartProbes({ extra: { target: { history: null } } }, 'target').alive, undefined)
const failed = smartProbes(
  { extra: { target: { history: Array(100).fill({ delay: 0 }) } } },
  'target',
)
assert.equal(failed.samples.length, 60)
assert.equal(failed.success, 0)
assert.equal(failed.p95, undefined)
console.log(
  'Smart: nested membership, ambiguity, deduplication, exact URL, bounded samples and percentiles passed',
)

const probes = (...values) => ({
  extra: { target: { history: values.map((delay) => ({ delay })) } },
})
const trend = smartGroupTrend(
  ['slow', 'slow', 'new', 'down', 'missing'],
  {
    slow: probes(999, 10, 20, 30, 40, 50, 100, 200, 300, 0, 0),
    new: probes(1, 1, 1, 1, 1, 1, 1, 1, 1),
    down: probes(...Array(10).fill(0)),
  },
  'target',
)
assert.equal(trend.members, 4)
assert.equal(trend.covered, 3)
assert.equal(trend.attempts, 15)
assert.deepEqual(trend.recent, { success: 53, median: 1 })
assert.equal(trend.paired, 2)
assert.deepEqual(trend.before, { success: 50, median: 30 })
assert.deepEqual(trend.after, { success: 30, median: 200 })
assert.equal(
  smartGroupTrend(['n'], { n: probes(...Array(10).fill(0)) }, 'target').after.median,
  undefined,
)
assert.equal(
  smartGroupTrend(['n'], { n: probes(...Array(10).fill(0)) }, 'other').after.success,
  undefined,
)
assert.equal(smartGroupTrend([], {}, 'target').paired, 0)
console.log(
  'Smart trends: paired windows, duplicates, partial coverage, failures and URL isolation',
)
