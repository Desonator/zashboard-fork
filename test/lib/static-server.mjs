// Serve built files rather than rewriting a missing resource to index.html.
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'

const MIME = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
}

export const serveDirectory = (root, { port = 0, mountPath = '/' } = {}) => {
  const directory = resolve(root)
  const server = createServer((req, res) => {
    const fail = (status) => {
      res.writeHead(status)
      res.end()
    }
    const pathname = new URL(req.url, 'http://localhost').pathname

    if (mountPath !== '/' && pathname === mountPath.slice(0, -1)) {
      res.writeHead(308, { Location: mountPath })
      return res.end()
    }
    if (!pathname.startsWith(mountPath)) return fail(404)

    let relative
    try {
      relative = decodeURIComponent(pathname.slice(mountPath.length))
    } catch {
      return fail(400)
    }

    const file = resolve(directory, relative || 'index.html')
    if (!file.startsWith(directory + sep)) return fail(404)
    try {
      if (!statSync(file).isFile()) return fail(404)
    } catch {
      return fail(404)
    }
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port
      const origin = `http://127.0.0.1:${actualPort}`
      resolve({
        origin,
        url: mountPath === '/' ? origin : origin + mountPath,
        port: actualPort,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.()
            server.close(done)
          }),
      })
    })
  })
}
