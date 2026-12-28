import assert from 'node:assert/strict'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const make = async () => {
  const requests = []
  const state = { delaySnapshot: false }
  const mock = await createMockServer({
    groups: 3,
    nodes: 14,
    connections: 1,
    async beforeRequest(req, res, pathname) {
      requests.push({ method: req.method, pathname, time: Date.now() })
      if (state.delaySnapshot && pathname === '/proxies') await sleep(1500)
      return false
    },
  })
  mock.activeConnections[0].metadata.network = 'udp'
  mock.activeConnections[0].start = new Date(Date.now() - 86400_000).toISOString()
  return { mock, requests, state }
}
const a = await make()
const b = await make()
const profile = (uuid, backend) => ({
  uuid,
  type: 'clash',
  protocol: 'http',
  host: '127.0.0.1',
  port: String(backend.mock.port),
  password: '',
  secondaryPath: '',
  label: uuid,
})
const until = async (check, message, timeout = 12000) =>
  assert.notEqual(await waitFor(check, { timeout }), null, message)
const tests = (backend) =>
  backend.requests.filter(
    ({ pathname }) => pathname.endsWith('/delay') || pathname.includes('/healthcheck'),
  )
const deletes = (backend) =>
  backend.requests.filter(
    ({ method, pathname }) => method === 'DELETE' && pathname.startsWith('/connections'),
  )
try {
  const page = await browser.newPage()
  try {
    await page.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `
      localStorage.clear();
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile('A', a), profile('B', b)]))});
      localStorage.setItem('setup/active-uuid', 'A');
      localStorage.setItem('config/connection-display-style', 'table');
      localStorage.setItem('config/connection-table-columns', '["host","sourceIP","chains"]');
      window.testErrors = []; window.addEventListener('error', e => window.testErrors.push(String(e.message)));
      localStorage.setItem('config/auto-disconnect-idle-udp', 'true');
      localStorage.setItem('config/auto-disconnect-idle-udp-time', '1');
    `,
    })
    await fetch(a.mock.url + '/__mock/control', {
      method: 'POST',
      body: JSON.stringify({ latencyDelayMs: 1100 }),
    })
    await page.goto(assets.url + '#/proxies')
    await until(
      () => page.evaluate("!!document.querySelector('[data-group-name=Group-000] .latency-tag')"),
      'group not rendered',
    )
    await sleep(1600)
    const oldUdpClosed = deletes(a).length
    await page.evaluate(
      "document.querySelector('[data-group-name=Group-000] .latency-tag').click()",
    )
    await until(() => tests(a).length >= 5, 'first latency batch did not start')
    b.state.delaySnapshot = true
    // Simulate selecting another saved profile from a second dashboard tab.
    await page.evaluate(`localStorage.setItem('setup/active-uuid','B');
      window.dispatchEvent(new StorageEvent('storage',{key:'setup/active-uuid',oldValue:'A',newValue:'B',storageArea:localStorage}));`)
    await until(() => b.requests.some((x) => x.pathname === '/proxies'), 'profile B did not load')
    assert.equal(
      await page.evaluate("!!document.querySelector('[data-group-name=Group-000]')"),
      false,
      'previous controller group exposed during new profile loading',
    )
    await sleep(4500)
    console.log(
      JSON.stringify({
        oldUdpClosed,
        measurementsA: tests(a).length,
        measurementsB: tests(b).length,
        udpClosedB: deletes(b).length,
      }),
    )
    assert.equal(
      oldUdpClosed,
      0,
      'opening dashboard closed an old UDP session without observing inactivity',
    )
    assert.equal(tests(b).length, 0, 'pending profile A latency jobs ran on profile B')
    assert.equal(deletes(b).length, 0, 'new profile UDP session was closed prematurely')
    console.log('Backend isolation: queued latency tests, stale snapshots and idle UDP checks')
    // Malformed imported regex and mixed address families must not break connection rendering.
    const labels = [
      { id: 'bad', key: '/[', label: 'Invalid' },
      { id: 'v6', key: '2001:db8::/32', label: 'IPv6' },
      { id: 'lan', key: '192.168.1.0/24', label: 'LAN test' },
    ]
    await page.evaluate(
      'const newLabels = ' +
        JSON.stringify(JSON.stringify(labels)) +
        "; localStorage.setItem('config/source-ip-label-list',newLabels); window.dispatchEvent(new StorageEvent('storage',{key:'config/source-ip-label-list',newValue:newLabels,storageArea:localStorage})); location.hash = '#/connections';",
    )
    await until(
      () => page.evaluate("document.body.innerText.includes('LAN test')"),
      'CIDR label did not render after invalid regex and IPv6 prefix',
    )
    console.log('Connection labels: mixed CIDR families and malformed imported regex handled')
    await page.evaluate('window.testErrors = []')
    b.mock.sendStreamFrame('/connections', '{broken JSON')
    await sleep(250)
    b.mock.sendStreamFrame('/connections', JSON.stringify({ connections: { bad: true } }))
    await sleep(1500)
    assert.ok(await page.evaluate("document.body.innerText.includes('LAN test')"))
    assert.deepEqual(
      await page.evaluate(
        "window.testErrors.filter(message => message !== 'ResizeObserver loop completed with undelivered notifications.')",
      ),
      [],
      'malformed stream frame caused a browser exception',
    )
    console.log(
      'WebSocket: rejects malformed JSON and connection payloads; subsequent samples still render',
    )
  } finally {
    await page.close()
  }
  const migrationPage = await browser.newPage()
  try {
    const legacy = profile('legacy', a)
    delete legacy.type
    const dae = { ...profile('dae', b), type: 'dae' }
    const removed = { ...profile('old-singbox', b), type: 'singbox' }
    const serialized = JSON.stringify([legacy, dae, removed])
    await migrationPage.call('Page.addScriptToEvaluateOnNewDocument', {
      source:
        "localStorage.clear(); localStorage.setItem('setup/api-list'," +
        JSON.stringify(serialized) +
        "); localStorage.setItem('setup/active-uuid','legacy');",
    })
    await migrationPage.goto(assets.url + '#/proxies')
    await until(
      () =>
        migrationPage.evaluate(
          "JSON.parse(localStorage.getItem('setup/api-list') || '[]').length === 2",
        ),
      'legacy migration did not finish',
    )
    assert.deepEqual(
      await migrationPage.evaluate(
        "JSON.parse(localStorage.getItem('setup/api-list')).map(x=>[x.uuid,x.type])",
      ),
      [
        ['legacy', 'clash'],
        ['dae', 'dae'],
      ],
    )
    console.log('Profile migration: existing DAE profile retains its backend type')
  } finally {
    await migrationPage.close()
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([a.mock.close(), b.mock.close(), assets.close()])
}
