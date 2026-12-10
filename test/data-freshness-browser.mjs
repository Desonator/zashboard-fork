import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const harness = await startHarness({ groups: 2, nodes: 8, providers: 3, connections: 0 })
try {
  const { mock } = harness
  await harness.setMockControl({ stableLatency: true })
  mock.proxies[mock.nodeNames[0]].history = [{ time: new Date().toISOString(), delay: 0 }]
  mock.proxies[mock.nodeNames[1]].history = [
    { time: new Date(Date.now() - 600000).toISOString(), delay: 51 },
  ]
  mock.proxies[mock.nodeNames[2]].history = []
  mock.providers['provider-0'].updatedAt = new Date(Date.now() - 72 * 3600000).toISOString()
  mock.providers['provider-1'].updatedAt = '0001-01-01T00:00:00Z'

  const page = await harness.openProxiesPage({
    settings: { 'config/hide-unavailable-proxies': 'false', 'cache/collapse-group-map': '{}' },
  })
  const card = '[data-group-name="Group-000"]'
  assert.notEqual(await page.waitForCards(), null)
  await page.evaluate(`document.querySelector('${card} .collapse-motion-header').click()`)
  const badge = (state) =>
    `document.querySelector('${card} .proxies-scrollable-parent [data-testid=latency-freshness][data-freshness=${state}]')`
  for (const state of ['failed', 'stale', 'missing']) {
    assert.notEqual(await waitFor(() => page.evaluate(`Boolean(${badge(state)})`)), null, state)
  }
  assert.match(await page.evaluate(`${badge('stale')}.innerText`), /~51/)
  assert.match(await page.evaluate(`${badge('failed')}.getAttribute('aria-label')`), /failed/i)

  assert.equal(
    await page.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((item) => /Proxy provider/i.test(item.textContent))
    if (!button) return false
    button.click()
    return true
  })()`),
    true,
    'Open the provider tab',
  )
  for (const state of ['stale', 'unknown', 'recent']) {
    const selector = `[data-testid=provider-freshness][data-freshness=${state}]`
    assert.notEqual(
      await waitFor(() => page.evaluate(`Boolean(document.querySelector('${selector}'))`)),
      null,
      state,
    )
  }
  await page.close()
  console.log('Browser: distinguishes stale, unreported, and failed checks on real dashboard views')
} finally {
  await harness.close()
}
