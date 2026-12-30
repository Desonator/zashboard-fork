import type { ConnectionAccessor } from '@/assembly/driver/types'
import type { Connection } from '@/types'
import ipaddr from 'ipaddr.js'

type Access = Pick<ConnectionAccessor, 'sourceIP' | 'download' | 'upload' | 'egress'>
const positive = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0)

const clientAddress = (raw: string) => {
  if (typeof raw !== 'string' || (!raw.includes('.') && !raw.includes(':'))) return ''
  try {
    const address = ipaddr.process(raw)
    if (['unspecified', 'loopback', 'multicast', 'broadcast'].includes(address.range())) return ''
    return address.toString()
  } catch {
    return ''
  }
}

const createDevice = (ip: string) => ({
  ip,
  active: 0,
  closed: 0,
  download: 0,
  upload: 0,
  downloadSpeed: 0,
  uploadSpeed: 0,
  routes: { direct: 0, proxy: 0, unknown: 0 },
  connections: [] as { connection: Connection; active: boolean }[],
})

const makeClientLookup = (access: Access) => {
  const seen = new Set<string>()
  const addresses = new Map<string, string>()
  return (connection: Connection) => {
    if (!connection.id || seen.has(connection.id)) return
    seen.add(connection.id)
    const raw = access.sourceIP(connection)
    if (!addresses.has(raw)) addresses.set(raw, clientAddress(raw))
    const ip = addresses.get(raw)
    if (!ip) return
    return ip
  }
}

// Count active clients without building, sorting or retaining device cards.
export const summarizeClients = (active: readonly Connection[], access: Access) => {
  const lookup = makeClientLookup(access)
  const ips = new Set<string>()
  const counts = { proxy: 0, direct: 0, unknown: 0 }
  for (const connection of active) {
    const ip = lookup(connection)
    if (!ip) continue
    ips.add(ip)
    counts[access.egress(connection)]++
  }
  return { devices: ips.size, ...counts }
}

// One snapshot per visible page. Keep references to the existing buffers only.
// Prefer the live sample if an id also occurs in the closed buffer.
export const collectDevices = (
  active: readonly Connection[],
  closed: readonly Connection[],
  access: Access,
  filter?: ReturnType<Access['egress']>,
) => {
  const devices = new Map<string, ReturnType<typeof createDevice>>()
  const lookup = makeClientLookup(access)
  const add = (connection: Connection, live: boolean) => {
    const ip = lookup(connection)
    if (!ip) return
    const kind = access.egress(connection)
    if (filter && kind !== filter) return
    let device = devices.get(ip)
    if (!device) {
      device = createDevice(ip)
      devices.set(ip, device)
    }
    if (live) {
      device.active++
      device.downloadSpeed += positive(connection.downloadSpeed)
      device.uploadSpeed += positive(connection.uploadSpeed)
    } else device.closed++
    device.download += positive(access.download(connection))
    device.upload += positive(access.upload(connection))
    device.routes[kind]++
    device.connections.push({ connection, active: live })
  }
  for (const row of active) add(row, true)
  for (let i = closed.length - 1; i >= 0; i--) add(closed[i], false)
  return [...devices.values()].sort(
    (a, b) =>
      Number(b.active > 0) - Number(a.active > 0) ||
      b.download + b.upload - (a.download + a.upload) ||
      a.ip.localeCompare(b.ip),
  )
}

export type SessionGrouping = 'domains' | 'routes'
type Session = ReturnType<typeof createDevice>['connections'][number]
type SessionAccess = Pick<
  ConnectionAccessor,
  'hostname' | 'destination' | 'chains' | 'download' | 'upload'
>

export const reportedChain = (chain: unknown): string[] =>
  Array.isArray(chain) && chain.every((name) => typeof name === 'string' && name.length > 0)
    ? chain
    : []

export const groupSessions = (items: Session[], mode: SessionGrouping, access: SessionAccess) => {
  const groups = new Map<
    string,
    {
      key: string
      label: string
      active: number
      download: number
      upload: number
      sessions: Session[]
      alternatives: Set<string>
    }
  >()
  for (const item of items) {
    const c = item.connection
    const host = access.hostname(c) || access.destination(c)
    const domain = typeof host === 'string' ? host.trim().replace(/\.$/, '').toLowerCase() : ''
    const chain = reportedChain(access.chains(c))
    // Group by the reported hop array. A node name may itself contain the display separator.
    const route = JSON.stringify(chain)
    const key = mode === 'domains' ? domain : route
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        label: mode === 'domains' ? domain : [...chain].reverse().join(' → '),
        active: 0,
        download: 0,
        upload: 0,
        sessions: [],
        alternatives: new Set(),
      }
      groups.set(key, group)
    }
    group.sessions.push(item)
    if (item.active) group.active++
    group.download += positive(access.download(c))
    group.upload += positive(access.upload(c))
    const other = mode === 'domains' ? (chain.length ? route : '') : domain
    if (other) group.alternatives.add(other)
  }
  return [...groups.values()].sort(
    (a, b) => b.download + b.upload - (a.download + a.upload) || a.key.localeCompare(b.key),
  )
}
