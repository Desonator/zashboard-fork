import assert from 'node:assert/strict'
import { isAsclashOwnedRequest } from '../src/api/asclash-policy.ts'

for (const [method, path] of [
  ['PATCH', '/configs'],
  ['PUT', '/configs?reload=true'],
  ['POST', '/restart'],
  ['POST', '/upgrade/ui'],
  ['POST', '/upgrade?channel=alpha'],
  ['POST', '/configs/geo'],
  ['PUT', '/providers/proxies/provider'],
  ['PUT', '/providers/rules/provider'],
  ['PATCH', '/rules/disable'],
  ['POST', '/cache/smart/flush'],
  ['PUT', '/storage/zashboard'],
]) {
  assert.equal(isAsclashOwnedRequest(method, path), true, method + ' ' + path)
}

for (const [method, path] of [
  ['GET', '/configs'],
  ['GET', '/providers/proxies'],
  ['GET', '/providers/rules'],
  ['GET', '/group/weights'],
  ['GET', '/providers/proxies/provider/healthcheck'],
  ['PUT', '/proxies/Proxy'],
  ['DELETE', '/proxies/Proxy'],
  ['DELETE', '/connections/id'],
]) {
  assert.equal(isAsclashOwnedRequest(method, path), false, method + ' ' + path)
}

console.log('ASClash policy: maintenance is blocked, runtime operations remain available')
