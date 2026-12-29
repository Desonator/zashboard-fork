import assert from 'node:assert/strict'
import { bytesPerSecond, createIdleUdpTracker } from '../src/helper/connection-samples.ts'
import { createLogBuffer, MAX_LOG_ROWS } from '../src/helper/log-buffer.ts'
import { walkProxyChain } from '../src/helper/proxy-chain.ts'

const pending = createLogBuffer()
const previous = Object.freeze([2, 1])
pending.push(3)
pending.push(4)
assert.deepEqual(pending.flush(previous, 3), [4, 3, 2])
assert.equal(pending.size, 0)
assert.equal(MAX_LOG_ROWS, 9999)
for (const length of [9998, 9999, 10000, 50000]) {
  for (let i = 1; i <= length; i++) pending.push(i)
  assert.equal(pending.size, Math.min(length, MAX_LOG_ROWS))
  const expected = Array.from({ length: Math.min(length, MAX_LOG_ROWS) }, (_, i) => length - i)
  assert.deepEqual(pending.flush([], 50000), expected)
  assert.equal(pending.size, 0)
}
for (const limit of [0, -1, NaN]) {
  pending.push(3)
  assert.deepEqual(pending.flush(previous, limit), [])
  assert.equal(pending.size, 0)
}
pending.push(5)
assert.deepEqual(pending.flush(previous, 1), [5])
console.log('Log buffer: bounded bursts, wraparound, order, retention changes and reuse')

assert.deepEqual(walkProxyChain('A', { A: { now: 'B' }, B: { now: 'A' } }), ['A', 'B'])
assert.deepEqual(walkProxyChain('A', { A: { now: 'A' } }), ['A'])
assert.deepEqual(walkProxyChain('A', { A: { now: 'missing' } }), ['A'])
assert.deepEqual(walkProxyChain('A', { A: { now: 'B' }, B: { now: 'node' }, node: {} }), [
  'A',
  'B',
  'node',
])
assert.deepEqual(
  walkProxyChain('A', { A: { now: 'B' }, B: { now: 'node' }, node: {} }, (name) => name !== 'node'),
  ['A', 'B'],
)
assert.deepEqual(walkProxyChain('__proto__', {}), [])
assert.equal(bytesPerSecond(1500, 1000, 500), 1000)
assert.equal(bytesPerSecond(1500, 1000, 2000), 250)
assert.equal(bytesPerSecond(100, 1000, 1000), 0)
assert.equal(bytesPerSecond(100, 0, 0), 0)
const track = createIdleUdpTracker()
const sample = (id, download = 10, network = 'udp') => ({ id, network, download, upload: 1 })
assert.deepEqual(track([sample('busy'), sample('idle'), sample('tcp', 10, 'tcp')], 0, 3000), [])
assert.deepEqual(
  track([sample('busy', 20), sample('idle'), sample('tcp', 10, 'tcp')], 1000, 3000),
  [],
)
assert.deepEqual(
  track([sample('busy', 30), sample('idle'), sample('tcp', 10, 'tcp')], 2000, 3000),
  [],
)
assert.deepEqual(
  track([sample('busy', 40), sample('idle'), sample('tcp', 10, 'tcp')], 3000, 3000),
  ['idle'],
)
assert.deepEqual(track([sample('busy', 50), sample('idle')], 4000, 3000), [])
assert.deepEqual(track([sample('idle')], 10000, 3000), [])
assert.deepEqual(track([sample('idle')], 11000, 0), [])
assert.deepEqual(track([sample('idle')], 12000, 3000), [])
assert.deepEqual(track([sample('idle')], 15000, 3000), ['idle'])
assert.deepEqual(track([], 16000, 3000), [])
assert.deepEqual(track([sample('idle', 10, 'quic')], 17000, 3000), [])
assert.deepEqual(track([sample('idle', 10, 'quic')], 20000, 3000), ['idle'])
console.log(
  'Runtime samples: cycles, missing groups, variable intervals, counter resets, continuous UDP inactivity and reconnect gaps',
)
