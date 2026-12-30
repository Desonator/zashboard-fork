import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
const h = await startHarness({ groups: 2, nodes: 3, connections: 78 })
try {
  h.mock.activeConnections.forEach((c, i) => {
    c.metadata.sourceIP = '192.168.2.' + (i + 1)
    if (i % 2 === 0) c.chains = ['DIRECT']
  })
  for (const width of [360, 1440]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 800, mobile: width === 360 },
      settings: {
        'config/language': 'ru-RU',
        'config/resolve-client-hostname': 'true',
        'cache/reverse-dns-hostnames': JSON.stringify({
          ['perf\0' + '192.168.2.1']: { name: 'TV.home', ts: Date.now() },
        }),
      },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 7000 }), null, expr)
    const click = (key) => p.evaluate(`document.querySelector('[data-testid=${key}]').click()`)
    const change = (sel, value, event = 'change') =>
      p.evaluate(
        `(()=>{const input=document.querySelector('${sel}');input.value='${value}';input.dispatchEvent(new Event('${event}',{bubbles:true}))})()`,
      )
    const first = "document.querySelector('[data-testid=device-card]')"
    const list = "document.querySelector('[data-testid=devices-page]')"
    await p.evaluate("location.hash='/devices'")
    await until(
      "!!document.querySelector('[data-testid=device-sort]') && document.querySelectorAll('[data-testid=device-card]').length===20",
    )
    await change('[data-testid=device-sort]', 'ip')
    await until(first + ".innerText.includes('TV.home')")
    await change('[data-testid=device-filter]', 'direct')
    await change('[data-testid=devices-page] input', '192.168.2.', 'input')
    await until(first + ".dataset.ip==='192.168.2.1'")
    await click('device-next')
    await until(first + ".dataset.ip==='192.168.2.41'")
    await p.evaluate(list + '.scrollTop=100')
    const offset = await p.evaluate(list + '.scrollTop')
    assert.ok(offset > 0)
    await click('device-card')
    await until("!!document.querySelector('[data-testid=devices-back]')")
    await change('[data-testid=devices-page] input', 'other', 'input')
    await click('devices-back')
    const restored = async () => {
      await until(first + "?.dataset.ip==='192.168.2.41' && " + list + '.scrollTop===' + offset)
      assert.equal(await p.evaluate(list + ".querySelector('input').value"), '192.168.2.')
      assert.equal(
        await p.evaluate("document.querySelector('[data-testid=device-filter]').value"),
        'direct',
      )
    }
    await restored()
    await p.evaluate("location.hash='/proxies'")
    await until("!document.querySelector('[data-testid=devices-page]')")
    await p.evaluate("location.hash='/devices'")
    await restored()
    await change('[data-testid=device-filter]', 'history')
    await until('!' + first)
    await change('[data-testid=device-filter]', 'all')
    await change('[data-testid=devices-page] input', 'tv.home', 'input')
    await until("document.querySelectorAll('[data-testid=device-card]').length===1")
    assert.equal(
      await p.evaluate(
        "performance.getEntriesByType('resource').filter(r=>r.name.includes('/dns/query')).length",
      ),
      0,
    )
    await p.close()
    console.log(width, 'device filters, numeric order, cached name and return position')
  }
} finally {
  await h.close()
}
