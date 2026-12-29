import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
import { createMockDaeServer } from './mock-dae-server.mjs'

const count = 2000
const run = async (unavailable) => {
  const harness = await startHarness({ groups: 1, nodes: 1, connections: count })
  try {
    const page = await harness.openProxiesPage()
    assert.notEqual(await page.waitForCards(), null)
    if (unavailable) {
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `const openDB = IDBFactory.prototype.open
        IDBFactory.prototype.open = function(name,...args) {
          if(name==='connection-history') { window.blockedHistory=true; throw new Error('Unavailable') }
          return openDB.call(this,name,...args)
        }`,
      })
      await page.reload()
      assert.notEqual(await waitFor(() => page.evaluate('window.blockedHistory === true')), null)
      assert.notEqual(await page.waitForCards(), null)
    }
    // Observe parsed objects without keeping them alive. Only the latest batch
    // before the transition to zero connections should be examined.
    await page.evaluate(`(() => {
    const parse = JSON.parse
    window.emptyFrames = 0
    JSON.parse = function (...args) {
      const data = parse.apply(this, args)
      if (data?.connections?.length === ${count} && data.connections[0].id === 'conn-0') {
        window.refs = data.connections.map(c => new WeakRef(c))
      } else if (window.refs && Array.isArray(data?.connections) && !data.connections.length) {
        window.emptyFrames++
      }
      return data
    }
  })()`)
    assert.notEqual(await waitFor(() => page.evaluate('!!window.refs')), null)
    harness.mock.activeConnections.length = 0
    assert.notEqual(await waitFor(() => page.evaluate('window.emptyFrames >= 2')), null)
    async function checkHistory(profile, ip, expected) {
      // Force the normal visibility flush instead of waiting for the 30s timer.
      await page.evaluate(`(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })()`)
      const saved = await waitFor(
        () =>
          page.evaluate(`new Promise((resolve,reject) => {
    const open = indexedDB.open('connection-history')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const req = db.transaction('connection-history').objectStore('connection-history').get('${profile}-sourceIP')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        db.close()
        resolve(JSON.parse(req.result?.value || '[]').some(r=>r.key==='${ip}' && r.count===${expected}))
      }
    }
  })`),
        { timeout: 10000 },
      )
      assert.notEqual(saved, null, `Expected ${expected} closed connections for ${profile} / ${ip}`)
    }
    if (!unavailable) await checkHistory('perf', '192.168.1.2', count)
    await page.call('HeapProfiler.collectGarbage')
    const retained = await page.evaluate('refs.filter(ref=>ref.deref()).length')
    assert.equal(retained, 500, 'Only the visible closed history should retain raw objects')
    assert.ok(await page.evaluate('refs.slice(-500).every(ref=>ref.deref())'))
    console.log(count, 'connections aggregated, newest', retained, 'retained')
    if (unavailable) {
      await page.evaluate('IDBFactory.prototype.open=openDB')
      await page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
      await checkHistory('perf', '192.168.1.2', count)
      console.log('Recovered aggregated counts after IndexedDB failure')
    } else {
      // DAE also reports terminal flows independently of the live snapshot.
      const { server } = await createMockDaeServer({ port: 0, connections: 1 })
      try {
        let reports = 0
        server.on('request', (req, res) => {
          if (req.method === 'GET' && req.url.startsWith('/api/v1/flows?')) {
            res.on('finish', () => reports++)
          }
        })
        await page.call('Page.addScriptToEvaluateOnNewDocument', {
          source: `{
      const profile=JSON.parse(localStorage.getItem('setup/api-list'))[0]
      Object.assign(profile,{type:'dae',uuid:'dae',port:'${server.address().port}'})
      localStorage.setItem('setup/api-list',JSON.stringify([profile]))
      localStorage.setItem('setup/active-uuid','dae')
    }`,
        })
        await page.evaluate("location.hash='/devices'")
        await page.reload()
        const client = `document.querySelector('[data-ip="192.168.1.27"]')`
        assert.notEqual(
          await waitFor(() => page.evaluate('!!' + client), { timeout: 12000 }),
          null,
          'missing DAE terminal flow',
        )
        await page.evaluate(client + '.click()')
        // Wait for another full poll so that the second response has been processed.
        assert.notEqual(
          await waitFor(() => reports >= 3, { timeout: 20000 }),
          null,
          'missing repeat DAE report',
        )
        await checkHistory('dae', '192.168.1.27', 1)
        assert.notEqual(
          await waitFor(() =>
            page.evaluate("document.body.innerText.includes('terminal-7.example.com')"),
          ),
          null,
        )
        assert.equal(
          await page.evaluate(
            "document.querySelectorAll('[data-testid=device-connection]').length",
          ),
          1,
        )
        console.log('DAE terminal flow retained once across repeated reports')
      } finally {
        server.closeAllConnections()
        server.close()
      }
    }
    await page.close()
  } finally {
    await harness.close()
  }
}
await run(false)
await run(true)
