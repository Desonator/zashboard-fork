import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
const h = await startHarness({ groups: 3, nodes: 5, connections: 4 })
try {
  await h.setMockControl({ stableLatency: true })
  const { proxies, nodeNames, activeConnections: flows } = h.mock
  const other = 'https://example.invalid/check'
  proxies['Group-001'].testUrl = other
  for (const i of [0, 1]) proxies[nodeNames[i]].extra[other] = { alive: false, history: [] }
  proxies[nodeNames[2]].extra[other] = {
    alive: true,
    history: [{ delay: 0, time: new Date().toISOString() }],
  }
  flows[1].chains = ['DIRECT']
  flows[2].chains = []
  flows[2].metadata.sourceIP = '192.168.1.3'
  flows[3].metadata.sourceIP = '127.0.0.1'
  for (const width of [360, 1440]) {
    const page = await h.openProxiesPage({
      viewport: { width, height: 800, mobile: width === 360 },
      settings: {
        'config/language': 'ru-RU',
        'config/auto-ip-check': 'false',
        'config/auto-connection-check': 'false',
        'config/split-overview-page': String(width === 360),
        'config/overview-card-order': JSON.stringify(
          [
            'ChartsCard',
            'EarthGlobeCard',
            'NetworkCard',
            'ProviderTrafficOverview',
            'TopologyCharts',
            'ConnectionHistory',
            'RuleHitCountCard',
            'HonkStatsCard',
          ].map((card) => ({ card, visible: false })),
        ),
      },
    })
    const until = async (expr) => {
      if ((await waitFor(() => page.evaluate(expr), { timeout: 7000 })) === null)
        assert.fail(expr + ' ' + (await page.evaluate('document.body.innerText.slice(0,320)')))
    }
    const click = async (sel) => {
      await until(`!!document.querySelector('${sel}')`)
      await page.evaluate(`document.querySelector('${sel}').click()`)
    }
    const summary = async () => {
      await page.evaluate(
        width === 360
          ? "location.hash='/overview'"
          : "location.hash='/settings?section=overviewSettings'",
      )
      for (const [key, count] of Object.entries({
        offline: 2,
        all: 2,
        proxy: 1,
        direct: 1,
        unknown: 1,
      }))
        await until(
          `document.querySelector('[data-summary=${key}] strong')?.innerText.trim()==='${count}'`,
        )
      assert.ok(
        await page.evaluate(
          "document.querySelector('[data-testid=network-summary]').scrollWidth<=innerWidth",
        ),
      )
    }
    await summary()
    await click('[data-summary=offline]')
    await until("document.querySelectorAll('[data-testid=server-catalog] article').length===2")
    await until(
      "[...document.querySelectorAll('[data-testid=server-group]')].some(el=>el.value==='Group-001')",
    )
    await summary()
    await click('[data-summary=all]')
    await until("document.querySelectorAll('[data-testid=device-card]').length===2")
    await summary()
    await click('[data-summary=unknown]')
    await until(
      "document.querySelectorAll('[data-testid=device-card]').length===1 && !!document.querySelector('[data-ip=\"192.168.1.3\"]')",
    )
    await click('[data-testid=clear-live]')
    await until("document.querySelectorAll('[data-testid=device-card]').length===2")
    await summary()
    await click('[data-summary=direct]')
    await until("document.querySelectorAll('[data-testid=device-card]').length===1")
    await click('[data-testid=device-card]')
    await until("document.querySelectorAll('[data-testid=device-connection]').length===1")
    await click('[data-testid=device-connection]')
    await until(
      "document.querySelector('[data-testid=route-domain]')?.textContent.trim()==='example-1.com'",
    )
    assert.equal(
      await page.evaluate(
        "performance.getEntriesByType('resource').filter(r=>/\\/(delay|healthcheck)(\\?|$)/.test(r.name)).length",
      ),
      0,
    )
    await page.close()
    console.log(
      width,
      'overview migration, unique offline servers, URL selection, live clients and DIRECT inspector',
    )
  }
} finally {
  await h.close()
}
