import assert from 'node:assert/strict'
import { classifyClashEgress, mergeConnectionEgress } from '../src/helper/clash-egress.ts'
import { createLatestRequestGuard } from '../src/helper/latest-request.ts'

const nodes = {
  DIRECT: { type: 'Direct' },
  Free: { type: 'Freedom' },
  COMPATIBLE: { type: 'Compatible' },
  Egress: { type: 'Selector' },
  Node: { type: 'Vless' },
  Dialed: { type: 'Freedom', 'dialer-proxy': 'Egress' },
  Future: { type: 'FutureProtocol' },
  REJECT: { type: 'Reject' },
}
for (const name of ['DIRECT', 'Free', 'COMPATIBLE']) {
  assert.equal(classifyClashEgress([name, 'Egress'], nodes), 'direct')
}
assert.equal(classifyClashEgress(['Node', 'Egress'], nodes), 'proxy')
assert.equal(classifyClashEgress(['Dialed', 'Egress'], nodes), 'unknown')
assert.equal(classifyClashEgress(['Dialed', 'Node', 'Egress'], nodes), 'proxy')
assert.equal(classifyClashEgress(['Free', 'MissingGroup'], nodes), 'unknown')
assert.equal(classifyClashEgress(['Future', 'Egress'], nodes), 'unknown')
assert.equal(classifyClashEgress(['REJECT'], nodes), 'unknown')
assert.equal(classifyClashEgress(['Egress'], nodes), 'unknown')
assert.equal(classifyClashEgress(['__proto__'], nodes), 'unknown')
assert.equal(classifyClashEgress([], nodes), 'unknown')
assert.equal(mergeConnectionEgress('direct', 'direct'), 'direct')
assert.equal(mergeConnectionEgress('proxy', 'proxy'), 'proxy')
assert.equal(mergeConnectionEgress('direct', 'proxy'), 'unknown')
assert.equal(mergeConnectionEgress('proxy', 'unknown'), 'unknown')

let epoch = 1
const guard = createLatestRequestGuard(() => epoch)
const first = guard.begin()
assert.ok(first())
const second = guard.begin()
assert.ok(!first())
assert.ok(second())
epoch++
assert.ok(!second())
const third = guard.begin()
guard.invalidate()
assert.ok(!third())
console.log(
  '✓ DNS request generation/session; Direct, Freedom, Compatible; dialer and unknown/mixed egress',
)
