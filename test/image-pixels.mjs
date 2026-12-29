import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, parse } from 'node:path'
import { connectBrowser } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'

// Decode both versions on the same browser rather than pinning a platform-specific pixel hash.
async function compareImages(urls) {
  async function decode(url) {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const width = (canvas.width = image.naturalWidth)
    const height = (canvas.height = image.naturalHeight)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(image, 0, 0)
    return { width, height, rgba: ctx.getImageData(0, 0, width, height).data }
  }
  const [a, b] = await Promise.all(urls.map(decode))
  if (a.width !== b.width || a.height !== b.height) throw new Error('Dimensions changed')
  for (let i = 0; i < a.rgba.length; i++) {
    if (a.rgba[i] !== b.rgba[i]) throw new Error('Changed RGBA byte ' + i)
  }
  return a.width * a.height
}

const reference =
  process.env.ZASHBOARD_REFERENCE_IMAGES ?? join(import.meta.dirname, '../src/assets/images')
const assets = join(DIST_DIR, 'assets')
const files = readdirSync(assets)
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
try {
  const page = await browser.newPage()
  for (const file of [
    'dae.jpg',
    'metacubex.jpg',
    'earth/background.jpg',
    'earth/earth-day.webp',
    'earth/earth-night.webp',
    'earth/earth-surface.webp',
  ]) {
    const { name, ext } = parse(file)
    const matches = files.filter((p) => p.startsWith(name + '-') && p.endsWith(ext))
    assert.equal(matches.length, 1, file)
    const mime = ext === '.jpg' ? 'image/jpeg' : 'image/webp'
    const urls = [join(reference, file), join(assets, matches[0])].map(
      (path) => 'data:' + mime + ';base64,' + readFileSync(path, 'base64'),
    )
    const pixels = await page.evaluate(`(${compareImages})(${JSON.stringify(urls)})`)
    console.log(file, pixels, 'identical pixels')
  }
  await page.close()
} finally {
  browser.close()
  await chrome.close()
}
