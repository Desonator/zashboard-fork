import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const forbidden = []
const group = 'Group-000'
const node = 'Node-001 🇭🇰'
const mock = await createMockServer({
  groups: 3,
  nodes: 3,
  connections: 2,
  beforeRequest(req, res, path) {
    if (
      !['GET', 'OPTIONS', 'HEAD'].includes(req.method) ||
      path.endsWith('/delay') ||
      path.includes('/healthcheck')
    )
      forbidden.push([req.method, path])
    if (path !== '/group/weights') return false
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    res.end(
      JSON.stringify({
        weights: {
          [group]: [{ Name: node, Rank: 'Best', Weight: 85 }],
          'Group-001': staleWeights ? [{ Name: 'Removed', Rank: 'Best', Weight: 99 }] : null,
        },
      }),
    )
    return true
  },
})
let staleWeights = false
const plain = await createMockServer({ groups: 1, nodes: 1, connections: 0 })
Object.assign(mock.proxies[group], {
  type: 'Smart',
  fixed: 'DIRECT',
  testUrl: 'https://example.invalid/health',
})
Object.assign(mock.proxies['Group-001'], { type: 'Smart', all: [] })
const url = mock.proxies[group].testUrl
const second = mock.nodeNames[0]
const longGroup = 'Smart-' + 'LongName'.repeat(12)
mock.proxies[longGroup] = { ...mock.proxies['Group-002'], name: longGroup }
delete mock.proxies['Group-002']
Object.assign(mock.proxies[longGroup], { type: 'Smart', all: [second], testUrl: url })
mock.proxies[second].extra[url] = {
  history: [10, 20, 30, 40, 50, 0, 60, 80, 100, 0].map((delay) => ({
    delay,
    time: new Date().toISOString(),
  })),
}
mock.proxies[node].extra[url] = {
  alive: true,
  history: [25, 40, 50, 0].map((delay) => ({ delay, time: new Date().toISOString() })),
}
mock.activeConnections[0].chains = ['DIRECT', group]
mock.activeConnections[0].download = 2000000
mock.activeConnections[1].chains = [node, group]
const profiles = [mock, plain].map((server, i) => ({
  uuid: i ? 'B' : 'A',
  type: 'clash',
  protocol: 'http',
  host: '127.0.0.1',
  port: String(server.port),
  password: '',
  secondaryPath: '',
}))
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
try {
  for (const width of [1440, 360]) {
    // Exercise both a genuinely empty response and weights for a removed node.
    staleWeights = width === 360
    const page = await browser.newPage({ width, height: 900, mobile: width === 360 })
    try {
      const until = async (expr, msg) =>
        assert.notEqual(await waitFor(() => page.evaluate(expr), { timeout: 10000 }), null, msg)
      const read = (id) => page.evaluate(`document.querySelector('[data-testid=${id}]')?.innerText`)
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear();
 localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify(profiles))});
 localStorage.setItem('setup/active-uuid','A');
 localStorage.setItem('config/language','${width === 360 ? 'ru-RU' : 'en-US'}');
 localStorage.setItem('config/show-smart-status-bar','${width === 360}');
 localStorage.setItem('cache/smart-weight-history:A',JSON.stringify([{groupName:'Group-000',nodeName:'Node-001 🇭🇰',weight:45,rank:'Old',time:Date.now()-10000}]));`,
      })
      await page.goto(assets.url + '#/proxies')
      const open = "document.querySelector('[data-testid=smart-analytics-open]')"
      await until('!!' + open, 'analytics action absent')
      await page.evaluate(open + '.click()')
      await until(
        "document.querySelector('[data-testid=smart-usage]')?.innerText.includes('50%')",
        'chain attribution missing',
      )
      assert.match(await read('smart-score'), /85/)
      assert.match(await read('smart-fixed'), /DIRECT/)
      assert.match(await read('smart-last'), /Ошибка|Failed/)
      assert.match(await read('smart-alive'), /Доступен|Available/)
      assert.match(await read('smart-success'), /75%/)
      await page.evaluate("document.querySelector('[data-testid=smart-member] summary').click()")
      await until(
        "document.querySelectorAll('[data-testid=weight-change]').length===2",
        'weight history absent',
      )
      assert.equal(
        await page.evaluate("document.querySelectorAll('[data-testid=probe-trend] span').length"),
        4,
      )
      await page.evaluate(
        "document.querySelector('[data-testid=smart-comparison] summary').click()",
      )
      await until(
        "document.querySelectorAll('[data-testid=smart-window]').length===2 && !!document.querySelector('[data-testid=smart-target-warning]')",
        'comparison missing',
      )
      assert.match(await read('smart-success-trend'), /100% → 60%/)
      assert.match(await read('smart-delay-trend'), /30 ms → 80 ms/)
      assert.ok(await read('smart-short'))
      await page.evaluate(
        `(()=>{const el=document.querySelector('[data-testid=smart-comparison] select');el.value='${longGroup}';el.dispatchEvent(new Event('change',{bubbles:true}))})()`,
      )
      await until(
        "!document.querySelector('[data-testid=smart-target-warning]') && document.querySelectorAll('[data-testid=smart-success-trend]').length===2",
        'same target group without weights',
      )
      assert.match(
        await page.evaluate("document.querySelectorAll('[data-testid=smart-window]')[1].innerText"),
        /100% → 60%/,
      )
      assert.ok(
        await page.evaluate(
          "(()=>{const el=document.querySelector('[data-testid=smart-analytics]');return el.clientWidth>0&&el.scrollWidth<=el.clientWidth+1})()",
        ),
      )
      await page.evaluate(`(()=>{
        const sort=document.querySelectorAll('[data-testid=smart-analytics] select')[1]
        sort.value='traffic'
        sort.dispatchEvent(new Event('change',{bubbles:true}))
      })()`)
      await until(
        "document.querySelector('[data-testid=smart-member]')?.dataset.node==='DIRECT'",
        'traffic order followed weight instead',
      )
      await page.evaluate(`(()=>{
        const search=document.querySelector('[data-testid=smart-analytics] input')
        search.value='node-001'
        search.dispatchEvent(new Event('input',{bubbles:true}))
      })()`)
      await until(
        "document.querySelectorAll('[data-testid=smart-member]').length===1",
        'member search failed',
      )
      await page.evaluate(
        "(()=>{const el=document.querySelector('[data-testid=smart-analytics] select');el.value='Group-001';el.dispatchEvent(new Event('change',{bubbles:true}))})()",
      )
      await until(
        "!!document.querySelector('[data-testid=smart-notice]')&&!document.querySelector('[data-testid=smart-member]')",
        'stale members on empty group',
      )
      await page.evaluate(
        `localStorage.setItem('setup/active-uuid','B');window.dispatchEvent(new StorageEvent('storage',{key:'setup/active-uuid',oldValue:'A',newValue:'B',storageArea:localStorage}))`,
      )
      await until(
        "!document.querySelector('[data-testid=smart-analytics-open]')&&!document.querySelector('[data-testid=smart-analytics]')&&!!document.querySelector('[data-group-name]')",
        'profile isolation failed',
      )
      assert.deepEqual(forbidden, [])
      console.log(
        width,
        'Smart analytics: weights, exact probes, pin, traffic, trends, empty group and plain profile passed',
      )
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), plain.close(), assets.close()])
}
