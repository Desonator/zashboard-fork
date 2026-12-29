import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
let stopped = false
try {
  for (const offline of [false, true]) {
    const page = await browser.newPage()
    try {
      await page.call('Network.setBypassServiceWorker', { bypass: false })
      await page.call('Network.setCacheDisabled', { cacheDisabled: true })
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.goto(assets.url + '#/setup')
      assert.notEqual(
        await waitFor(() =>
          page.evaluate(`!!document.querySelector('input[placeholder="127.0.0.1"]')`),
        ),
        null,
        offline ? 'Offline setup did not render' : 'Initial setup did not render',
      )
      if (!offline) {
        assert.notEqual(
          await waitFor(() =>
            page.evaluate(
              `navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')`,
            ),
          ),
          null,
          'PWA never activated',
        )
        await assets.close()
        stopped = true
      } else {
        assert.equal(await page.evaluate('navigator.serviceWorker.controller?.state'), 'activated')
        for (const family of ['Twemoji', 'NotoEmoji']) {
          assert.equal(
            await page.evaluate(
              `document.fonts.load('16px ${family}','🇷🇺').then(f=>f.length>0,()=>false)`,
            ),
            true,
            `${family} unavailable offline`,
          )
        }
        console.log('Offline /ui/ starts in a new tab and both flag fonts load without the server')
      }
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  if (!stopped) await assets.close()
}
