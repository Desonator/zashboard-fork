import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'

const bins = process.argv.slice(2)
assert.ok(bins.length, 'Pass a Mihomo and/or Prizrak executable')
const chromePort = await findFreePort()
const chrome = await launchChrome({ port: chromePort })
const browser = await connectBrowser(chromePort)
const server = createServer((req, res) => {
  res.writeHead(req.url.startsWith('/wrong') ? 418 : 204, { 'content-length': '0' })
  res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = 'http://127.0.0.1:' + server.address().port
const until = async (fn, msg, timeout = 15000) =>
  assert.notEqual(await waitFor(fn, { timeout }), null, msg)

try {
  for (const item of bins) {
    const smart = item.includes('prizrak')
    const coreDir = await mkdtemp(join(tmpdir(), 'z-health-real-'))
    const api = await findFreePort(),
      mixed = await findFreePort()
    await cp(DIST_DIR, join(coreDir, 'ui'), { recursive: true })
    await writeFile(
      join(coreDir, 'provider.yaml'),
      'proxies:\n  - {name: PN, type: direct, udp: true}\n',
    )
    const yaml = `mixed-port: ${mixed}
allow-lan: false
bind-address: 127.0.0.1
external-controller: 127.0.0.1:${api}
external-ui: ui
secret: ""
mode: rule
log-level: warning
ipv6: false
profile: {store-selected: false}
proxies:
  - {name: N1, type: direct, udp: true}
  - {name: N2, type: direct, udp: true}
proxy-providers:
  FixtureProvider:
    type: file
    path: ./provider.yaml
    health-check:
      enable: true
      url: ${endpoint}/wrong-provider
      expected-status: 204
      interval: 600
      lazy: false
proxy-groups:
  - name: WrongStatus
    type: url-test
    proxies: [N1, N2]
    url: ${endpoint}/wrong
    expected-status: 204
    interval: 600
    lazy: false
  - name: FixtureFallback
    type: fallback
    proxies: [N1, N2]
    url: ${endpoint}/ok
    expected-status: 204
    interval: 600
    lazy: false
  - name: ProviderGroup
    type: select
    use: [FixtureProvider]
${
  smart
    ? `  - name: FixtureSmart
    type: smart
    proxies: [N1, N2]
    url: ${endpoint}/ok-smart
    expected-status: 204
    interval: 600
    lazy: false
`
    : ''
}rules:
  - MATCH,WrongStatus
`
    const configFile = join(coreDir, 'config.yaml')
    await writeFile(configFile, yaml)
    const proc = spawn(resolve(item), ['-d', coreDir, '-f', configFile], {
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    const page = await browser.newPage()
    const base = 'http://127.0.0.1:' + api
    const apiGet = async (path) => (await fetch(base + path)).json()
    const click = (selector) =>
      page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const group = (name) => `[data-group-name=${name}]`
    const readHealth = async () => (await apiGet('/proxies/N1')).extra?.[endpoint + '/wrong']
    const providerHealth = async () =>
      (await apiGet('/providers/proxies')).providers?.FixtureProvider?.proxies?.[0]?.extra?.[
        endpoint + '/wrong-provider'
      ]
    const pin = async (name) => (await apiGet('/proxies/' + name)).fixed
    try {
      await until(async () => {
        try {
          return (await fetch(base + '/version')).ok
        } catch {
          return false
        }
      }, 'core start')
      await until(async () => (await readHealth())?.alive === false, 'initial group verdict')
      await until(async () => (await providerHealth())?.alive === false, 'initial provider verdict')
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      const profile = {
        uuid: 'fixture',
        type: 'clash',
        protocol: 'http',
        host: '127.0.0.1',
        port: String(api),
        password: '',
        secondaryPath: '',
        label: 'fixture',
        managedBy: 'asclash',
      }
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear();
          localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
          localStorage.setItem('setup/active-uuid','fixture');
          localStorage.setItem('config/language','en');
          localStorage.setItem('config/speedtest-mode','core');
          localStorage.setItem('config/hide-unavailable-proxies','false');`,
      })
      await page.goto(base + '/ui/#/proxies')
      await until(
        () => page.evaluate("!!document.querySelector('[data-group-name=WrongStatus]')"),
        'group missing',
      )
      const before = (await readHealth()).history.at(-1).time
      await click(group('WrongStatus') + ' .latency-tag')
      await until(
        async () => (await readHealth()).history.at(-1).time !== before,
        'group test did not execute',
      )
      await until(
        () => page.evaluate("document.body.innerText.includes('0 passed, 2 failed, 0 unverified')"),
        'false success in summary',
      )
      const after = await readHealth()
      assert.equal(after.alive, false)
      assert.equal(after.history.at(-1).delay, 0)
      console.log(
        item,
        'HTTP 418 group expected=204: verdict remains false, summary reports failures.',
      )

      const pinned = smart ? 'FixtureSmart' : 'FixtureFallback'
      await click(group(pinned) + ' .collapse-motion-header')
      if (smart) {
        const button = `[...document.querySelectorAll('[data-group-name=FixtureSmart] button[aria-label="Pin node"]')].find(el=>el.closest('.cursor-default')?.innerText.includes('N2'))`
        await until(() => page.evaluate('!!(' + button + ')'), 'pin N2 button missing')
        await page.evaluate('(' + button + ').click()')
      } else {
        const card = `[...document.querySelectorAll('[data-group-name=FixtureFallback] .proxies-scrollable-parent .cursor-pointer')].find(el=>el.innerText.includes('N2'))`
        await until(() => page.evaluate('!!(' + card + ')'), 'fallback N2 card missing')
        await page.evaluate('(' + card + ').click()')
      }
      await until(async () => (await pin(pinned)) === 'N2', 'pin not set')
      const url = endpoint + (smart ? '/ok-smart' : '/ok')
      const sampleTime = async () => (await apiGet('/proxies/N1')).extra[url].history.at(-1).time
      const sampleBefore = await sampleTime()
      await click(group(pinned) + ' .latency-tag')
      await until(
        async () => (await sampleTime()) !== sampleBefore,
        'pinned group test did not execute',
      )
      await until(
        () => page.evaluate("document.body.innerText.includes('2 passed, 0 failed, 0 unverified')"),
        'pinned group result missing',
      )
      assert.equal(await pin(pinned), 'N2', 'measurement reset pin')
      await until(
        () =>
          page.evaluate(
            `!!document.querySelector('${group(pinned)} button[aria-label="Restore automatic selection"]')`,
          ),
        'auto button',
      )
      await click(group(pinned) + ' button[aria-label="Restore automatic selection"]')
      await until(async () => (await pin(pinned)) === '', 'explicit auto did not clear pin')
      console.log(
        item,
        `${pinned}: explicit pin, per-node test preserves pin, explicit Auto clears.`,
      )

      await click('[role=tab][data-value=proxyProvider]')
      await until(
        () =>
          page.evaluate(
            "[...document.querySelectorAll('.collapse-motion-header')].some(el=>el.innerText.includes('FixtureProvider'))",
          ),
        'provider tab missing',
      )
      await page.evaluate(
        "[...document.querySelectorAll('.collapse-motion-header')].find(el=>el.innerText.includes('FixtureProvider')).click()",
      )
      await until(
        () => page.evaluate("!!document.querySelector('.proxies-scrollable-parent .latency-tag')"),
        'provider node card missing',
      )
      const providerBefore = (await providerHealth()).history.at(-1).time
      await click('.proxies-scrollable-parent .latency-tag')
      await until(
        async () => (await providerHealth()).history.at(-1).time !== providerBefore,
        'provider test did not execute',
      )
      await until(
        () => page.evaluate("document.body.innerText.includes('0 passed, 1 failed, 0 unverified')"),
        'provider false success',
      )
      assert.equal((await providerHealth()).alive, false)
      assert.equal((await providerHealth()).history.at(-1).delay, 0)
      assert.equal(await readFile(configFile, 'utf8'), yaml, 'panel modified fixture YAML')
      console.log(item, 'provider expected-status/URL respected; no YAML changes.')
    } finally {
      await page.close()
      if (proc.exitCode === null) {
        const exit = new Promise((done) => proc.once('exit', done))
        proc.kill()
        await Promise.race([exit, sleep(1500)])
      }
      await rm(coreDir, { recursive: true, force: true })
    }
  }
} finally {
  server.closeAllConnections()
  server.close()
  browser.close()
  await chrome.close()
}
