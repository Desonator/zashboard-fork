import { once } from 'node:events'
import { createServer, request } from 'node:http'

const snapshots = new Set([
  '/version',
  '/configs',
  '/proxies',
  '/rules',
  '/providers/proxies',
  '/providers/rules',
  '/group/weights',
])
const streams = new Set(['/traffic', '/memory', '/connections', '/logs'])

// Reconstruct requests instead of passing through arbitrary paths, credentials,
// query strings, redirects or browser-to-controller WebSocket messages.
export function readPath(method, url, upgrade) {
  if (method !== 'GET') return
  const path = url.split('?')[0]
  if (upgrade) {
    if (!streams.has(path)) return
    return path === '/logs' ? '/logs?level=info' : path
  }
  if (snapshots.has(path) || /^\/group\/[^/?#]+\/weights$/.test(path)) {
    if (path.includes('%') || path.includes('..') || path.includes('\\')) return
    return path
  }
}

export async function readonlyController(target, origin) {
  const active = new Map()
  const stats = { gets: 0, errors: 0, denied: 0, opened: 0, peak: 0, bytes: 0 }
  const server = createServer(async (req, res) => {
    if (req.headers.origin !== origin) return res.writeHead(403).end()
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET')
      res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
      return res.writeHead(204).end()
    }
    const path = readPath(req.method, req.url, false)
    if (!path) {
      stats.denied++
      return res.writeHead(403).end()
    }
    stats.gets++
    try {
      const response = await fetch(target + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      const body = Buffer.from(await response.arrayBuffer())
      if (!response.ok) stats.errors++
      res.writeHead(response.status, { 'Content-Type': 'application/json' }).end(body)
    } catch {
      stats.errors++
      res.writeHead(502).end()
    }
  })
  server.on('upgrade', (req, socket) => {
    const path = readPath(req.method, req.url, true)
    if (!path || req.headers.origin !== origin || !req.headers['sec-websocket-key']) {
      stats.denied++
      return socket.destroy()
    }

    const key = req.headers['sec-websocket-key']
    const upstream = request(target + path, {
      agent: false,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    })
    const stream = { path, remote: null }
    active.set(socket, stream)
    const dispose = () => {
      active.delete(socket)
      stream.remote?.destroy()
      upstream.destroy()
      socket.destroy()
    }
    socket.on('error', dispose)
    socket.on('end', dispose)
    socket.on('close', dispose)
    socket.on('data', dispose)
    upstream.on('error', dispose)
    upstream.on('response', dispose)
    upstream.setTimeout(10000, dispose)
    upstream.on('upgrade', (res, remote, head) => {
      stream.remote = remote
      remote.setTimeout(0)
      remote.on('error', dispose)
      remote.on('close', dispose)
      if (socket.destroyed || res.statusCode !== 101 || !res.headers['sec-websocket-accept'])
        return dispose()
      stats.opened++
      stats.peak = Math.max(stats.peak, active.size)
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
          res.headers['sec-websocket-accept'] +
          '\r\n\r\n',
      )
      if (head.length) socket.write(head)
      stats.bytes += head.length
      remote.on('data', (chunk) => {
        stats.bytes += chunk.length
      })
      remote.pipe(socket)
    })
    upstream.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const drop = () => {
    for (const [socket, { remote }] of active) {
      socket.destroy()
      remote?.destroy()
    }
  }
  return {
    port: server.address().port,
    stats,
    drop,
    active: () => active.size,
    paths: () =>
      [...active.values()]
        .filter(({ remote }) => remote && !remote.destroyed)
        .map(({ path }) => path.split('?')[0])
        .sort(),
    async close() {
      drop()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
