import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
let allowConnections = false
let attempts = 0

const mock = await createMockServer({
  groups: 2,
  nodes: 2,
  connections: 1,
  acceptUpgrade(req) {
    if (new URL(req.url, 'http://127.0.0.1').pathname !== '/connections') return true
    attempts++
    return allowConnections
  },
})
const sample = mock.activeConnections.pop()
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const page = await browser.newPage({ width: 1440, height: 900 })
const until = async (probe, message) => assert.notEqual(await waitFor(probe), null, message)
const banner = () =>
  page.evaluate("document.querySelector('[data-testid=connection-live-feed]')?.dataset.state")
const overlay = () =>
  page.evaluate("!!document.querySelector('[data-testid=backend-connection-error]')")
const visibleText = (selector, text) =>
  page.evaluate(
    `!!document.querySelector('${selector}')?.innerText.includes(${JSON.stringify(text)})`,
  )

try {
  await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
  const profile = {
    uuid: 'local-prizrak',
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    secondaryPath: '',
    label: 'Fixture',
  }
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      localStorage.clear();
      localStorage.setItem('config/language', 'en');
      localStorage.setItem('config/connection-display-style', 'table');
      localStorage.setItem('config/split-overview-page', 'true');
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
      localStorage.setItem('setup/active-uuid', 'local-prizrak');`,
  })
  await page.goto(assets.url + '#/connections')
  await until(
    async () => (await banner()) === 'unavailable',
    'missing connection stream was treated as available',
  )
  assert.ok(attempts > 0)
  assert.equal(await overlay(), false, 'initial WS failure should not disable the dashboard')
  await page.evaluate('window.feedPageMarker = true')
  const before = attempts

  // A real, empty snapshot must remove the warning without a page reload.
  allowConnections = true
  await until(
    async () => attempts > before && !(await banner()),
    'an empty but live stream did not recover',
  )
  assert.equal(await page.evaluate('window.feedPageMarker'), true)
  assert.equal(await overlay(), false)
  mock.activeConnections.push(sample)
  await until(
    () => visibleText('tbody', 'example-0.com'),
    'live connections did not reach the list',
  )
  console.log(
    '✓ An initially unavailable stream is distinguished from a live stream with zero connections',
  )
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assets.close()])
}
