import assert from 'node:assert/strict'
import { newerDashboardTag } from '../src/helper/dashboard-release.ts'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

for (const tag of ['v3.30.38', 'v3.30.9', 'v2.99.99', 'v3.31.0-rc1', 'invalid', null, 1])
  assert.equal(newerDashboardTag(tag, '3.30.38'), false)
for (const tag of ['v3.30.100', 'v3.31.0', 'v4.0.0'])
  assert.equal(newerDashboardTag(tag, '3.30.38'), true)

assert.equal(newerDashboardTag('v3.30.40', '3.30.39'), true)
assert.equal(newerDashboardTag('v3.30.40', '3.30.40'), false)
assert.equal(newerDashboardTag('v3.30.39', '3.30.40'), false)

const calls = []
let version
let fail = true
let releaseRequest
const mock = await createMockServer({
  groups: 1,
  nodes: 1,
  connections: 0,
  async beforeRequest(req, res, path) {
    if (req.method === 'GET' && path === '/version') {
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
      res.end(JSON.stringify({ version, meta: true }))
      return true
    }
    if (req.method === 'GET') return false
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push([req.method, req.url, body])
    const status = fail ? 500 : 200
    if (releaseRequest) await releaseRequest
    res.writeHead(status, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
    })
    res.end(JSON.stringify(fail ? { message: 'mock failure' } : { status: 'ok' }))
    return true
  },
})
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const profiles = ['managed', 'ordinary'].map((uuid, i) => ({
  uuid,
  type: 'clash',
  host: '127.0.0.1',
  port: String(mock.port),
  protocol: 'http',
  password: '',
  secondaryPath: '',
  ...(i ? { managementConfirmed: true } : { managedBy: 'asclash' }),
}))
const el = (id) => "document.querySelector('[data-testid=dashboard-" + id + "]')"
try {
  for (const width of [320, 1440]) {
    version = width === 320 ? 'Prizrak-Core v1.19.35' : 'v1.19.0'
    const page = await browser.newPage({ width, height: 800, mobile: width === 320 })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => page.evaluate(expr), { timeout: 9000 }), null, expr)
    const click = async (id) => {
      await until(el(id) + '?.disabled===false')
      await page.evaluate(el(id) + '.click()')
    }
    const change = async (uuid) =>
      page.evaluate(
        `(()=>{const key='setup/active-uuid',oldValue=localStorage.getItem(key),newValue='${uuid}';localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue,storageArea:localStorage}))})()`,
      )
    try {
      calls.length = 0
      fail = true
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `
 if(!sessionStorage.seeded){
 localStorage.clear()
 localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify(profiles))})
 localStorage.setItem('setup/active-uuid','managed')
 localStorage.setItem('config/language','ru-RU')
 localStorage.setItem('config/auto-upgrade','true')
 localStorage.setItem('config/display-all-features','true')
 sessionStorage.seeded='1'
 }
 sessionStorage.starts=String(Number(sessionStorage.starts||0)+1)
 const originalFetch=window.fetch
 window.tag='v99.0.0'
 window.fetch=(url,options)=>url==='https://api.github.com/repos/Desonator/zashboard-fork/releases/latest'?Promise.resolve(Response.json({tag_name:window.tag})):originalFetch(url,options)
 `,
      })
      await page.goto(assets.url + '#/settings?section=generalSettings')
      const ready = el('version') + "?.innerText.includes('v99.0.0')"
      await until(ready)
      assert.equal(await page.evaluate(el('auto') + '.checked'), false)
      assert.deepEqual(calls, [])
      assert.ok(await page.evaluate(el('install') + '.getBoundingClientRect().right<=innerWidth'))
      await page.evaluate(el('install') + '.click();' + el('install') + '.click()')
      await until("document.body.innerText.includes('mock failure')")
      assert.deepEqual(calls, [['POST', '/upgrade/ui', '']])
      await page.evaluate("window.tag='v1.0.0'")
      await click('check')
      await until(el('version') + "?.innerText.includes('v1.0.0')")
      await click('auto')
      await until(el('auto') + '.checked')
      await sleep(200)
      assert.equal(calls.length, 1)
      fail = false
      await page.evaluate("window.tag='v99.0.0'")
      await click('check')
      await until(ready)
      assert.equal(calls.length, 1, 'version check must be read-only')
      await click('auto')
      await until(el('auto') + '.checked===false')
      await click('auto')
      await until('Number(sessionStorage.starts)>1 && ' + ready)
      assert.equal(await page.evaluate(el('auto') + '.checked'), true)
      await sleep(1200)
      assert.equal(calls.length, 2, 'automatic update loop')
      await change('ordinary')
      await until(el('auto') + '?.checked===false && ' + ready)
      let unblock
      releaseRequest = new Promise((resolve) => {
        unblock = resolve
      })
      try {
        await click('install')
        assert.notEqual(await waitFor(() => calls.length === 3, { timeout: 5000 }), null)
        await change('managed')
        await until(el('auto') + '?.checked===true && ' + ready)
      } finally {
        unblock()
        releaseRequest = undefined
      }
      await sleep(1350)
      assert.equal(
        await page.evaluate('sessionStorage.starts'),
        '2',
        'stale success reloaded another profile',
      )
      await click('auto')
      await until(el('auto') + '.checked===false')
      assert.deepEqual(calls, Array(3).fill(['POST', '/upgrade/ui', '']))
      console.log(width, 'manual, failure, fresh release, opt-in, deduplication, profile switch')
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([assets.close(), mock.close()])
}
