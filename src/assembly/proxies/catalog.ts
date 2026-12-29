import { serverCatalog } from '@/helper/server-catalog'
import { computed } from 'vue'
import { getTestUrl, proxyGroupList, proxyMap, proxyProviederList } from './state'

export const catalogRows = computed(() =>
  serverCatalog(proxyMap.value, proxyProviederList.value, proxyGroupList.value),
)

// One failing context per server. An unsuccessful attempt alone does not
// imply that the controller has marked this server unavailable.
export const offlineTargets = computed(() => {
  const targets = new Map<string, string>()
  for (const row of catalogRows.value) {
    const extra = row.node.extra
    if (!extra) continue
    const group = row.groups.find((name) => extra[getTestUrl(name, row.provider)]?.alive === false)
    if (group) targets.set(row.key, group)
    else if (
      (row.provider || !row.groups.length) &&
      extra[getTestUrl(undefined, row.provider)]?.alive === false
    )
      targets.set(row.key, '')
  }
  return targets
})
