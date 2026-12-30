import assert from 'node:assert/strict'
import { isAsclashOwnedRequest } from '../src/api/asclash-policy.ts'

for (const [method, path] of [
  ['PATCH', '/configs'],
  ['put', 'configs'],
  ['PUT', 'https://controller.example/configs'],
  ['PUT', '/proxies/../configs'],
  ['PUT', '/proxies/%2e.'],
  ['POST', '/proxies/group'],
  ['DELETE', '/connections/../configs'],
  ['DELETE', '/unknown'],
  ['PUT', '/rules/uuid'],
  ['POST', '/cache/dns/flush'],
  ['DELETE', '/storage/zashboard'],
  ['PUT', '/configs?reload=true'],
  ['POST', '/restart'],
  ['POST', '/upgrade/ui/'],
  ['POST', '/upgrade/ui?url=other'],
  ['POST', '/upgrade/ui/..'],
  ['POST', '/upgrade/geo'],
  ['POST', '/upgrade'],
  ['POST', 'https://controller.example/upgrade/ui'],
  ['PUT', '/upgrade/ui'],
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
  ['POST', '/upgrade/ui'],
  ['GET', '/configs'],
  ['GET', '/providers/proxies'],
  ['GET', '/providers/rules'],
  ['GET', '/group/weights'],
  ['GET', '/providers/proxies/provider/healthcheck'],
  ['PUT', '/proxies/Proxy'],
  ['DELETE', '/proxies/Proxy'],
  ['DELETE', '/connections/id'],
  ['DELETE', '/connections'],
  ['DELETE', '/connections/smart/id-1'],
  ['PUT', '/proxies/' + encodeURIComponent('🇩🇪 DE / Smart')],
]) {
  assert.equal(isAsclashOwnedRequest(method, path), false, method + ' ' + path)
}

console.log(
  'ASClash policy: core and config writes blocked, dashboard update allowed, runtime operations remain available',
)
