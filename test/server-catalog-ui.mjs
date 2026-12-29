import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
import { createMockServer } from './mock-server.mjs'

const other = await createMockServer({ groups: 1, nodes: 1, providers: 0, connections: 0 })
const h = await startHarness({ groups: 11, nodes: 10, connections: 10 })
try {
  const { proxies, nodeNames } = h.mock
  const url = 'http://127.0.0.1:1/second'
  const [name] = nodeNames
  const group = proxies['Group-001']
  Object.assign(group, { testUrl: url, fixed: name, expectedStatus: '201' })
  proxies[name].extra[url] = {
    alive: true,
    history: [0, 40, 70].map((delay) => ({ delay, time: new Date().toISOString() })),
  }
  await h.setMockControl({ stableLatency: true, latencyValue: 81 })
  for (const width of [360, 1440]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 800, mobile: width === 360 },
      settings: { 'config/language': 'ru-RU' },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 10000 }), null, expr)
    const tab = '[role=tab][data-value=serverCatalog]'
    const card = '[data-testid=server-card]'
    const probes = () =>
      p.evaluate(
        "performance.getEntriesByType('resource').map(r=>r.name).filter(n=>/\\/(delay|healthcheck)\\?/.test(n))",
      )
    const click = (selector) => p.evaluate(`document.querySelector('${selector}').click()`)
    const select = (selector, value) =>
      p.evaluate(
        `(()=>{const el=document.querySelector('${selector}');el.value='${value}';el.dispatchEvent(new Event('change',{bubbles:true}))})()`,
      )
    await until(`!!document.querySelector('${tab}')`)
    await click(tab)
    await until(`document.querySelectorAll('${card}').length===10`)
    await until(
      "document.querySelector('[data-testid=server-card]').innerText.includes('Активные · 1')",
    )
    await p.evaluate(
      `(()=>{const el=document.querySelector('[data-testid=server-catalog] input');el.value='provider-0';el.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    )
    await until(`document.querySelectorAll('${card}').length===3`)
    await p.evaluate(
      `(()=>{const el=document.querySelector('[data-testid=server-catalog] input');el.value='';el.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    )
    await select('[data-testid=server-filter]', 'smartPinned')
    await until(`document.querySelectorAll('${card}').length===1`)
    await select('[data-testid=server-group]', 'Group-001')
    await until("document.querySelector('[data-testid=server-delay]')?.innerText==='70 ms'")
    const details = '[data-testid=probe-details]'
    const trigger = '[data-testid=server-delay]'
    await p.evaluate(`document.querySelector('${trigger}').focus()`)
    assert.equal(await p.evaluate('document.activeElement.dataset.testid'), 'server-delay')
    for (const type of ['keyDown', 'keyUp'])
      await p.call('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        text: type === 'keyDown' ? '\r' : '',
      })
    await until(`document.querySelector('${details}')?.innerText.includes('Group-001')`)
    assert.equal(await p.evaluate(`document.querySelectorAll('${details} time').length`), 3)
    assert.ok(await p.evaluate(`document.querySelector('${details}').innerText.includes('${url}')`))
    assert.ok(await p.evaluate(`document.querySelector('${details}').scrollWidth<=innerWidth`))
    await click('[role=dialog].modal-open [aria-label=close]')
    await until(`!document.querySelector('${details}')`)
    assert.equal(
      await p.evaluate("document.querySelector('[data-testid=server-url]').innerText"),
      url,
    )
    assert.equal(
      await p.evaluate(
        "document.querySelector('[data-testid=server-card]').innerText.includes('40 / 70 ms')",
      ),
      true,
    )
    await select('[data-testid=server-filter]', 'catalogMixed')
    await until(`document.querySelectorAll('${card}').length===1`)
    await select('[data-testid=server-filter]', 'smartPinned')
    assert.ok(
      await p.evaluate(
        "[...document.querySelectorAll('[role=tab]')].every(el=>el.getBoundingClientRect().right<=innerWidth)",
      ),
    )
    assert.equal(
      await p.evaluate(
        "document.querySelector('[data-testid=server-catalog]').scrollWidth>innerWidth",
      ),
      false,
    )
    assert.equal((await probes()).length, 0)
    await click('[data-testid=server-test]')
    await until("document.querySelector('[data-testid=server-delay]')?.innerText==='81 ms'")
    const requests = await probes()
    assert.equal(requests.length, 1)
    const request = new URL(requests[0])
    assert.equal(request.searchParams.get('url'), url)
    assert.equal(request.searchParams.get('expected'), '201')
    assert.equal(
      decodeURIComponent(request.pathname),
      '/providers/proxies/provider-0/' + name + '/healthcheck',
    )
    assert.equal(group.fixed, name)
    await click('[role=tab][data-value=proxies]')
    await until("!!document.querySelector('[data-group-name]')")
    await click(tab)
    await until(`document.querySelectorAll('${card}').length===10`)
    await p.evaluate(`(()=>{
      const list=JSON.parse(localStorage.getItem('setup/api-list'))
      list.push({...list[0],uuid:'other',port:'${other.port}'})
      const update=(key,newValue)=>{localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent('storage',{key,newValue,storageArea:localStorage}))}
      update('setup/api-list',JSON.stringify(list))
      update('setup/active-uuid','other')
    })()`)
    await until(
      "!document.querySelector('[data-testid=server-catalog]')&&!!document.querySelector('[data-group-name]')",
    )
    await click(tab)
    await until(`document.querySelectorAll('${card}').length===1`)
    assert.equal(
      await p.evaluate("document.querySelector('[data-testid=server-card]').dataset.provider"),
      '',
    )
    await p.close()
    proxies[name].extra[url] = {
      alive: true,
      history: [0, 40, 70].map((delay) => ({ delay, time: new Date().toISOString() })),
    }
    console.log(
      width,
      'catalog: passive open, isolated URL, one probe, pin retained, profile without providers',
    )
  }
} finally {
  await other.close()
  await h.close()
}
