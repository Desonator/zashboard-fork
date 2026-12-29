import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { findFreePort } from './lib/ports.mjs'
import { readonlyController } from './lib/readonly-controller.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const { values } = parseArgs({
  options: {
    controller: { type: 'string' },
    baseline: { type: 'string' },
    candidate: { type: 'string' },
    seconds: { type: 'string', default: '10' },
    cycles: { type: 'string', default: '2' },
    drops: { type: 'string', default: '1' },
  },
})
const seconds = Number(values.seconds)
const cycles = Number(values.cycles)
const drops = Number(values.drops)
assert.ok(Number.isInteger(drops) && drops >= 1 && drops <= 10)
assert.ok(Number.isInteger(seconds) && seconds >= 2 && seconds <= 43200)
assert.ok(Number.isInteger(cycles) && cycles >= 1 && cycles <= 1000)
const mock = values.controller
  ? null
  : await createMockServer({ groups: 4, nodes: 6, connections: 25 })
const controller = new URL(values.controller ?? mock.url)
assert.ok(
  controller.protocol === 'http:' &&
    controller.href === controller.origin + '/' &&
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(controller.hostname) &&
    /^\d+\.\d+\.\d+\.\d+$/.test(controller.hostname),
  'Expected a local HTTP controller without credentials or a path',
)

async function run(label, root) {
  const report = (obj) => console.log(JSON.stringify({ label, ...obj }))
  const assets = await serveDirectory(root, { mountPath: '/ui/' })
  const gate = await readonlyController(controller.origin, assets.origin)
  let chrome, browser
  try {
    const port = await findFreePort()
    chrome = await launchChrome({
      port,
      args: [
        '--proxy-server=http://127.0.0.1:0',
        '--disable-background-networking',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    })
    browser = await connectBrowser(port)
    const page = await browser.newPage()
    const profile = {
      uuid: 'bench',
      type: 'clash',
      protocol: 'http',
      host: '127.0.0.1',
      port: String(gate.port),
      password: '',
      secondaryPath: '',
    }
    await page.call('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] })
    await page.call('Page.addScriptToEvaluateOnNewDocument', {
      source: `
      window.bench={samples:0,connections:0,memory:0,logRows:0}
      window.WebSocket=class extends WebSocket{
        constructor(...args){
          super(...args)
          const path=new URL(this.url).pathname
          if(path==='/logs')this.addEventListener('message',()=>window.bench.logRows++)
          if(path==='/connections')this.addEventListener('message',({data})=>{
            try{
              const frame=JSON.parse(data)
              window.bench.samples++
              window.bench.connections=frame.connections?.length??0
              window.bench.memory=Number(frame.memory)||0
            }catch{}
          })
        }
      }
      localStorage.setItem('setup/api-list',${JSON.stringify(JSON.stringify([profile]))})
      localStorage.setItem('setup/active-uuid','bench')
      localStorage.setItem('config/auto-disconnect-idle-udp','false')
      localStorage.setItem('config/language','en-US')
    `,
    })
    await page.call('Performance.enable')
    const metrics = async () =>
      Object.fromEntries(
        (await page.call('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
      )
    const ready = async (probe) =>
      assert.notEqual(
        await waitFor(probe, { timeout: 20000 }),
        null,
        'Dashboard or stream unavailable',
      )
    const selectors = {
      proxies: '[data-group-name]',
      devices: '[data-testid=devices-page]',
      overview: '.charts-card canvas',
      logs: 'input[placeholder$="Regex"]',
      connections: 'input[type=text]',
    }
    const go = async (route) => {
      await page.evaluate(`location.hash='/${route}'`)
      await ready(() =>
        page.evaluate(
          `location.hash.startsWith('#/${route}') && !!document.querySelector('${selectors[route]}')`,
        ),
      )
    }
    const snapshot = async () => ({ ...gate.stats, ...(await page.evaluate('window.bench')) })
    const measure = async (route, action) => {
      await sleep(1200)
      await page.call('HeapProfiler.collectGarbage')
      const start = await metrics()
      const before = await snapshot()
      await action()
      const end = await metrics()
      await page.call('HeapProfiler.collectGarbage')
      const { JSHeapUsedSize, Nodes, JSEventListeners } = await metrics()
      const s = await snapshot()
      report({
        route,
        seconds: +(end.Timestamp - start.Timestamp).toFixed(2),
        taskMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000),
        heapMiB: +(JSHeapUsedSize / 1048576).toFixed(2),
        nodes: Nodes,
        listeners: JSEventListeners,
        requests: s.gets - before.gets,
        streams: gate.active(),
        samples: s.samples - before.samples,
        lastConnections: s.connections,
        lastCoreMiB: +(s.memory / 1048576).toFixed(2),
        logs: s.logRows - before.logRows,
        streamBytes: s.bytes - before.bytes,
      })
    }
    await page.goto(assets.url + '#/proxies')
    await ready(() => page.evaluate('window.bench?.samples>=2'))
    const dwell = () => sleep(seconds * 1000)
    for (const route of ['proxies', 'devices', 'overview', 'connections', 'logs']) {
      await go(route)
      if (route === 'overview')
        await ready(() => page.evaluate("!!document.querySelector('.earth-globe-card canvas')"))
      await measure(route, dwell)
      if (
        route === 'proxies' &&
        (await page.evaluate("!!document.querySelector('[data-testid=smart-analytics-open]')"))
      ) {
        await page.evaluate("document.querySelector('[data-testid=smart-analytics-open]').click()")
        await ready(() =>
          page.evaluate("!!document.querySelector('[data-testid=smart-analytics]')"),
        )
        await measure('smart', dwell)
      }
    }
    await go('proxies')
    const foreground = await browser.newPage()
    await foreground.call('Page.bringToFront')
    await ready(() => page.evaluate('document.hidden'))
    await measure('hidden', dwell)
    await page.call('Page.bringToFront')
    await foreground.close()
    await ready(() => page.evaluate('!document.hidden'))
    await measure('navigation', async () => {
      for (let i = 0; i < cycles; i++) {
        for (const route of ['devices', 'logs', 'connections', 'proxies']) {
          await go(route)
          await sleep(250)
        }
      }
    })
    for (let attempt = 1; attempt <= drops; attempt++) {
      const { samples } = await snapshot()
      const start = Date.now()
      gate.drop()
      await ready(async () => (await snapshot()).samples >= samples + 2)
      await ready(() => page.evaluate("!!document.querySelector('[data-group-name]')"))
      const ms = Date.now() - start
      await sleep(5000)
      report({
        route: 'recovery',
        attempt,
        ms,
        ...(await snapshot()),
        streams: gate.active(),
        paths: gate.paths(),
      })
      if (label === 'candidate')
        assert.deepEqual(gate.paths(), ['/connections', '/logs', '/memory', '/traffic'])
    }
    await page.close()
  } catch (error) {
    report({ route: 'failure', ...gate.stats, streams: gate.active() })
    throw error
  } finally {
    browser?.close()
    await gate.close()
    await assets.close()
    await chrome?.close()
  }
}
try {
  if (values.baseline) await run('baseline', values.baseline)
  await run('candidate', values.candidate ?? 'dist')
} finally {
  await mock?.close()
}
