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

const createBackend = async () => {
  const state = {
    offline: false,
    snapshotUnavailable: false,
    providersUnavailable: false,
    password: '',
    streams: 0,
    version: 'v1.19.0',
  }
  const requests = new Map()
  const mock = await createMockServer({
    groups: 2,
    nodes: 2,
    connections: 1,
    beforeRequest(req, res, pathname) {
      requests.set(pathname, (requests.get(pathname) ?? 0) + 1)
      const authorized = !state.password || req.headers.authorization === 'Bearer ' + state.password
      const status = !authorized
        ? 401
        : state.offline ||
            (state.snapshotUnavailable && pathname === '/rules') ||
            (state.providersUnavailable && pathname.startsWith('/providers/'))
          ? 503
          : 0
      if (!status && pathname === '/version') {
        res.writeHead(200, {
          'access-control-allow-origin': '*',
          'content-type': 'application/json',
        })
        res.end(JSON.stringify({ version: state.version, meta: true }))
        return true
      }
      if (!status) return false
      res.writeHead(status, { 'access-control-allow-origin': '*' })
      res.end('{}')
      return true
    },
    acceptUpgrade(req) {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (state.offline || (state.password && url.searchParams.get('token') !== state.password)) {
        return false
      }
      if (url.pathname === '/connections') state.streams++
      return true
    },
  })
  return { mock, state, requests }
}

const setSavedProfiles = async (page, profiles, active) =>
  page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.clear();
      localStorage.setItem('config/language', 'en');
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify(profiles))});
      localStorage.setItem('setup/active-uuid', ${JSON.stringify(active)});`,
  })

const profile = (uuid, backend, managed = false) => ({
  uuid,
  type: 'clash',
  protocol: 'http',
  host: '127.0.0.1',
  port: String(backend.mock.port),
  password: '',
  secondaryPath: '',
  label: uuid,
  ...(managed ? { managedBy: 'asclash' } : {}),
})

const activeId = (page) => page.evaluate("localStorage.getItem('setup/active-uuid')")
const overlay = (page) =>
  page.evaluate("document.querySelector('[data-testid=backend-connection-error] h1')?.textContent")
const stale = (page) => page.evaluate("!!document.querySelector('[data-testid=backend-stale]')")
const visibleGroup = (page, name) =>
  page.evaluate(`document.body.innerText.includes(${JSON.stringify(name)})`)
const until = async (check, message, timeout = 12000) =>
  assert.notEqual(await waitFor(check, { timeout }), null, message)
const renameGroup = (mock, name) => {
  const old = mock.proxies['Group-000']
  delete mock.proxies['Group-000']
  mock.proxies[name] = { ...old, name }
}

const other = await createBackend()

try {
  for (const managed of [false, true]) {
    const live = await createBackend()
    const page = await browser.newPage()
    try {
      const uuid = managed ? 'Managed' : 'Standard'
      const originalName = 'Group-000'
      await setSavedProfiles(page, [profile(uuid, live, managed), profile('Other', other)], uuid)
      const previousStreams = live.state.streams
      live.state.providersUnavailable = !managed
      await page.goto(assets.url + '#/proxies')
      await until(() => live.state.streams > previousStreams, 'initial socket did not open')
      await until(() => visibleGroup(page, originalName), 'initial snapshot did not render')
      if (!managed) {
        await until(() => live.mock.streamPaths().length === 4, 'provider outage blocked streams')
        const calls = live.requests.get('/providers/rules')
        assert.ok(calls)
        live.state.providersUnavailable = false
        await page.evaluate("window.dispatchEvent(new Event('online'))")
        await until(
          () => live.requests.get('/providers/rules') > calls,
          'optional snapshot was not retried',
        )
        assert.equal(live.state.streams, previousStreams + 1, 'retry restarted streams')
      }
      await page.evaluate('window.recoveryTestMarker = 1')

      // Even if /version is already back, /rules must be refreshed before the stale flag disappears.
      live.state.offline = true
      live.mock.dropStreams()
      await until(() => stale(page), 'stale state not shown after network loss')
      assert.equal(await activeId(page), uuid)
      live.state.snapshotUnavailable = true
      live.state.offline = false
      const rulesRequested = live.requests.get('/rules') ?? 0
      await until(
        () => live.requests.get('/rules') > rulesRequested,
        'UI did not request fresh rules',
      )
      assert.equal(await stale(page), true, 'stale state disappeared before data was ready')
      const nextName = managed ? 'Managed restored group' : 'Restored group'
      renameGroup(live.mock, nextName)
      live.state.snapshotUnavailable = false
      await until(async () => !(await overlay(page)), 'automatic recovery did not finish')
      await until(() => visibleGroup(page, nextName), 'restored snapshot did not render')
      assert.ok(live.state.streams > previousStreams + 1, 'socket did not reopen')
      assert.equal(await activeId(page), uuid)
      assert.equal(await page.evaluate('window.recoveryTestMarker'), 1, 'page reloaded')
      // Recover immediately, while the old transport still has a retry scheduled.
      const beforeDrop = live.state.streams
      live.mock.dropStreams()
      await until(() => live.state.streams > beforeDrop, 'fresh streams did not start')
      await sleep(1800)
      assert.deepEqual(live.mock.streamPaths(), ['/connections', '/logs', '/memory', '/traffic'])
      console.log(`✓ ${uuid}: staleness, fresh snapshot and WebSocket recovery without a reload`)

      if (!managed) {
        // A genuinely new version at the same controller may not close its old
        // streams quickly enough to trigger normal connection recovery.
        const streamsBeforeVersionChange = live.state.streams
        const rulesBeforeVersionChange = live.requests.get('/rules') ?? 0
        live.state.version = 'v1.19.35-r1'
        await page.evaluate("window.dispatchEvent(new Event('online'))")
        await until(
          () =>
            live.state.streams > streamsBeforeVersionChange &&
            live.requests.get('/rules') > rulesBeforeVersionChange,
          'version change did not reset snapshots and streams',
        )
        await page.evaluate("location.hash='#/settings'")
        await until(
          () => visibleGroup(page, 'v1.19.35-r1'),
          'same-address version change did not update displayed identity',
        )
        assert.equal(await page.evaluate('window.recoveryTestMarker'), 1, 'page reloaded')
        console.log('✓ A new version at the same address refreshes identity and capabilities')
      }

      if (managed) {
        live.state.password = 'rotated-test-password'
        live.mock.dropStreams()
        await until(
          async () => /Credentials rejected/.test((await overlay(page)) ?? ''),
          'HTTP 401 was not shown as a credential problem',
        )
        const waitUnauthorized = () =>
          until(
            async () => /Credentials rejected/.test((await overlay(page)) ?? ''),
            'key rejection missing',
          )
        const noRetry = live.requests.get('/version')
        await sleep(2200)
        assert.equal(live.requests.get('/version'), noRetry, 'wrong credentials were retried')
        assert.equal(await activeId(page), uuid, 'auth error switched profiles')
        await page.evaluate(
          "document.querySelector('[data-testid=backend-connection-error] button:nth-of-type(2)').click()",
        )
        await until(
          () => page.evaluate("!!document.querySelector('input[type=password]')"),
          'credentials editor did not open',
        )
        await page.evaluate(`(() => {
          const field = document.querySelector('input[type=password]')
          field.value = ${JSON.stringify(live.state.password)}
          field.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await until(
          () =>
            page.evaluate(`[...document.querySelectorAll('button')]
          .some(button => button.textContent.trim() === 'Save' && !button.disabled)`),
          'key did not validate',
        )
        const beforeEdit = live.state.streams
        await page.evaluate(`[...document.querySelectorAll('button')]
          .find(button => button.textContent.trim() === 'Save' && !button.disabled).click()`)
        await until(
          () => live.state.streams > beforeEdit,
          'saving a corrected key did not reconnect',
        )
        assert.equal(await activeId(page), uuid)
        assert.equal(await page.evaluate('window.recoveryTestMarker'), 1)
        console.log('✓ Corrected credentials reconnect the same profile without a reload')

        live.state.password = 'another-test-password'
        live.mock.dropStreams()
        await waitUnauthorized()
        const beforeSwitch = live.requests.get('/version')
        await page.evaluate(`[...document.querySelectorAll('[data-testid=backend-connection-error] button')]
          .find(button => button.textContent.trim() === 'Other')?.click()`)
        await until(
          async () => (await activeId(page)) === 'Other' && !(await overlay(page)),
          'could not switch profiles after auth failure',
        )
        assert.equal(live.requests.get('/version'), beforeSwitch)
        console.log('✓ Rejected credentials stop retries and do not affect another profile')
      }
    } finally {
      await page.close()
      await live.mock.close()
    }
  }

  const page = await browser.newPage()
  try {
    other.state.offline = true
    await setSavedProfiles(page, [profile('Cold start', other)], 'Cold start')
    await page.goto(assets.url + '#/proxies')
    await until(() => overlay(page), 'initial offline controller was not reported')
    const before = other.state.streams
    other.state.offline = false
    await until(() => other.state.streams > before, 'initial offline profile did not recover')
    assert.equal(await activeId(page), 'Cold start')
    console.log('✓ Saved offline profile reconnects even before its first WebSocket')
  } finally {
    await page.close()
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([other.mock.close(), assets.close()])
}
