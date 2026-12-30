import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockDaeServer } from './mock-dae-server.mjs'
import { createMockServer } from './mock-server.mjs'

const requests = []
let providerOnly = false
let failedRequest = false
const mock = await createMockServer({
  groups: 11,
  nodes: 10,
  providers: 1,
  connections: 0,
  beforeRequest(req, res, path) {
    requests.push({ path, method: req.method })
    if (failedRequest && (path.endsWith('/delay') || path.endsWith('/healthcheck'))) {
      // Automatic checks succeed while every dashboard request fails.
      for (const node of mock.nodeNames) {
        mock.proxies[node].extra[mock.providers['provider-0'].testUrl] = {
          alive: true,
          history: [{ time: new Date().toISOString(), delay: 33 }],
        }
      }
      res.writeHead(503, { 'access-control-allow-origin': '*' })
      res.end('{}')
      return true
    }
    if (providerOnly && path === '/proxies') {
      const proxies = { ...mock.proxies }
      for (const name of mock.nodeNames) delete proxies[name]
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
      res.end(JSON.stringify({ proxies }))
      return true
    }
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
  const testUrl = mock.providers['provider-0'].testUrl
  for (const n of nodes) {
    mock.proxies[n].extra[testUrl] = {
      alive: true,
      history: [90, 80, 71, 63, 0, 51, 42].map((delay, i) => ({
        time: new Date(Date.now() - (7 - i) * 111000).toISOString(),
        delay,
      })),
    }
  }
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
    localStorage.setItem('config/speedtest-mode','core')
  `,
  })
  await page.goto(assets.url + '#/proxies')
  await ready(() => page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"))
  const header = '[data-group-name=Group-000] .collapse-motion-header'
  const tag = '[data-group-name=Group-000] .proxies-scrollable-parent .latency-tag'
  await page.evaluate(`document.querySelector('${header}').click()`)
  await ready(() => page.evaluate(`!!document.querySelector('${tag}')`))
  assert.equal(
    await page.evaluate(`document.querySelector('${tag}').dataset.healthState`),
    'passed',
  )
  await page.evaluate(
    `document.querySelector('${tag}').dispatchEvent(new MouseEvent('mouseenter'))`,
  )
  await ready(() => page.evaluate("!!document.querySelector('.tippy-content')"))
  const rows = await page.evaluate(
    "Array.from(document.querySelector('.tippy-content').firstElementChild.children, row=>Array.from(row.children,cell=>cell.textContent))",
  )
  assert.deepEqual(
    rows.map((row) => row[1]),
    ['42 ms', '51 ms', '×', '63 ms', '71 ms'],
  )
  assert.ok(rows.every((row) => row.length === 2 && /^\d{2}:\d{2}:\d{2}$/.test(row[0])))
  const historyButton = '[data-group-name=Group-000] [data-testid=probe-details-open]'
  await page.evaluate(`document.querySelector('${historyButton}').click()`)
  await ready(() =>
    page.evaluate(
      "document.querySelector('[data-testid=probe-details]')?.innerText.includes('Passed · 6 of 7 (86%)')",
    ),
  )
  const details = await page.evaluate(
    "document.querySelector('[data-testid=probe-details]').innerText",
  )
  assert.match(details, /Core interval · 60s/)
  assert.match(details, /Last probe ·/)
  assert.ok(details.includes(testUrl) && details.includes('90 ms'))
  await page.evaluate(
    "document.querySelector('[role=dialog].modal-open [aria-label=close]').click()",
  )
  await ready(() => page.evaluate("!document.querySelector('[data-testid=probe-details]')"))
  assert.equal(probes().length, 0)
  await page.evaluate(`document.querySelector('${header}').click()`)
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
  const smart = mock.proxies[group(10)]
  smart.now = nodes[5]
  smart.fixed = nodes[5]
  await page.evaluate(
    "document.querySelector('[data-group-name=Group-000] .collapse-motion-header .latency-tag').click()",
  )
  await ready(() => probes().length > start)
  assert.ok(
    !probes()
      .slice(start)
      .some((r) => r.path.startsWith('/group/')),
    'legacy core setting bypassed the shared queue',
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
  const smartStart = probes().length
  await page.evaluate(
    "document.querySelector('[data-group-name=Group-001] .collapse-motion-header .latency-tag').click()",
  )
  await ready(() => probes().length > smartStart)
  await ready(() =>
    page.evaluate(
      "!document.querySelector('[data-group-name=Group-001] .collapse-motion-header .loading')",
    ),
  )
  assert.deepEqual(
    probes()
      .slice(smartStart)
      .map((r) => r.path),
    ['/proxies/Group-010/delay'],
  )
  assert.equal(smart.fixed, nodes[5])
  assert.equal((await mass()).length, 0)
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
  const mobile = await browser.newPage({ width: 360, height: 800, mobile: true })
  try {
    await mobile.call('Page.addScriptToEvaluateOnNewDocument', {
      source: "localStorage.setItem('config/language','ru-RU')",
    })
    await mobile.goto(assets.url + '?mobile=1#/proxies')
    const target = '[data-group-name=Group-000] .latency-tag'
    await ready(() => mobile.evaluate(`!!document.querySelector('${target}')`))
    await mobile.evaluate(
      `document.querySelector('${target}').dispatchEvent(new MouseEvent('mouseenter'))`,
    )
    await ready(() => mobile.evaluate("!!document.querySelector('.tippy-content time')"))
    await ready(() =>
      mobile.evaluate("document.querySelector('.tippy-box')?.dataset.state==='visible'"),
    )
    assert.ok(
      await mobile.evaluate(`(()=>{
      const box=document.querySelector('.tippy-box').getBoundingClientRect()
      return box.left>=0 && box.right<=innerWidth+1
    })()`),
    )
  } finally {
    await mobile.close()
  }
  // The four nodes in this selector now have two incompatible profiles
  // for a single URL history. Do not write contradictory samples there.
  mock.proxies[group(5)].pingConfig = { ...pingConfig, httpMethod: 'HEAD' }
  await page.goto(assets.url + '?conflict=1#/proxies')
  await ready(() => page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"))
  const unambiguous = await mass()
  assert.equal(unambiguous.length, 6)
  for (const name of nodes.slice(0, 4))
    assert.ok(!unambiguous.some((path) => decodeURIComponent(path).includes(name)))
  assert.ok(!requests.some((r) => ['DELETE', 'PUT', 'PATCH'].includes(r.method)))
  console.log('AX6S topology: 10/0/0 ordinary, 16 forced, group probes both nested routes')
  mock.proxies[group(5)].pingConfig = pingConfig
  providerOnly = true
  await page.goto(assets.url + '?provider-only=1#/proxies')
  await ready(() => page.evaluate(`!!document.querySelector('${header}')`))
  assert.equal((await mass()).length, 10)
  await page.evaluate(`document.querySelector('${header}').click()`)
  await ready(() => page.evaluate(`!!document.querySelector('${tag}')`))
  const beforeAuto = probes().length
  // Establish a completed provider tick even if the initial page refresh
  // overlapped the session snapshot and was suppressed.
  const countProviders = () => requests.filter((r) => r.path === '/providers/proxies').length
  const loaded = countProviders()
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await ready(() => countProviders() > loaded)
  await page.evaluate('new Promise(resolve=>setTimeout(()=>resolve(true),250))')
  mock.proxies[nodes[0]].extra[testUrl] = {
    alive: true,
    history: [{ time: new Date().toISOString(), delay: 123 }],
  }
  assert.notEqual(
    await waitFor(
      () =>
        page.evaluate(
          `[...document.querySelectorAll('${tag}')].some(el=>el.innerText.trim()==='123')`,
        ),
      { timeout: 16000 },
    ),
    null,
    'provider-only result missed the next visible refresh',
  )
  assert.equal(probes().length, beforeAuto, 'polling triggered active checks')
  const changed = await mass()
  assert.equal(changed.length, 1)
  assert.ok(decodeURIComponent(changed[0]).includes(nodes[0]))
  mock.providers['provider-0'].updatedAt = new Date().toISOString()
  const previous = countProviders()
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await ready(() => countProviders() > previous)
  await page.evaluate(
    'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))',
  )
  assert.equal((await mass()).length, 10, 'subscription revision must expire every old probe')
  failedRequest = true
  await page.goto(assets.url + '?race=1#/proxies')
  await ready(() => page.evaluate(`!!document.querySelector('${header}')`))
  assert.equal((await mass()).length, 10)
  await ready(() =>
    page.evaluate("document.body.innerText.includes('0 passed, 0 failed, 10 unverified')"),
  )
  failedRequest = false
  assert.equal((await mass()).length, 10, 'unverified checks must not populate the cache')
  console.log(
    'Provider-only automatic update: zero background probes, one changed node, full revision reset',
  )
  // A plain selector used to bypass per-node caching with the legacy core setting.
  Object.assign(mock.proxies[group(0)], {
    all: [nodes[0], nodes[1]],
    now: nodes[0],
    expectedStatus: '204',
  })
  await page.goto(assets.url + '?legacy=1#/proxies')
  await ready(() => page.evaluate(`!!document.querySelector('${header} .latency-tag')`))
  const legacyStart = probes().length
  await page.evaluate(`document.querySelector('${header} .latency-tag').click()`)
  await ready(() => probes().length > legacyStart)
  assert.ok(probes()[legacyStart].path.startsWith('/providers/proxies/'))
  await ready(() => probes().length === legacyStart + 2)
  await ready(() => page.evaluate(`!document.querySelector('${header} .loading')`))
  await page.evaluate("location.hash='/settings?section=proxySettings'")
  await ready(() =>
    page.evaluate('!!document.querySelector(\'[data-setting-key$=".speedtestTimeout"] input\')'),
  )
  const settings = await page.evaluate(
    `Array.from(document.querySelectorAll('[data-setting-key]'),el=>el.dataset.settingKey.split('.').pop())`,
  )
  assert.ok(!settings.includes('speedtestMode'))
  for (const key of ['speedtestTimeout', 'lowLatency', 'mediumLatency', 'ipv6Test'])
    assert.ok(settings.includes(key), key)
  assert.ok(await page.evaluate("document.body.innerText.includes('Latency test timeout')"))
  const { server } = await createMockDaeServer({ port: 0, connections: 0 })
  const dae = await browser.newPage()
  try {
    const targets = []
    server.on('request', (req) => {
      if (req.method !== 'POST' || req.url !== '/api/v1/probes') return
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => targets.push(JSON.parse(body).target))
    })
    const daeProfile = { ...profile, uuid: 'dae', type: 'dae', port: String(server.address().port) }
    await dae.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `
      localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify([daeProfile]))})
      localStorage.setItem('setup/active-uuid','dae')
    `,
    })
    await dae.goto(assets.url + '?dae=1#/proxies')
    await ready(() => dae.evaluate(`!!document.querySelector('${header} .latency-tag')`))
    await dae.evaluate(`document.querySelector('${header} .latency-tag').click()`)
    await ready(() => targets.length > 0)
    assert.deepEqual(targets, [{ type: 'group', group_id: 'group-0' }])
  } finally {
    await dae.close()
    server.closeAllConnections()
    server.close()
  }
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await mock.close()
  await assets.close()
}
