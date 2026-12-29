import assert from 'node:assert/strict'
import {
  countSmartGroups,
  hasRuleCounters,
  providerSupport,
  readRuntimeConfig,
} from '../src/helper/clash-runtime.ts'

const config = Object.freeze({
  mode: 'rule',
  ipv6: false,
  tun: { enable: true, stack: 'mixed' },
  dns: { 'enhanced-mode': 'fake-ip' },
  'log-level': 'info',
  secret: 'hidden',
  extension: { enabled: true },
})
assert.deepEqual(readRuntimeConfig(config), {
  mode: 'rule',
  ipv6: false,
  tun: true,
  stack: 'mixed',
  dns: undefined,
  dnsMode: 'fake-ip',
  logLevel: 'info',
})
assert.equal(config.extension.enabled, true)
for (const value of [null, undefined, {}, { ipv6: 'false', tun: null, dns: 5, mode: [] }]) {
  assert.ok(Object.values(readRuntimeConfig(value)).every((item) => item === undefined))
}
assert.equal(readRuntimeConfig({ tun: { enable: false, stack: 'system' } }).stack, undefined)
assert.equal(
  readRuntimeConfig({ dns: { enable: false, 'enhanced-mode': 'fake-ip' } }).dnsMode,
  undefined,
)
assert.equal(providerSupport({ data: { providers: {} } }), true)
assert.equal(providerSupport(undefined), false)
for (const data of [null, {}, { providers: [] }, { providers: null }])
  assert.equal(providerSupport({ data }), undefined)
assert.equal(
  countSmartGroups({
    a: { type: 'Smart', all: [] },
    b: { type: 'smart' },
    c: null,
    d: { type: 1 },
  }),
  2,
)
assert.equal(countSmartGroups({ a: { type: 'Selector' } }), 0)
for (const extra of [
  null,
  {},
  { custom: true },
  { hitCount: '0' },
  { hitCount: -1 },
  { missCount: NaN },
]) {
  assert.equal(hasRuleCounters({ extra }), false)
}
assert.equal(hasRuleCounters({ extra: { hitCount: 0 } }), true)
assert.equal(hasRuleCounters({ extra: { missCount: 5 } }), true)
console.log('Clash runtime: partial config, Smart, optional providers and rule counters passed')
