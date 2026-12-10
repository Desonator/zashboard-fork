import assert from 'node:assert/strict'
import { connectBrowser, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'
import { serveDirectory } from './lib/static-server.mjs'
import { createMockServer } from './mock-server.mjs'

const label = 'Router <Lab> & backup'
const nodeLabel = 'Spare <Checked> & standby'
const errorMessage = 'Limit <review> & {budget}\nTry later'
const assets = await serveDirectory(DIST_DIR, { mountPath: '/ui/' })
const mock = await createMockServer({
  groups: 2,
  nodes: 2,
  connections: 0,
  beforeRequest(req, res, path) {
    const isSelection = req.method === 'PUT' && path === '/proxies/Group-000'
    const isLatencyTest = path.endsWith('/delay') || path.endsWith('/healthcheck')
    if (!isSelection && !isLatencyTest) return false
    res.writeHead(400, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
    })
    res.end(JSON.stringify({ error: { code: 'TEST', message: errorMessage } }))
    return true
  },
})
const group = mock.proxies['Group-000']
const oldName = group.all.find((name) => name !== group.now)
mock.proxies[nodeLabel] = { ...mock.proxies[oldName], name: nodeLabel }
group.all = [...group.all.filter((name) => name !== oldName), nodeLabel]

const port = await findFreePort()
const chrome = await launchChrome({ port })
const browser = await connectBrowser(port)
const page = await browser.newPage({ width: 1440, height: 900 })
const until = async (probe, message) => assert.notEqual(await waitFor(probe), null, message)
const readToast = (needle) =>
  page.evaluate(`(() => {
  const box = [...document.querySelectorAll('.app-toast__content')]
    .find(el => el.textContent.includes(${JSON.stringify(needle)}))
  if (!box) return
  const toast = box.closest('.app-toast')
  return {
    text: box.textContent,
    hasMarkup: box.childElementCount > 0,
    iconCount: toast.querySelectorAll('svg path').length,
    role: toast.getAttribute('role'),
  }
})()`)

try {
  const profile = {
    uuid: 'plain-text-test',
    type: 'clash',
    protocol: 'http',
    host: '127.0.0.1',
    port: String(mock.port),
    password: '',
    label,
    secondaryPath: '',
  }
  await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
  await page.call('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.clear();
      localStorage.setItem('config/language', 'en-US');
      localStorage.setItem('config/is-sidebar-collapsed', 'true');
      localStorage.setItem('setup/api-list', ${JSON.stringify(JSON.stringify([profile]))});
      localStorage.setItem('setup/active-uuid', 'plain-text-test');`,
  })
  await page.goto(assets.url + '#/proxies')
  const header = 'document.querySelector(\'[data-group-name="Group-000"] .collapse-motion-header\')'
  await until(() => page.evaluate(`!!(${header})`), 'test proxy group did not render')
  const backend = 'document.querySelector(\'button[aria-label="Backend"]\')'
  await until(() => page.evaluate(`!!(${backend})`), 'backend trigger not found')
  await page.evaluate(`${backend}.dispatchEvent(new MouseEvent('mouseenter'))`)
  await until(
    () =>
      page.evaluate(`[...document.querySelectorAll('.tippy-content')]
    .some(el => el.textContent === ${JSON.stringify(label)} && !el.childElementCount)`),
    'profile tooltip should render the exact label as text',
  )
  console.log('✓ Tooltip preserves literal angle brackets and ampersands')

  await page.evaluate(`${header}.click()`)
  const node = `[...document.querySelectorAll('[data-group-name="Group-000"] .proxies-scrollable-parent .cursor-pointer')]
    .find(el => el.textContent.trim().startsWith(${JSON.stringify(nodeLabel)}))`
  await until(() => page.evaluate(`!!(${node})`), 'test proxy node did not render')
  await page.evaluate(`(${node}).click()`)
  await until(() => readToast(errorMessage), 'API error should show all literal text')
  const errorToast = await readToast(errorMessage)
  assert.ok(errorToast.text.includes('(TEST)'))
  assert.equal(errorToast.hasMarkup, false)
  assert.equal(errorToast.iconCount, 2)
  assert.equal(errorToast.role, 'alert')

  await page.evaluate(`(${node}).querySelector('.latency-tag').click()`)
  await until(() => readToast(nodeLabel), 'translated toast did not preserve the node label')
  const translatedToast = await readToast(nodeLabel)
  assert.ok(!translatedToast.text.includes('testFailedTip'))
  assert.equal(translatedToast.hasMarkup, false)
  assert.equal(translatedToast.iconCount, 2)
  console.log('✓ Raw and translated notifications show plain text with their native SVG icons')
} finally {
  await page.close()
  browser.close()
  await chrome.close()
  await Promise.all([mock.close(), assets.close()])
}
