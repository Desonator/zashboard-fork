<template>
  <DialogWrapper
    v-model="searchOpen"
    :title="t('globalSearch')"
    box-class="max-w-2xl"
  >
    <div
      data-testid="global-search"
      @keydown.down.prevent="move(1)"
      @keydown.up.prevent="move(-1)"
    >
      <div
        ref="controls"
        class="bg-base-100 sticky top-0 z-10 space-y-2 pb-2"
      >
        <div class="flex gap-2">
          <input
            ref="input"
            type="search"
            v-model="text"
            class="input min-w-0 flex-1"
            :placeholder="t('search')"
            :aria-label="t('globalSearch')"
            @keydown.enter.prevent="activate(results.rows[cursor])"
          />
          <button
            class="btn btn-square btn-ghost"
            data-testid="global-refresh"
            :aria-label="t('refresh')"
            @click="refresh"
          >
            <ArrowPathIcon class="size-5" />
          </button>
        </div>
        <p class="text-base-content/70 text-xs">{{ t('globalHint') }}</p>
        <div
          v-if="results.counts.size"
          class="flex flex-wrap gap-1"
        >
          <button
            v-for="kind in tabs"
            :key="kind"
            class="btn btn-sm"
            :class="filter === kind ? 'btn-primary' : 'btn-ghost'"
            :data-category="kind"
            :aria-pressed="filter === kind"
            @click="filter = kind"
          >
            {{ t(kind) }} {{ kind === 'all' ? '' : results.counts.get(kind) }}
          </button>
        </div>
      </div>
      <div
        v-if="text.trim() && !results.rows.length"
        class="p-4 text-center"
      >
        {{ t('noData') }}
      </div>
      <div
        v-for="(row, i) in results.rows"
        :key="i"
        class="border-base-content/10 border-b"
      >
        <button
          class="hover:bg-base-200 flex w-full min-w-0 flex-col items-stretch rounded-lg p-2 text-left break-all"
          ref="resultButtons"
          :data-result="row.kind"
          :class="cursor === i && 'bg-primary/10'"
          @focus="cursor = i"
          @click="activate(row)"
        >
          <span class="text-primary text-xs">{{ t(row.kind) }}</span>
          <span class="font-semibold">{{ row.title }}</span>
          <span
            class="text-base-content/70 text-xs"
            :class="selected !== row && 'line-clamp-2'"
            >{{ row.detail }}</span
          >
        </button>
        <div
          v-if="selected === row"
          class="flex flex-wrap gap-1 p-2"
        >
          <button
            v-for="link in row.links"
            data-testid="global-link"
            :key="link"
            class="btn btn-soft btn-sm h-auto max-w-full py-2 break-all whitespace-normal"
            @click="follow(link)"
          >
            ⌕ {{ link }}
          </button>
        </div>
      </div>
      <div
        v-if="results.pages > 1"
        class="mt-3 flex items-center justify-center gap-2"
      >
        <button
          class="btn btn-sm"
          :disabled="!page"
          @click="page--"
        >
          {{ t('devicePrev') }}</button
        >{{ page + 1 }} / {{ results.pages }}
        <button
          class="btn btn-sm"
          :disabled="page + 1 >= results.pages"
          @click="page++"
        >
          {{ t('deviceNext') }}
        </button>
      </div>
    </div>
  </DialogWrapper>
</template>
<script setup lang="ts">
import { nextTick, ref, shallowRef, computed, watch, onUnmounted, toRaw } from 'vue'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ROUTE_NAME } from '@/constant'
import { activeConnections, closedConnections, connectionAccessor } from '@/assembly/connections'
import { proxyMap, proxyGroupList } from '@/assembly/proxies'
import { catalogRows } from '@/assembly/proxies/catalog'
import { rules } from '@/assembly/rules'
import { useConnections } from '@/composables/use-connections'
import { collectDevices, reportedChain } from '@/helper/device-monitor'
import { cachedClientName } from '@/helper/reverse-dns'
import { getManualIPLabel } from '@/helper/source-ip'
import { categories, searchSnapshot, type Category, type SearchItem } from '@/helper/global-search'
import { searchOpen } from '@/store/global-search'
import { activeBackend } from '@/store/setup'
import DialogWrapper from './DialogWrapper.vue'

const { t } = useI18n()
const router = useRouter()
const { handlerInfo } = useConnections()
const controls = ref<HTMLElement>()
const resultButtons = ref<HTMLButtonElement[]>([])
const input = ref<HTMLInputElement>()
const text = ref('')
const filter = ref<Category | 'all'>('all')
const page = ref(0)
const cursor = ref(0)
const selected = shallowRef<SearchItem>()
const snapshot = shallowRef<SearchItem[]>([])
const ruleSnapshot = shallowRef<typeof rules.value>([])
const results = computed(() =>
  searchSnapshot(
    snapshot.value,
    text.value,
    filter.value,
    page.value,
    ruleSnapshot.value,
    t('globalDisabled'),
  ),
)
const tabs = computed(() => [
  'all' as const,
  ...categories.filter((kind) => results.value.counts.has(kind)),
])
const label = (ip: string) => ip && (getManualIPLabel(ip) || cachedClientName(ip))
const join = (...parts: unknown[]) => parts.filter((v) => typeof v === 'string' && v).join(' · ')
function refresh() {
  page.value = 0
  filter.value = 'all'
  snapshot.value = capture()
  input.value?.focus()
}
function capture() {
  const items: SearchItem[] = []
  for (const { node, provider, groups } of catalogRows.value) {
    items.push({
      kind: 'serverCatalog',
      title: node.name,
      detail: join(node.type, provider, groups.join(', ')),
      links: [...new Set([node.name, ...groups.slice(0, 12)])],
    })
  }
  for (const name of proxyGroupList.value) {
    const group = proxyMap.value[name]
    if (!group) continue
    const members = reportedChain(group.all)
    items.push({
      kind: 'proxyGroup',
      title: name,
      detail: join(group.type, members.join(', ')),
      links: [...new Set([name, ...members.slice(0, 12)])],
    })
  }
  ruleSnapshot.value = toRaw(rules.value)
  const access = connectionAccessor()
  const active = activeConnections.value
  const closed = closedConnections.value
  for (const device of collectDevices(active, closed, access)) {
    items.push({
      kind: 'devices',
      title: device.ip,
      detail: join(
        label(device.ip),
        t('activeConnections') + ' ' + device.active,
        t('closedConnections') + ' ' + device.closed,
      ),
      links: [device.ip],
    })
  }
  const seen = new Set<string>()
  for (const rows of [active, [...closed].reverse()]) {
    for (const c of rows) {
      if (!c.id || seen.has(c.id)) continue
      seen.add(c.id)
      const ip = access.sourceIP(c)
      items.push({
        kind: 'connections',
        title: access.hostname(c) || access.destination(c) || c.id,
        detail: join(
          t(rows === active ? 'activeConnections' : 'closedConnections'),
          ip,
          label(ip),
          access.destination(c),
          access.rule(c),
          reportedChain(access.chains(c)).slice().reverse().join(' → '),
        ),
        session: c,
      })
    }
  }
  return items
}
watch(
  searchOpen,
  (open) => {
    text.value = ''
    filter.value = 'all'
    selected.value = undefined
    if (!open) ruleSnapshot.value = []
    snapshot.value = open ? capture() : []
    if (open) requestAnimationFrame(() => input.value?.focus())
  },
  { flush: 'post' },
)
onUnmounted(() => {
  searchOpen.value = false
})
watch(text, () => {
  filter.value = 'all'
})
watch([text, filter], () => {
  page.value = 0
})
watch(results, () => {
  controls.value?.parentElement?.parentElement?.scrollTo(0, 0)
  cursor.value = 0
  selected.value = undefined
})
function follow(link: string) {
  text.value = link
  filter.value = 'all'
  page.value = 0
  selected.value = undefined
  input.value?.focus()
}
async function activate(row?: SearchItem) {
  if (!row) return
  if (!row.session) {
    selected.value = selected.value === row ? undefined : row
    return
  }
  const backend = activeBackend.value
  searchOpen.value = false
  if (
    router.currentRoute.value.name !== ROUTE_NAME.devices &&
    router.currentRoute.value.name !== ROUTE_NAME.connections
  ) {
    if (await router.push({ name: ROUTE_NAME.connections })) return
  }
  if (backend === activeBackend.value) await handlerInfo(row.session)
}
function move(delta: number) {
  const n = results.value.rows.length
  if (!n) return
  cursor.value = (cursor.value + n + delta) % n
  input.value?.focus({ preventScroll: true })
  nextTick(() => resultButtons.value[cursor.value]?.scrollIntoView({ block: 'center' }))
}
</script>
