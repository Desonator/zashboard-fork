import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, normalize } from 'node:path'
import { deflateRawSync } from 'node:zlib'

const [, , variant, root = 'dist'] = process.argv
assert.ok(['all', 'none'].includes(variant), 'Usage: node test/build-assets.mjs all|none [dist]')
const files = readdirSync(root, { recursive: true }).filter((p) => statSync(join(root, p)).isFile())
const sw = readFileSync(join(root, 'sw.js'), 'utf8')
const geoDatabases = new Set(['GeoLite2-Country.mmdb', 'GeoLite2-ASN.mmdb'])
const sizes = {}
const families = new Set()
let total = 0
let compressed = 0
for (const file of files) {
  const data = readFileSync(join(root, file))
  const ext = extname(file)
  // The full Lodash build embeds the template compiler, unused by the dashboard.
  if (ext === '.js') {
    for (const db of geoDatabases) if (data.includes(db)) geoDatabases.delete(db)
    assert.ok(!data.includes('dbip-city-lite'), file)
    assert.ok(
      !data.includes('lodash.templateSources'),
      `Unexpected Lodash template compiler in ${file}`,
    )
  }
  sizes[ext] = (sizes[ext] ?? 0) + data.length
  total += data.length
  compressed += deflateRawSync(data).length
  if (['.woff', '.woff2', '.ttf'].includes(ext)) {
    assert.ok(sw.includes(file.replaceAll('\\', '/')), `Font not precached: ${file}`)
  }
  if (ext !== '.css') continue
  const css = data.toString()
  for (const [, face] of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
    const family = face.match(/font-family:\s*["']?([^"';}]+)/)?.[1]?.trim()
    if (family) families.add(family)
  }
  for (const [, , url] of css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)) {
    if (/^(data:|https?:|#)/i.test(url)) continue
    const path = normalize(join(dirname(file), url.split(/[?#]/)[0]))
    assert.ok(files.includes(path), `${file}: missing local asset ${url}`)
  }
}
assert.deepEqual([...geoDatabases], [], 'Missing connection GeoIP database URLs')
console.log({ variant, files: files.length, bytes: total, deflateBytes: compressed, sizes })
for (const family of ['NotoEmoji', 'Twemoji']) assert.ok(families.has(family), family)
for (const family of ['Fira Sans', 'MiSans-VF', 'PingFangSC-Regular', 'SarasaUiSC-Regular']) {
  assert.equal(families.has(family), variant === 'all', family)
}
for (const file of files) assert.doesNotMatch(file, /earth|geoip\.worker|background-.*\.jpg/i)
for (const prefix of [
  'connection-geoip-database-',
  'NotoColorEmoji-flagsonly-',
  'TwemojiMozilla-flags-',
]) {
  const path = files.find((p) => p.split(/[\\/]/).at(-1).startsWith(prefix))
  assert.ok(path, `Missing ${prefix}`)
  assert.ok(sw.includes(path.replaceAll('\\', '/')), `Not precached: ${path}`)
}
