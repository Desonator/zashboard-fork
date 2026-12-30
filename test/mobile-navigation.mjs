import assert from 'node:assert/strict'
import { sleep, waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const h = await startHarness({ groups: 3, nodes: 5, connections: 2 })
try {
  const key = 'config/mobile-navigation'
  const page = await h.openProxiesPage({
    viewport: { width: 360, height: 800, mobile: true },
    settings: {
      'config/language': 'ru-RU',
      'config/split-overview-page': 'true',
      [key]: '["setup","bogus","setup"]',
    },
  })
  const until = async (expr) =>
    assert.notEqual(await waitFor(() => page.evaluate(expr), { timeout: 6000 }), null, expr)
  const click = async (selector) => {
    await until(`!!document.querySelector('${selector}:not(:disabled)')`)
    await page.evaluate(`document.querySelector('${selector}').click()`)
  }
  const tabs = () =>
    page.evaluate("[...document.querySelectorAll('.tab-bar-item')].map(b=>b.dataset.tab)")
  const defaults = ['proxies', 'connections', 'devices', 'settings', 'more']
  assert.deepEqual(await tabs(), defaults)
  assert.ok(
    await page.evaluate(
      "[...document.querySelectorAll('.tab-bar-label')].every(el=>el.scrollWidth<=el.clientWidth)",
    ),
  )
  const open = () => click('[data-tab=more]')
  const edit = async () => {
    await open()
    await click('[data-testid=edit-navigation]')
  }
  await open()
  await until("!!document.querySelector('[data-extra=overview]')")
  await click('[data-extra=rules]')
  await until(
    "location.hash.includes('/rules') && !!document.querySelector('[data-tab=more][aria-current=page]')",
  )
  await edit()
  await click('[data-pin=settings]')
  await click('[data-pin=rules]')
  await click('[data-up=rules]')
  await click('[data-testid=save-navigation]')
  const changed = ['proxies', 'connections', 'rules', 'devices', 'more']
  assert.deepEqual(await tabs(), changed)
  await until("!!document.querySelector('[data-tab=rules][aria-current=page]')")
  await page.reload()
  await until("!!document.querySelector('[data-tab=rules]')")
  assert.deepEqual(await tabs(), changed)
  await until("!!document.querySelector('[data-tab=rules][aria-current=page]')")
  await sleep(500)
  for (const x of [285, 245, 190, 120, 50, 0]) {
    await page.call('Input.dispatchTouchEvent', {
      type: x === 285 ? 'touchStart' : x ? 'touchMove' : 'touchEnd',
      touchPoints: x ? [{ x, y: 490 }] : [],
    })
  }
  await until("!!document.querySelector('[data-tab=devices][aria-current=page]')")
  await edit()
  for (const r of changed.slice(0, -1)) await click('[data-pin=' + r + ']')
  await until("document.querySelector('[data-testid=save-navigation]').disabled")
  await click('[data-testid=reset-navigation]')
  await click('[data-testid=save-navigation]')
  assert.deepEqual(await tabs(), defaults)
  await page.close()
  const desktop = await h.openProxiesPage({
    viewport: { width: 1440, height: 800 },
    settings: { [key]: '["rules"]' },
  })
  const routes = await desktop.evaluate(
    "Array.from(document.querySelectorAll('[data-nav-key]'), el => el.dataset.navKey)",
  )
  const start = routes.indexOf('connections')
  assert.deepEqual(routes.slice(start, start + 3), ['connections', 'devices', 'logs'])
  await desktop.evaluate("document.querySelector('[data-nav-key=devices]').click()")
  assert.equal(await desktop.evaluate("!!document.querySelector('.tab-bar')"), false)
  await desktop.close()
  console.log(
    'Mobile navigation: fallback, labels, More, active route, pinning, order, persistence, reset and desktop sidebar',
  )
} finally {
  await h.close()
}
