import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const harness = await startHarness({ groups: 1, nodes: 1, connections: 0 })
try {
  const page = await harness.openProxiesPage()
  const keys = (seed = false) =>
    page.evaluate(`new Promise((resolve,reject)=>{
    const q=indexedDB.open('connection-history')
    q.onerror=()=>reject(q.error)
    q.onsuccess=()=>{
      const db=q.result
      const store=db.transaction('connection-history','readwrite').objectStore('connection-history')
      if(${seed}) for(const key of ['perf-sourceIP','perf-other-sourceIP','perf-process']) store.put({key,value:'[]'})
      const r=store.getAllKeys()
      r.onsuccess=()=>{db.close();resolve(r.result)}
    }
  })`)
  assert.equal((await keys(true)).length, 3)
  await page.evaluate(`localStorage.setItem('cache/connection-history-stats-start-time','1000')
    localStorage.setItem('cache/connection-history-stats-start-time:perf','1000')
    location.hash='#/overview'`)
  await page.reload()
  assert.notEqual(await waitFor(async () => !(await keys()).includes('perf-process')), null)
  assert.deepEqual(await keys(), ['perf-other-sourceIP'])
  assert.equal(
    await page.evaluate("localStorage.getItem('cache/connection-history-stats-start-time')"),
    '1000',
  )
  assert.ok(
    await page.evaluate(
      "Number(localStorage.getItem('cache/connection-history-stats-start-time:perf'))>1000",
    ),
  )
  await page.close()
  console.log('Auto cleanup removes only active profile records and advances its own clock')
} finally {
  await harness.close()
}
