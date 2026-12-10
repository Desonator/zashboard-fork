import assert from 'node:assert/strict'
import {
  describeLatencyEvidence,
  describeProviderEvidence,
  parseFreshnessTime,
} from '../src/helper/data-freshness.ts'

const now = Date.parse('2026-01-02T00:00:00Z')
const sample = (age, delay) => ({ time: new Date(now - age).toISOString(), delay })

assert.deepEqual(describeLatencyEvidence([], now), {
  outcome: 'missing',
  timestamp: undefined,
  stale: false,
})
assert.equal(describeLatencyEvidence([sample(0, 0)], now).outcome, 'failed')
assert.equal(describeLatencyEvidence([sample(0, -1)], now).outcome, 'unknown')
assert.equal(describeLatencyEvidence([sample(0, 50)], now).stale, false)
assert.equal(describeLatencyEvidence([sample(300000, 50)], now).stale, true)
assert.deepEqual(describeLatencyEvidence([{ delay: 50 }], now), {
  outcome: 'success',
  timestamp: undefined,
  stale: false,
})
assert.equal(describeProviderEvidence('0001-01-01T00:00:00Z', now).timestamp, undefined)
assert.equal(describeProviderEvidence(new Date(now - 48 * 3600000).toISOString(), now).stale, true)
assert.equal(describeProviderEvidence('', now).stale, false)
assert.equal(parseFreshnessTime('2027-01-01T00:00:00Z', now), undefined)
console.log('Freshness evidence: missing, failed, stale, and invalid timestamps')
