import assert from 'node:assert/strict'
import { smartProbes, smartUsage } from '../src/helper/smart-analytics.ts'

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
