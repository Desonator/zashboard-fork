import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { waitFor } from './lib/cdp.mjs'
import { readPath, readonlyController } from './lib/readonly-controller.mjs'
import { createMockServer } from './mock-server.mjs'

for (const method of ['PATCH', 'DELETE', 'POST', 'PUT', 'HEAD']) {
  for (const upgrade of [false, true])
    assert.equal(readPath(method, '/connections', upgrade), undefined)
}
for (const url of [
  '/proxies/a/delay',
  '/providers/proxies/a/healthcheck',
  '/dns/query',
  '/storage/zashboard',
  '/group/../weights',
  '/group/%2f/weights',
  '//example.org/version',
  '/restart',
  '/connections',
]) {
  assert.equal(readPath('GET', url, false), undefined)
}
assert.equal(readPath('GET', '/logs?level=debug&token=discard', true), '/logs?level=info')
assert.equal(readPath('GET', '/version', true), undefined)
const seen = []
const mock = await createMockServer({
  groups: 1,
  nodes: 1,
  connections: 1,
  beforeRequest(req) {
    seen.push([req.method, req.url, req.headers.authorization])
    return false
  },
})
const origin = 'http://127.0.0.1:43210'
const gate = await readonlyController(mock.url, origin)
try {
  for (const [method, path, source, expected] of [
    ['GET', '/version?discard=1', origin, 200],
    ['GET', '/version', 'http://other.invalid', 403],
    ['GET', '/dns/query', origin, 403],
    ['GET', '/proxies/one/delay', origin, 403],
    ['PUT', '/configs', origin, 403],
    ['DELETE', '/connections', origin, 403],
  ]) {
    const res = await fetch('http://127.0.0.1:' + gate.port + path, {
      method,
      headers: { origin: source, authorization: 'Bearer dummy' },
    })
    assert.equal(res.status, expected)
    await res.arrayBuffer()
  }
  assert.deepEqual(seen, [['GET', '/version', undefined]])
  for (const path of ['/connections', '/logs', '/traffic', '/memory']) {
    const req = request('http://127.0.0.1:' + gate.port + path, {
      headers: {
        origin,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
      },
    })
    const opened = once(req, 'upgrade', { signal: AbortSignal.timeout(3000) })
    req.end()
    const [, socket] = await opened
    assert.deepEqual(mock.streamPaths(), [path])
    socket.destroy()
    assert.notEqual(
      await waitFor(() => mock.streamPaths().length === 0, { timeout: 2000 }),
      null,
      'upstream stayed open',
    )
  }
  console.log('Read-only benchmark blocks writes, probes and cross-origin access')
} finally {
  await gate.close()
  await mock.close()
}
