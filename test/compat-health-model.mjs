import assert from 'node:assert/strict'
import { createProbeCache } from '../src/helper/probe-cache.ts'
import {
  classifyNewProbe,
  normalizeExpectedStatus,
  readProxyHealth,
} from '../src/helper/proxy-health.ts'

const good = 'http://127.0.0.1/ping'
const other = 'http://127.0.0.1/other'
const success = { time: '2026-12-28T10:00:00Z', delay: 47 }
const failure = { time: '2026-12-28T10:01:00Z', delay: 0 }
{
  const cache = createProbeCache(2)
  const ok = readProxyHealth({ history: [success] })
  const failed = readProxyHealth({ history: [failure] })
  assert.equal(cache.read('node', ok, 0), undefined)
  cache.remember('node', ok, 0)
  assert.equal(cache.read('node', ok, 59999), 'passed')
  assert.equal(cache.read('node', ok, 60000), undefined)
  cache.remember('node', failed, 0)
  assert.equal(cache.read('node', failed, 4999), 'failed')
  assert.equal(cache.read('node', failed, 5000), undefined)
  cache.remember('node', ok, 0)
  assert.equal(cache.read('node', failed, 1), undefined)
  assert.equal(cache.read('node', ok, 2), undefined)
  for (const key of ['a', 'b', 'c']) cache.remember(key, ok, 1)
  assert.equal(cache.read('a', ok, 2), undefined)
  cache.clear()
  assert.equal(cache.read('c', ok, 2), undefined)
}
const node = {
  alive: true,
  history: [success],
  extra: { [good]: { alive: true, history: [success, failure] } },
}
const sampled = readProxyHealth(node, good)
assert.equal(sampled.alive, true, 'sampling=2 still eligible despite last failure')
assert.equal(sampled.state, 'failed')
assert.equal(sampled.latency, 0)
assert.equal(sampled.lastSuccess.delay, 47)
assert.equal(readProxyHealth(node, other).alive, undefined)
assert.equal(readProxyHealth(node, other).state, 'unknown')
assert.equal(readProxyHealth(node, other).latency, 0)
assert.equal(readProxyHealth({ alive: true, history: [] }).alive, undefined)
assert.equal(
  readProxyHealth({ extra: { [good]: { alive: false, history: [failure] } } }, good).alive,
  false,
)
assert.equal(
  classifyNewProbe(
    readProxyHealth({ extra: { [good]: { alive: true, history: [success] } } }, good),
    sampled,
  ),
  'failed',
)
assert.equal(classifyNewProbe(sampled, sampled), 'unknown', 'unchanged history cannot prove test')
assert.equal(classifyNewProbe(readProxyHealth(node, other), sampled), 'failed')
assert.equal(normalizeExpectedStatus(204), '204')
assert.equal(normalizeExpectedStatus(' 200-299 '), '200-299')
assert.equal(normalizeExpectedStatus(' '), undefined)
assert.equal(normalizeExpectedStatus('*'), '*')
console.log(
  'URL-scoped health, eligibility vs last attempt, fresh verdict and expected-status contracts passed',
)
