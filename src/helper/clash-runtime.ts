const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined)
const text = (value: unknown) => (typeof value === 'string' ? value.trim() || undefined : undefined)

// Keep this projection separate from the full API payload. Missing fields are not defaults.
export const readRuntimeConfig = (payload: unknown) => {
  const config = record(payload) ? payload : {}
  const tun = record(config.tun) ? config.tun : {}
  const dns = record(config.dns) ? config.dns : {}
  return {
    mode: text(config.mode),
    ipv6: flag(config.ipv6),
    tun: flag(tun.enable),
    stack: tun.enable === true ? text(tun.stack) : undefined,
    dns: flag(dns.enable),
    dnsMode: dns.enable === false ? undefined : text(dns['enhanced-mode']),
    logLevel: text(config['log-level']),
  }
}

export const hasRuleCounters = (rule: unknown) => {
  if (!record(rule) || !record(rule.extra)) return false
  const { hitCount, missCount } = rule.extra
  return [hitCount, missCount].some((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
}

// Only the optional endpoint handler converts 404/405/501 to undefined.
export const providerSupport = (response: { data: unknown } | undefined) => {
  if (!response) return false
  return record(response.data) && record(response.data.providers) ? true : undefined
}

export const countSmartGroups = (proxies: Record<string, unknown>) => {
  let count = 0
  for (const item of Object.values(proxies)) {
    if (record(item) && text(item.type)?.toLowerCase() === 'smart') count++
  }
  return count
}
