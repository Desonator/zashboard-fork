import assert from 'node:assert/strict'
import { luciLinks, normalizeLuciBase } from '../src/helper/asclash-luci.ts'

assert.equal(normalizeLuciBase('http://192.168.1.1'), 'http://192.168.1.1/cgi-bin/luci')
assert.equal(
  normalizeLuciBase('https://[fd00::1]:8443/router/cgi-bin/luci/'),
  'https://[fd00::1]:8443/router/cgi-bin/luci',
)
assert.deepEqual(luciLinks('https://router.lan/cgi-bin/luci'), {
  status: 'https://router.lan/cgi-bin/luci/admin/services/asclash/status',
  diagnostics: 'https://router.lan/cgi-bin/luci/admin/services/asclash/diagnostics',
})
for (const value of [
  'javascript:alert(0)',
  'file:///tmp/luci',
  '//router.lan/cgi-bin/luci',
  'http://root:test-password@router.lan/cgi-bin/luci',
  'http://router.lan/cgi-bin/luci?token=test-token',
  'http://router.lan/cgi-bin/luci#secret=test-secret',
  'http://router.lan/other',
]) {
  assert.equal(luciLinks(value), null)
}
console.log('ASClash links use the explicitly entered LuCI base and never forward credentials')
