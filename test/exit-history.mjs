import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
const h = await startHarness({ groups: 3, nodes: 4, connections: 6 })
try {
  const { activeConnections: flows, nodeNames } = h.mock
  flows.forEach((c, i) => {
    c.metadata.destinationIP = '192.168.2.20'
    c.metadata.host = i === 5 ? 'other.example' : 'video.example'
    if (i === 4) c.metadata.sourceIP = '192.168.1.5'
    c.start = new Date(1700000000000 + i * 10000).toISOString()
    c.chains = [i === 2 ? 'DIRECT' : nodeNames[0], i === 0 ? 'Group-001' : 'Group-000']
  })
  for (const width of [360, 1440]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 850, mobile: width === 360 },
      settings: { 'config/language': 'ru-RU' },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 8000 }), null, expr)
    const click = async (sel) => {
      await until(`!!document.querySelector('${sel}')`)
      await p.evaluate(`document.querySelector('${sel}').click()`)
    }
    await p.call('Network.setBlockedURLs', { urls: ['https://*'] })
    await p.evaluate("location.hash='/devices'")
    await click('[data-ip="192.168.1.2"]')
    await click('[data-view=domains]')
    await click('[data-testid=device-group]')
    await click('[data-testid=exit-history] summary')
    await until("document.querySelectorAll('[data-testid=exit-run]').length===3")
    const entries = await p.evaluate(
      "[...document.querySelectorAll('[data-testid=exit-run]')].map(el=>[el.dataset.changed,el.dataset.count,el.innerText])",
    )
    assert.deepEqual(
      entries.map(([changed, count]) => [changed, count]),
      [
        ['true', '1'],
        ['true', '1'],
        ['false', '2'],
      ],
    )
    assert.ok(
      entries[0][2].includes(nodeNames[0]) &&
        entries[1][2].includes('DIRECT') &&
        entries[2][2].includes(nodeNames[0]),
    )
    assert.ok(
      await p.evaluate(
        "document.querySelector('[data-testid=exit-history]').scrollWidth<=innerWidth",
      ),
    )
    await click('[data-testid=exit-run]:nth-child(2)')
    await until("document.querySelector('[data-testid=route-exit]')?.innerText.includes('DIRECT')")
    assert.equal(
      await p.evaluate(
        "performance.getEntriesByType('resource').filter(r=>/\\/(delay|healthcheck)(\\?|$)/.test(r.name)).length",
      ),
      0,
    )
    await p.close()
    console.log(
      width,
      'same-client domain timeline, merged exits, return to proxy and DIRECT inspector',
    )
  }
} finally {
  await h.close()
}
