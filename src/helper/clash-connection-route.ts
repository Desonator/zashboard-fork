import type { ClashConnectionRawMessage, Connection } from '@/types'

const reportedText = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '-' ? value.trim() : ''

export const explainClashConnectionRoute = (
  connection: Pick<ClashConnectionRawMessage, 'metadata' | 'rule' | 'rulePayload' | 'chains'>,
) => {
  const metadata = connection.metadata
  const domain = reportedText(metadata?.host)
  const sniffed = reportedText(metadata?.sniffHost)
  const destinationIP = reportedText(metadata?.destinationIP)
  const rawPort: unknown = metadata?.destinationPort
  const port =
    typeof rawPort === 'number' && Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
      ? String(rawPort)
      : reportedText(rawPort)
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

const domainKey = (metadata: ClashConnectionRawMessage['metadata']) =>
  (reportedText(metadata?.host) || reportedText(metadata?.sniffHost))
    .toLowerCase()
    .replace(/\.$/, '')

// Scan only on demand. Keep the five most recent matching starts across both
// buffers without sorting the entire connections list or storing another history.
export const recentClashRoutes = (
  selected: ClashConnectionRawMessage,
  active: readonly Connection[],
  closed: readonly Connection[],
  hop?: string,
) => {
  const domain = domainKey(selected.metadata)
  const source = reportedText(selected.metadata?.sourceIP)
  const recent: {
    id: string
    start: number
    connection: Connection & ClashConnectionRawMessage
  }[] = []
  if (!domain || !source) return []
  for (const buffer of [active, closed]) {
    for (const item of buffer) {
      if (
        !('metadata' in item) ||
        !item.id ||
        item.id === selected.id ||
        reportedText(item.metadata?.sourceIP) !== source ||
        domainKey(item.metadata) !== domain ||
        (hop !== undefined &&
          (!Array.isArray(item.chains) || !item.chains.some((name) => reportedText(name) === hop)))
      )
        continue
      const start = typeof item.start === 'number' ? item.start : Date.parse(item.start)
      if (!Number.isFinite(start) || recent.some((entry) => entry.id === item.id)) continue
      const index = recent.findIndex((entry) => entry.start < start)
      if (index < 0 && recent.length === 5) continue
      recent.splice(index < 0 ? recent.length : index, 0, { id: item.id, start, connection: item })
      if (recent.length > 5) recent.pop()
    }
  }
  return recent.map(({ id, start, connection }) => ({
    id,
    start,
    connection,
    network: reportedText(connection.metadata.network).toUpperCase(),
    route: explainClashConnectionRoute(connection),
  }))
}
