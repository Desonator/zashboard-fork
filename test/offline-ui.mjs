import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'

// Run inside the page so both fonts use the same rasterizer and device scale.
async function checkFlags(reference) {
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 80
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  function render(family, text, size) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.font = size + 'px ' + family
    ctx.fillText(text, 4, size + 4)
    return {
      width: ctx.measureText(text).width,
      pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
    }
  }
  for (const family of ['NotoEmoji', 'Twemoji']) {
    for (const flag of ['🇷🇺', '🇯🇵', '🇧🇷']) {
      const { pixels } = render(family, flag, 32)
      let colored = false
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] && (pixels[i] !== pixels[i + 1] || pixels[i] !== pixels[i + 2])) {
          colored = true
          break
        }
      }
      if (!colored) throw new Error(family + ' missing color glyph for ' + flag)
    }
  }
  if (!reference) return
  const font = new FontFace(
    'ReferenceFlags',
    Uint8Array.from(atob(reference), (c) => c.charCodeAt(0)),
  )
  document.fonts.add(await font.load())
  const flags = []
  for (let a = 0; a < 26; a++) {
    for (let b = 0; b < 26; b++) flags.push(String.fromCodePoint(0x1f1e6 + a, 0x1f1e6 + b))
  }
  for (const code of ['gbeng', 'gbsct', 'gbwls']) {
    flags.push(
      String.fromCodePoint(0x1f3f4, ...Array.from(code, (c) => 0xe0000 + c.charCodeAt(0)), 0xe007f),
    )
  }
  let count = 0
  for (const size of [14, 24, 48]) {
    for (const flag of flags) {
      const a = render('ReferenceFlags', flag, size)
      const b = render('NotoEmoji', flag, size)
      if (a.width !== b.width || a.pixels.some((v, i) => v !== b.pixels[i])) {
        throw new Error('Flag rendering changed at ' + size + 'px for ' + flag)
      }
      count++
    }
  }
  return count
}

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
        const reference = process.env.ZASHBOARD_REFERENCE_FLAGS
        const encoded = reference ? readFileSync(reference, 'base64') : null
        const count = await page.evaluate(`(${checkFlags})(${JSON.stringify(encoded)})`)
        if (reference) console.log(count, 'flag pixel and width comparisons passed')
        console.log('Offline /ui/ starts in a new tab and both flag fonts render in color')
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
