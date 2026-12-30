import assert from 'node:assert/strict'
import {
  explainClashConnectionRoute,
  recentClashRoutes,
} from '../src/helper/clash-connection-route.ts'
import {
  captureClashEgress,
  exitHistory,
  inspectClashEgress,
  observedClashEgress,
} from '../src/helper/clash-egress.ts'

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

const selected = { ...raw, id: 'selected', metadata: { ...raw.metadata, sourceIP: '192.0.2.1' } }
const sample = (n, host = 'VIDEO.example.', sourceIP = '192.0.2.1') => ({
  id: String(n),
  start: new Date(1700000000000 + n * 1000).toISOString(),
  metadata: { host, sourceIP, network: 'udp' },
  chains: ['Node ' + n, 'Auto'],
  rule: 'RuleSet',
  rulePayload: 'video',
})
const active = [
  sample(3),
  sample(8),
  sample(12, 'another.example'),
  sample(15, 'video.example', '192.0.2.2'),
  { ...sample(14), id: 'selected' },
]
const closed = [
  sample(2),
  sample(5),
  sample(8),
  sample(7),
  sample(1),
  sample(4),
  sample(6),
  { ...sample(20), start: 'invalid' },
  { id: 'dae' },
]
const recent = recentClashRoutes(selected, active, closed)
assert.deepEqual(
  recent.map((row) => row.id),
  ['8', '7', '6', '5', '4'],
)
assert.deepEqual(recent[0].route.path, ['Auto', 'Node 8'])
assert.equal(recent[0].network, 'UDP')
assert.equal(recent[0].route.rulePayload, 'video')
assert.equal(
  recentClashRoutes({ ...selected, metadata: { host: 'video.example' } }, active, closed).length,
  0,
)
assert.equal(
  recentClashRoutes({ ...selected, metadata: { sourceIP: '192.0.2.1' } }, active, closed).length,
  0,
)
assert.equal(
  recentClashRoutes(
    selected,
    [{ ...sample(1, ''), metadata: { sourceIP: '192.0.2.1', sniffHost: 'video.example' } }],
    [],
  ).length,
  1,
)
assert.equal(
  explainClashConnectionRoute({ metadata: { destinationIP: '::1', destinationPort: 443 } })
    .destination,
  '[::1]:443',
)
const nodes = {
  Auto: { type: 'Smart', now: 'Another' },
  Proxy: { type: 'Vless', 'provider-name': 'Example' },
  Free: { type: 'Freedom' },
  Blocked: { type: 'RejectDrop' },
  Dialed: { type: 'Direct', 'dialer-proxy': 'Auto' },
}
assert.deepEqual(inspectClashEgress(['Proxy', 'Auto'], nodes), {
  kind: 'proxy',
  name: 'Proxy',
  provider: 'Example',
})
assert.deepEqual(inspectClashEgress(['Free', 'Auto'], nodes), { kind: 'direct', name: 'Free' })
assert.deepEqual(inspectClashEgress(['Blocked'], nodes), { kind: 'reject', name: 'Blocked' })
const first = { id: 'flow', start: 1, chains: ['Proxy', 'Auto'] }
captureClashEgress(first, nodes)
const changed = { ...nodes, Proxy: { type: 'Direct' } }
const next = { id: 'flow', start: 1, chains: [...first.chains] }
captureClashEgress(next, changed, first)
assert.equal(observedClashEgress(next, changed).exit.provider, 'Example')
assert.equal(observedClashEgress(first, changed).kind, 'proxy')
const rerouted = { ...next, chains: ['Free', 'Auto'] }
captureClashEgress(rerouted, changed, next)
assert.equal(observedClashEgress(rerouted, nodes).kind, 'direct')
const reused = { ...next, start: 2 }
captureClashEgress(reused, changed, next)
assert.equal(observedClashEgress(reused, nodes).kind, 'direct')
for (const chain of [
  [],
  null,
  { length: 1 },
  ['Auto'],
  ['DIRECT'],
  ['Dialed'],
  ['missing', 'Auto'],
  ['', 'Proxy'],
  [null, 'Free'],
  ['constructor'],
]) {
  assert.equal(inspectClashEgress(chain, nodes).kind, 'unknown')
}
console.log(
  'Inspector: reported leaf, provider, ambiguous egress and five latest same-client domain routes',
)

const flow = (start, name, provider = 'Example', group = 'Auto') => {
  const connection = { start, id: String(start) + name, chains: [name, group] }
  captureClashEgress(connection, { ...nodes, Proxy: { type: 'Vless', 'provider-name': provider } })
  return { connection }
}
const sequence = [
  flow(2000, 'Proxy'),
  flow(1000, 'Proxy', 'Example', 'Other'),
  flow(3000, 'Free'),
  flow(4000, 'Proxy'),
  flow(5000, 'Proxy', 'Other'),
  flow('invalid', 'Proxy'),
]
const history = exitHistory(sequence)
assert.deepEqual(
  history.map((row) => [row.exit.name, row.count, row.changed]),
  [
    ['Proxy', 1, true],
    ['Proxy', 1, true],
    ['Free', 1, true],
    ['Proxy', 2, false],
  ],
)
assert.equal(history[0].exit.provider, 'Other')
assert.equal(history.at(-1).connection.start, 2000)
assert.equal(history.at(-1).oldest, 1000)
assert.equal(sequence[0].connection.start, 2000)
const ties = exitHistory([
  flow(1000, 'Free'),
  flow(2000, 'Proxy'),
  flow(2000, 'Free'),
  flow(3000, 'Proxy'),
])
assert.equal(ties.filter((r) => r.ambiguous).length, 2)
assert.ok(ties.every((r) => !r.changed))
assert.ok(
  exitHistory([flow(1000, 'Free'), flow(2000, 'missing'), flow(3000, 'Proxy')]).every(
    (r) => !r.changed,
  ),
)
assert.equal(
  exitHistory(Array.from({ length: 20 }, (_, i) => flow(1000 + i, i % 2 ? 'Free' : 'Proxy')))
    .length,
  12,
)
console.log('Exit history: returns, same-time exits, provider changes, unknown and bounded rows')

assert.deepEqual(
  recentClashRoutes(selected, active, closed, 'Node 1').map((r) => r.id),
  ['1'],
)
assert.deepEqual(recentClashRoutes(selected, active, closed, 'Node'), [])
assert.deepEqual(
  recentClashRoutes(selected, active, closed, 'Auto').map((r) => r.id),
  ['8', '7', '6', '5', '4'],
)
assert.deepEqual(recentClashRoutes(selected, [{ ...sample(1), chains: null }], [], 'Auto'), [])
console.log('Inspector: exact hop match precedes the five-session limit')
