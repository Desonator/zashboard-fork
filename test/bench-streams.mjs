import assert from 'node:assert/strict'
import { sleep, waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

// Stress the upper end of log retention with distinct first words, then leave
// the page and compare retained heap at the same point of each navigation cycle.
const cycles = Number(process.argv[2] ?? 3)
assert.ok(Number.isSafeInteger(cycles) && cycles > 0)
const retention = 5000
const harness = await startHarness({ groups: 100, nodes: 60, connections: 1000 })
try {
  const page = await harness.openProxiesPage({
    settings: { 'config/log-retention-limit': String(retention) },
  })
  await page.call('Performance.enable')
  const metrics = async () =>
    Object.fromEntries(
      (await page.call('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
    )
  const sample = async (cycle, route) => {
    await sleep(1500)
    await page.call('HeapProfiler.collectGarbage')
    const start = await metrics()
    for (let i = 0; i < 16; i++) {
      send(25)
      await sleep(250)
    }
    const end = await metrics()
    await page.call('HeapProfiler.collectGarbage')
    const { JSHeapUsedSize, Nodes, JSEventListeners } = await metrics()
    console.log(
      JSON.stringify({
        cycle,
        route,
        seconds: +(end.Timestamp - start.Timestamp).toFixed(2),
        taskMs: Math.round(1000 * (end.TaskDuration - start.TaskDuration)),
        scriptMs: Math.round(1000 * (end.ScriptDuration - start.ScriptDuration)),
        heapMiB: +(JSHeapUsedSize / 1048576).toFixed(2),
        nodes: Nodes,
        listeners: JSEventListeners,
      }),
    )
  }
  let seq = 0
  function send(n) {
    for (let i = 0; i < n; i++) {
      harness.mock.sendStreamFrame(
        '/logs',
        JSON.stringify({ type: 'info', payload: 'key-' + ++seq + ' sample' }),
      )
    }
  }
  assert.notEqual(await page.waitForCards(), null)
  for (let i = 0; i < 50; i++) {
    send(retention / 50)
    await sleep(40)
  }
  for (let cycle = 1; cycle <= cycles; cycle++) {
    await page.evaluate("location.hash='/logs'")
    assert.notEqual(
      await waitFor(() => page.evaluate(`document.body.innerText.includes('key-${seq} sample')`)),
      null,
      'log stream missing',
    )
    await sample(cycle, 'logs')
    await page.evaluate("location.hash='/proxies'")
    assert.notEqual(await page.waitForCards(), null)
    await sample(cycle, 'proxies')
  }
  await page.close()
} finally {
  await harness.close()
}
