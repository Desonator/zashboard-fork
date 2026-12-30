import assert from 'node:assert/strict'
import en from '../src/i18n/en.ts'
import { waitFor } from './lib/cdp.mjs'
import { startHarness } from './lib/harness.mjs'

const placeholders = (s) => [...new Set(s.match(/\{\w+\}/g) || [])].sort()
for (const locale of ['ru', 'zh', 'zh-tw']) {
  const { default: dict } = await import('../src/i18n/' + locale + '.ts')
  for (const [key, value] of Object.entries(en)) {
    assert.ok(dict[key]?.trim() && !dict[key].includes('\uFFFD'), locale + ' ' + key)
    assert.deepEqual(placeholders(dict[key]), placeholders(value), locale + ' ' + key)
  }
}
// Evaluated inside Chrome after Vue has finished the page transition.
function findOverflow(selectors) {
  const errors = []
  for (const selector of selectors) {
    const elements = [...document.querySelectorAll(selector)].filter((el) => el.offsetWidth)
    if (!elements.length) errors.push(selector + ' absent')
    for (const el of elements) {
      const rect = el.getBoundingClientRect()
      if (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2) {
        const label = (el.innerText || el.placeholder || el.title || el.className).slice(0, 40)
        errors.push(
          [
            selector,
            label,
            Math.round(rect.left),
            Math.round(rect.right),
            el.clientWidth,
            el.scrollWidth,
          ].join(' '),
        )
      }
    }
  }
  return errors
}

function checkServerText() {
  const input = document.querySelector('[data-testid=server-catalog] input')
  const style = getComputedStyle(input)
  const context = document.createElement('canvas').getContext('2d')
  context.font = style.font
  const available =
    input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const label = document.querySelector('[data-testid=server-card] h3 + div')
  const range = document.createRange()
  const node = label.firstChild
  const offset = node.textContent.indexOf('UDP')
  if (offset < 0) return ['UDP missing']
  range.setStart(node, offset)
  range.setEnd(node, offset + 3)
  const errors = []
  const measured = context.measureText(input.placeholder).width
  if (!input.placeholder || measured > available + 1)
    errors.push(`placeholder ${measured}px in ${available}px, ${style.font}`)
  if (!input.title || input.title !== input.getAttribute('aria-label'))
    errors.push('missing search field hints')
  if (range.getClientRects().length !== 1) errors.push('UDP wraps')
  return errors
}

const payload = 'cdn.' + 'longdomain'.repeat(9) + '.example'
const h = await startHarness({
  groups: 3,
  nodes: 5,
  connections: 3,
  beforeRequest(req, res, path) {
    if (path !== '/rules') return false
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    res.end(JSON.stringify({ rules: [{ type: 'DomainSuffix', payload, proxy: 'Group-000' }] }))
    return true
  },
})
const failures = []
try {
  for (const [width, theme] of [
    [320, 'light'],
    [390, 'dark'],
    [768, 'light'],
    [1366, 'light'],
  ]) {
    const p = await h.openProxiesPage({
      viewport: { width, height: 780, mobile: width < 768 },
      settings: {
        'config/language': 'ru-RU',
        'config/auto-theme': 'false',
        'config/default-theme': theme,
      },
    })
    try {
      await p.call('Network.setBlockedURLs', { urls: ['https://*'] })
      const inspect = async (route, ready, selectors) => {
        await p.evaluate("location.hash='/" + route + "'")
        assert.notEqual(await waitFor(() => p.evaluate(ready), { timeout: 8000 }), null, route)
        await p.evaluate('document.fonts.ready.then(()=>true)')
        assert.notEqual(
          await waitFor(
            () =>
              p.evaluate(
                `!document.querySelector('[class*="-enter-active"],[class*="-leave-active"]')`,
              ),
            { timeout: 5000 },
          ),
          null,
          route + ' transition',
        )
        const errors = await p.evaluate(`(${findOverflow})(${JSON.stringify(selectors)})`)
        failures.push(...errors.map((e) => width + ' ' + route + ' ' + e))
      }
      const tab = "document.querySelector('[role=tab][data-value=serverCatalog]')"
      assert.notEqual(await waitFor(() => p.evaluate('!!' + tab)), null)
      await p.evaluate(tab + '.click()')
      assert.notEqual(
        await waitFor(() =>
          p.evaluate("!!document.querySelector('[data-testid=server-card] h3 + div')"),
        ),
        null,
      )
      await p.evaluate('document.fonts.ready.then(()=>true)')
      assert.deepEqual(await p.evaluate(`(${checkServerText})()`), [], width + ' server catalog')
      if (width === 320) {
        await p.evaluate(
          `document.querySelector('[data-testid=server-catalog] input').style.fontFamily='monospace'`,
        )
        assert.deepEqual(await p.evaluate(`(${checkServerText})()`), [], 'wide search font')
      }
      await inspect('overview', "!!document.querySelector('.earth-globe-card button')", [
        '.earth-globe-card',
        '.earth-globe-card button',
        '.base-container:has(progress)',
      ])
      await inspect('rules', "document.body.innerText.includes('longdomain')", ['.collapse-title'])
      await inspect(
        'logs',
        "[...document.querySelectorAll('.overlay-glass [role=combobox]')].some(el=>el.innerText.trim()==='info')",
        ['.overlay-glass button.btn'],
      )
      await inspect(
        'settings?section=generalSettings',
        "document.body.innerText.includes('Шрифты')",
        ['.setting-item-label'],
      )
      if (width <= 768)
        await inspect(
          'settings?section=overviewSettings',
          "!!document.querySelector('.charts-card')",
          ['.charts-card-grid .uppercase'],
        )
      await inspect('setup', "!!document.querySelector('input[name=username]')", [
        'input[name=username]',
        '.setting-item-label',
      ])
      console.log(width, theme, 'overview, rules, logs, appearance, charts, setup')
    } finally {
      await p.close()
    }
  }
} finally {
  await h.close()
}
assert.deepEqual(failures, [])
