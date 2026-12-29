import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const h = await startHarness({ groups: 3, nodes: 5, connections: 0 })
try {
  await h.setMockControl({ stableLatency: true, latencyValue: 55 })
  const { proxies, nodeNames } = h.mock
  const url = proxies['Group-000'].testUrl
  for (const width of [360, 1440]) {
    const now = Date.now()
    for (const [i, name] of nodeNames.entries()) {
      proxies[name].extra[url] = {
        alive: i !== 0,
        history:
          i === 2
            ? []
            : [
                {
                  time: new Date(now - (i === 3 ? 120000 : 0)).toISOString(),
                  delay: i < 2 ? 0 : 42,
                },
              ],
      }
    }
    const page = await h.openProxiesPage({
      viewport: { width, height: 800, mobile: width === 360 },
      settings: { 'config/language': 'en' },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => page.evaluate(expr), { timeout: 8000 }), null, expr)
    const click = (selector) => page.evaluate(`document.querySelector('${selector}').click()`)
    const open = async () => {
      await click('[data-testid=probe-menu-open]')
      await until("!!document.querySelector('[data-probe-mode=all]')")
    }
    const probes = () =>
      page.evaluate(
        "performance.getEntriesByType('resource').map(r=>decodeURIComponent(new URL(r.name).pathname)).filter(n=>n.endsWith('/healthcheck')||n.endsWith('/delay'))",
      )
    await until(
      "!!document.querySelector('[data-testid=probe-menu-open]') && !!document.querySelector('[data-group-name]')",
    )
    const run = async (mode) => {
      const before = (await probes()).length
      await click('[data-probe-mode=' + mode + ']')
      await until(
        "!document.querySelector('[data-probe-mode=all]')&&!document.querySelector('[data-testid=test-all-proxies] .loading')",
      )
      await open()
      await until("!!document.querySelector('[data-testid=last-mass-probe]')")
      return (await probes()).slice(before)
    }
    await open()
    assert.equal((await probes()).length, 0)
    assert.equal(
      await page.evaluate("!!document.querySelector('[data-testid=last-mass-probe]')"),
      false,
    )
    const unavailable = await run('offline')
    assert.equal(unavailable.length, 1)
    assert.ok(unavailable[0].includes(nodeNames[0]))
    const stale = await run('stale')
    assert.equal(stale.length, 2)
    for (const i of [2, 3]) assert.ok(stale.some((p) => p.includes(nodeNames[i])))
    assert.equal((await run('stale')).length, 0)
    assert.ok(
      await page.evaluate(
        "document.querySelector('[data-testid=last-mass-probe]').innerText.includes('No matching servers')",
      ),
    )
    assert.equal((await run('all')).length, 2)
    assert.equal((await run('all')).length, 0)
    assert.ok(
      await page.evaluate(
        "document.querySelector('[data-testid=last-mass-probe]').innerText.includes('5 cached')",
      ),
    )
    const full = await run('full')
    assert.equal(full.length, 6)
    assert.ok(full.includes('/proxies/DIRECT/delay'))
    assert.ok(
      await page.evaluate(
        "document.querySelector('[data-testid=last-mass-probe]').scrollWidth<=innerWidth",
      ),
    )
    await page.close()
    console.log(width, 'probe menu: eligibility, age, cache, full routes and last result')
  }
} finally {
  await h.close()
}
