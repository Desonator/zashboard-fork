import type { Connection, Rule } from '@/types'

export const categories = [
  'serverCatalog',
  'proxyGroup',
  'rules',
  'devices',
  'connections',
] as const
export type Category = (typeof categories)[number]
export type SearchItem = {
  kind: Category
  title: string
  detail: string
  links?: string[]
  session?: Connection
}

export const searchSnapshot = (
  items: SearchItem[],
  text: string,
  filter: Category | 'all',
  page: number,
  rules: readonly Rule[] = [],
  disabledLabel = '',
) => {
  const query = text.trim().toLowerCase()
  const limit = filter === 'all' ? 4 : 20
  const counts = new Map<Category, number>()
  const rows: SearchItem[] = []
  const end = (page + 1) * limit
  const buckets = new Map<
    Category,
    { exact: SearchItem[]; title: SearchItem[]; other: SearchItem[] }
  >()
  function match(kind: Category, title: string, detail: string, item?: SearchItem, rule?: Rule) {
    const primary = title.toLowerCase()
    if (!primary.includes(query) && !detail.toLowerCase().includes(query)) return
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    if (filter !== 'all' && filter !== kind) return
    let bucket = buckets.get(kind)
    if (!bucket) {
      bucket = { exact: [], title: [], other: [] }
      buckets.set(kind, bucket)
    }
    const list =
      primary === query ? bucket.exact : primary.includes(query) ? bucket.title : bucket.other
    if (list.length >= end) return
    if (item) list.push(item)
    else if (rule) list.push({ kind, title, detail, links: [rule.proxy || rule.type] })
  }
  if (query) {
    for (const item of items) match(item.kind, item.title, item.detail, item)
    // Keep the core's rule array. Materialize only candidates for the requested page.
    for (const rule of rules) {
      const detail = rule.type + ' · ' + rule.proxy + (rule.disabled ? ' · ' + disabledLabel : '')
      match('rules', String(rule.payload || rule.type), detail, undefined, rule)
    }
  }
  for (const kind of categories) {
    const bucket = buckets.get(kind)
    if (bucket)
      rows.push(...bucket.exact.concat(bucket.title, bucket.other).slice(page * limit, end))
  }
  if (filter === 'all') {
    const priority = (row: SearchItem) => {
      const name = row.title.toLowerCase()
      return name === query ? 0 : name.includes(query) ? 1 : 2
    }
    rows.sort((a, b) => priority(a) - priority(b))
  }
  return {
    rows,
    counts,
    pages: filter === 'all' ? 1 : Math.ceil((counts.get(filter) ?? 0) / limit),
  }
}
