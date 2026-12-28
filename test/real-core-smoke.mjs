// Optional integration test: provide trusted local core binaries as arguments.
// All listeners and the test HTTP target are loopback-only, no real subscriptions.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
const bins = process.argv.slice(2)
assert.ok(bins.length, 'Pass a Mihomo or Prizrak-Core executable')
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' })
  res.write('fixture data\n')
  const timer = setInterval(() => res.write('fixture data\n'), 500)
  res.on('close', () => clearInterval(timer))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const target = 'http://127.0.0.1:' + server.address().port + '/fixture'
const until = async (check, msg, timeout = 12000) =>
  assert.notEqual(await waitFor(check, { timeout }), null, msg)
try {
  for (const item of bins) {
    const file = resolve(item)
    const dir = await mkdtemp(join(tmpdir(), 'z-real-core-'))
    const api = await findFreePort(),
      mixed = await findFreePort()
    await cp(DIST_DIR, join(dir, 'ui'), { recursive: true })
    const smart = item.includes('prizrak')
    const yaml = `mixed-port: ${mixed}
allow-lan: false
bind-address: 127.0.0.1
external-controller: 127.0.0.1:${api}
external-ui: ui
secret: fixture-secret
mode: rule
log-level: info
ipv6: false
profile:
  store-selected: false
proxies:
  - name: LocalDirect
    type: direct
    udp: true
proxy-groups:
  - name: FixtureSelect
    type: select
    proxies: [DIRECT, LocalDirect, REJECT]
${smart ? '  - name: FixtureSmart\n    type: smart\n    proxies: [DIRECT, LocalDirect]\n    url: http://127.0.0.1:1/generate_204\n    interval: 600\n    lazy: true\n' : ''}rules:
  - MATCH,FixtureSelect
`
    const configFile = join(dir, 'config.yaml')
    await writeFile(configFile, yaml)
    const logs = []
    const core = spawn(file, ['-d', dir, '-f', configFile], { stdio: ['ignore', 'pipe', 'pipe'] })
    core.stdout.on('data', (x) => logs.push(String(x)))
    core.stderr.on('data', (x) => logs.push(String(x)))
    let flow
    const page = await browser.newPage()
    try {
      const base = 'http://127.0.0.1:' + api
      const get = (path) =>
        fetch(base + path, { headers: { Authorization: 'Bearer fixture-secret' } })
      await until(async () => {
        try {
          return (await get('/version')).ok
        } catch {
          return false
        }
      }, 'core not ready: ' + file)
      const version = await (await get('/version')).json()
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      const profile = {
        uuid: 'core',
        type: 'clash',
        protocol: 'http',
        host: '127.0.0.1',
        port: String(api),
        password: 'fixture-secret',
        secondaryPath: '',
        label: 'fixture',
        managedBy: 'asclash',
      }
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source:
          "localStorage.clear();localStorage.setItem('setup/api-list'," +
          JSON.stringify(JSON.stringify([profile])) +
          ");localStorage.setItem('setup/active-uuid','core');localStorage.setItem('config/language','en');localStorage.setItem('config/connection-display-style','table');window.testErrors=[];window.addEventListener('error',e=>window.testErrors.push(e.message));",
      })
      await page.goto(base + '/ui/#/proxies')
      await until(
        () => page.evaluate("!!document.querySelector('[data-group-name=FixtureSelect]')"),
        'real proxy group did not render',
      )
      if (smart) {
        await until(
          () => page.evaluate("!!document.querySelector('[data-group-name=FixtureSmart]')"),
          'Smart group did not render',
        )
        const weights = await get('/group/weights')
        console.log(
          'Prizrak weights endpoint HTTP',
          weights.status,
          JSON.stringify(await weights.json()).slice(0, 500),
        )
      }
      await page.evaluate(
        "document.querySelector('[data-group-name=FixtureSelect] .collapse-motion-header').click()",
      )
      const node =
        "[...document.querySelectorAll('[data-group-name=FixtureSelect] .proxies-scrollable-parent .cursor-pointer')].find(el=>el.innerText.includes('LocalDirect'))"
      await until(() => page.evaluate('!!(' + node + ')'), 'node card missing')
      await page.evaluate('(' + node + ').click()')
      await until(
        async () => (await (await get('/proxies/FixtureSelect')).json()).now === 'LocalDirect',
        'node selection not applied',
      )
      flow = request(
        {
          hostname: '127.0.0.1',
          port: mixed,
          path: target,
          method: 'GET',
          headers: { Host: '127.0.0.1:' + server.address().port },
        },
        (res) => res.on('data', () => {}),
      )
      flow.on('error', () => {})
      flow.end()
      await until(
        async () => (await (await get('/connections')).json()).connections?.length > 0,
        'real proxied local flow missing',
      )
      await page.evaluate("location.hash='#/connections'")
      await until(
        () => page.evaluate("document.body.innerText.includes('LocalDirect')"),
        'real connection chain missing',
      )
      for (const route of ['rules', 'logs', 'overview', 'settings']) {
        await page.evaluate('location.hash=' + JSON.stringify('#/' + route))
        await sleep(400)
        assert.equal(
          await page.evaluate("!!document.querySelector('[data-testid=backend-connection-error]')"),
          false,
        )
      }
      const errors = await page.evaluate(
        "window.testErrors.filter(message=>message!=='ResizeObserver loop completed with undelivered notifications.')",
      )
      assert.deepEqual(errors, [])
      assert.equal(await readFile(configFile, 'utf8'), yaml, 'managed profile modified core YAML')
      console.log(
        JSON.stringify({
          binary: item,
          version,
          status: 'pass',
          groupSelection: true,
          realConnection: true,
          smartGroup: smart,
          managedYamlPreserved: true,
        }),
      )
    } catch (error) {
      console.error(logs.join('').slice(-3500))
      throw error
    } finally {
      flow?.destroy()
      await page.close()
      const exited = new Promise((resolve) => core.once('exit', resolve))
      if (core.exitCode === null) {
        core.kill()
        await Promise.race([exited, sleep(1500)])
      }
      await rm(dir, { recursive: true, force: true })
    }
  }
} finally {
  server.closeAllConnections()
  server.close()
  browser.close()
  await chrome.close()
}
