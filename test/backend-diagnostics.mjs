import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assetServer = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
let providerMode = 'missing'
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
    if (path === '/providers/proxies') {
      if (providerMode === 'ready') return json(res, 200, { providers: mock.providers })
      return json(res, providerMode === 'failed' ? 503 : 404, {})
    }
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

  // Cache a successful provider result from the actual Proxies view before the outage.
  providerMode = 'ready'
  await page.evaluate("location.hash = '/proxies'")
  const providerTab = `[...document.querySelectorAll('button')].find(item => /Proxy provider/i.test(item.textContent))`
  await until(() => page.evaluate(`!!(${providerTab})`), 'providers did not become available')
  await page.evaluate("location.hash = '/overview'")
  await until(() => visible(normalPanel), 'overview not visible after provider load')
  await page.evaluate(`document.querySelector('${normalPanel}').open = true`)
  await until(
    async () => (await value(normalPanel, 'diag-proxy-providers'))?.startsWith('Available'),
    'provider success not observed',
  )

  await until(
    async () => (await value(normalPanel, 'diag-connection-feed')) === 'Receiving data',
    'initial connection feed did not receive data',
  )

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

  // The core and the live data must recover even while an optional provider fails.
  const streamsBeforeRecovery = connectionStreams
  providerMode = 'failed'
  versionOffline = false
  await until(
    async () => !(await visible(offlinePanel)),
    'provider fault blocked dashboard recovery',
  )
  await until(
    async () =>
      (await value(normalPanel, 'diag-core-api')) === 'Responding' &&
      (await value(normalPanel, 'diag-proxy-providers'))?.startsWith('Request failed') &&
      (await value(normalPanel, 'diag-connection-feed')) === 'Receiving data',
    'core, provider and flow statuses are not independent',
  )
  assert.ok(connectionStreams > streamsBeforeRecovery)
  await until(async () => {
    const rows = await value(normalPanel, 'diag-events')
    return rows?.includes('Dashboard reconnected') && rows.includes('Dashboard lost its connection')
  }, 'session event history is incomplete')
  await page.evaluate("location.hash = '/proxies'")
  await until(() => page.evaluate(`!!(${providerTab})`), 'cached providers were dropped')
  await page.evaluate(`(${providerTab}).click()`)
  await until(
    () =>
      page.evaluate(
        `document.querySelector('[data-testid=provider-transport-proxyProviders]')?.innerText.includes('Showing the last received data')`,
      ),
    'cached provider data was not labelled as such',
  )
  assert.equal(await visible(offlinePanel), false)
  console.log('✓ Core vs provider status, reconnection history, and local LuCI link settings')
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assetServer.close()])
}
