import type { ClashConnectionRawMessage } from '@/types'

const reportedText = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '-' ? value.trim() : ''

export const explainClashConnectionRoute = (
  connection: Pick<ClashConnectionRawMessage, 'metadata' | 'rule' | 'rulePayload' | 'chains'>,
) => {
  const metadata = connection.metadata
  const domain = reportedText(metadata?.host)
  const sniffed = reportedText(metadata?.sniffHost)
  const destinationIP = reportedText(metadata?.destinationIP)
  const port = reportedText(metadata?.destinationPort)
  const host =
    destinationIP.includes(':') && !destinationIP.startsWith('[')
      ? `[${destinationIP}]`
      : destinationIP
  // Clash reports the leaf first. Keep duplicates: nested groups may share labels.
  const path = Array.isArray(connection.chains)
    ? connection.chains.map(reportedText).filter(Boolean).reverse()
    : []

  return {
    domain,
    sniffedDomain: sniffed.toLowerCase() === domain.toLowerCase() ? '' : sniffed,
    destination: destinationIP && port ? `${host}:${port}` : destinationIP,
    remoteDestination: reportedText(metadata?.remoteDestination),
    dnsMode: reportedText(metadata?.dnsMode),
    rule: reportedText(connection.rule),
    rulePayload: reportedText(connection.rulePayload),
    path,
  }
}

export type ConnectionRouteEvidence = ReturnType<typeof explainClashConnectionRoute>

export type ConnectionRouteCriterion =
  | { kind: 'domain'; value: string }
  | { kind: 'rule'; value: string; payload: string }
  | { kind: 'outbound'; value: string }

const canonicalDomain = (value: string) => value.replace(/\.$/, '').toLowerCase()

export const connectionRouteCriterion = (
  evidence: ConnectionRouteEvidence,
  kind: ConnectionRouteCriterion['kind'],
): ConnectionRouteCriterion | null => {
  switch (kind) {
    case 'domain':
      if (!canonicalDomain(evidence.domain)) return null
      return { kind, value: evidence.domain }
    case 'rule':
      if (!evidence.rule) return null
      return { kind, value: evidence.rule, payload: evidence.rulePayload }
    case 'outbound': {
      const value = evidence.path.at(-1)
      return value ? { kind, value } : null
    }
  }
}

export const matchesConnectionRouteCriterion = (
  connection: Pick<ClashConnectionRawMessage, 'metadata' | 'rule' | 'rulePayload' | 'chains'>,
  criterion: ConnectionRouteCriterion,
) => {
  switch (criterion.kind) {
    case 'domain':
      return (
        canonicalDomain(reportedText(connection.metadata?.host)) ===
        canonicalDomain(criterion.value)
      )
    case 'rule':
      return (
        reportedText(connection.rule) === criterion.value &&
        reportedText(connection.rulePayload) === criterion.payload
      )
    case 'outbound':
      return (
        Array.isArray(connection.chains) &&
        connection.chains.find((hop) => reportedText(hop))?.trim() === criterion.value
      )
  }
}

// Never echo free-form fields: custom group, node and rule names can contain credentials.
const SAFE_RULE_TYPES = new Map([
  ['domain', 'DOMAIN'],
  ['domainsuffix', 'DOMAIN-SUFFIX'],
  ['domainkeyword', 'DOMAIN-KEYWORD'],
  ['domainregex', 'DOMAIN-REGEX'],
  ['ipcidr', 'IP-CIDR'],
  ['ipcidr6', 'IP-CIDR6'],
  ['geoip', 'GEOIP'],
  ['geosite', 'GEOSITE'],
  ['ruleset', 'RULE-SET'],
  ['match', 'MATCH'],
  ['and', 'AND'],
  ['or', 'OR'],
  ['not', 'NOT'],
])
const SAFE_OUTBOUND_NAMES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'])
const SAFE_DNS_MODES = new Set(['fake-ip', 'redir-host', 'normal'])

export const createPrivateConnectionRouteReport = (evidence: ConnectionRouteEvidence) => {
  const formatKey = (value: string) => value.toLowerCase().replace(/-/g, '')
  const rule = evidence.rule ? (SAFE_RULE_TYPES.get(formatKey(evidence.rule)) ?? '[custom]') : '—'
  const dns = evidence.dnsMode
    ? SAFE_DNS_MODES.has(evidence.dnsMode.toLowerCase())
      ? evidence.dnsMode.toLowerCase()
      : '[custom]'
    : '—'

  return [
    'Zashboard route report (redacted)',
    `Rule type: ${rule}`,
    `Chain: ${evidence.path.map((hop, index) => (SAFE_OUTBOUND_NAMES.has(hop) ? hop : `[hop ${index + 1}]`)).join(' → ') || '—'}`,
    `DNS mode: ${dns}`,
  ].join('\n')
}
