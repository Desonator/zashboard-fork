import type { Connection, Proxy, ProxyProvider } from '@/types'

const nonServers = new Set([
  'direct',
  'freedom',
  'reject',
  'rejectdrop',
  'reject-drop',
  'block',
  'compatible',
  'pass',
  'passrule',
  'rematch',
  'dns',
  'relay',
  'selector',
  'fallback',
  'urltest',
  'smart',
  'loadbalance',
])

export const isServerNode = (node?: Proxy): node is Proxy =>
  !!node?.name &&
  !node.all &&
  typeof node.type === 'string' &&
  !!node.type &&
  !nonServers.has(node.type.toLowerCase())

export type ServerRow = {
  key: string
  node: Proxy
  provider: string
  groups: string[]
  pinned: string[]
  ambiguous: boolean
  owner: boolean
}

const identity = (provider: string, name: string) => JSON.stringify([provider, name])

export const serverCatalog = (
  proxies: Record<string, Proxy>,
  providers: ProxyProvider[],
  groups: string[],
) => {
  const rows = new Map<string, ServerRow>()
  const byName = new Map<string, ServerRow[]>()
  const add = (node: Proxy, provider: string) => {
    if (!isServerNode(node)) return
    const key = identity(provider, node.name)
    if (rows.has(key)) return
    const row: ServerRow = {
      key,
      node,
      provider,
      groups: [],
      pinned: [],
      ambiguous: false,
      owner: false,
    }
    rows.set(key, row)
    const bucket = byName.get(node.name) ?? []
    bucket.push(row)
    byName.set(node.name, bucket)
  }
  for (const provider of providers) for (const node of provider.proxies) add(node, provider.name)
  for (const node of Object.values(proxies)) if (!byName.has(node?.name)) add(node, '')
  const owners = new Map<string, ServerRow>()
  for (const [name, bucket] of byName) {
    const entry = proxies[name]
    // The merged map may contain a provider object with a synthetic hint.
    // Only a distinct /proxies entry can resolve a duplicate name.
    const hint = bucket.some((row) => row.node === entry) ? undefined : entry?.['provider-name']
    const owner = bucket.length === 1 ? bucket[0] : bucket.find((row) => row.provider === hint)
    if (owner) {
      owners.set(name, owner)
      owner.owner = true
    } else for (const row of bucket) row.ambiguous = true
  }
  for (const group of groups) {
    const proxy = proxies[group]
    for (const name of new Set(proxy?.all ?? [])) {
      const row = owners.get(name)
      if (!row) continue
      row.groups.push(group)
      if (proxy.fixed === name) row.pinned.push(group)
    }
  }
  return [...rows.values()]
}

type Flow = Pick<Connection, 'id' | 'chains' | 'download' | 'upload'>
export const serverOwners = (rows: ServerRow[]) =>
  new Map(rows.filter((r) => r.owner).map((r) => [r.node.name, r.key]))
export const serverUsage = <T extends Flow>(
  owners: ReadonlyMap<string, string>,
  active: readonly T[],
  providerOf?: (flow: T) => string | undefined,
) => {
  const usage = new Map<string, { active: number; bytes: number }>()
  const seen = new Set<string>()
  const bytes = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0)
  for (const flow of active) {
    const name = flow.chains?.[0]
    if (!name || !flow.id || seen.has(flow.id)) continue
    seen.add(flow.id)
    const provider = providerOf?.(flow)
    const key = owners.get(name)
    if (provider && key !== identity(provider, name)) continue
    if (!key) continue
    const stat = usage.get(key) ?? { active: 0, bytes: 0 }
    stat.active++
    stat.bytes += bytes(flow.download) + bytes(flow.upload)
    usage.set(key, stat)
  }
  return usage
}
