import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const requests = []
const mock = await createMockServer({
  groups: 11,
  nodes: 10,
  providers: 1,
  connections: 0,
  beforeRequest(req, res, path) {
    requests.push({ path, method: req.method })
    return false
  },
})
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const page = await browser.newPage()
const group = (i) => 'Group-' + String(i).padStart(3, '0')
const nodes = mock.nodeNames
const nested = [[6, 9], [10], [10], [], [], [], [7, 8], [], [], [], []]
const sizes = [10, 10, 10, 10, 10, 4, 0, 6, 4, 10, 10]
const pingConfig = {
  httpMethod: 'GET',
  destination: 'http://127.0.0.1:1/check',
  timeout: 4000,
  interval: 60,
  sampling: 1,
}
const button = '[data-testid=test-all-proxies]'
const ready = async (fn) => assert.notEqual(await waitFor(fn, { timeout: 12000 }), null)
const probes = () =>
  requests.filter((r) => r.path.endsWith('/healthcheck') || r.path.endsWith('/delay'))
const mass = async (force = false) => {
  const start = probes().length
  await page.evaluate(
    `document.querySelector('${button}').dispatchEvent(new MouseEvent('click',{shiftKey:${force}}))`,
  )
  await ready(() => page.evaluate(`!document.querySelector('${button} .loading')`))
  return probes()
    .slice(start)
    .map((r) => r.path)
}
try {
  assert.equal(
    sizes.reduce((a, b) => a + b),
    84,
  )
  assert.equal(nested.flat().length, 6)
  for (const [i, size] of sizes.entries()) {
    const all = i === 8 ? nodes.slice(6) : nodes.slice(0, size)
    all.push(...nested[i].map(group))
    if (i === 3 || i === 4) all.push('DIRECT')
    Object.assign(mock.proxies[group(i)], {
      all,
      now: all[0],
      type: i < 6 ? 'Selector' : [6, 9].includes(i) ? 'Fallback' : 'Smart',
      fixed: '',
      expectedStatus: i < 6 ? undefined : '204',
      pingConfig,
    })
  }
  await fetch(mock.url + '/__mock/control', {
    method: 'POST',
    body: JSON.stringify({ stableLatency: true }),
  })
  const profile = {
    uuid: 'routes',
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    secondaryPath: '',
  }
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `
    localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify([profile]))})
    localStorage.setItem('setup/active-uuid','routes')
    localStorage.setItem('config/language','en')
  `,
  })
  await page.goto(assets.url + '#/proxies')
  await ready(() => page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"))
  const batches = [await mass(), await mass(), await mass()]
  assert.deepEqual(
    batches.map((b) => b.length),
    [10, 0, 0],
  )
  assert.equal(new Set(batches[0]).size, 10)
  assert.ok(batches[0].every((path) => path.startsWith('/providers/proxies/')))
  const full = await mass(true)
  assert.equal(full.length, 16)
  assert.equal(full.filter((path) => path.startsWith('/proxies/Group-')).length, 5)
  assert.ok(full.includes('/proxies/DIRECT/delay'))
  const start = probes().length
  mock.proxies[group(9)].now = nodes[3]
  await page.evaluate(
    "document.querySelector('[data-group-name=Group-000] .collapse-motion-header .latency-tag').click()",
  )
  await ready(() => probes().length >= start + 2)
  assert.deepEqual(
    probes()
      .slice(start)
      .map((r) => r.path)
      .sort(),
    ['/proxies/Group-006/delay', '/proxies/Group-009/delay'],
  )
  assert.ok(!requests.some((r) => ['DELETE', 'PUT', 'PATCH'].includes(r.method)))
  await ready(() =>
    page.evaluate(
      "!document.querySelector('[data-group-name=Group-000] .collapse-motion-header .loading')",
    ),
  )
  // A backend may supply a fully described sample. The ordinary time/delay
  // pair from a different node must not be treated as proof of compatibility.
  const url = mock.providers['provider-0'].testUrl
  const row = { time: new Date().toISOString(), delay: 46 }
  mock.proxies[nodes[0]].extra[url] = {
    alive: true,
    history: [{ ...row, timeout: 5000, expectedStatus: 204, httpMethod: 'HEAD', pingConfig }],
  }
  mock.proxies[nodes[1]].extra[url] = { alive: true, history: [row] }
  await page.goto(assets.url + '?evidence=1#/proxies')
  await ready(() => page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"))
  const reused = await mass()
  assert.equal(reused.length, 9)
  assert.ok(reused.every((path) => !decodeURIComponent(path).includes(nodes[0])))
  assert.equal((await mass(true)).length, 16)
  pingConfig.destination = 'http://127.0.0.1:1/changed'
  // The next forced result refreshes the profile. Discard old-profile results.
  await mass(true)
  assert.equal((await mass()).length, 10)
  assert.equal((await mass()).length, 0)
  console.log('AX6S topology: 10/0/0 ordinary, 16 forced, group probes both nested routes')
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await mock.close()
  await assets.close()
}
