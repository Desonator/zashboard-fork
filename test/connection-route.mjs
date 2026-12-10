import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const longRulePayload = 'streaming+[test]-' + 'longrule'.repeat(16)
const providerTimestamp = new Date(Date.now() - 3 * 60_000).toISOString()
const ruleProvider = {
  name: longRulePayload,
  ruleCount: 37,
  behavior: 'classical',
  vehicleType: 'HTTP',
  updatedAt: providerTimestamp,
}
const decoy = { ...ruleProvider, name: longRulePayload.toUpperCase(), ruleCount: 987 }
const mock = await createMockServer({
  groups: 2,
  nodes: 2,
  connections: 3,
  beforeRequest(req, res, path) {
    if (path !== '/providers/rules') return false
    const alternate = req.headers.authorization === 'Bearer alternate-fixture'
    res.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
    })
    res.end(
      JSON.stringify({
        providers: {
          [decoy.name]: decoy,
          ...(alternate ? {} : { [ruleProvider.name]: ruleProvider }),
        },
      }),
    )
    return true
  },
})
const fixtures = [
  {
    metadata: { destinationIP: '198.18.25.41', sniffHost: 'edge.example', dnsMode: 'fake-ip' },
    chains: ['Node A', 'Auto', 'Streaming'],
    rule: 'RuleSet',
    rulePayload: longRulePayload,
  },
  {
    metadata: { destinationIP: 'fd00::9', remoteDestination: 'fd00::10' },
    chains: ['DIRECT'],
    rule: 'IPCIDR',
    rulePayload: 'fd00::/8',
  },
  {
    metadata: { destinationIP: '', sniffHost: 'example-2.com', dnsMode: 'fake-ip' },
    chains: [],
    rule: '',
    rulePayload: '',
  },
]

for (const [i, fixture] of fixtures.entries()) {
  const connection = mock.activeConnections[i]
  Object.assign(connection, {
    ...fixture,
    metadata: { ...connection.metadata, ...fixture.metadata },
  })
}

const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)

const until = async (probe, message) => assert.notEqual(await waitFor(probe), null, message)
const routeSection = '[data-testid=connection-route]'
const read = (page, id) =>
  page.evaluate(`document.querySelector('${routeSection} [data-testid=${id}]')?.textContent.trim()`)
const readHops = (page) =>
  page.evaluate(`[...document.querySelectorAll('${routeSection} [data-testid=route-chain] li')]
    .map(row => row.lastElementChild.textContent.trim())`)

try {
  for (const [width, managed, theme] of [
    [1440, false, 'light'],
    [360, true, 'dark-neutral'],
  ]) {
    const page = await browser.newPage({ width, height: 900, mobile: width === 360 })
    try {
      await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
      const profile = {
        uuid: 'route-fixture',
        type: 'clash',
        protocol: 'http',
        host: '127.0.0.1',
        port: String(mock.port),
        password: '',
        label: '',
        secondaryPath: '',
        ...(managed ? { managedBy: 'asclash' } : {}),
      }
      await page.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.clear();
          localStorage.setItem('config/connection-display-style', '${managed ? 'card' : 'table'}');
          localStorage.setItem('config/rule-display-style', '${managed ? 'card' : 'table'}');
          localStorage.setItem('config/language', 'en');
          localStorage.setItem('config/auto-theme', 'false');
          localStorage.setItem('config/default-theme', '${theme}');
          localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile, { ...profile, uuid: 'other-fixture', label: 'Test alternate profile', password: 'alternate-fixture' }]))});
          localStorage.setItem('setup/active-uuid', 'route-fixture');
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async text => {
              if (${managed}) throw new Error('test clipboard unavailable');
              window.__routeReport = text;
            } },
          });`,
      })
      await page.goto(assets.url + '#/connections')
      for (let i = 0; i < fixtures.length; i++) {
        const name = `example-${i}.com`
        const selector = managed ? '[data-testid=connection-card]' : 'tbody tr'
        const row = `[...document.querySelectorAll('${selector}')].find(row => row.textContent.includes('${name}'))`
        await until(() => page.evaluate(`!!(${row})`), `connection row not visible: ${name}`)
        await page.evaluate(`(${row}).click()`)
        await until(() => read(page, 'route-domain'), 'route summary did not open')
        assert.equal(await read(page, 'route-domain'), name)
        assert.equal(await page.evaluate('document.documentElement.dataset.theme'), theme)
        const style = await page.evaluate(`(() => {
          const route = document.querySelector('${routeSection}')
          const basic = route.nextElementSibling
          const signature = (section) => [
            ...['backgroundColor','borderColor','borderRadius','padding'].map(key =>
              getComputedStyle(section)[key]),
            getComputedStyle(section.querySelector('h3')).color,
            getComputedStyle(section.querySelector('h3')).fontWeight,
            getComputedStyle(section.querySelector('dl')).gridTemplateColumns,
            getComputedStyle(section.querySelector('dt')).color,
          ]
          return [signature(route), signature(basic)]
        })()`)
        assert.deepEqual(style[0], style[1], 'route must inherit the neighboring section styling')
        assert.deepEqual(await readHops(page), [...fixtures[i].chains].reverse())
        switch (i) {
          case 0:
            assert.equal(await read(page, 'route-destination'), '198.18.25.41:443')
            assert.equal(await read(page, 'route-rule'), 'RuleSet')
            assert.equal(await read(page, 'route-rule-payload'), longRulePayload)
            assert.equal(await read(page, 'route-dns-mode'), 'fake-ip')
            assert.equal(await read(page, 'route-remote'), undefined)
            break
          case 1:
            assert.equal(await read(page, 'route-destination'), '[fd00::9]:443')
            assert.equal(await read(page, 'route-remote'), 'fd00::10')
            assert.equal(await read(page, 'route-rule-payload'), 'fd00::/8')
            assert.equal(await read(page, 'route-dns-mode'), undefined)
            break
          case 2:
            assert.equal(await read(page, 'route-chain-unknown'), 'Not reported by the core')
            assert.equal(await read(page, 'route-rule'), 'Not reported by the core')
            assert.equal(await read(page, 'route-destination'), undefined)
            assert.match(
              await page.evaluate(`document.querySelector('${routeSection}').innerText`),
              /Traffic that bypasses the core is not visible here/,
            )
        }
        if (i !== 0) {
          const providerLink = await page.evaluate(
            `!!document.querySelector('${routeSection} button[data-testid=route-rule-payload]')`,
          )
          assert.equal(providerLink, false)
        }
        assert.equal(
          await page.evaluate(`(() => {
            const box = document.querySelector('${routeSection}')
            return box.scrollWidth <= box.clientWidth + 1
          })()`),
          true,
          'route summary overflows horizontally',
        )
        await page.evaluate(`document.querySelector('${routeSection}').closest('[role=dialog]')
          .querySelector('button[aria-label=close]').click()`)
        await until(async () => !(await read(page, 'route-domain')), 'details did not close')
      }
      console.log(
        `✓ ${width}px, ${managed ? 'ASClash' : 'regular'} profile: proxy, DIRECT, unknown route`,
      )
      const selector = managed ? '[data-testid=connection-card]' : 'tbody tr'
      const row = (index) =>
        `[...document.querySelectorAll('${selector}')].find(n => n.textContent.includes('example-${index}.com'))`
      const open = async (index) => {
        await until(() => page.evaluate(`!!(${row(index)})`), 'fixture row missing')
        await page.evaluate(`(${row(index)}).click()`)
        await until(() => read(page, 'route-domain'), 'could not open route details')
      }
      const click = (id) => page.evaluate(`document.querySelector('[data-testid=${id}]').click()`)
      await open(0)
      await until(
        () =>
          page.evaluate(
            `!!document.querySelector('${routeSection} button[data-testid=route-rule-payload]')`,
          ),
        'matched provider must be clickable',
      )
      await click('route-rule-payload')
      await until(
        () =>
          page.evaluate(
            `!!document.querySelector('[data-testid=focused-rule-provider] .base-container')`,
          ),
        'specific provider card did not open',
      )
      const detail = await page.evaluate(`(() => {
        const panel = document.querySelector('[data-testid=focused-rule-provider]')
        const card = panel.querySelector('.base-container')
        return {
          text: card.innerText,
          date: card.querySelector('time')?.dateTime,
          readOnly: !card.querySelector('button'),
          fits: card.scrollWidth <= card.clientWidth + 1,
          hash: location.hash,
          cards: panel.querySelectorAll('.base-container').length,
          oldModal: !!document.querySelector('${routeSection}'),
        }
      })()`)
      assert.ok(detail.text.includes(longRulePayload))
      assert.match(detail.text, /37 Rules/)
      assert.doesNotMatch(detail.text, /987 Rules/)
      assert.match(detail.text, /classical/)
      assert.equal(detail.date, providerTimestamp)
      assert.equal(detail.hash, '#/rules')
      assert.equal(detail.cards, 1)
      assert.ok(detail.readOnly && detail.fits && !detail.oldModal, JSON.stringify(detail))
      await click('show-all-rule-providers')
      await until(
        () =>
          page.evaluate(
            `!document.querySelector('[data-testid=focused-rule-provider]') && document.body.innerText.includes('987')`,
          ),
        'provider list not restored',
      )
      await page.evaluate('history.back()')
      await until(
        () => page.evaluate(`location.hash === '#/connections'`),
        'back did not return to connections',
      )
      await open(0)
      await click('route-copy-report')
      const copied = await page.evaluate(`window.__routeReport ??
        document.querySelector('${routeSection} textarea')?.value`)
      assert.match(copied, /Rule type: RULE-SET/)
      assert.match(copied, /Chain: \[hop 1\] → \[hop 2\] → \[hop 3\]/)
      assert.doesNotMatch(copied, /example|streaming|Node A|198\.18/)
      await click('route-filter-by-rule')
      await until(
        () => page.evaluate(`!(${row(1)}) && !!(${row(0)})`),
        'rule filter did not take effect',
      )
      const activeFilter = await page.evaluate(`(() => {
        const panel = document.querySelector('[data-testid=connection-route-active-filter]')
        const value = panel.querySelector('[data-testid=connection-route-filter-value]')
        const payload = panel.querySelector('[data-testid=connection-route-filter-payload]')
        const clear = panel.querySelector('[data-testid=connection-route-clear-filter]')
        return {
          status: panel.querySelector('[role=status]').innerText,
          value: value.innerText,
          payload: payload.innerText,
          wrap: getComputedStyle(payload).overflowWrap,
          buttonHeight: clear.getBoundingClientRect().height,
          fits: panel.scrollWidth <= panel.clientWidth + 1,
        }
      })()`)
      assert.match(activeFilter.status, /Route filter active[\s\S]*Rule/)
      assert.equal(activeFilter.value, 'RuleSet')
      assert.equal(activeFilter.payload, longRulePayload)
      assert.equal(activeFilter.wrap, 'anywhere')
      assert.ok(activeFilter.buttonHeight >= 28)
      assert.equal(activeFilter.fits, true)
      await click('connection-route-clear-filter')
      await open(1)
      await click('route-filter-by-outbound')
      await until(
        () => page.evaluate(`!(${row(0)}) && !!(${row(1)})`),
        'outbound filter did not take effect',
      )
      await click('connection-route-clear-filter')
      await open(2)
      await click('route-filter-by-domain')
      await until(
        () => page.evaluate(`!(${row(0)}) && !!(${row(2)})`),
        'domain filter did not take effect',
      )
      await page.evaluate(
        `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }))`,
      )
      await until(
        () =>
          page.evaluate(`localStorage.getItem('setup/active-uuid') === 'other-fixture'
        && !document.querySelector('[data-testid=connection-route-active-filter]')
        && !!(${row(0)})`),
        'filter was not cleared after switching profiles',
      )
      await open(0)
      assert.equal(
        await page.evaluate(
          `document.querySelector('${routeSection} [data-testid=route-rule-payload]')?.tagName`,
        ),
        'SPAN',
        'a similarly named provider or a different profile must not become a link',
      )
      console.log(
        `✓ ${width}px: exact route filters, redacted report and exact provider navigation, isolated by profile`,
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
