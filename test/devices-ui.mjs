import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const writes = []
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const mock = await createMockServer({
  groups: 1,
  nodes: 1,
  connections: 4,
  beforeRequest(req, res, path) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) writes.push([req.method, path])
    return false
  },
})
const other = await createMockServer({ groups: 1, nodes: 1, connections: 1 })
other.activeConnections[0].metadata.sourceIP = '10.10.0.6'
const [direct, proxy, ipv6, local] = mock.activeConnections
direct.chains = ['DIRECT']
proxy.chains = [proxy.chains[0], 'Group-000-' + 'long-route'.repeat(20)]
ipv6.metadata.sourceIP = '2001:db8::12'
local.metadata.sourceIP = '127.0.0.1'
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const profiles = [mock, other].map((server, index) => ({
  uuid: index ? 'B' : 'A',
  type: 'clash',
  protocol: 'http',
  host: '127.0.0.1',
  port: String(server.port),
  password: '',
  secondaryPath: '',
}))
try {
  for (const width of [1440, 360]) {
    const page = await browser.newPage({ width, height: 850, mobile: width === 360 })
    const until = async (expr, msg) =>
      assert.notEqual(await waitFor(() => page.evaluate(expr), { timeout: 12000 }), null, msg)
    const click = (selector) => page.evaluate(`document.querySelector('${selector}').click()`)
    const search = (value) =>
      page.evaluate(
        `(()=>{const input=document.querySelector('[data-testid=devices-page] input');input.value='${value}';input.dispatchEvent(new Event('input',{bubbles:true}))})()`,
      )
    const checkRows = async (kind) => {
      const metrics =
        await page.evaluate(`[...document.querySelectorAll('[data-testid=device-${kind}]')].map(row => ({
        height: row.offsetHeight,
        fits: row.scrollWidth <= row.clientWidth && row.getBoundingClientRect().right <= innerWidth,
        text: row.innerText,
      }))`)
      assert.ok(metrics.length)
      console.log(
        width,
        kind,
        'row heights',
        metrics.map((row) => row.height),
      )
      for (const row of metrics) {
        assert.ok(row.fits && row.height <= (width === 360 ? 80 : 56), JSON.stringify(row))
        assert.match(row.text, /↓[\s\S]+↑/)
      }
    }
    const cards = "document.querySelectorAll('[data-testid=device-card]')"
    const client = '[data-ip="192.168.1.2"]'
    try {
      mock.activeConnections.splice(0, mock.activeConnections.length, direct, proxy, ipv6, local)
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear();
    localStorage.setItem('config/language','${width === 360 ? 'ru-RU' : 'en-US'}');
    localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify(profiles))});
    localStorage.setItem('setup/active-uuid','A');
    localStorage.setItem('config/source-ip-label-list','[{"key":"192.168.1.2","label":"TV"}]');`,
      })
      await page.goto(assets.url + '#/connections')
      const nav =
        width === 360
          ? "[...document.querySelectorAll('.tab-bar-item')].find(el=>el.innerText.includes('Устройства'))"
          : "document.querySelector('[data-nav-key=devices]')"
      await until('!!(' + nav + ')', 'devices navigation missing')
      await page.evaluate('(' + nav + ').click()')
      await until(cards + '.length===2', 'expected two client cards')
      assert.ok(
        await page.evaluate(`(() => {
        const heading=document.querySelector('[data-testid=devices-page] h1')
        const bar=heading.parentElement
        const box=bar.getBoundingClientRect()
        const controls=[heading, ...document.querySelectorAll('[data-testid=devices-page] input, [data-testid=devices-page] select')]
        return parseFloat(getComputedStyle(bar).borderRadius)>0 &&
          controls.length===4 && controls.every(el=>{
            const r=el.getBoundingClientRect()
            return r.left>=box.left+8 && r.right<=box.right-8 && r.top>=box.top+8 && r.bottom<=box.bottom-8
          }) && bar.nextElementSibling.getBoundingClientRect().top>=box.bottom+8
      })()`),
        'device controls need padding inside one rounded header',
      )
      if (width >= 768) {
        assert.ok(
          await page.evaluate(`['[data-testid=device-card] > :first-child', '[data-testid=device-counts]'].every(selector=>{
          const [a,b]=document.querySelectorAll(selector)
          return Math.abs(a.getBoundingClientRect().top-b.getBoundingClientRect().top)<1
        })`),
          'device names and counters should align across cards with and without labels',
        )
      }
      assert.ok(await page.evaluate("document.body.innerText.includes('2001:db8::12')"))
      assert.match(
        await page.evaluate(
          `document.querySelector('${client} [data-testid=device-routes]').innerText`,
        ),
        /DIRECT 1/,
      )
      assert.match(
        await page.evaluate(
          `document.querySelector('${client} [data-testid=device-routes]').innerText`,
        ),
        /(Proxy|Прокси) 1/,
      )
      await search('tv')
      await until(cards + '.length===1', 'device search failed')
      await click(client)
      await until(
        "document.querySelectorAll('[data-testid=device-connection]').length===2",
        'device detail failed',
      )
      await until(
        "document.querySelectorAll('[data-testid=device-history] canvas,[data-testid=device-history] svg').length>=2",
        'device rate charts absent',
      )
      await checkRows('connection')
      assert.ok(
        await page.evaluate(
          "!!document.querySelector('[data-testid=device-connection] [title*=long-route]')",
        ),
        'full route should remain available',
      )
      mock.activeConnections.splice(0, 1)
      await until(
        "document.querySelector('[data-testid=device-counts]')?.innerText.match(/(Closed|Закрытые) · 1/)?.length>0",
        'closed connection missing',
      )
      await click('[data-view=domains]')
      await until(
        "document.querySelectorAll('[data-testid=device-group]').length===2",
        'domain groups missing',
      )
      await checkRows('group')
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=device-group]')].find(el=>el.innerText.includes('example-1.com')).click()",
      )
      await until(
        "document.querySelectorAll('[data-testid=device-connection]').length===1 && document.querySelector('[data-testid=device-connection]').innerText.includes('example-1.com')",
        'domain drilldown failed',
      )
      await click('[data-testid=clear-device-group]')
      await click('[data-view=routes]')
      await until(
        "document.querySelectorAll('[data-testid=device-group]').length===2",
        'route groups missing',
      )
      await checkRows('group')
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=device-group]')].find(el=>el.innerText.includes('DIRECT')).click()",
      )
      await until(
        "document.querySelectorAll('[data-testid=device-connection]').length===1 && document.querySelector('[data-testid=device-connection]').innerText.includes('example-0.com')",
        'DIRECT drilldown failed',
      )
      await click('[data-testid=clear-device-group]')
      await click('[data-view=sessions]')
      await page.evaluate(
        "const select=document.querySelector('[data-testid=session-state]');select.value='active';select.dispatchEvent(new Event('change'))",
      )
      await until(
        "document.querySelectorAll('[data-testid=device-connection]').length===1 && document.querySelector('[data-testid=device-connection]').innerText.includes('example-1.com')",
        'live sessions missing',
      )
      await page.evaluate("select.value='all';select.dispatchEvent(new Event('change'))")
      await search('example-0.com')
      await until(
        "document.querySelectorAll('[data-testid=device-connection]').length===1",
        'domain filter failed',
      )
      assert.ok(
        await page.evaluate(
          "document.querySelector('[data-testid=devices-page]').scrollWidth<=innerWidth",
        ),
      )
      await click('[data-testid=device-connection]')
      await until(
        "document.querySelector('[data-testid=route-domain]')?.textContent.trim()==='example-0.com'",
        'inspector did not open',
      )
      await page.evaluate(
        `localStorage.setItem('setup/active-uuid','B'); window.dispatchEvent(new StorageEvent('storage',{key:'setup/active-uuid',oldValue:'A',newValue:'B',storageArea:localStorage}))`,
      )
      await until(
        "document.body.innerText.includes('10.10.0.6') && !document.body.innerText.includes('192.168.1.2') && !document.querySelector('[data-testid=connection-route]')",
        'stale device after profile switch',
      )
      assert.deepEqual(writes, [])
      console.log(
        width,
        'devices: active, closed, IPv6, filtering, route inspector and profile isolation passed',
      )
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), other.close(), assets.close()])
}
