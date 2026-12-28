import assert from 'node:assert/strict'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
let weight = 12.3
let error = false
const calls = { weights: 0, proxies: 0, providers: 0 }
const mock = await createMockServer({
  groups: 3,
  nodes: 4,
  connections: 0,
  beforeRequest(req, res, path) {
    if (path === '/proxies') calls.proxies++
    if (path === '/providers/proxies') calls.providers++
    if (path === '/group/weights') {
      calls.weights++
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
      res.end(
        JSON.stringify({
          errors: error ? { 'Group-001': 'temporarily unavailable' } : {},
          weights: {
            'Group-000': [{ Name: 'Node-001 🇭🇰', Rank: 'MostUsed', Weight: weight }],
            'Group-001': [{ Name: 'Node-002 🇭🇰', Rank: 'MostUsed', Weight: 77.7 }],
          },
        }),
      )
      return true
    }
    return false
  },
})
for (const name of ['Group-000', 'Group-001']) {
  mock.proxies[name].type = 'Smart'
  mock.proxies[name].now = 'Smart - Select'
  mock.proxies[name].fixed = ''
  mock.proxies[name].testUrl = 'http://127.0.0.1:1/test'
}
const page = await browser.newPage()
try {
  await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
  const profile = {
    uuid: 'a',
    type: 'clash',
    host: '127.0.0.1',
    port: String(mock.port),
    protocol: 'http',
    password: '',
    secondaryPath: '',
    label: 'fixture',
    managedBy: 'asclash',
  }
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source:
      'localStorage.clear();localStorage.setItem("setup/api-list",' +
      JSON.stringify(JSON.stringify([profile])) +
      ');localStorage.setItem("setup/active-uuid","a");localStorage.setItem("config/language","en");localStorage.setItem("config/show-smart-status-bar","true");',
  })
  await page.goto(assets.url + '#/proxies')
  const contains = (value) =>
    page.evaluate('document.body?.innerText.includes(' + JSON.stringify(value) + ')')
  const until = async (fn, message, timeout = 12_000) =>
    assert.notEqual(await waitFor(fn, { timeout }), null, message)
  await until(() => contains('12.3'), 'initial Smart weight missing')
  await until(() => contains('77.7'), 'second group missing')
  await sleep(1500)
  const initial = { ...calls }
  weight = 99.9
  error = true
  await until(() => contains('99.9'), 'visible page did not refresh Smart weights', 48_000)
  await until(async () => !(await contains('77.7')), 'failed group still shows stale weight')
  assert.ok(calls.proxies - initial.proxies >= 2, 'proxy snapshots stopped')
  assert.ok(
    calls.providers - initial.providers < calls.proxies - initial.proxies,
    'provider polling not reduced',
  )
  assert.ok(calls.weights - initial.weights <= 2, 'Smart polling too frequent')
  console.log(JSON.stringify({ initial, refreshed: calls }))
  await page.evaluate("location.hash='#/rules'")
  await sleep(1500)
  const previous = { ...calls }
  await sleep(11_000)
  assert.equal(calls.weights, previous.weights, 'off-page Smart polling')
  assert.equal(calls.proxies, previous.proxies, 'off-page proxy polling')
  console.log(
    'PASS: visible Smart refresh, partial errors, lower provider cadence, off-page suspension',
  )
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await mock.close()
  await assets.close()
}
