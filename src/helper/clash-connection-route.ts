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
