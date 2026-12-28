export type ConnectionEgress = 'direct' | 'proxy' | 'unknown'

type EgressNode = {
  type?: string
  'dialer-proxy'?: string
}

// Recognise transport outbounds, not rule actions or group names. Unknown types
// deliberately remain unknown until the controller supplies enough evidence.
const DIRECT_TYPES = new Set(['direct', 'freedom', 'compatible'])
const GROUP_TYPES = new Set(['selector', 'fallback', 'urltest', 'smart', 'loadbalance'])
const PROXY_TYPES = new Set([
  'shadowsocks',
  'shadowsocksr',
  'ss',
  'ssr',
  'socks5',
  'http',
  'https',
  'snell',
  'vmess',
  'vless',
  'trojan',
  'hysteria',
  'hysteria2',
  'tuic',
  'wireguard',
  'ssh',
  'mieru',
  'anytls',
  'masque',
])

// The reported connection chain is leaf first. Never reconstruct a past
// connection by following the current selection of any of its groups.
export const classifyClashEgress = (
  chains: readonly string[] | null | undefined,
  nodes: Record<string, EgressNode>,
): ConnectionEgress => {
  if (!chains?.length) return 'unknown'
  let direct = false
  let unknown = false

  for (const name of chains) {
    const node = Object.hasOwn(nodes, name) ? nodes[name] : undefined
    const type = typeof node?.type === 'string' ? node.type.toLowerCase() : undefined

    if (type && PROXY_TYPES.has(type)) return 'proxy'
    // The dialer can select another proxy. Without that reported hop, a
    // direct egress has not been established.
    if (node?.['dialer-proxy']) unknown = true

    if (type && DIRECT_TYPES.has(type)) {
      direct = true
    } else if (!type || !GROUP_TYPES.has(type)) {
      unknown = true
    }
  }

  return direct && !unknown ? 'direct' : 'unknown'
}

export const mergeConnectionEgress = (
  left: ConnectionEgress,
  right: ConnectionEgress,
): ConnectionEgress => (left === right ? left : 'unknown')
