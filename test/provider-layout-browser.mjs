import assert from 'node:assert/strict'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const harness = await startHarness({ groups: 2, nodes: 8, providers: 3, connections: 0 })
try {
  const name = 'ДлинноеИмяПроксиПровайдера'.repeat(5)
  const { mock } = harness
  Object.assign(mock.providers['provider-0'], {
    name,
    updatedAt: new Date(Date.now() - 72 * 3600000).toISOString(),
    subscriptionInfo: { Download: 1073741824, Upload: 0, Total: 17179869184, Expire: 1924992000 },
  })
  const page = await harness.openProxiesPage({
    viewport: { width: 320, height: 900, mobile: true },
    settings: { 'config/language': 'ru', 'config/hide-unavailable-proxies': 'false' },
  })
  try {
    await page.evaluate("document.documentElement.style.fontSize = '20px'")
    const opened = await page.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')]
        .find(item => /Провайдер.*прокси|Прокси.*провайдер|Proxy provider/i.test(item.textContent))
      if (!button) return false
      button.click()
      return true
    })()`)
    assert.equal(opened, true, 'proxy provider list did not open')
    const matchingHeader = `[...document.querySelectorAll('[data-testid=proxy-provider-header]')]
      .find(row => row.textContent.includes(${JSON.stringify(name)}))`
    assert.notEqual(await waitFor(() => page.evaluate(`!!(${matchingHeader})`)), null)
    const result = await page.evaluate(`(() => {
      const row = ${matchingHeader}
      const usage = row.parentElement.querySelector('[data-testid=proxy-provider-usage]')
      const freshness = row.parentElement.querySelector('[data-testid=provider-freshness]')
      const label = row.querySelector('[data-testid=proxy-provider-name]')
      const bounds = row.getBoundingClientRect()
      const buttons = [...row.querySelectorAll('button')]
      return {
        label: label.textContent.trim(),
        wrap: getComputedStyle(label).overflowWrap,
        boxesFit: [row, usage, freshness].every(el => el.scrollWidth <= el.clientWidth + 1),
        hasControls: buttons.length > 0,
        controlsFit: buttons.every(button => button.getBoundingClientRect().right <= bounds.right + 1),
      }
    })()`)
    assert.equal(result.label, name)
    assert.equal(result.wrap, 'anywhere')
    assert.ok(result.boxesFit && result.hasControls && result.controlsFit, JSON.stringify(result))
    console.log(
      '✓ 320px with larger text: provider name, refresh controls, usage and freshness fit',
    )
  } finally {
    await page.close()
  }
} finally {
  await harness.close()
}
