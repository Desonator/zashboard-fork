import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const writes = []
const mock = await createMockServer({
  groups: 1,
  nodes: 2,
  connections: 3,
  beforeRequest(req, res, path) {
    if (req.method !== 'GET') writes.push([req.method, path])
    return false
  },
})
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({
  port,
})
const browser = await connectBrowser(port)
const cards = [
  'ChartsCard',
  'EarthGlobeCard',
  'NetworkCard',
  'ProviderTrafficOverview',
  'TopologyCharts',
  'ConnectionHistory',
  'RuleHitCountCard',
  'HonkStatsCard',
]
const seed = {
  'setup/api-list': JSON.stringify([
    {
      uuid: 'demo',
      type: 'clash',
      protocol: 'http',
      host: '127.0.0.1',
      port: String(mock.port),
      password: '',
      secondaryPath: '',
    },
  ]),
  'setup/active-uuid': 'demo',
  'config/language': 'en-US',
  'config/auto-theme': 'false',
  'config/default-theme': 'light',
  'config/earth-projection': '3d',
  'config/log-retention-limit': '2',
  'config/overview-card-order': JSON.stringify(
    cards.map((card, i) => ({ card, visible: i < 2 || card === 'TopologyCharts' })),
  ),
}
try {
  for (const width of [1440, 360]) {
    const page = await browser.newPage({ width, height: 900, mobile: width === 360 })
    const until = async (expr) => {
      if ((await waitFor(() => page.evaluate(expr), { timeout: 15000 })) === null) {
        assert.fail(expr + '\n' + (await page.evaluate('document.body.innerText.slice(0,500)')))
      }
    }
    const click = async (selector) => {
      const el = `document.querySelector(${JSON.stringify(selector)})`
      await until('!!' + el)
      await page.evaluate(el + '.click()')
    }
    const select = async (key, label) => {
      await click(`[data-setting-key$=".${key}"] button[role=combobox]`)
      const option = `[...document.querySelectorAll('[role=option]')].find(el=>el.innerText.trim()===${JSON.stringify(label)})`
      await until('!!' + option)
      await page.evaluate(option + '.click()')
    }
    try {
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `
        if(!sessionStorage.seeded){
          localStorage.clear()
          Object.assign(localStorage,${JSON.stringify(seed)})
          sessionStorage.seeded='1'
        }`,
      })
      await page.goto(assets.url + '#/overview')
      await until(`document.querySelectorAll('.charts-card canvas').length >= 3 &&
        [...document.querySelectorAll('.charts-card .text-3xl')].slice(0,2).every(el=>parseFloat(el.innerText)>0)`)
      await click('[aria-label="Pause topology updates"]')
      await click('[aria-label="Resume topology updates"]')
      assert.equal(await page.evaluate("document.querySelectorAll('.earth-globe-card').length"), 0)
      assert.equal(await page.evaluate("localStorage.getItem('config/earth-projection')"), null)
      assert.deepEqual(
        await page.evaluate("JSON.parse(localStorage.getItem('config/overview-card-order'))"),
        [
          { card: 'NetworkSummary', visible: true },
          ...JSON.parse(seed['config/overview-card-order']).filter(
            ({ card }) => card !== 'EarthGlobeCard',
          ),
        ],
      )
      await page.evaluate("location.hash='/logs'")
      await until(`!!document.querySelector('input[placeholder$="Regex"]')`)
      for (const payload of ['expired-row', 'alpha-row', 'beta-row']) {
        mock.sendStreamFrame('/logs', JSON.stringify({ type: 'info', payload }))
        await until(`document.body.innerText.includes('${payload}')`)
      }
      await until(
        `!document.body.innerText.includes('expired-row') && document.body.innerText.includes('alpha-row')`,
      )
      for (const query of ['beta', '']) {
        await page.evaluate(`(()=>{
          const input=document.querySelector('input[placeholder$="Regex"]')
          input.value='${query}'
          input.dispatchEvent(new Event('input',{bubbles:true}))
        })()`)
        await until(
          `document.body.innerText.includes('beta-row') && document.body.innerText.includes('alpha-row')===${!query}`,
        )
      }
      await click('button.join-item[role=combobox]')
      const options = "[...document.querySelectorAll('[role=option]')]"
      await until(`${options}.some(el=>el.innerText.trim()==='alpha-row')`)
      assert.deepEqual(await page.evaluate(`${options}.map(el=>el.innerText.trim())`), [
        'All',
        'info',
        'alpha-row',
        'beta-row',
      ])
      await page.evaluate(`${options}.find(el=>el.innerText.trim()==='alpha-row').click()`)
      await until(
        "document.body.innerText.includes('alpha-row') && !document.body.innerText.includes('beta-row')",
      )
      await page.evaluate("location.hash='/settings?section=generalSettings'")
      await select('language', 'Русский')
      await select('defaultTheme', 'dark')
      const applied = `document.documentElement?.dataset.theme==='dark' &&
        document.querySelector('[data-setting-key$=".language"]')?.innerText.includes('Язык')`
      await until(applied)
      await page.evaluate('window.beforeReload=true')
      await page.reload()
      await until('!window.beforeReload && ' + applied)
      assert.deepEqual(writes, [])
      console.log(
        width,
        'charts, saved card migration, topology pause and resume, bounded logs, filter and saved appearance passed',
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
