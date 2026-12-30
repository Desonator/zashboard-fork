import assert from 'node:assert/strict'
import {
  compatibleCoreSample,
  createProbeCache,
  pingProfileKey,
} from '../src/helper/probe-cache.ts'
import {
  classifyNewProbe,
  latestNodeHealth,
  normalizeExpectedStatus,
  readProxyHealth,
  summarizeProbeHistory,
} from '../src/helper/proxy-health.ts'

const good = 'http://127.0.0.1/ping'
const other = 'http://127.0.0.1/other'
for (const history of [[null], {}, [false], [{ delay: -1 }]]) {
  assert.equal(readProxyHealth({ history }).state, 'unknown')
}
assert.equal(readProxyHealth({ history: [null, { delay: 42, time: 'ok' }] }).latency, 42)
const success = { time: '2026-12-28T10:00:00Z', delay: 47 }
const failure = { time: '2026-12-28T10:01:00Z', delay: 0 }
{
  const pingConfig = { httpMethod: 'GET', destination: other, timeout: 4000, sampling: 1 }
  const spec = { url: good, expected: '204', timeout: 5000, profile: pingProfileKey(pingConfig) }
  const sample = { ...success, expectedStatus: 204, timeout: 5000, httpMethod: 'HEAD', pingConfig }
  const result = (row, age = 1, url = good) =>
    compatibleCoreSample(
      spec,
      readProxyHealth({ extra: { [url]: { history: [row] } } }, url),
      Date.parse(success.time) + age,
    )
  assert.equal(result(sample), 'passed')
  assert.equal(result(success), undefined)
  assert.equal(result(sample, 60000), undefined)
  assert.equal(result(sample, -1), undefined)
  assert.equal(result(sample, 1, other), undefined)
  assert.equal(result({ ...sample, delay: 0 }, 4999), 'failed')
  assert.equal(result({ ...sample, delay: 0 }, 5000), undefined)
  for (const change of [
    { expectedStatus: 200 },
    { timeout: 4000 },
    { httpMethod: 'GET' },
    { pingConfig: null },
    ...[{ httpMethod: 'HEAD' }, { destination: good }, { timeout: 8000 }, { sampling: 2 }].map(
      (delta) => ({ pingConfig: { ...pingConfig, ...delta } }),
    ),
  ]) {
    assert.equal(result({ ...sample, ...change }), undefined)
  }
}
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
const summary = summarizeProbeHistory(sampled, Date.parse(failure.time) + 111400)
assert.equal(summary.ageSeconds, 111)
assert.equal(summary.percent, 50)
assert.equal(summary.passed, 1)
assert.equal(summarizeProbeHistory(sampled, 0).ageSeconds, undefined)
assert.equal(summarizeProbeHistory(readProxyHealth()).percent, undefined)
const oldSuccess = readProxyHealth({ history: [failure, ...Array(12).fill(success)] })
assert.equal(summarizeProbeHistory(oldSuccess).percent, 100)
assert.equal(oldSuccess.state, 'passed')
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

const serverSample = {
  history: [{ time: '2026-01-01T01:00:00Z', delay: 65 }],
  extra: {
    [good]: { history: [{ time: '2026-01-01T01:01:00Z', delay: 0 }] },
    [other]: { history: [{ time: '2026-01-01T01:02:00Z', delay: 72 }] },
  },
}
assert.equal(latestNodeHealth(serverSample, other).state, 'failed')
assert.equal(latestNodeHealth(serverSample, 'ipv6').latency, 72)
assert.equal(latestNodeHealth({ history: serverSample.history }, other).latency, 65)
assert.equal(readProxyHealth(serverSample, 'unmeasured').state, 'unknown')
