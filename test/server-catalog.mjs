import assert from 'node:assert/strict'
import {
  isServerNode,
  serverCatalog,
  serverOwners,
  serverUsage,
} from '../src/helper/server-catalog.ts'

const node = (name, type = 'Vless') => ({ name, type })
const tallinn = node('Tallinn')
const twin = node('Tallinn')
const solo = node('Solo')
const helsinki = node('Helsinki')
const providers = [
  { name: 'A', proxies: [tallinn, helsinki, helsinki] },
  { name: 'B', proxies: [twin] },
]
const proxies = {
  Tallinn: twin,
  Helsinki: helsinki,
  Solo: solo,
  DIRECT: node('DIRECT', 'Direct'),
  Auto: {
    name: 'Auto',
    type: 'Smart',
    fixed: 'Helsinki',
    all: ['Tallinn', 'Helsinki', 'Solo', 'Helsinki'],
  },
  Stream: { name: 'Stream', type: 'Selector', all: ['Auto', 'Helsinki'] },
}
const rows = serverCatalog(proxies, providers, ['Auto', 'Stream'])
assert.equal(rows.length, 4)
assert.equal(rows.filter((r) => r.ambiguous).length, 2)
assert.equal(rows[0].groups.length, 0)
assert.deepEqual(rows[1].groups, ['Auto', 'Stream'])
assert.deepEqual(rows[1].pinned, ['Auto'])
assert.deepEqual(rows[3].groups, ['Auto'])
const flow = { id: '1', chains: ['Tallinn', 'Auto'], download: 5, upload: 4 }
const usage = serverUsage(serverOwners(rows), [
  flow,
  flow,
  { ...flow, id: '2', chains: ['Solo'] },
  { ...flow, id: '3', chains: ['Auto', 'Solo'] },
])
assert.equal(usage.has(rows[0].key), false)
assert.deepEqual(usage.get(rows[3].key), { active: 1, bytes: 9 })
const explicit = serverCatalog(
  { ...proxies, Tallinn: { ...twin, 'provider-name': 'A' } },
  providers,
  ['Auto'],
)
assert.deepEqual(explicit[0].groups, ['Auto'])
assert.deepEqual(explicit[2].groups, [])
assert.deepEqual(serverUsage(serverOwners(explicit), [flow]).get(explicit[0].key), {
  active: 1,
  bytes: 9,
})
assert.equal(serverUsage(serverOwners(explicit), [flow], () => 'B').size, 0)
for (const type of [
  'RejectDrop',
  'Block',
  'Direct',
  'Compatible',
  'Reject',
  'Relay',
  'Pass',
  'DNS',
  'Smart',
  'Freedom',
])
  assert.equal(isServerNode(node('out', type)), false)
assert.equal(isServerNode(node('future', 'FutureTransport')), true)
assert.deepEqual(serverCatalog({}, [], []), [])
console.log('Catalog: unique servers, provider collisions, pins, observed leaf and active bytes')
