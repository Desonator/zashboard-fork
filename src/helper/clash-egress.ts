export type ConnectionEgress = 'direct' | 'proxy' | 'unknown'

type EgressNode = {
  type?: string
  'dialer-proxy'?: string
  'provider-name'?: string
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
  if (!Array.isArray(chains) || !chains.length) return 'unknown'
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

// The first raw hop is the only candidate for the terminal node. In particular,
// never fill an incomplete chain from a group's current selection or Smart rank.
export const inspectClashEgress = (
  chains: readonly string[] | null | undefined,
  nodes: Record<string, EgressNode>,
  kind = classifyClashEgress(chains, nodes),
) => {
  if (
    !Array.isArray(chains) ||
    !chains.length ||
    chains.some((hop) => typeof hop !== 'string' || !hop.trim() || hop.trim() === '-')
  ) {
    return { kind: 'unknown' } as const
  }
  const name = chains[0]
  const node = Object.hasOwn(nodes, name) ? nodes[name] : undefined
  const type = typeof node?.type === 'string' ? node.type.toLowerCase() : ''
  if (['reject', 'rejectdrop', 'reject-drop', 'block'].includes(type)) {
    return { kind: 'reject', name } as const
  }
  if (kind === 'direct' && DIRECT_TYPES.has(type)) return { kind, name } as const
  if (kind === 'proxy' && PROXY_TYPES.has(type)) {
    const provider = node?.['provider-name']
    return { kind, name, provider: typeof provider === 'string' ? provider.trim() : '' } as const
  }
  return { kind: 'unknown' } as const
}

// Symbols survive reactive wrappers without changing the serialized API object.
const observation = Symbol('clash-egress')
type ObservedFlow = {
  id: string
  start: string | number
  chains: string[]
  [observation]?: { kind: ConnectionEgress; exit: ReturnType<typeof inspectClashEgress> }
}

const observe = (flow: ObservedFlow, nodes: Record<string, EgressNode>) => {
  const kind = classifyClashEgress(flow.chains, nodes)
  return { kind, exit: inspectClashEgress(flow.chains, nodes, kind) }
}

export const captureClashEgress = (
  flow: ObservedFlow,
  nodes: Record<string, EgressNode>,
  previous?: ObservedFlow,
) => {
  const same =
    previous?.[observation] &&
    previous.id === flow.id &&
    previous.start === flow.start &&
    Array.isArray(flow.chains) &&
    previous.chains?.length === flow.chains.length &&
    flow.chains.every((hop, i) => hop === previous.chains[i])
  flow[observation] = same ? previous[observation] : observe(flow, nodes)
}

export const observedClashEgress = (flow: ObservedFlow, nodes: Record<string, EgressNode>) =>
  flow[observation] ?? observe(flow, nodes)

// The caller supplies deduplicated sessions for one client and domain.
// Compare only captured exits, never reclassify an old chain using today's nodes.
export const exitHistory = <T extends ObservedFlow>(sessions: readonly { connection: T }[]) => {
  const samples = sessions
    .flatMap(({ connection }) => {
      const raw = connection.start
      const time = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : NaN
      if (!Number.isFinite(time) || time <= 0 || time > 8.64e15) return []
      const exit = connection[observation]?.exit ?? { kind: 'unknown' as const }
      const key =
        exit.kind === 'unknown'
          ? ''
          : JSON.stringify([exit.kind, exit.name, exit.kind === 'proxy' ? exit.provider : ''])
      return [{ connection, exit, key, time }]
    })
    .sort((a, b) => b.time - a.time || a.key.localeCompare(b.key))
  const rows: ((typeof samples)[number] & {
    count: number
    oldest: number
    ambiguous: boolean
    changed: boolean
  })[] = []
  for (let i = 0; i < samples.length;) {
    let end = i + 1
    while (end < samples.length && samples[end].time === samples[i].time) end++
    const ambiguous = samples[i].key !== samples[end - 1].key
    for (; i < end; i++) {
      const sample = samples[i]
      const newer = rows.at(-1)
      if (
        newer &&
        newer.key === sample.key &&
        (newer.time === sample.time || (!ambiguous && !newer.ambiguous && sample.key))
      ) {
        newer.count++
        newer.oldest = sample.time
        continue
      }
      if (rows.length === 12) return rows
      if (newer && !newer.ambiguous && !ambiguous && newer.key && sample.key) newer.changed = true
      rows.push({ ...sample, count: 1, oldest: sample.time, ambiguous, changed: false })
    }
  }
  return rows
}
