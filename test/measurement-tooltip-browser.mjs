import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const groupName = 'Group-000'
const longName = 'SmartNode-' + 'longunbrokensegment'.repeat(12)
const longRank = 'customrankfromkernel'.repeat(10)
const testUrl = 'https://example.test/generate_204'
let useDefaultHistory = false
const mock = await createMockServer({
  groups: 1,
  nodes: 1,
  connections: 0,
  beforeRequest(_req, res, path) {
    if (path === '/version' && useDefaultHistory) {
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
      })
      res.end(JSON.stringify({ version: 'Honk v1.0.0', meta: true }))
      return true
    }
    if (path !== '/group/weights') return false
    res.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
    })
    res.end(
      JSON.stringify({
        weights: { [groupName]: [{ Name: longName, Rank: longRank, Weight: 1123.7 }] },
      }),
    )
    return true
  },
})
const isoAgo = (interval) => new Date(Date.now() - interval).toISOString()
const samples = Array.from({ length: 12 }, (_, i) => ({
  time: isoAgo((15 - i) * 120000),
  delay: i === 6 ? 0 : 12340 + i,
}))
mock.proxies[longName] = {
  ...mock.proxies[mock.nodeNames[0]],
  name: longName,
  alive: true,
  history: samples,
  extra: { [testUrl]: { alive: false, history: samples } },
}
Object.assign(mock.proxies[groupName], {
  type: 'Smart',
  now: longName,
  all: [longName],
  testUrl,
  pingConfig: { interval: 60 },
})
await fetch(mock.url + '/__mock/control', {
  method: 'POST',
  body: JSON.stringify({ stableLatency: true }),
})

const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const until = async (probe, message) => assert.notEqual(await waitFor(probe), null, message)
const getTooltip = (kind) => `document.querySelector('[data-measurement-panel="${kind}"]')`
const panelText = (page, kind) => page.evaluate(`${getTooltip(kind)}?.innerText`)

try {
  for (const [width, theme, locale, ok, separatelyTimed] of [
    [320, 'dark-neutral', 'ru-RU', false, false],
    [1024, 'light', 'en', true, false],
    [320, 'dark-neutral', 'ru-RU', true, true],
  ]) {
    useDefaultHistory = separatelyTimed
    const transferHistory = mock.proxies[longName].extra[testUrl]
    const transferTime = separatelyTimed ? isoAgo(250000) : samples.at(-1).time
    transferHistory.alive = ok
    transferHistory.history = separatelyTimed ? [{ time: transferTime, delay: 86 }] : samples
    const page = await browser.newPage({ width, height: 720, mobile: width === 320 })
    try {
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      const profile = {
        uuid: 'measurement-fixture',
        type: 'clash',
        protocol: 'http',
        host: '127.0.0.1',
        port: String(mock.port),
        password: '',
        label: '',
        secondaryPath: '',
      }
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          localStorage.clear();
          localStorage.setItem('config/language', '${locale}');
          localStorage.setItem('config/auto-theme', 'false');
          localStorage.setItem('config/default-theme', '${theme}');
          localStorage.setItem('config/show-smart-status-bar', 'true');
          localStorage.setItem('config/hide-unavailable-proxies', 'false');
          localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
          localStorage.setItem('setup/active-uuid', 'measurement-fixture');
        `,
      })
      await page.goto(assets.url + '#/proxies')
      const card = '[data-group-name="Group-000"]'
      const header = width === 320 ? card : `${card} .collapse-motion-header`
      await until(
        () => page.evaluate(`!!document.querySelector('${header}')`),
        'Smart group not rendered',
      )
      await page.evaluate(`(() => {
        const app = document.getElementById('app-content')
        app.style.fontFamily = 'Georgia, serif'
        app.style.fontSize = '25px'
        document.querySelector('${header}').click()
      })()`)

      const historyBadge = `${card} .proxies-scrollable-parent [data-testid=latency-freshness]`
      await until(
        () =>
          page.evaluate(
            `(() => { const badge = document.querySelector('${historyBadge}'); return !!badge && badge.tabIndex === 0 && getComputedStyle(badge).visibility === 'visible' })()`,
          ),
        'Node history badge not rendered',
      )
      await page.evaluate(`document.querySelector('${historyBadge}').focus()`)
      await until(
        () => panelText(page, 'latency-history'),
        'Focusing the badge did not open history',
      )

      const measure = (kind) =>
        page.evaluate(`(() => {
        const panel = ${getTooltip(kind)}
        const box = panel.closest('.tippy-box')
        const bounds = box.getBoundingClientRect()
        const textBounds = [...panel.querySelectorAll('span,time')].flatMap(element => {
          const range = document.createRange()
          range.selectNodeContents(element)
          return [...range.getClientRects()].map(rect => [rect.left, rect.right])
        })
        return {
          body: panel.clientWidth,
          scroll: panel.scrollWidth,
          left: bounds.left,
          right: bounds.right,
          viewport: document.documentElement.clientWidth,
          font: getComputedStyle(panel).fontFamily,
          size: parseFloat(getComputedStyle(panel).fontSize),
          horizontal: textBounds.every(([left, right]) => left >= bounds.left - 1 && right <= bounds.right + 1),
          height: panel.clientHeight,
          scrollHeight: panel.scrollHeight,
        }
      })()`)
      const assertFits = async (kind) => {
        const sizing = await measure(kind)
        assert.ok(sizing.scroll <= sizing.body + 1, JSON.stringify(sizing))
        assert.ok(sizing.left >= 0 && sizing.right <= sizing.viewport + 1, JSON.stringify(sizing))
        assert.ok(sizing.horizontal, JSON.stringify(sizing))
        assert.match(sizing.font, /Georgia/)
        assert.ok(sizing.size >= 20, JSON.stringify(sizing))
        return sizing
      }
      const historySizing = await assertFits('latency-history')
      assert.ok(
        historySizing.scrollHeight > historySizing.height,
        'Twelve samples must stay scrollable at this font size',
      )
      const historyText = await panelText(page, 'latency-history')
      const russian = locale === 'ru-RU'
      assert.match(
        historyText,
        russian ? /Текущая доступность неизвестна/ : /not a current reachability check/i,
      )
      assert.doesNotMatch(historyText, /Последняя проверка не прошла|Last check failed/)
      const failedSample = await page.evaluate(`(() => {
        const panel = ${getTooltip('latency-history')}
        const failure = panel.querySelector('[data-measurement-sample] .text-error')
        const sample = failure.closest('[data-measurement-sample]')
        const stamp = sample.querySelector('time')
        const firstTextRect = (element) => {
          const range = document.createRange()
          range.selectNodeContents(element)
          return range.getClientRects()[0].toJSON()
        }
        return {
          text: failure.textContent,
          stamp: stamp.textContent,
          date: firstTextRect(stamp),
          result: firstTextRect(failure),
          hasTransfer: !!sample.querySelector('[data-measurement-transfer]'),
        }
      })()`)
      assert.equal(failedSample.text, russian ? 'Сбой' : 'Failed')
      assert.match(failedSample.stamp, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
      assert.ok(
        Math.abs(failedSample.date.top - failedSample.result.top) <= 1,
        JSON.stringify(failedSample),
      )
      assert.ok(failedSample.result.left > failedSample.date.right, JSON.stringify(failedSample))
      assert.equal(failedSample.hasTransfer, false)
      const transfer = await page.evaluate(`(() => {
        const panel = ${getTooltip('latency-history')}
        const footer = panel.querySelector('[data-measurement-transfer]')
        const rows = [...panel.querySelectorAll('[data-measurement-sample]')]
        const style = getComputedStyle(footer)
        const boxStyle = getComputedStyle(panel.closest('.tippy-box'))
        return {
          count: rows.length,
          separate: footer.parentElement === panel && footer === panel.lastElementChild,
          belowHistory: footer.getBoundingClientRect().top >= rows.at(-1).getBoundingClientRect().bottom - 1,
          text: footer.querySelector('span').innerText,
          dateTime: footer.querySelector('time')?.dateTime ?? null,
          borderWidth: style.borderBlockStartWidth,
          nativeBorder: style.borderBlockStartColor === boxStyle.borderBlockStartColor,
          nestedStatus: !!panel.querySelector('[data-measurement-sample] [data-measurement-transfer]'),
        }
      })()`)
      assert.equal(transfer.count, 12)
      assert.ok(
        transfer.separate && transfer.belowHistory && !transfer.nestedStatus,
        JSON.stringify(transfer),
      )
      assert.equal(transfer.borderWidth, '1px')
      assert.ok(transfer.nativeBorder)
      const status = russian
        ? ok
          ? 'Передача данных: ОК'
          : 'Передача данных: не удалась'
        : 'Data transfer: OK'
      assert.equal(transfer.text.replace(/\s+/g, ' ').trim(), status)
      assert.equal(transfer.dateTime, separatelyTimed ? transferTime : null)
      assert.equal(await page.evaluate(`document.querySelector('${historyBadge}').title`), '')
      assert.ok(
        await page.evaluate(`(() => {
        const badge = document.querySelector('${historyBadge}')
        return badge.textContent.trim().includes('~12351') && badge.scrollWidth <= badge.clientWidth + 1
      })()`),
        'Stale latency did not fit in the pill',
      )

      if (separatelyTimed) {
        console.log(
          '/ui/ 320px: separate transfer time appears when it differs from the latest delay',
        )
        continue
      }

      const weightBadge = `${card} [data-testid=smart-weight-history]`
      await until(
        () => page.evaluate(`!!document.querySelector('${weightBadge}')`),
        'Smart weight badge not rendered',
      )
      await page.evaluate(`document.querySelector('${weightBadge}').focus()`)
      await until(() => panelText(page, 'smart-weight-history'), 'Smart history did not open')
      await assertFits('smart-weight-history')
      assert.match(await panelText(page, 'smart-weight-history'), /1123\.7/)
      assert.ok((await panelText(page, 'smart-weight-history')).includes(longRank))

      const smartBar = '[data-testid=smart-node-details]'
      await until(
        () => page.evaluate(`!!document.querySelector('${smartBar}')`),
        'Smart status bar missing',
      )
      await page.evaluate(
        `document.querySelector('${smartBar}').dispatchEvent(new PointerEvent('pointerenter', {pointerType:'mouse'}))`,
      )
      await until(() => panelText(page, 'smart-node-details'), 'Smart status tooltip did not open')
      await assertFits('smart-node-details')
      assert.ok((await panelText(page, 'smart-node-details')).includes(longName))
      console.log(
        `/ui/ ${width}px, ${theme}: all measured tooltip text stays inside; history remains scrollable`,
      )
    } finally {
      await page.close()
    }
  }
} finally {
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assets.close()])
}
