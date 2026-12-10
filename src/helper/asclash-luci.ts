const LUCI_ROOT = '/cgi-bin/luci'
const ASCLASH_MENU = '/admin/services/asclash'

export const normalizeLuciBase = (input: string) => {
  try {
    const url = new URL(input.trim())
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null
    const pathname = url.pathname.replace(/\/+$/, '') || LUCI_ROOT
    if (!pathname.endsWith(LUCI_ROOT)) return null
    return url.origin + pathname
  } catch {
    return null
  }
}

export const luciLinks = (input: string) => {
  const base = normalizeLuciBase(input)
  return base
    ? { status: base + ASCLASH_MENU + '/status', diagnostics: base + ASCLASH_MENU + '/diagnostics' }
    : null
}
