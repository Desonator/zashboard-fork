import assert from 'node:assert/strict'
import {
  connectionRouteCriterion,
  createPrivateConnectionRouteReport,
  explainClashConnectionRoute,
  matchesConnectionRouteCriterion,
} from '../src/helper/clash-connection-route.ts'

const raw = {
  metadata: {
    host: 'video.example',
    sniffHost: 'edge.example',
    destinationIP: '198.18.25.41',
    destinationPort: '443',
    remoteDestination: '2001:db8::2',
    dnsMode: 'fake-ip',
  },
  chains: ['Node A', 'Auto', 'Streaming'],
  rule: 'RuleSet',
  rulePayload: 'streaming',
}
assert.deepEqual(explainClashConnectionRoute(raw), {
  domain: 'video.example',
  sniffedDomain: 'edge.example',
  destination: '198.18.25.41:443',
  remoteDestination: '2001:db8::2',
  dnsMode: 'fake-ip',
  rule: 'RuleSet',
  rulePayload: 'streaming',
  path: ['Streaming', 'Auto', 'Node A'],
})
assert.deepEqual(raw.chains, ['Node A', 'Auto', 'Streaming'])
assert.deepEqual(explainClashConnectionRoute({ chains: ['DIRECT'] }).path, ['DIRECT'])
assert.deepEqual(explainClashConnectionRoute({ chains: ['REJECT'] }).path, ['REJECT'])
assert.deepEqual(explainClashConnectionRoute({ chains: ['Node', 'A', 'A'] }).path, [
  'A',
  'A',
  'Node',
])
assert.equal(
  explainClashConnectionRoute({
    metadata: {
      host: 'video.example',
      sniffHost: ' VIDEO.EXAMPLE ',
      destinationIP: '2001:db8::9',
      destinationPort: '443',
    },
  }).destination,
  '[2001:db8::9]:443',
)
assert.equal(
  explainClashConnectionRoute({ metadata: { host: 'video.example', sniffHost: ' VIDEO.EXAMPLE ' } })
    .sniffedDomain,
  '',
)
assert.deepEqual(
  explainClashConnectionRoute({ metadata: { dnsMode: 'fake-ip' }, rule: 'Match' }).path,
  [],
)
assert.deepEqual(explainClashConnectionRoute({ rule: '-', chains: null }), {
  domain: '',
  sniffedDomain: '',
  destination: '',
  remoteDestination: '',
  dnsMode: '',
  rule: '',
  rulePayload: '',
  path: [],
})
console.log('Route model: exact API evidence, IPv6, reported order and unknown fields')

const route = explainClashConnectionRoute(raw)
const byDomain = connectionRouteCriterion(route, 'domain')
const byRule = connectionRouteCriterion(route, 'rule')
const byOutbound = connectionRouteCriterion(route, 'outbound')
assert.deepEqual(byOutbound, { kind: 'outbound', value: 'Node A' })
assert.equal(
  matchesConnectionRouteCriterion({ metadata: { host: 'VIDEO.EXAMPLE.' } }, byDomain),
  true,
)
assert.equal(
  matchesConnectionRouteCriterion({ metadata: { host: 'prefix.video.example' } }, byDomain),
  false,
)
assert.equal(
  matchesConnectionRouteCriterion({ metadata: { host: 'videoxexample' } }, byDomain),
  false,
)
assert.equal(
  matchesConnectionRouteCriterion({ ...raw, rulePayload: 'streaming-extra' }, byRule),
  false,
)
assert.equal(matchesConnectionRouteCriterion({ ...raw, rule: 'Domain' }, byRule), false)
assert.equal(
  matchesConnectionRouteCriterion({ ...raw, chains: ['Other node', 'Node A'] }, byOutbound),
  false,
)
assert.equal(
  connectionRouteCriterion(explainClashConnectionRoute({ chains: [] }), 'outbound'),
  null,
)
assert.equal(
  connectionRouteCriterion(
    explainClashConnectionRoute({ metadata: { sniffHost: 'video.example' } }),
    'domain',
  ),
  null,
)
const report = createPrivateConnectionRouteReport({
  ...route,
  domain: 'video.example',
  destination: '10.0.0.1',
  sniffedDomain: 'private.example',
  remoteDestination: '2001:db8::5',
  rule: 'DOMAIN-SUFFIX',
  rulePayload: 'https://token@private.example/sub?secret=magic',
  path: ['a URL https://token@private.example/sub?secret=magic', '10.0.0.1', 'DIRECT'],
})
assert.equal(
  report,
  'Zashboard route report (redacted)\nRule type: DOMAIN-SUFFIX\nChain: [hop 1] → [hop 2] → DIRECT\nDNS mode: fake-ip',
)
assert.match(
  createPrivateConnectionRouteReport({ ...route, rule: 'private.example', dnsMode: '10.0.0.1' }),
  /Rule type: \[custom\][\s\S]*DNS mode: \[custom\]/,
)
console.log(
  'Route model: exact domain, rule and outbound; shareable report strips arbitrary labels',
)
