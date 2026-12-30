import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const archive = resolve(process.argv[2] ?? 'dist-no-fonts.zip')
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
if (
  !changelog
    .split(/\r?\n/)
    .find((line) => line.startsWith('## '))
    ?.match(/^## \[([^\]]+)\]\([^)]*\.\.\.v([^)]+)\)/)
    ?.slice(1)
    .every((version) => version === manifest.version)
) {
  throw new Error('Latest changelog entry must match the release version')
}
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
if (
  process.env.GITHUB_REF_TYPE === 'tag' &&
  process.env.GITHUB_REF_NAME !== `v${manifest.version}`
) {
  throw new Error('Release tag differs from package.json version')
}
if (lock.version !== manifest.version || lock.packages[''].version !== manifest.version) {
  throw new Error('Release version differs between package.json and package-lock.json')
}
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
    'verify.mjs',
    'rules-ui.mjs',
    'dashboard-ui.mjs',
    'dashboard-update.mjs',
    'global-search.mjs',
    'responsive-layout.mjs',
    'offline-ui.mjs',
    'image-pixels.mjs',
    'connection-route-model.mjs',
    'connection-route.mjs',
    'devices-ui.mjs',
    'device-navigation.mjs',
    'exit-history.mjs',
    'mobile-navigation.mjs',
    'network-summary.mjs',
    'browser-checks.mjs',
    'panel-diagnostics.mjs',
    'closed-retention.mjs',
    'history-isolation.mjs',
    'compat-diagnostics-ui.mjs',
    'compat-health-regressions.mjs',
    'latency-routes.mjs',
    'probe-menu.mjs',
    'server-catalog.mjs',
    'server-catalog-ui.mjs',
    'compat-smart-refresh.mjs',
    'smart-analytics-ui.mjs',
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
