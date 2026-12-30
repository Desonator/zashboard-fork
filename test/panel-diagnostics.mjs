import assert from 'node:assert/strict'
import { streamSnapshot, trackChannel } from '../src/helper/stream-diagnostics.ts'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
import { createMockDaeServer } from './mock-dae-server.mjs'

const old = trackChannel('logs', () => 1)
old.received()
let state = 0
const current = trackChannel('logs', () => state)
old.dispose()
assert.equal(streamSnapshot().logs.status, 'connecting')
state = 1
current.opened()
assert.equal(streamSnapshot().logs.ageSeconds, null)
current.received()
assert.ok(Number.isFinite(streamSnapshot().logs.ageSeconds))
state = 0
assert.equal(streamSnapshot().logs.ageSeconds, null)
state = 1
current.opened()
assert.equal(streamSnapshot().logs.ageSeconds, null)
current.dispose()
assert.equal(streamSnapshot().logs.status, 'inactive')

const h = await startHarness({ groups: 2, nodes: 4, connections: 3 })
try {
  for (const width of [360, 1440]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 800, mobile: width === 360 },
      settings: { 'config/language': 'ru-RU', 'config/example-secret': 'private-storage' },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 6000 }), null, expr)
    const click = async (key) => {
      const el = `document.querySelector('[data-testid=diag-${key}]')`
      await until('!!' + el)
      await p.evaluate(el + '.click()')
    }
    await p.evaluate(`sessionStorage.setItem('private-key','private-session')
 location.hash='/devices'
 window.downloads=[]
 const orig=URL.createObjectURL
 URL.createObjectURL=blob=>{if(blob.type==='application/json')blob.text().then(text=>downloads.push(text));return orig(blob)}
 document.addEventListener('click',e=>{if(e.target.download)e.preventDefault()},true)`)
    // The report is a snapshot. Confirm the panel has consumed real frames
    // before capturing it, even when Chrome starts slowly under load.
    await until("!!document.querySelector('[data-testid=device-card]')")
    assert.notEqual(
      await waitFor(
        () =>
          ['/connections', '/logs', '/traffic', '/memory'].every((path) =>
            h.mock.streamPaths().includes(path),
          ),
        { timeout: 6000 },
      ),
      null,
    )
    h.mock.sendStreamFrame('/logs', JSON.stringify({ type: 'info', payload: 'private-payload' }))
    await p.evaluate("location.hash='/logs'")
    await until("document.body.innerText.includes('private-payload')")
    await p.evaluate("location.hash='/settings?section=backendSettings'")
    await until("!!document.querySelector('[data-testid=diag-open]')")
    const before = h.mock.streamPaths()
    await click('open')
    const report = () =>
      p.evaluate("JSON.parse(document.querySelector('[data-testid=diag-json]').textContent)")
    await until("!!document.querySelector('[data-testid=diag-json]')")
    const first = await report()
    assert.equal(first.api.status, 'connected')
    assert.equal(first.buffers.active, 3)
    assert.equal(first.buffers.logs, 1)
    assert.equal(first.storage.local, await p.evaluate('localStorage.length'))
    assert.equal(first.storage.session, await p.evaluate('sessionStorage.length'))
    assert.deepEqual(Object.keys(first.streams).sort(), [
      'connections',
      'logs',
      'memory',
      'traffic',
    ])
    for (const s of Object.values(first.streams)) {
      assert.equal(s.status, 'open')
      assert.ok(Number.isFinite(s.ageSeconds))
    }
    assert.equal(first.cache.pending, 0)
    assert.doesNotMatch(
      JSON.stringify(first),
      /private|127\.0\.0\.1|192\.168|example-|perf|Group-|Node-|http|token|password|uuid/,
    )
    await click('export')
    await until('downloads.length===1')
    assert.deepEqual(await p.evaluate('JSON.parse(downloads[0])'), first)
    await p.evaluate("sessionStorage.setItem('extra-secret','secret')")
    await click('refresh')
    assert.equal((await report()).storage.session, first.storage.session + 1)
    assert.deepEqual(h.mock.streamPaths(), before)
    assert.ok(
      await p.evaluate(
        "document.querySelector('[data-testid=diag-panel]').scrollWidth<=innerWidth",
      ),
    )
    if (width === 1440) {
      const { server } = await createMockDaeServer({ port: 0, connections: 1 })
      try {
        await p.evaluate(`(()=>{
          const profiles=JSON.parse(localStorage.getItem('setup/api-list'))
          const update=(key,newValue)=>{
            const oldValue=localStorage.getItem(key)
            localStorage.setItem(key,newValue)
            window.dispatchEvent(new StorageEvent('storage',{key,oldValue,newValue,storageArea:localStorage}))
          }
          update('setup/api-list',JSON.stringify([...profiles,{...profiles[0],type:'dae',uuid:'second',port:'${server.address().port}'}]))
          update('setup/active-uuid','second')
        })()`)
        await until("!document.querySelector('[data-testid=diag-json]')")
        await click('open')
        await until(
          "document.querySelector('[data-testid=diag-json]')?.textContent.includes('\\\"dae\\\"')",
        )
        const dae = await report()
        assert.equal(dae.streams, null)
        assert.equal(dae.buffers.logs, 0)
      } finally {
        server.closeAllConnections()
        server.close()
      }
    } else {
      await p.evaluate(
        "void Object.defineProperty(window,'sessionStorage',{configurable:true,get(){throw new Error('private-session')}})",
      )
      await click('refresh')
      assert.equal((await report()).storage.session, null)
    }
    await p.close()
    console.log(width, 'passive stream diagnostics, storage counts, export and redaction')
  }
} finally {
  await h.close()
}
