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
  nodes: 10,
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
  await until(
    () =>
      page.evaluate(`(() => {
    const tag = document.querySelector('[data-group-name=Group-000] .proxies-scrollable-parent [data-health-state=failed]')
    const cross = tag?.querySelector('svg.latency-state')
    const icon = tag?.parentElement.querySelector('[data-testid=probe-details-open] svg')
    if (!cross || !icon) return false
    const centered = (child, parent) => {
      const a=child.getBoundingClientRect(), b=parent.getBoundingClientRect()
      return a.width>0 && a.height<=b.height &&
        Math.abs(a.x+a.width/2-b.x-b.width/2)<1 && Math.abs(a.y+a.height/2-b.y-b.height/2)<1
    }
    return centered(cross,tag) && centered(icon,icon.parentElement)
  })()`),
    'latency and history icons must be centered',
    2500,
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
  const allButton = '[data-testid=test-all-proxies]'
  const cachedStart = requests.length
  await click(allButton)
  await until(
    () => page.evaluate("document.body.innerText.includes('0 new · 4 cached · 0 already running')"),
    'cache summary missing',
  )
  assert.equal(probeRequests(cachedStart).length, 0)
  await control(62)
  await page.evaluate(
    `document.querySelector('${allButton}').dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true}))`,
  )
  await sleep(700)
  await page.evaluate(`(() => {
    const button=document.querySelector('${allButton}')
    button.dispatchEvent(new PointerEvent('pointerup',{isPrimary:true}))
    button.dispatchEvent(new MouseEvent('click',{detail:1}))
  })()`)
  await until(
    async () => (await groupInfo('Group-000')).cards[0].value === '62',
    'forced retest missing',
  )
  assert.equal(probeRequests(cachedStart).length, 4, 'hold must run one probe per unique contract')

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

  // Synthetic AX6S topology. Six cached nodes, two already running and two new.
  const groups = Array.from({ length: 11 }, (_, i) => 'Group-' + String(i).padStart(3, '0'))
  const nodes = mock.nodeNames
  mock.proxies.GLOBAL.all = groups
  for (const [i, name] of groups.entries()) {
    const all =
      i === 0
        ? nodes.slice(0, 6)
        : i === 1
          ? nodes.slice(6, 8)
          : Array.from({ length: i < 6 ? 9 : 8 }, (_, j) => nodes[(i + j) % 10])
    mock.proxies[name] = {
      ...mock.proxies['Group-000'],
      name,
      all,
      now: all[0],
      type: i < 3 ? 'Smart' : 'Selector',
    }
  }
  assert.equal(groups.flatMap((n) => mock.proxies[n].all).length, 84)
  await page.goto(assets.url + '?overlap=1#/proxies')
  const header = (i) => groupSelector(groups[i]) + ' .collapse-motion-header .latency-tag'
  await until(
    () => page.evaluate(`!!document.querySelector('${header(1)}')`),
    'overlap fixture missing',
  )
  const overlapStart = requests.length
  await click(header(0))
  await until(
    () => page.evaluate("document.body.innerText.includes('6 passed, 0 failed, 0 unverified')"),
    'first group not tested',
  )
  await control(71, 800)
  await click(header(1))
  await until(() => probeRequests(overlapStart).length === 8, 'second group did not start')
  await click(allButton)
  await until(
    () => page.evaluate("document.body.innerText.includes('2 new · 6 cached · 2 already running')"),
    'mixed batch summary missing',
  )
  const sent = probeRequests(overlapStart)
  assert.equal(sent.length, 10)
  assert.equal(new Set(sent.map((r) => r.pathname)).size, 10)
  await click(header(2))
  await until(
    () => page.evaluate("document.body.innerText.includes('0 new · 9 cached')"),
    'group failed to reuse mass test',
  )
  assert.equal(probeRequests(overlapStart).length, 10)
  console.log('11 groups, 84 memberships, 10 probes. Six cached, two shared and two new.')
  await control(79)
  await page.call('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 800,
    mobile: true,
    deviceScaleFactor: 1,
  })
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await until(
    () => page.evaluate("!document.querySelector('.app-toast')"),
    'waiting for notification to clear',
  )
  const point = await page.evaluate(`(() => {
    const r=document.querySelector('${allButton}').getBoundingClientRect()
    return {x:r.x+r.width/2,y:r.y+r.height/2}
  })()`)
  const mobileStart = requests.length
  assert.ok(
    await page.evaluate(
      `!!document.elementFromPoint(${point.x},${point.y})?.closest('${allButton}')`,
    ),
    'mobile button obscured at ' + JSON.stringify(point),
  )
  await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await sleep(750)
  await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await until(() => probeRequests(mobileStart).length >= 10, '360px touch hold failed')
  await until(
    () => page.evaluate("!document.querySelector('[data-testid=test-all-proxies] .loading')"),
    'touch batch pending',
  )
  assert.equal(probeRequests(mobileStart).length, 10)
  await click(allButton)
  await until(
    () => page.evaluate("document.body.innerText.includes('0 new · 10 cached')"),
    'mobile mass cache missing',
  )
  // A forced batch fetches the new provider revision with its result.
  mock.providers['provider-0'].updatedAt = new Date().toISOString()
  await page.evaluate(
    `document.querySelector('${allButton}').dispatchEvent(new MouseEvent('click',{shiftKey:true}))`,
  )
  await until(() => probeRequests(mobileStart).length === 20, 'shift-click did not force probes')
  await until(
    () => page.evaluate("!document.querySelector('[data-testid=test-all-proxies] .loading')"),
    'forced batch pending',
  )
  await click(allButton)
  await until(
    () => probeRequests(mobileStart).length === 30,
    'provider revision must invalidate the previous measurements',
  )
  console.log('360px touch hold, forced click and provider revision passed')
  await until(
    () => page.evaluate("!document.querySelector('[data-testid=test-all-proxies] .loading')"),
    'last batch pending',
  )
  await page.call('Emulation.setTouchEmulationEnabled', { enabled: false })
  await page.call('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    mobile: false,
    deviceScaleFactor: 1,
  })
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: "localStorage.setItem('config/ipv6-test','true')",
  })
  const ipv6URL = 'https://ipv6.google.com/generate_204'
  for (const [i, url] of [goodURL, otherURL, providerURL].entries()) {
    Object.assign(mock.proxies[groups[i]], { all: [a], now: a, testUrl: url })
  }
  await control(58, 350)
  await page.goto(assets.url + '?ipv6=1#/proxies')
  await until(
    () => page.evaluate(`!!document.querySelector('${header(2)}')`),
    'IPv6 groups missing',
  )
  const v6Start = requests.length
  const urls = () =>
    probeRequests(v6Start).map((r) => new URL(r.url, mock.url).searchParams.get('url'))
  await Promise.all([click(header(0)), click(header(1))])
  await until(
    () => urls().includes(goodURL) && urls().includes(otherURL),
    'parallel groups not tested',
  )
  assert.equal(
    urls().filter((u) => u === ipv6URL).length,
    1,
    'concurrent groups duplicated IPv6 test',
  )
  await until(
    () => page.evaluate("!document.querySelector('.collapse-motion-header .loading')"),
    'IPv6 pending',
  )
  await click(header(2))
  await until(() => urls().includes(providerURL), 'third group missing')
  assert.equal(urls().filter((u) => u === ipv6URL).length, 1, 'fresh IPv6 result was not reused')
  console.log('Three different group URLs share a single IPv6 check')
  await until(
    () => page.evaluate("!document.querySelector('.collapse-motion-header .loading')"),
    'third group pending',
  )
  await click(groupSelector(groups[0]) + ' .collapse-motion-header')
  const showsIPv6 = async () => (await groupInfo(groups[0])).text.includes('IPv6')
  await until(showsIPv6, 'confirmed IPv6 support missing')
  mock.proxies[a].extra[ipv6URL] = {
    alive: false,
    history: [{ time: new Date().toISOString(), delay: 0 }],
  }
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await until(async () => !(await showsIPv6()), 'failed automatic check left stale IPv6 support')
  assert.equal(urls().length, 4, 'passive refresh must not probe')
  await control(64)
  await click(card(0))
  await until(
    async () => urls().length >= 6 && (await showsIPv6()),
    'manual test did not recheck IPv6',
  )
  assert.equal(urls().filter((u) => u === ipv6URL).length, 2)
  const twin = structuredClone(mock.proxies[a])
  twin.extra[ipv6URL] = { alive: false, history: [{ time: now, delay: 0 }] }
  mock.providers.twin = { ...mock.providers['provider-0'], name: 'twin', proxies: [twin] }
  await page.goto(assets.url + '?twin=1#/proxies')
  await until(
    () => page.evaluate("!!document.querySelector('[role=tab][data-value=proxyProvider]')"),
    'providers tab',
  )
  await click('[role=tab][data-value=proxyProvider]')
  const twinHeader =
    "[...document.querySelectorAll('.collapse-motion-header')].find(el=>el.innerText.includes('twin'))"
  await until(() => page.evaluate(`!!${twinHeader}`), 'duplicate provider')
  await page.evaluate(`${twinHeader}.click()`)
  await until(
    () => page.evaluate("!!document.querySelector('.proxies-scrollable-parent .latency-tag')"),
    'duplicate card',
  )
  assert.equal(
    await page.evaluate(
      "document.querySelector('.proxies-scrollable-parent').innerText.includes('IPv6')",
    ),
    false,
    'IPv6 leaked across providers',
  )
  // AX6S: a selector without a test URL contains a fallback and its provider node.
  delete mock.providers.twin
  const [selector, fallback, smart, nested] = groups
  const selected = mock.nodeNames[4]
  const leaf = mock.proxies[selected]
  Object.assign(leaf, { history: [{ time: now, delay: 65 }], extra: {}, alive: true })
  delete mock.proxies[selected]
  Object.assign(mock.proxies[selector], {
    type: 'Selector',
    testUrl: '',
    now: fallback,
    all: [fallback, selected, smart, nested],
  })
  Object.assign(mock.proxies[fallback], {
    type: 'Fallback',
    testUrl: goodURL,
    now: selected,
    all: [selected],
    history: [],
    extra: {},
  })
  Object.assign(mock.proxies[smart], {
    type: 'Smart',
    now: 'Smart - Select',
    all: [selected],
    history: [],
    extra: {},
  })
  Object.assign(mock.proxies[nested], {
    type: 'Selector',
    now: fallback,
    all: [fallback],
    history: [],
    extra: {},
  })
  const selectorStart = requests.length
  await page.goto(assets.url + '?selector=1#/proxies')
  const section = groupSelector(selector)
  await until(() => page.evaluate(`!!document.querySelector('${section}')`), 'selector missing')
  await click(section + ' .collapse-motion-header')
  await until(async () => (await groupInfo(selector)).cards.length === 4, 'selector cards')
  await until(
    async () => (await groupInfo(selector)).cards.filter((c) => c.value === '65').length === 3,
    'selected provider node not reflected in nested cards',
    3500,
  )
  assert.equal((await groupInfo(selector)).cards.filter((c) => c.state === 'unknown').length, 1)
  await click(section + ' [data-testid=probe-details-open]')
  await until(
    () =>
      page.evaluate(
        `document.querySelector('[data-testid=probe-details]')?.innerText.includes(${JSON.stringify(selected)})`,
      ),
    'missing sample source',
  )
  const next = mock.nodeNames[5]
  Object.assign(mock.proxies[next], { history: [{ time: now, delay: 0 }], extra: {}, alive: false })
  Object.assign(mock.proxies[fallback], { now: next, all: [selected, next] })
  await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await until(
    () =>
      page.evaluate(
        `document.querySelector('[data-testid=probe-details]')?.innerText.includes(${JSON.stringify(next)})`,
      ),
    'stale selected server in details',
  )
  assert.equal((await groupInfo(selector)).cards.filter((c) => c.state === 'failed').length, 2)
  // Selector -> Fallback -> automatic Smart. The first candidate is not the exit.
  Object.assign(mock.proxies[fallback], { now: smart, all: [smart] })
  Object.assign(mock.proxies[smart], { all: [next, selected], fixed: '' })
  mock.proxies[selector].testUrl = otherURL
  const flow = (id, exit, age) => ({
    id,
    chains: [exit, smart, fallback, selector],
    start: new Date(Date.now() - age).toISOString(),
    metadata: {
      network: 'tcp',
      type: 'HTTP',
      sourceIP: '192.168.1.2',
      destinationIP: '1.1.1.1',
      sourcePort: '10001',
      destinationPort: '443',
      host: 'example.test',
    },
    rule: 'Match',
    rulePayload: '',
    download: 100,
    upload: 20,
  })
  mock.activeConnections.push(flow('recent', selected, 1000), flow('older', next, 5000))
  const refresh = () => page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await refresh()
  const detailsShow = (name) =>
    page.evaluate(
      `document.querySelector('[data-testid=probe-details]')?.innerText.includes(${JSON.stringify(name)})`,
    )
  await until(
    () => detailsShow(selected),
    'automatic Smart did not resolve the most recent exit',
    4500,
  )
  await until(
    async () => (await groupInfo(selector)).cards.filter((c) => c.value === '65').length === 3,
    'nested cards disagree',
  )
  const headerValue = () =>
    page.evaluate(
      `document.querySelector('${section} .collapse-motion-header .latency-tag')?.innerText.trim()`,
    )
  await until(async () => (await headerValue()) === '65', 'header missing nested delay')
  // A different policy uses the same Smart group more recently.
  mock.activeConnections.push({
    ...flow('other-policy', next, 100),
    chains: [next, smart, groups[6]],
  })
  await until(
    async () =>
      await page.evaluate(
        `document.querySelector('[data-group-name=${smart}] .collapse-motion-header .latency-tag')?.dataset.healthState==='failed'`,
      ),
    'smart header did not follow newer traffic',
  )
  assert.equal(await headerValue(), '65', 'unrelated policy overrode the VPN route')
  const phone = await browser.newPage({ width: 360, height: 780, mobile: true })
  try {
    await phone.goto(assets.url + '?nested-mobile=1#/proxies')
    await until(
      () =>
        phone.evaluate(
          `document.querySelector('${section} .latency-tag')?.innerText.trim()==='65'`,
        ),
      'mobile header missing nested delay',
    )
  } finally {
    await phone.close()
  }
  mock.activeConnections.length = 0
  mock.proxies[smart].fixed = next
  await refresh()
  await until(() => detailsShow(next), 'manual pin must win over an observed exit')
  mock.proxies[smart].fixed = ''
  await refresh()
  await until(() => detailsShow(selected), 'most recent closed connection lost')
  Object.assign(mock.proxies[smart], { now: fallback, all: [fallback] })
  await refresh()
  await until(async () => !(await detailsShow(selected)), 'cycle reused a stale exit')
  assert.equal(probeRequests(selectorStart).length, 0)
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await mock.close()
  await assets.close()
}
