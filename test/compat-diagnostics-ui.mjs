import assert from 'node:assert/strict'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const headers = {
  'content-type': 'application/json',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}
const json = (res, status, body) => {
  res.writeHead(status, headers)
  res.end(JSON.stringify(body))
}
const proxy = (name, type, extra = {}) => ({
  name,
  type,
  history: [],
  extra: {},
  alive: true,
  udp: true,
  ...extra,
})
const proxies = {
  Free: proxy('Free', 'Freedom'),
  COMPATIBLE: proxy('COMPATIBLE', 'Compatible'),
  Dialed: proxy('Dialed', 'Freedom', { 'dialer-proxy': 'Egress' }),
  Node: proxy('Node', 'Vless'),
  Egress: proxy('Egress', 'Selector', { all: ['Free', 'COMPATIBLE', 'Dialed'], now: 'Free' }),
}
const profiles = []
const pending = []
const mutations = []
const configReads = []
const runtime = async (page) =>
  page.evaluate(`(() => {
  const panel = document.querySelector('[data-testid=clash-runtime]')
  if (!panel) return null
  panel.open = true
  return Object.fromEntries([...panel.querySelectorAll('dt')].map(dt => [dt.textContent,dt.nextElementSibling.textContent]))
})()`)
const make = async (label) => {
  const requests = []
  const mock = await createMockServer({
    groups: 1,
    nodes: 1,
    connections: 3,
    async beforeRequest(req, res, pathname) {
      if (!['GET', 'OPTIONS', 'HEAD'].includes(req.method)) mutations.push([req.method, pathname])
      if (pathname === '/configs') {
        configReads.push(label)
        json(
          res,
          200,
          label === 'A'
            ? {
                mode: 'rule',
                ipv6: false,
                tun: { enable: true, stack: 'mixed' },
                dns: { 'enhanced-mode': 'fake-ip' },
                secret: 'never-render-this',
              }
            : { ipv6: true, custom: 123 },
        )
        return true
      }
      if (label === 'B' && pathname === '/providers/rules') {
        json(res, 404, {})
        return true
      }
      if (label === 'B' && pathname === '/group/weights') {
        json(res, 200, { weights: { Egress: [] } })
        return true
      }
      if (pathname === '/proxies') {
        requests.push(pathname)
        json(res, 200, {
          proxies:
            label === 'A' ? proxies : { ...proxies, Egress: { ...proxies.Egress, type: 'Smart' } },
        })
        return true
      }
      if (pathname === '/providers/proxies') {
        json(res, 200, { providers: {} })
        return true
      }
      if (pathname !== '/dns/query') return false
      const name = new URL(req.url, mock.url).searchParams.get('name')
      const answer = () =>
        json(res, 200, {
          Status: 0,
          Answer: [{ name, type: 5, TTL: 60, data: `${label}-${name}-answer` }],
        })
      if (name === 'fail.test') json(res, 500, { message: 'mock DNS failure' })
      else if (name === 'nxdomain.test') json(res, 200, { Status: 3 })
      else if (name.startsWith('slow')) {
        await new Promise((resolve) => pending.push({ name, label, release: resolve }))
        answer()
      } else answer()
      return true
    },
  })
  const fixtures = [
    { node: 'Free', original: '198.18.0.1', remote: '203.0.113.1' },
    { node: 'COMPATIBLE', original: '198.18.0.2', remote: '203.0.113.2' },
    { node: 'Dialed', original: '198.18.0.3', remote: '203.0.113.3' },
  ]
  fixtures.forEach((fixture, index) => {
    const connection = mock.activeConnections[index]
    connection.chains = [fixture.node, 'Egress']
    Object.assign(connection.metadata, {
      network: 'udp',
      destinationPort: '443',
      sniffHost: 'sniffed.test',
      destinationIP: fixture.original,
      remoteDestination: fixture.remote,
    })
  })
  profiles.push({
    uuid: label,
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    label,
    secondaryPath: '',
    managedBy: 'asclash',
  })
  return { mock, requests }
}
const a = await make('A')
const b = await make('B')
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const until = async (check, message) =>
  assert.notEqual(await waitFor(check, { timeout: 15000 }), null, message)
const contains = (page, value) =>
  page.evaluate(`document.body?.innerText.includes(${JSON.stringify(value)})`)
const submit = async (page, name) => {
  await page.evaluate(`(() => {
    const input = document.querySelector('input[placeholder="Domain Name"]');
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await sleep(50)
  await page.evaluate(
    'document.querySelector(\'button[aria-label="DNS query via core API"]\').click()',
  )
}
const release = (label, name) => {
  const request = pending.find((item) => item.label === label && item.name === name)
  assert.ok(request)
  request.release()
}

try {
  const page = await browser.newPage({ width: 1440, height: 900 })
  try {
    await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
    await page.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.clear();
        localStorage.setItem('config/language', 'en');
        localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify(profiles))});
        localStorage.setItem('setup/active-uuid', 'A');
        localStorage.setItem('config/connection-display-style', 'table');
        localStorage.setItem('config/connection-table-columns', '["host","type","destination"]');`,
    })
    await page.goto(assets.url + '#/settings?section=backendSettings')
    await until(async () => (await runtime(page))?.TUN === 'mixed', 'runtime snapshot missing')
    const first = await runtime(page)
    assert.equal(first.IPv6, 'Off')
    assert.equal(first.DNS, 'fake-ip')
    assert.equal(first['Rule provider'], '0')
    assert.equal(first['Smart weights'], undefined)
    assert.equal(await contains(page, 'never-render-this'), false)
    assert.deepEqual(configReads, ['A'])
    assert.deepEqual(mutations, [])
    await until(() => contains(page, 'DNS query via core API'), 'DNS diagnostics not rendered')
    await until(
      () =>
        contains(page, 'DNS through WAN (1053)').then(
          async (exists) => exists || (await contains(page, 'WAN DNS (1053)')),
        ),
      'managed DNS hint absent',
    )
    assert.ok(await contains(page, 'Fake-IP'))
    await submit(page, 'initial.test')
    await until(() => contains(page, 'A-initial.test-answer'), 'initial answer missing')
    assert.ok(await contains(page, 'Response received:'))
    assert.ok(await contains(page, 'DNS RCODE: 0'))

    await submit(page, 'nxdomain.test')
    await until(() => contains(page, 'DNS RCODE: 3'), 'DNS RCODE not shown')
    assert.ok(await contains(page, 'No answer records.'))
    assert.equal(await contains(page, 'A-initial.test-answer'), false)

    await submit(page, 'fail.test')
    await until(() => contains(page, 'mock DNS failure'), 'failure not presented')
    assert.equal(await contains(page, 'A-initial.test-answer'), false)

    await submit(page, 'slow-old.test')
    await until(() => pending.some(({ name }) => name === 'slow-old.test'), 'held query not sent')
    await submit(page, 'new.test')
    await until(() => contains(page, 'A-new.test-answer'), 'new result missing')
    release('A', 'slow-old.test')
    await sleep(500)
    assert.ok(await contains(page, 'A-new.test-answer'))
    assert.equal(await contains(page, 'A-slow-old.test-answer'), false)

    await submit(page, 'slow-profile.test')
    await until(() => pending.some(({ name }) => name === 'slow-profile.test'), 'A query not sent')
    await page.evaluate(`localStorage.setItem('setup/active-uuid','B');
      window.dispatchEvent(new StorageEvent('storage',{key:'setup/active-uuid',oldValue:'A',newValue:'B',storageArea:localStorage}));`)
    await until(() => b.requests.length > 0, 'B backend not loaded')
    await until(
      async () => (await runtime(page))?.['Smart weights'] === 'No Smart weights yet',
      'Smart snapshot missing',
    )
    const second = await runtime(page)
    assert.equal(second.IPv6, 'On')
    assert.equal(second.TUN, 'Unknown')
    assert.equal(second.DNS, 'Unknown')
    assert.equal(second['Rule provider'], 'API unavailable')
    assert.deepEqual(mutations, [])
    console.log(
      '✓ Read-only config, Smart detection and provider support follow the active profile',
    )
    await submit(page, 'profile.test')
    await until(() => contains(page, 'B-profile.test-answer'), 'B result missing')
    release('A', 'slow-profile.test')
    await sleep(500)
    assert.ok(await contains(page, 'B-profile.test-answer'))
    assert.equal(await contains(page, 'A-slow-profile.test-answer'), false)
    console.log('✓ DNS error, latest-request and backend switch isolation, API/Fake-IP/LuCI labels')

    await page.evaluate("location.hash='#/connections'")
    const row = (index) =>
      page.evaluate(
        `[...document.querySelectorAll('tbody tr')].find(row => row.innerText.includes('example-${index}.com'))?.innerText`,
      )
    for (let i = 0; i < 3; i++) await until(() => row(i), `connection row ${i} missing`)
    for (let i = 0; i < 3; i++) {
      const text = await row(i)
      assert.match(text, /\budp\b/i)
      assert.doesNotMatch(text, /\bquic\b/i)
      assert.ok(text.includes(i < 2 ? `203.0.113.${i + 1}` : '198.18.0.3'), text)
    }
    console.log('✓ Freedom and Compatible destination presentation; ambiguous dialer and UDP/443')
  } finally {
    for (const item of pending) item.release()
    await page.close()
  }
  const mobile = await browser.newPage({ width: 360, height: 800, mobile: true })
  try {
    await mobile.call('Network.setBlockedURLs', { urls: ['https://*'] })
    await mobile.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.clear();
        localStorage.setItem('config/language', 'ru-RU');
        localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify(profiles))});
        localStorage.setItem('setup/active-uuid', 'B');`,
    })
    await mobile.goto(assets.url + '#/settings?section=backendSettings')
    await until(
      async () => (await runtime(mobile))?.['Веса Smart'] === 'Данных о весах Smart пока нет',
      'mobile Smart snapshot missing',
    )
    assert.ok(await contains(mobile, 'Активная конфигурация'))
    assert.ok(
      await mobile.evaluate(`(() => {
      const panel = document.querySelector('[data-testid=clash-runtime]')
      const box = panel.getBoundingClientRect()
      return box.width > 0 && box.left >= 0 && box.right <= innerWidth && panel.scrollWidth <= panel.clientWidth
    })()`),
      'runtime panel overflows the mobile viewport',
    )
    assert.deepEqual(mutations, [])
    console.log('✓ Russian runtime snapshot fits a 360px viewport')
  } finally {
    await mobile.close()
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([a.mock.close(), b.mock.close(), assets.close()])
}
