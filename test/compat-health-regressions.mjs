import assert from 'node:assert/strict'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const requests = []
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const mock = await createMockServer({
  groups: 3,
  nodes: 2,
  providers: 1,
  connections: 0,
  beforeRequest(req, res, pathname) {
    requests.push({ method: req.method, pathname, url: req.url })
    return false
  },
})
const now = new Date().toISOString()
const goodURL = 'http://127.0.0.1:1/good'
const otherURL = 'http://127.0.0.1:1/other'
const providerURL = 'http://127.0.0.1:1/provider'
const [a, b] = mock.nodeNames
for (const [group, url, expectedStatus] of [
  ['Group-000', goodURL, '204'],
  ['Group-001', otherURL, '200-299'],
  ['Group-002', goodURL, '204'],
]) {
  Object.assign(mock.proxies[group], {
    type: 'Smart',
    now: 'Smart - Select',
    fixed: '',
    testUrl: url,
    expectedStatus,
    all: [a, b],
    pingConfig: { destination: url, httpMethod: 'GET', sampling: 2, timeout: 1000 },
  })
}
Object.assign(mock.proxies[a], {
  alive: true,
  history: [{ time: now, delay: 0 }],
  extra: { [goodURL]: { alive: true, history: [{ time: now, delay: 0 }] } },
})
Object.assign(mock.proxies[b], {
  alive: true,
  history: [{ time: now, delay: 47 }],
  extra: { [goodURL]: { alive: true, history: [{ time: now, delay: 47 }] } },
})
Object.assign(mock.providers['provider-0'], { testUrl: providerURL, expectedStatus: '201/204' })
await fetch(mock.url + '/__mock/control', {
  method: 'POST',
  body: JSON.stringify({ stableLatency: true }),
})

const page = await browser.newPage()
const until = async (fn, msg, timeout = 12000) =>
  assert.notEqual(await waitFor(fn, { timeout }), null, msg)
const groupSelector = (name) => `[data-group-name=${name}]`
const probeRequests = (start = 0) =>
  requests
    .slice(start)
    .filter(({ pathname }) => pathname.endsWith('/delay') || pathname.includes('/healthcheck'))
const click = (selector) =>
  page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const groupInfo = (name) =>
  page.evaluate(`(() => {
  const group = document.querySelector(${JSON.stringify(groupSelector(name))})
  return {
    text: group.innerText,
    cards: [...group.querySelectorAll('.proxies-scrollable-parent .latency-tag')].map(el => ({
      state: el.dataset.healthState, alive: el.dataset.healthAlive, value: el.innerText.trim()
    }))
  }
})()`)
try {
  const profile = {
    uuid: 'test',
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    secondaryPath: '',
    label: 'test',
    managedBy: 'asclash',
  }
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.clear();
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
      localStorage.setItem('setup/active-uuid','test');
      localStorage.setItem('config/hide-unavailable-proxies','true');
      localStorage.setItem('config/language','en');`,
  })
  await page.goto(assets.url + '#/proxies')
  await until(
    () => page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"),
    'groups missing',
  )
  for (const n of ['Group-000', 'Group-001'])
    await click(groupSelector(n) + ' .collapse-motion-header')
  await until(
    async () =>
      (await groupInfo('Group-000')).cards.length === 2 &&
      (await groupInfo('Group-001')).cards.length === 2,
    'node cards missing',
  )
  const one = await groupInfo('Group-000')
  const two = await groupInfo('Group-001')
  assert.ok(one.text.includes('2/2'))
  assert.ok(one.cards.some(({ state, alive }) => state === 'failed' && alive === 'true'))
  assert.ok(two.text.includes('0/2'))
  assert.ok(
    two.cards.every(
      ({ state, alive, value }) => state === 'unknown' && alive === 'unknown' && !value,
    ),
  )
  console.log('Eligibility survives sampled failure; other URL stays unknown and remains visible.')

  const start = requests.length
  await click('[data-testid=test-all-proxies]')
  await until(
    () => page.evaluate("document.body.innerText.includes('4 passed, 0 failed, 0 unverified')"),
    'batch summary missing',
  )
  const probes = probeRequests(start).map(({ pathname, url }) => ({
    pathname,
    url: new URL(url, mock.url).searchParams.get('url'),
    expected: new URL(url, mock.url).searchParams.get('expected'),
  }))
  assert.equal(probes.length, 4, 'duplicate group caused repeated node tests')
  assert.equal(new Set(probes.map((probe) => JSON.stringify(probe))).size, 4)
  assert.ok(
    probes.every(
      ({ url, expected, pathname }) =>
        pathname.startsWith('/providers/proxies/') &&
        expected === (url === goodURL ? '204' : '200-299'),
    ),
  )
  assert.ok(
    !requests
      .slice(start)
      .some(({ method, pathname }) => method === 'DELETE' && pathname.startsWith('/proxies/')),
  )
  console.log('Mass testing deduped by provider/node/URL/expected-status:', probes)

  await click(groupSelector('Group-002') + ' .collapse-motion-header')
  await until(
    async () => (await groupInfo('Group-002')).cards.length === 2,
    'duplicate cards missing',
  )
  const control = (latencyValue, latencyDelayMs = 0) =>
    fetch(mock.url + '/__mock/control', {
      method: 'POST',
      body: JSON.stringify({ latencyValue, latencyDelayMs }),
    })
  await control(38, 900)
  const card = (index) =>
    groupSelector('Group-00' + index) + ' .proxies-scrollable-parent .latency-tag'
  const simultaneous = requests.length
  await click(card(0))
  await click(card(2))
  await until(
    () =>
      page.evaluate(
        `!!document.querySelector('${card(0)} .loading') && !!document.querySelector('${card(2)} .loading')`,
      ),
    'shared loading state missing',
  )
  await until(
    async () =>
      (await groupInfo('Group-000')).cards[0].value === '38' &&
      (await groupInfo('Group-002')).cards[0].value === '38',
    'shared measurement missing',
  )
  assert.equal(probeRequests(simultaneous).length, 1, 'simultaneous clicks must share a probe')
  await control(41)
  await click(card(2))
  await until(
    async () => (await groupInfo('Group-000')).cards[0].value === '41',
    'manual retest must force a new sample',
  )
  assert.equal(probeRequests(simultaneous).length, 2)

  await click('[role=tab][data-value=proxyProvider]')
  await until(
    () =>
      page.evaluate(
        "[...document.querySelectorAll('.collapse-motion-header')].some(el=>el.innerText.includes('provider-0'))",
      ),
    'provider tab',
  )
  await page.evaluate(
    "[...document.querySelectorAll('.collapse-motion-header')].find(el=>el.innerText.includes('provider-0')).click()",
  )
  await until(
    () => page.evaluate("!!document.querySelector('.proxies-scrollable-parent .latency-tag')"),
    'provider nodes',
  )
  const providerStart = requests.length
  await click('.proxies-scrollable-parent .latency-tag')
  await until(() => probeRequests(providerStart).length === 1, 'provider node test missing')
  const params = new URL(probeRequests(providerStart)[0].url, mock.url).searchParams
  assert.equal(params.get('url'), providerURL)
  assert.equal(params.get('expected'), '201/204')
  console.log('Provider card preserves provider URL and expected-status range.')
  await sleep(300)
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await mock.close()
  await assets.close()
}
