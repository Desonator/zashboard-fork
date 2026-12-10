import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assetServer = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
let providerError = false
let versionOffline = false
let connectionStreams = 0
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(JSON.stringify(body))
  return true
}
const mock = await createMockServer({
  groups: 2,
  nodes: 2,
  connections: 1,
  acceptUpgrade(req) {
    if (new URL(req.url, 'http://localhost').pathname === '/connections') connectionStreams++
    return !versionOffline
  },
  beforeRequest(_req, res, path) {
    if (path === '/version') {
      return json(
        res,
        versionOffline ? 503 : 200,
        versionOffline ? {} : { version: 'Prizrak fixture' },
      )
    }
    if (path === '/providers/proxies') return json(res, providerError ? 503 : 404, {})
    if (path === '/providers/rules') return json(res, 200, { providers: {} })
    return false
  },
})
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const page = await browser.newPage()
const until = async (probe, message) => assert.notEqual(await waitFor(probe), null, message)
const panel = '[data-testid=backend-diagnostics]'
const offlinePanel = '[data-testid=backend-connection-error] ' + panel
const normalPanel = '.network-card ' + panel
const value = (selector, field) =>
  page.evaluate(`document.querySelector('${selector} [data-testid=${field}]')?.textContent.trim()`)
const visible = (selector) =>
  page.evaluate(`!!document.querySelector('${selector}')?.getClientRects().length`)

try {
  await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
  const seed = {
    uuid: 'local-prizrak',
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    managedBy: 'asclash',
    secondaryPath: '',
    label: 'Fixture',
  }
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      localStorage.clear();
      localStorage.setItem('config/language', 'en');
      localStorage.setItem('config/split-overview-page', 'true');
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([seed]))});
      localStorage.setItem('setup/active-uuid', 'local-prizrak');
    `,
  })
  await page.goto(assetServer.url + '#/overview')
  await until(() => visible(normalPanel), 'diagnostics did not appear in Overview')
  await page.evaluate(`document.querySelector('${normalPanel}').open = true`)
  await until(
    async () => (await value(normalPanel, 'diag-core-api')) === 'Responding',
    'healthy core state not shown',
  )
  await until(
    async () => (await value(normalPanel, 'diag-proxy-providers'))?.startsWith('Not supported'),
    'missing provider endpoint not distinguished',
  )
  await until(
    async () => (await value(normalPanel, 'diag-rule-providers'))?.startsWith('No data'),
    'empty rule providers not distinguished',
  )
  await until(
    async () => (await value(normalPanel, 'diag-smart-weights')) === 'No data',
    'core without Smart groups should have no weights',
  )

  await until(() => connectionStreams > 0, 'initial connection stream did not open')

  // Kill the stream and simulate the controller briefly going offline.
  versionOffline = true
  mock.dropStreams()
  await until(() => visible(offlinePanel), 'diagnostics not accessible when controller is offline')
  await page.evaluate(`document.querySelector('${offlinePanel}').open = true`)
  await until(
    async () => (await value(offlinePanel, 'diag-core-api')) === 'No response',
    'controller outage was not distinguished',
  )

  await page.evaluate(
    `document.querySelector('${offlinePanel} [data-testid=asclash-luci] button').click()`,
  )
  await page.evaluate(`(() => {
    const field = document.querySelector('${offlinePanel} [data-testid=luci-base-input]')
    field.value = 'http://router.lan:8080/cgi-bin/luci'
    field.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  await page.evaluate(`document.querySelector('${offlinePanel} form button[type=submit]').click()`)
  const urls = await page.evaluate(
    `[...document.querySelectorAll('${offlinePanel} a')].map(a=>[a.href,a.rel])`,
  )
  assert.deepEqual(urls, [
    ['http://router.lan:8080/cgi-bin/luci/admin/services/asclash/status', 'noopener noreferrer'],
    [
      'http://router.lan:8080/cgi-bin/luci/admin/services/asclash/diagnostics',
      'noopener noreferrer',
    ],
  ])

  // The core can reply while one provider endpoint still fails.
  providerError = true
  versionOffline = false
  await until(
    async () =>
      (await value(offlinePanel, 'diag-core-api')) === 'Responding' &&
      (await value(offlinePanel, 'diag-proxy-providers'))?.startsWith('Request failed'),
    'core and provider failures are not separated',
  )
  providerError = false
  await until(async () => !(await visible(offlinePanel)), 'dashboard did not recover')
  await until(async () => {
    const rows = await value(normalPanel, 'diag-events')
    return rows?.includes('Dashboard reconnected') && rows.includes('Dashboard lost its connection')
  }, 'session event history is incomplete')
  console.log('✓ Core vs provider status, reconnection history, and local LuCI link settings')
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assetServer.close()])
}
