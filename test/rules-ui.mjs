import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const rules = [
  { type: 'DomainSuffix', payload: 'alpha.example', proxy: 'DIRECT' },
  { type: 'DomainSuffix', payload: 'beta.example', proxy: 'REJECT' },
  { type: 'IPCIDR', payload: '192.0.2.0/24', proxy: 'DIRECT' },
]
const writes = []
const mock = await createMockServer({
  groups: 1,
  nodes: 1,
  connections: 0,
  beforeRequest(req, res, path) {
    if (req.method !== 'GET') writes.push([req.method, path])
    if (path !== '/rules') return false
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/json' })
    res.end(JSON.stringify({ rules }))
    return true
  },
})
const profile = {
  uuid: 'rules',
  type: 'clash',
  protocol: 'http',
  host: '127.0.0.1',
  port: String(mock.port),
  password: '',
  secondaryPath: '',
}
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
try {
  for (const width of [1440, 360]) {
    const page = await browser.newPage({ width, height: 850, mobile: width === 360 })
    try {
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear()
          localStorage.setItem('config/language', '${width === 360 ? 'ru-RU' : 'en-US'}')
          localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))})
          localStorage.setItem('setup/active-uuid', 'rules')`,
      })
      await page.goto(assets.url + '#/rules')
      const expectRows = async (indexes) => {
        const elapsed = await waitFor(
          async () => {
            const text = await page.evaluate('document.body?.innerText || ""')
            return rules.every(({ payload }, i) => text.includes(payload) === indexes.includes(i))
          },
          { timeout: 8000 },
        )
        assert.notEqual(elapsed, null, `${width}px expected rules ${indexes}`)
      }
      await expectRows([0, 1, 2])
      for (const [query, expected] of [
        ['DOMAINsuffix direct', [0]],
        ['^beta', [1]],
        ['no-such-rule', []],
        ['[', [0, 1, 2]],
        ['ipcidr', [2]],
        ['', [0, 1, 2]],
      ]) {
        await page.evaluate(`(() => {
          const input = document.querySelector('input[placeholder$="Regex"]')
          input.value = ${JSON.stringify(query)}
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await expectRows(expected)
      }
      assert.deepEqual(writes, [])
      console.log(
        `${width}px rules: combined filters, regex, empty results, recovery and clear passed`,
      )
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assets.close()])
}
