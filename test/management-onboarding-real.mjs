// Optional real-core integration: test only temporary loopback controllers.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connectBrowser, sleep, waitFor } from './lib/cdp.mjs'
import { launchChrome } from './lib/chrome.mjs'
import { DIST_DIR } from './lib/harness.mjs'
import { findFreePort } from './lib/ports.mjs'

const bins = process.argv.slice(2)
assert.ok(bins.length, 'Pass trusted local Mihomo / Prizrak-Core executables')
const debugPort = await findFreePort()
const chrome = await launchChrome({ port: debugPort })
const browser = await connectBrowser(debugPort)
const until = async (check, message, timeout = 15000) =>
  assert.notEqual(await waitFor(check, { timeout }), null, message)
const modeControl =
  "[...document.querySelectorAll('[role=combobox]')].find(e=>e.innerText.trim().toLowerCase()==='rule')"

try {
  for (const binary of bins) {
    const dir = await mkdtemp(join(tmpdir(), 'z-management-'))
    await cp(DIST_DIR, join(dir, 'ui'), { recursive: true })
    const apiPort = await findFreePort()
    const file = join(dir, 'config.yaml')
    const yaml = `external-controller: 127.0.0.1:${apiPort}
external-ui: ui
mode: rule
allow-lan: false
ipv6: false
proxy-groups:
  - name: FixtureSelect
    type: select
    proxies: [DIRECT, REJECT]
rules:
  - MATCH,FixtureSelect
`
    await writeFile(file, yaml)
    const core = spawn(resolve(binary), ['-d', dir, '-f', file], { stdio: 'ignore' })
    const base = 'http://127.0.0.1:' + apiPort
    const get = async (path) => (await fetch(base + path)).json()
    try {
      await until(async () => {
        try {
          return !!(await get('/version')).version
        } catch {
          return false
        }
      }, 'core failed to start')

      for (const mode of ['standalone', 'asclash']) {
        const page = await browser.newPage()
        try {
          await page.call('Network.setBlockedURLs', { urls: ['https://*'] })
          const { identifier: seed } = await page.call('Page.addScriptToEvaluateOnNewDocument', {
            source: "localStorage.clear();localStorage.setItem('config/language','en');",
          })
          await page.goto(base + '/ui/')
          await until(
            () => page.evaluate("!!document.querySelector('[data-management-choice]')"),
            'ordinary launcher must ask, even on a real controller',
          )
          assert.equal(await page.evaluate('!!(' + modeControl + ')'), false)
          assert.equal((await get('/configs')).mode, 'rule')
          const profile = await page.evaluate(
            "JSON.parse(localStorage.getItem('setup/api-list'))[0]",
          )
          assert.equal(profile.managedBy, undefined, 'manager was guessed')

          await page.evaluate(`document.querySelector('[data-management-mode="${mode}"]').click()`)
          const ready = () =>
            page.evaluate("!!document.querySelector('[data-group-name=FixtureSelect]')")
          await until(ready, 'controller proxy group did not render')
          const chosen = await page.evaluate(
            "JSON.parse(localStorage.getItem('setup/api-list'))[0]",
          )
          assert.equal(chosen.managementConfirmed, true)
          assert.equal(chosen.managedBy, mode === 'asclash' ? 'asclash' : undefined)
          assert.equal(await page.evaluate('!!(' + modeControl + ')'), mode === 'standalone')

          await page.call('Page.removeScriptToEvaluateOnNewDocument', { identifier: seed })
          await page.reload()
          await until(ready, 'management selection was not persisted')
          assert.equal(
            await page.evaluate("!!document.querySelector('[data-management-choice]')"),
            false,
          )
          assert.equal(await page.evaluate('!!(' + modeControl + ')'), mode === 'standalone')

          if (mode === 'standalone') {
            // Choosing ordinary mode must retain the existing controls.
            await page.evaluate('(' + modeControl + ').click()')
            const globalOption =
              "[...document.querySelectorAll('[role=option]')].find(e=>e.innerText.trim().toLowerCase()==='global')"
            await until(
              () => page.evaluate('!!(' + globalOption + ')'),
              'Global option not rendered',
            )
            await page.evaluate('(' + globalOption + ').click()')
            await until(
              async () => (await get('/configs')).mode === 'global',
              'ordinary mode change was blocked',
            )
            assert.equal(await readFile(file, 'utf8'), yaml)
            await fetch(base + '/configs', {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: '{"mode":"rule"}',
            })
          }

          // A bare version is a compatible API, not evidence of a particular brand.
          await page.evaluate("location.hash='#/settings'")
          const version = (await get('/version')).version
          if (!/\b(?:honk|mihomo)\b|prizrak/i.test(version)) {
            await until(
              () => page.evaluate("document.body.innerText.includes('Clash API')"),
              'generic identity missing',
            )
          }
          assert.equal(await readFile(file, 'utf8'), yaml)
          console.log(
            binary,
            mode,
            'management selection, reload persistence and neutral branding PASS',
          )
        } finally {
          await page.close()
        }
      }
    } finally {
      if (core.exitCode === null) {
        const exit = new Promise((resolve) => core.once('exit', resolve))
        core.kill()
        await Promise.race([exit, sleep(1500)])
      }
      await rm(dir, { recursive: true, force: true })
    }
  }
} finally {
  browser.close()
  await chrome.close()
}
