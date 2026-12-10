import assert from 'node:assert/strict'
import { explainClashConnectionRoute } from '../src/helper/clash-connection-route.ts'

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
