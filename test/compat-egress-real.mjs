// Optional real-controller regression. No external network or subscriptions.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { classifyClashEgress } from '../src/helper/clash-egress.ts'
import { sleep, waitFor } from './lib/cdp.mjs'
import { findFreePort } from './lib/ports.mjs'

const bins = process.argv.slice(2)
assert.ok(bins.length, 'Pass Mihomo and/or Prizrak-Core executable paths')
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' })
  res.write('fixture data\n')
  const timer = setInterval(() => res.write('fixture data\n'), 100)
  res.on('close', () => clearInterval(timer))
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const target = 'http://127.0.0.1:' + server.address().port + '/fixture'
const until = async (check, message) => {
  const result = await waitFor(check, { timeout: 10000 })
  assert.notEqual(result, null, message)
  return result
}

try {
  for (const bin of bins) {
    const dir = await mkdtemp(join(tmpdir(), 'z-egress-core-'))
    const api = await findFreePort()
    const mixed = await findFreePort()
    const prizrak = bin.toLowerCase().includes('prizrak')
    const nodes = ['DIRECT', 'LocalDirect', ...(prizrak ? ['Free'] : []), 'COMPATIBLE']
    const yaml = `mixed-port: ${mixed}
allow-lan: false
bind-address: 127.0.0.1
external-controller: 127.0.0.1:${api}
secret: fixture
mode: rule
log-level: warning
ipv6: false
profile: {store-selected: false}
proxies:
  - {name: LocalDirect, type: direct}
${prizrak ? '  - {name: Free, type: freedom}\n' : ''}proxy-groups:
  - name: Egress
    type: select
    proxies: [${nodes.join(', ')}]
rules: ["MATCH,Egress"]
`
    const config = join(dir, 'config.yaml')
    await writeFile(config, yaml)
    const core = spawn(resolve(bin), ['-d', dir, '-f', config], { stdio: 'ignore' })
    const fetchApi = (path, options = {}) =>
      fetch('http://127.0.0.1:' + api + path, {
        ...options,
        headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
      })
    try {
      await until(async () => {
        try {
          return (await fetchApi('/version')).ok
        } catch {
          return false
        }
      }, 'Core startup failed: ' + bin)
      const proxies = (await (await fetchApi('/proxies')).json()).proxies
      const version = (await (await fetchApi('/version')).json()).version
      for (const node of nodes) {
        const selected = await fetchApi('/proxies/Egress', {
          method: 'PUT',
          body: JSON.stringify({ name: node }),
        })
        assert.equal(selected.status, 204)
        const flow = request(
          {
            host: '127.0.0.1',
            port: mixed,
            path: target,
            headers: { Host: '127.0.0.1:' + server.address().port },
          },
          (res) => {
            res.resume()
          },
        )
        flow.on('error', () => {})
        flow.end()
        try {
          let connection
          await until(async () => {
            const raw = await (await fetchApi('/connections')).json()
            connection = raw.connections?.find((item) => item.chains?.[0] === node)
            return !!connection
          }, 'No real flow for ' + node)
          assert.equal(
            classifyClashEgress(connection.chains, proxies),
            'direct',
            JSON.stringify(
              connection.chains.map((name) => [
                name,
                proxies[name]?.type,
                proxies[name]?.['dialer-proxy'],
              ]),
            ),
          )
          assert.equal(connection.metadata.remoteDestination, '127.0.0.1')
          console.log(
            `✓ ${version}: ${node} (${proxies[node].type}), actual chains ${connection.chains.join(' → ')}`,
          )
        } finally {
          flow.destroy()
        }
      }
    } finally {
      if (core.exitCode === null) {
        const exited = new Promise((done) => core.once('exit', done))
        core.kill()
        await Promise.race([exited, sleep(3000)])
      }
      await rm(dir, { recursive: true, force: true })
    }
  }
} finally {
  server.closeAllConnections()
  server.close()
}
