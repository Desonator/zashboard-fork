import assert from 'node:assert/strict'
import { collectDevices, groupSessions, summarizeClients } from '../src/helper/device-monitor.ts'

const access = {
  sourceIP: (c) => c.ip,
  download: (c) => c.down,
  upload: (c) => c.up,
  egress: (c) => c.kind,
}
const row = (id, ip, kind = 'proxy') => ({
  id,
  ip,
  kind,
  down: 50,
  up: 10,
  downloadSpeed: 7,
  uploadSpeed: 3,
})
const a = '192.168.1.20'
const b = 'fd00::8'
const active = [row('1', a), row('2', '::ffff:192.168.1.20', 'direct'), row('3', b, 'unknown')]
const closed = [
  row('1', a),
  row('4', a, 'unknown'),
  row('4', a),
  { ...row('5', '10.0.0.7'), down: 20000 },
]
assert.deepEqual(
  summarizeClients([...active, row('1', b, 'unknown'), row('6', '127.0.0.1')], access),
  { devices: 2, proxy: 1, direct: 1, unknown: 1 },
)
assert.deepEqual(summarizeClients([], access), { devices: 0, proxy: 0, direct: 0, unknown: 0 })
assert.deepEqual(
  collectDevices(active, [], access, 'direct').map((d) => [
    d.ip,
    d.active,
    d.connections[0].connection.id,
  ]),
  [[a, 1, '2']],
)
const devices = collectDevices(active, closed, access)
assert.deepEqual(
  devices.map((d) => d.ip),
  [a, b, '10.0.0.7'],
)
const { connections, ...summary } = devices[0]
assert.deepEqual(summary, {
  ip: a,
  active: 2,
  closed: 1,
  download: 150,
  upload: 30,
  downloadSpeed: 14,
  uploadSpeed: 6,
  routes: { proxy: 2, direct: 1, unknown: 0 },
})
assert.equal(connections[0].connection, active[0])
assert.deepEqual(
  connections.map((c) => c.active),
  [true, true, false],
)
assert.equal(devices[1].routes.unknown, 1)
assert.equal(devices[2].downloadSpeed, 0)
assert.deepEqual(collectDevices([], [], access), [])
for (const ip of [
  '',
  null,
  '-',
  'localhost',
  '0.0.0.0',
  '::',
  '::1',
  '127.0.0.1',
  '224.0.0.1',
  '255.255.255.255',
]) {
  assert.deepEqual(collectDevices([row('x', ip)], [], access), [])
}
const [bad] = collectDevices(
  [{ ...row('x', a), down: NaN, up: -20, downloadSpeed: Infinity }],
  [],
  access,
)
assert.equal(bad.download + bad.upload + bad.downloadSpeed, 0)
assert.equal(collectDevices([], closed.slice(-1), access).length, 1)
console.log(
  'Devices: IP normalization, live rates, retained bytes, deduplication and isolation passed',
)

const paths = [['leaf', 'A'], ['DIRECT'], ['A → leaf'], undefined]
const samples = paths.map((chain, i) => ({
  active: i === 0,
  connection: {
    ...row(String(i), a),
    chain,
    host: ['Example.org.', 'example.org', 'notexample.org', ''][i],
  },
}))
const fields = { ...access, hostname: (c) => c.host, destination: () => '', chains: (c) => c.chain }
const domains = groupSessions(samples, 'domains', fields)
assert.equal(domains.length, 3)
assert.equal(domains[0].label, 'example.org')
assert.equal(domains[0].download, 100)
assert.equal(domains[0].active, 1)
assert.equal(domains[0].sessions.length, 2)
assert.equal(domains[0].alternatives.size, 2)
const routes = groupSessions(samples, 'routes', fields)
assert.equal(routes.length, 4)
assert.equal(routes.filter((group) => group.label === 'A → leaf').length, 2)
assert.deepEqual(paths[0], ['leaf', 'A'])
assert.equal(routes.find((group) => !group.label).alternatives.size, 0)
console.log('Sessions: normalized hosts, exact chains, active/closed counts and traffic')
