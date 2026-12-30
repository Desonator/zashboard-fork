import assert from 'node:assert/strict'
import { sleep, waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const h = await startHarness({ groups: 2, nodes: 3, connections: 1 })
try {
  for (const width of [360, 1440]) {
    const auto = width === 1440
    const p = await h.openProxiesPage({
      viewport: { width, height: 820, mobile: !auto },
      settings: {
        'config/connection-display-style': 'table',
        'config/connection-table-columns': JSON.stringify(['geoip', 'host']),
        'config/language': 'ru-RU',
        'config/auto-ip-check': 'false',
        'config/auto-connection-check': String(auto),
        'config/browser-rounds': auto ? '3' : '1',
        'config/browser-timeout': '1',
        'config/split-overview-page': 'true',
      },
    })
    const until = async (expr) =>
      assert.notEqual(await waitFor(() => p.evaluate(expr), { timeout: 9000 }), null, expr)
    const click = (key) => p.evaluate(`document.querySelector('[data-testid=${key}]').click()`)
    await p.call('Network.setBlockedURLs', { urls: ['https://*'] })
    await p.evaluate(`(()=>{
 window.databases=[]
 window.images=[]; window.ips=[]; window.hang=${!auto}
 const prop=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src')
 Object.defineProperty(HTMLImageElement.prototype,'src',{...prop,set(v){
 if(!v.includes('/favicon.ico?'))return prop.set.call(this,v)
 images.push(v)
 if(!window.hang)setTimeout(()=>this.dispatchEvent(new Event('load')),5)
 }})
 const original=window.fetch
 window.fetch=(url,options)=>{
 if(String(url).endsWith('.mmdb')){
   databases.push(String(url).split('/').pop())
   return Promise.resolve(new Response(null,{status:503}))
 }
 if(!/^https:\\/\\/(myip.ipip.net|api.ip.sb|ipwho.is|api.ipapi.is)/.test(String(url)))return original(url,options)
 ips.push(String(url))
 if(window.validIP)return Promise.resolve(Response.json(url.includes('myip.ipip.net')?{ret:'ok',data:{ip:'203.0.113.70',location:[]}}:{ip:'203.0.113.71',organization:${auto ? "'ISP 203.0.113.71'" : "''"} }))
 return new Promise((_,reject)=>options?.signal?.addEventListener('abort',()=>{window.aborts=(window.aborts||0)+1;reject(new Error('aborted'))}))
 }
 location.hash='/overview'
})()`)
    await until("!!document.querySelector('.network-card')")
    await sleep(500)
    assert.equal(await p.evaluate('ips.length'), 0)
    assert.equal(await p.evaluate('images.length'), auto ? 12 : 0)
    await click('browser-latency')
    await click('browser-ip')
    await until(
      "window.aborts===2 && !document.querySelector('[data-testid=browser-latency]').disabled",
    )
    assert.equal(await p.evaluate('images.length'), auto ? 24 : 4)
    assert.equal(await p.evaluate('ips.length'), 2)
    assert.equal(await p.evaluate("document.querySelectorAll('img[src*=favicon]').length"), 0)
    assert.equal(
      await p.evaluate(
        "performance.getEntriesByType('resource').filter(r=>/\\/(delay|healthcheck)(\\?|$)/.test(r.name)).length",
      ),
      0,
    )
    await p.evaluate('window.validIP=true')
    await click('browser-ip')
    const card = "document.querySelector('.network-card').innerText"
    await until(card + ".split('***.***.***.***').length>=3")
    assert.doesNotMatch(await p.evaluate(card), /203\.0\.113\./)
    const toggle =
      "document.querySelector('[data-testid=browser-ip]').previousElementSibling.click()"
    await p.evaluate(toggle)
    await until(card + ".includes('203.0.113.71')")
    await p.evaluate(toggle)
    assert.doesNotMatch(await p.evaluate(card), /203\.0\.113\./)
    await p.evaluate('window.hang=true')
    await click('browser-latency')
    await p.evaluate("location.hash='/settings?section=overviewSettings'")
    await until("!!document.querySelector('[data-testid=browser-rounds]')")
    await sleep(1200)
    assert.equal(await p.evaluate('images.length'), auto ? 28 : 8)
    await p.evaluate(
      "const el=document.querySelector('[data-testid=browser-rounds]');el.value='5';el.dispatchEvent(new Event('change',{bubbles:true}))",
    )
    await until("localStorage.getItem('config/browser-rounds')==='5'")
    assert.ok(
      await p.evaluate(
        "document.querySelector('[data-testid=browser-rounds]').getBoundingClientRect().right<=innerWidth",
      ),
    )
    await p.evaluate(
      "const timeout=document.querySelector('[data-testid=browser-timeout]');timeout.value='3';timeout.dispatchEvent(new Event('change',{bubbles:true}))",
    )
    await until("localStorage.getItem('config/browser-timeout')==='3'")
    await p.evaluate("location.hash='/settings?section=generalSettings'")
    const hint = "document.querySelector('[data-testid=geoip-cache-hint]')"
    await until(hint + "?.innerText.includes('в кэше этого браузера')")
    assert.ok(
      await p.evaluate(
        '(() => { const el = ' +
          hint +
          '; const r = el.getBoundingClientRect(); return r.height > 0 && r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth })()',
      ),
    )
    assert.deepEqual(await p.evaluate('databases'), [])
    await p.evaluate("location.hash='/connections'")
    await until('databases.length >= 2')
    assert.deepEqual(await p.evaluate('[...new Set(databases)].sort()'), [
      'GeoLite2-ASN.mmdb',
      'GeoLite2-Country.mmdb',
    ])
    await p.close()
    console.log(width, 'bounded browser checks, IP opt-out, timeout, unmount and settings')
  }
} finally {
  await h.close()
}
