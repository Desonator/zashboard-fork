import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const mutations = []
const mock = await createMockServer({
  groups: 2,
  nodes: 2,
  connections: 3,
  beforeRequest(req, _res, path) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) mutations.push([req.method, path])
    return false
  },
})
mock.proxies['Node A'] = {
  ...mock.proxies.DIRECT,
  name: 'Node A',
  type: 'Vless',
  'provider-name': 'Fixture provider',
}
mock.proxies.Auto = {
  ...mock.proxies['Group-000'],
  name: 'Auto',
  type: 'Smart',
  now: 'DIRECT',
  all: ['Node A', 'DIRECT'],
}
const fixtures = [
  {
    metadata: {
      destinationIP: '198.18.25.41',
      sniffHost: 'edge.example',
      dnsMode: 'fake-ip',
      network: 'udp',
    },
    chains: ['Node A', 'Auto', 'Streaming'],
    rule: 'RuleSet',
    rulePayload: 'streaming',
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

const original = mock.activeConnections[0]
mock.activeConnections.push({
  ...original,
  id: 'other-route',
  metadata: { ...original.metadata, host: 'EXAMPLE-0.COM' },
  chains: ['DIRECT', 'Auto'],
  rule: 'Match',
  rulePayload: '',
})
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
          localStorage.setItem('config/language', '${managed ? 'ru-RU' : 'en-US'}');
          localStorage.setItem('config/source-ip-label-list','[{"key":"192.168.1.2","label":"Living room"}]');
          localStorage.setItem('config/auto-theme', 'false');
          localStorage.setItem('config/default-theme', '${theme}');
          localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
          localStorage.setItem('setup/active-uuid', 'route-fixture');`,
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
        assert.match(await read(page, 'route-source'), /Living room\s*192\.168\.1\.2/)
        await page.evaluate(
          "document.querySelector('[data-testid=route-comparison] summary').click()",
        )
        switch (i) {
          case 0:
            assert.equal(await read(page, 'route-network'), 'UDP')
            assert.match(
              await read(page, 'route-exit'),
              managed ? /Прокси\s*Node A/ : /Proxy\s*Node A/,
            )
            assert.equal(await read(page, 'route-provider'), 'Fixture provider')
            await until(
              async () => (await read(page, 'route-comparison'))?.includes('Auto → DIRECT'),
              'alternative connection missing',
            )
            assert.equal(
              await page.evaluate(
                "document.querySelectorAll('[data-testid=route-comparison] li').length",
              ),
              1,
            )
            assert.equal(await read(page, 'route-destination'), '198.18.25.41:443')
            assert.equal(await read(page, 'route-rule'), 'RuleSet')
            assert.equal(await read(page, 'route-rule-payload'), 'streaming')
            assert.equal(await read(page, 'route-dns-mode'), 'fake-ip')
            assert.equal(await read(page, 'route-remote'), undefined)
            const selectHop = (index) =>
              page.evaluate(
                `document.querySelectorAll('[data-testid=route-hop]')[${index}].click()`,
              )
            await selectHop(2)
            assert.equal(
              await page.evaluate(
                "document.querySelectorAll('[data-testid=route-alternative]').length",
              ),
              0,
            )
            assert.ok((await read(page, 'route-neighbors')).includes('Auto'))
            await selectHop(1)
            assert.ok((await read(page, 'route-neighbors')).includes('Streaming'))
            assert.ok((await read(page, 'route-neighbors')).includes('Node A'))
            assert.equal(
              await page.evaluate(
                "document.querySelectorAll('[data-testid=route-alternative]').length",
              ),
              1,
            )
            assert.equal(
              await page.evaluate(
                "document.querySelector('[data-testid=connection-route]').scrollWidth<=document.querySelector('[data-testid=connection-route]').clientWidth+1",
              ),
              true,
            )
            await page.evaluate("document.querySelector('[data-testid=route-alternative]').click()")
            await until(
              async () => (await read(page, 'route-exit'))?.includes('DIRECT'),
              'alternative inspector failed',
            )
            assert.deepEqual(await readHops(page), ['Auto', 'DIRECT'])
            assert.equal(await read(page, 'route-neighbors'), undefined)
            break
          case 1:
            assert.match(
              await read(page, 'route-exit'),
              managed ? /Прямой выход\s*DIRECT/ : /Direct\s*DIRECT/,
            )
            assert.equal(await read(page, 'route-provider'), undefined)
            assert.match(
              await read(page, 'route-comparison'),
              managed ? /Других соединений/ : /No other matching/,
            )
            assert.equal(await read(page, 'route-destination'), '[fd00::9]:443')
            assert.equal(await read(page, 'route-remote'), 'fd00::10')
            assert.equal(await read(page, 'route-rule-payload'), 'fd00::/8')
            assert.equal(await read(page, 'route-dns-mode'), undefined)
            break
          case 2:
            assert.equal(await read(page, 'route-exit'), managed ? 'Неизвестно' : 'Unknown')
            assert.equal(
              await read(page, 'route-chain-unknown'),
              managed ? 'Ядро не сообщило' : 'Not reported by the core',
            )
            assert.equal(
              await read(page, 'route-rule'),
              managed ? 'Ядро не сообщило' : 'Not reported by the core',
            )
            assert.equal(await read(page, 'route-destination'), undefined)
            assert.match(
              await page.evaluate(`document.querySelector('${routeSection}').innerText`),
              managed
                ? /Трафик в обход ядра здесь не виден/
                : /Traffic that bypasses the core is not visible here/,
            )
        }
        assert.equal(
          await page.evaluate(`(() => {
            const box = document.querySelector('${routeSection}')
            return box.scrollWidth <= box.clientWidth + 1
          })()`),
          true,
          'route summary overflows horizontally',
        )
        if (i === fixtures.length - 1) mock.dropStreams()
        else
          await page.evaluate(`document.querySelector('${routeSection}').closest('[role=dialog]')
          .querySelector('button[aria-label=close]').click()`)
        await until(async () => !(await read(page, 'route-domain')), 'details did not close')
      }
      assert.deepEqual(mutations, [])
      console.log(
        `✓ ${width}px, ${managed ? 'ASClash' : 'regular'} profile: proxy, DIRECT, unknown route`,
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
