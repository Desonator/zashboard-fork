import assert from 'node:assert/strict'
import { searchSnapshot } from '../src/helper/global-search.ts'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'
const items = Array.from({ length: 45 }, (_, i) => ({
  title: 'Example' + i,
  detail: '',
  kind: 'rules',
}))
items.push(
  { title: 'example', detail: '', kind: 'rules' },
  { title: 'node', detail: 'EXAMPLE', kind: 'serverCatalog' },
)
assert.equal(searchSnapshot(items, '  ', 'all', 0).rows.length, 0)
const result = searchSnapshot(items, ' Example ', 'all', 0)
assert.equal(result.rows.length, 5)
assert.equal(result.rows[0].title, 'example')
assert.equal(searchSnapshot(items, 'example', 'rules', 2).rows.length, 6)
assert.equal(searchSnapshot(items, '[.*', 'rules', 0).rows.length, 0)
const forbidden = []
const h = await startHarness({
  groups: 3,
  nodes: 5,
  connections: 5,
  beforeRequest(req, res, path) {
    if (!['GET', 'OPTIONS', 'HEAD'].includes(req.method) || /delay|healthcheck/.test(path))
      forbidden.push(path)
    if (path != '/rules') return false
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    res.end(
      JSON.stringify({
        rules: [
          {
            type: 'DomainSuffix',
            payload: 'test.' + 'x'.repeat(120),
            proxy: 'Group-000',
            disabled: true,
          },
        ],
      }),
    )
    return true
  },
})
try {
  for (const width of [1440, 360]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 850, mobile: width === 360 },
      settings: { 'config/language': 'ru-RU' },
    })
    try {
      const until = async (expr) =>
        assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 6000 }), null, expr)
      const click = async (sel) => {
        await until("!!document.querySelector('" + sel + "')")
        await p.evaluate("document.querySelector('" + sel + "').click()")
      }
      await p.call('Network.setBlockedURLs', { urls: ['https://*'] })
      await until("!!document.querySelector('[data-group-name]')")
      await p.evaluate("location.hash='/devices'")
      await until('!!document.querySelector(\'[data-ip="192.168.1.2"]\')')
      await p.evaluate("location.hash='/proxies'")
      await until("!!document.querySelector('[data-group-name]')")
      const key = (key, modifiers = 0) =>
        p.call('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers })
      if (width === 360) {
        await click('[data-tab=more]')
        await click('[data-testid=global-open]')
      } else await key('k', 2)
      const input = "document.querySelector('[data-testid=global-search] input')"
      await until('document.activeElement===' + input)
      const type = async (q) =>
        p.evaluate(
          '(()=>{const el=' +
            input +
            ';el.value=' +
            JSON.stringify(q) +
            ";el.dispatchEvent(new Event('input',{bubbles:true}))})()",
        )
      const has = (kind) => until("!!document.querySelector('[data-result=" + kind + "]')")
      await type('group-000')
      for (const kind of ['serverCatalog', 'proxyGroup', 'rules', 'connections']) await has(kind)
      assert.equal(
        await p.evaluate("document.querySelector('[data-result]').dataset.result"),
        'proxyGroup',
      )
      await click('[data-category=rules]')
      await until("document.querySelectorAll('[data-result]').length===1")
      await click('[data-result=rules]')
      await until("!!document.querySelector('[data-testid=global-link]')")
      assert.ok(
        await p.evaluate(
          "(()=>{const el=document.querySelector('[data-testid=global-search]');return el.scrollWidth<=el.clientWidth+1})()",
        ),
      )
      await click('[data-testid=global-link]')
      await has('proxyGroup')
      await type('192.168.1.2')
      await has('devices')
      await click('[data-testid=global-refresh]')
      assert.equal(await p.evaluate(input + '.value'), '192.168.1.2')
      await has('connections')
      await key('Escape')
      await until('!' + input)
      if (width === 360) await click('[data-tab=more]')
      await click('[data-testid=global-open]')
      await until('document.activeElement===' + input)
      assert.equal(await p.evaluate(input + '.value'), '')
      await type('example-')
      await has('connections')
      await key('ArrowDown')
      await key('Enter')
      await until("!!document.querySelector('[data-testid=connection-route]')")
      await until(
        "document.querySelector('[data-testid=connection-route]')?.innerText.includes('example-1.com')",
      )
      assert.deepEqual(forbidden, [])
      console.log(
        width,
        'five search categories, keyboard, related group, reset, session inspector',
      )
    } finally {
      await p.close()
    }
  }
  const p = await h.openProxiesPage({
    viewport: { width: 1440, height: 850 },
    settings: { 'config/keyboard-shortcuts': JSON.stringify({ 'sidebar:toggle': 'Ctrl+K' }) },
  })
  try {
    await p.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', modifiers: 2 })
    assert.equal(await p.evaluate("!!document.querySelector('[data-testid=global-search]')"), false)
    await p.evaluate("document.querySelector('[data-testid=global-open]').click()")
    const visible = () => p.evaluate("!!document.querySelector('[data-testid=global-search]')")
    assert.notEqual(await waitFor(visible, { timeout: 6000 }), null)
    await p.evaluate(`(()=>{
 const list=JSON.parse(localStorage.getItem('setup/api-list'))
 list.push({...list[0],uuid:'other'})
 const update=(key,newValue)=>{localStorage.setItem(key,newValue);window.dispatchEvent(new StorageEvent('storage',{key,newValue,storageArea:localStorage}))}
 update('setup/api-list',JSON.stringify(list))
 update('setup/active-uuid','other')
})()`)
    assert.notEqual(await waitFor(async () => !(await visible()), { timeout: 6000 }), null)
    console.log('Existing shortcut priority and profile reset')
  } finally {
    await p.close()
  }
} finally {
  await h.close()
}
