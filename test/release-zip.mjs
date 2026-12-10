import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const archive = resolve(process.argv[2] ?? 'dist-no-fonts.zip')
const unpacked = mkdtempSync(join(tmpdir(), 'zashboard-release-zip-'))
const unzip = (args, options = {}) => execFileSync('unzip', args, options)
const digest = () => createHash('sha256').update(readFileSync(archive)).digest('hex')

try {
  const originalDigest = digest()
  unzip(['-tq', archive], { stdio: 'inherit' })
  const paths = unzip(['-Z1', archive], { encoding: 'utf8' }).trim().split('\n')
  if (paths.some((path) => !path.startsWith('dist/') || path.split('/').includes('..'))) {
    throw new Error('Expected every ZIP entry to be inside dist/')
  }
  unzip(['-q', archive, '-d', unpacked])
  const dist = join(unpacked, 'dist')
  for (const file of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (!statSync(join(dist, file)).isFile()) throw new Error(`Missing release file: dist/${file}`)
  }

  for (const name of [
    'setup.mjs',
    'recovery.mjs',
    'connection-route-model.mjs',
    'connection-route.mjs',
    'asclash-luci.mjs',
    'backend-diagnostics.mjs',
    'connections-feed.mjs',
    'plain-text-browser.mjs',
    'data-freshness.mjs',
    'data-freshness-browser.mjs',
    'measurement-tooltip-browser.mjs',
    'provider-layout-browser.mjs',
  ]) {
    execFileSync(process.execPath, [join(import.meta.dirname, name)], {
      env: { ...process.env, ZASHBOARD_TEST_DIST_DIR: dist },
      stdio: 'inherit',
      timeout: 120000,
    })
  }

  if (digest() !== originalDigest) throw new Error('The tested archive changed during verification')
  console.log(`Verified ${archive} (SHA-256 ${originalDigest})`)
} finally {
  rmSync(unpacked, { recursive: true, force: true })
}
