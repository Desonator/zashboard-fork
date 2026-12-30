<template>
  <div
    ref="container"
    class="h-full overflow-y-auto"
    :style="{ paddingBottom }"
    data-testid="devices-page"
  >
    <div class="mx-auto max-w-5xl px-3 pt-3 pb-4 sm:px-5">
      <div
        class="bg-base-100/95 border-base-content/10 sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-3 rounded-xl border p-3 backdrop-blur sm:p-4"
      >
        <button
          v-if="selected"
          class="btn btn-sm btn-ghost"
          data-testid="devices-back"
          @click="choose('')"
        >
          ← {{ t('devices') }}
        </button>
        <h1
          v-else
          class="mr-auto text-lg font-semibold whitespace-nowrap"
        >
          {{ t('devices') }} · {{ filtered.length }}
        </h1>
        <button
          v-if="live"
          data-testid="clear-live"
          class="btn btn-sm btn-soft"
          @click="router.replace({ query: { ...route.query, live: undefined } })"
        >
          {{ t('activeConnections') }} ·
          {{
            live === 'all'
              ? t('all')
              : live === 'direct'
                ? 'DIRECT'
                : t(live === 'proxy' ? 'routeProxy' : 'unknown')
          }}
          ×
        </button>
        <input
          type="search"
          v-model="query"
          class="input input-sm min-w-0 flex-auto basis-40 sm:ml-auto sm:max-w-72"
          :class="live && 'max-sm:basis-full'"
          :aria-label="placeholder"
          :placeholder="placeholder"
        />
        <button
          v-if="isPaused"
          class="btn btn-sm btn-warning"
          @click="isPaused = false"
        >
          {{ t('devicesResume') }}
        </button>
        <div
          v-if="!selected"
          class="grid min-w-0 flex-auto basis-full grid-cols-2 gap-2 max-[400px]:grid-cols-1 lg:max-w-sm lg:basis-80"
        >
          <select
            class="select select-sm w-full min-w-0"
            v-model="list.filter"
            data-testid="device-filter"
            :aria-label="t('deviceFilter')"
          >
            <option
              v-for="key in deviceFilters"
              :value="key"
              :key="key"
            >
              {{ t(filterLabels[key]) }}
            </option>
          </select>
          <select
            class="select select-sm w-full min-w-0"
            v-model="list.sort"
            data-testid="device-sort"
            :aria-label="t('sortBy')"
          >
            <option
              v-for="key in deviceSorts"
              :value="key"
              :key="key"
            >
              {{ t(sortLabels[key]) }}
            </option>
          </select>
        </div>
      </div>
      <p class="text-base-content/70 mb-3 text-xs leading-relaxed text-pretty">
        {{ t(live ? 'summaryLiveHint' : 'devicesHint') }}
      </p>
      <div
        class="grid gap-3"
        :class="!selected && 'md:grid-cols-2'"
      >
        <component
          :is="selected ? 'section' : 'button'"
          v-for="device in cards"
          :key="device.ip"
          :type="selected ? undefined : 'button'"
          data-testid="device-card"
          :data-ip="device.ip"
          class="border-base-content/10 bg-base-200/50 flex min-w-0 flex-col rounded-xl border p-4 text-left"
          :class="!selected && 'hover:border-primary/60 cursor-pointer'"
          @click="!selected && choose(device.ip)"
        >
          <div class="flex items-center gap-2">
            <span
              class="size-2 shrink-0 rounded-full"
              :class="device.active ? 'bg-success' : 'bg-base-content/30'"
            ></span>
            <span class="min-w-0 flex-1 font-semibold break-all">{{
              deviceName(device.ip) || device.ip
            }}</span>
            <span
              v-if="!selected"
              class="text-primary"
              aria-hidden="true"
              >→</span
            >
          </div>
          <div
            v-if="deviceName(device.ip)"
            class="text-base-content/70 mt-1 text-xs break-all"
          >
            {{ device.ip }}
          </div>
          <div class="mt-auto grid grid-cols-2 gap-2 py-3 tabular-nums">
            <div
              v-for="stat in [
                { key: 'download', speed: device.downloadSpeed, bytes: device.download, icon: '↓' },
                { key: 'upload', speed: device.uploadSpeed, bytes: device.upload, icon: '↑' },
              ]"
              :key="stat.key"
            >
              <div class="text-base-content/70 text-xs">{{ t(stat.key) }}</div>
              <div class="font-semibold">
                {{ stat.icon }} {{ prettyBytesHelper(stat.speed, { maximumFractionDigits: 1 }) }}/s
              </div>
              <div class="text-base-content/70 text-xs">{{ prettyBytesHelper(stat.bytes) }}</div>
              <div
                v-if="selected"
                class="h-14"
                data-testid="device-history"
              >
                <SparklineChart
                  :data="stat.key === 'download' ? down : up"
                  :name="t(stat.key)"
                  :color="stat.key === 'download' ? 'primary' : 'secondary'"
                />
              </div>
            </div>
          </div>
          <div
            class="flex flex-wrap gap-x-3 text-sm"
            data-testid="device-counts"
          >
            <span>{{ t('activeConnections') }} · {{ device.active }}</span>
            <span>{{ t('closedConnections') }} · {{ device.closed }}</span>
          </div>
          <div
            class="bg-base-content/15 mt-2 flex h-1.5 overflow-hidden rounded-full"
            aria-hidden="true"
          >
            <div
              class="bg-primary"
              :style="{ width: (device.routes.proxy / device.connections.length) * 100 + '%' }"
            ></div>
            <div
              class="bg-success"
              :style="{ width: (device.routes.direct / device.connections.length) * 100 + '%' }"
            ></div>
          </div>
          <div
            class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs"
            data-testid="device-routes"
          >
            <span
              ><span class="text-primary">●</span> {{ t('routeProxy') }}
              {{ device.routes.proxy }}</span
            >
            <span><span class="text-success">●</span> DIRECT {{ device.routes.direct }}</span>
            <span>○ {{ t('unknown') }} {{ device.routes.unknown }}</span>
          </div>
        </component>
      </div>
      <div
        v-if="selected"
        ref="details"
        class="device-details mt-3 scroll-mt-32"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="join">
            <button
              v-for="(label, key) in views"
              :key="key"
              :data-view="key"
              :aria-pressed="view === key"
              class="btn join-item btn-sm px-2"
              :class="view === key && 'btn-primary'"
              @click="setView(key)"
            >
              {{ t(label) }}
            </button>
          </div>
          <select
            v-if="!live"
            class="select select-sm w-auto"
            data-testid="session-state"
            :aria-label="t('deviceSessions')"
            v-model="sessionState"
          >
            <option value="all">{{ t('allConnections') }}</option>
            <option value="active">{{ t('activeConnections') }}</option>
            <option value="closed">{{ t('closedConnections') }}</option>
          </select>
        </div>
        <button
          v-if="focus"
          class="btn btn-soft btn-sm mt-2 h-auto max-w-full py-2 text-left break-all whitespace-normal"
          data-testid="clear-device-group"
          @click="clearFocus"
        >
          ← {{ focus.label || t('unknown') }} · {{ count }} ×
        </button>
        <DomainExitHistory
          v-if="
            activeBackend?.type === 'clash' && view === 'domains' && focus?.key && focus.key !== '-'
          "
          :sessions="sessions"
        />
        <div
          v-if="grouped"
          class="divide-base-content/10 border-base-content/10 mt-2 divide-y overflow-hidden rounded-lg border"
        >
          <button
            v-for="group in groupRows"
            :key="group.key"
            class="device-row hover:bg-base-100 focus-visible:outline-primary grid w-full items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-xs tabular-nums focus-visible:-outline-offset-2"
            data-testid="device-group"
            @click="inspect(group.key, group.label)"
          >
            <span
              class="text-primary truncate text-sm font-medium"
              :title="group.label"
              >{{ group.label || t('unknown') }}</span
            >
            <span class="text-base-content/75 flex flex-wrap justify-between gap-x-2">
              <span>{{ t('deviceSessions') }} · {{ group.sessions.length }}</span>
              <span>{{ t('activeConnections') }} · {{ group.active }}</span>
              <span
                >{{ t(view === 'domains' ? 'deviceRoutes' : 'deviceDomains') }} ·
                {{ group.alternatives.size }}</span
              >
            </span>
            <span class="device-traffic">
              <span>↓ {{ prettyBytesHelper(group.download) }}</span>
              <span>↑ {{ prettyBytesHelper(group.upload) }}</span>
            </span>
          </button>
        </div>
        <div
          v-else
          class="divide-base-content/10 border-base-content/10 mt-2 divide-y overflow-hidden rounded-lg border"
        >
          <button
            v-for="{ connection, active } in rows"
            :key="connection.id"
            data-testid="device-connection"
            class="device-row session-row hover:bg-base-100 focus-visible:outline-primary grid w-full items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-xs tabular-nums focus-visible:-outline-offset-2"
            @click="handlerInfo(connection)"
          >
            <span class="grid min-w-0">
              <span
                class="truncate text-sm font-medium"
                :title="access.hostname(connection) || access.destination(connection)"
              >
                {{ access.hostname(connection) || access.destination(connection) || t('unknown') }}
              </span>
              <span class="text-base-content/70 truncate">
                {{ t(active ? 'activeConnections' : 'closedConnections') }} ·
                {{ access.network(connection) }}
              </span>
            </span>
            <span class="grid min-w-0">
              <span
                class="truncate"
                :title="access.rule(connection)"
                >{{ access.rule(connection) || t('unknown') }}</span
              >
              <span
                class="text-primary truncate"
                :title="path(connection)"
                >{{ path(connection) || t('unknown') }}</span
              >
            </span>
            <span class="device-traffic">
              <span>↓ {{ prettyBytesHelper(access.download(connection)) }}</span>
              <span>↑ {{ prettyBytesHelper(access.upload(connection)) }}</span>
            </span>
          </button>
        </div>
      </div>
      <p
        v-if="!count"
        class="py-8 text-center text-sm"
      >
        {{ t('noData') }}
      </p>
      <div
        v-if="pages > 1"
        class="mt-4 flex items-center justify-center gap-3"
      >
        <button
          class="btn btn-sm"
          :disabled="page === 1"
          :aria-label="t('devicePrev')"
          @click="go(page - 1)"
        >
          ←
        </button>
        <span>{{ page }} / {{ pages }}</span>
        <button
          class="btn btn-sm"
          data-testid="device-next"
          :disabled="page === pages"
          :aria-label="t('deviceNext')"
          @click="go(page + 1)"
        >
          →
        </button>
      </div>
    </div>
    <ConnectionDetails />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, reactive, nextTick, onMounted } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  activeConnections,
  closedConnections,
  connectionAccessor,
  isPaused,
} from '@/assembly/connections'
import DomainExitHistory from '@/components/connections/DomainExitHistory.vue'
import ConnectionDetails from '@/components/connections/ConnectionDetails.vue'
import SparklineChart from '@/components/charts/SparklineChart.vue'
import type { CartesianChartPoint } from '@/components/charts/chart-types'
import { useConnections } from '@/composables/use-connections'
import { usePaddingForViews } from '@/composables/use-padding-for-views'
import { collectDevices, groupSessions, reportedChain } from '@/helper/device-monitor'
import { cachedClientName } from '@/helper/reverse-dns'
import {
  newDeviceList,
  saveDeviceList,
  savedDeviceList,
  deviceFilters,
  deviceSorts,
} from '@/store/devices'
import { getManualIPLabel } from '@/helper/source-ip'
import { prettyBytesHelper } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import type { Connection } from '@/types'

const { t } = useI18n()
const { paddingBottom } = usePaddingForViews()
const { handlerInfo } = useConnections()
const selected = ref('')
const detailQuery = ref('')
const detailPage = ref(1)
const container = ref<HTMLElement>()
const size = 20
const access = computed(() => connectionAccessor())
const route = useRoute()
const router = useRouter()
const live = computed(() => {
  const value = route.query.live
  return value === 'all' || value === 'direct' || value === 'proxy' || value === 'unknown'
    ? value
    : undefined
})
const list = reactive(live.value ? newDeviceList() : { ...savedDeviceList })
const query = computed({
  get: () => (selected.value ? detailQuery.value : list.query),
  set: (value: string) => {
    if (selected.value) detailQuery.value = value
    else list.query = value
  },
})
const page = computed({
  get: () => (selected.value ? detailPage.value : list.page),
  set: (value: number) => {
    if (selected.value) detailPage.value = value
    else list.page = value
  },
})
const deviceName = (ip: string) => getManualIPLabel(ip) || cachedClientName(ip)
const filterLabels = {
  all: 'all',
  active: 'activeConnections',
  history: 'deviceHistoryOnly',
  proxy: 'routeProxy',
  direct: 'deviceDirect',
  unknown: 'unknown',
  ipv4: 'deviceIPv4',
  ipv6: 'deviceIPv6',
} as const
const sortLabels = {
  default: 'deviceDefault',
  speed: 'deviceSpeed',
  bytes: 'traffic',
  sessions: 'deviceSessions',
  name: 'name',
  ip: 'sourceIPAddress',
} as const
const devices = computed(() => {
  const kind = live.value
  return collectDevices(
    activeConnections.value,
    kind ? [] : closedConnections.value,
    access.value,
    kind === 'all' ? undefined : kind,
  )
})
const current = computed(() => devices.value.find((d) => d.ip === selected.value))
const down = ref<CartesianChartPoint[]>([])
const up = ref<CartesianChartPoint[]>([])
// Reuse incoming samples only while looking at one IP. No background timers.
watch([selected, activeConnections], ([ip], [previous]) => {
  if (ip !== previous || !current.value) {
    down.value = []
    up.value = []
  }
  if (!current.value || !ip || isPaused.value) return
  const now = Date.now()
  for (const [series, rate] of [
    [down, current.value.downloadSpeed],
    [up, current.value.uploadSpeed],
  ] as const) {
    series.value = series.value.filter(([ts]) => now - ts < 60000).slice(-59)
    series.value.push([now, rate])
  }
})
const placeholder = computed(() => t(selected.value ? 'deviceFindDomain' : 'deviceFindIP'))
const term = computed(() => query.value.trim().toLowerCase())
const path = (c: Connection) => {
  const chain = reportedChain(access.value.chains(c))
  return [...chain].reverse().join(' → ')
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const filtered = computed(() => {
  const text = list.query.trim().toLowerCase()
  const result = devices.value.filter((d) => {
    if (text && ![d.ip, deviceName(d.ip)].some((v) => v?.toLowerCase().includes(text))) return false
    switch (list.filter) {
      case 'active':
        return d.active > 0
      case 'history':
        return !d.active
      case 'ipv4':
        return !d.ip.includes(':')
      case 'ipv6':
        return d.ip.includes(':')
      case 'all':
        return true
      default:
        return d.routes[list.filter] > 0
    }
  })
  if (list.sort === 'default') return result
  return result.sort((a, b) => {
    const ip = () => collator.compare(a.ip, b.ip)
    switch (list.sort) {
      case 'speed':
        return b.downloadSpeed + b.uploadSpeed - (a.downloadSpeed + a.uploadSpeed) || ip()
      case 'bytes':
        return b.download + b.upload - (a.download + a.upload) || ip()
      case 'sessions':
        return b.connections.length - a.connections.length || ip()
      case 'name':
        return collator.compare(deviceName(a.ip) || a.ip, deviceName(b.ip) || b.ip) || ip()
      default:
        return ip()
    }
  })
})
const views = {
  sessions: 'deviceSessions',
  domains: 'deviceDomains',
  routes: 'deviceRoutes',
} as const
const view = ref<keyof typeof views>('sessions')
const sessionState = ref<'all' | 'active' | 'closed'>('all')
const details = ref<HTMLElement>()
const focus = ref<{ key: string; label: string; page: number; offset: number }>()
const grouped = computed(() => view.value !== 'sessions' && !focus.value)
const matches = computed(() => {
  const sessions = current.value?.connections ?? []
  const items =
    sessionState.value === 'all'
      ? sessions
      : sessions.filter((s) => s.active === (sessionState.value === 'active'))
  if (!term.value) return items
  return items.filter(({ connection: c }) =>
    [access.value.hostname(c), access.value.destination(c), access.value.rule(c), path(c)].some(
      (v) => v?.toLowerCase().includes(term.value),
    ),
  )
})
const groups = computed(() =>
  view.value === 'sessions' ? [] : groupSessions(matches.value, view.value, access.value),
)
const sessions = computed(() =>
  focus.value
    ? (groups.value.find((g) => g.key === focus.value?.key)?.sessions ?? [])
    : matches.value,
)
const count = computed(() =>
  !selected.value
    ? filtered.value.length
    : grouped.value
      ? groups.value.length
      : sessions.value.length,
)
const groupRows = computed(() => groups.value.slice((page.value - 1) * size, page.value * size))
const setView = (mode: keyof typeof views) => {
  view.value = mode
  detailPage.value = 1
  focus.value = undefined
}
const inspect = (key: string, label: string) => {
  focus.value = { key, label, page: detailPage.value, offset: container.value?.scrollTop ?? 0 }
  detailPage.value = 1
  void nextTick(() => details.value?.scrollIntoView({ block: 'start' }))
}
const clearFocus = async () => {
  const previous = focus.value
  focus.value = undefined
  detailPage.value = Math.min(previous?.page ?? 1, pages.value)
  await nextTick()
  container.value?.scrollTo(0, previous?.offset ?? 0)
}
const pages = computed(() => Math.max(1, Math.ceil(count.value / size)))
const cards = computed(() =>
  selected.value
    ? current.value
      ? [current.value]
      : []
    : filtered.value.slice((page.value - 1) * size, page.value * size),
)
const rows = computed(() => sessions.value.slice((page.value - 1) * size, page.value * size))
const go = (n: number) => {
  page.value = n
  if (selected.value && details.value)
    void nextTick(() => details.value?.scrollIntoView({ block: 'start' }))
  else container.value?.scrollTo(0, 0)
}
const restore = async () => {
  if (list.page > pages.value) list.page = pages.value
  await nextTick()
  container.value?.scrollTo(0, list.offset)
}
const remember = () => {
  if (!selected.value) list.offset = container.value?.scrollTop ?? 0
}
const choose = (ip: string) => {
  remember()
  sessionState.value = 'all'
  setView('sessions')
  detailQuery.value = ''
  selected.value = ip
  if (ip) go(1)
  else void restore()
}
onMounted(restore)
onBeforeRouteLeave(() => {
  if (live.value) return
  remember()
  saveDeviceList(list)
})
watch([() => list.query, () => list.filter, () => list.sort], () => {
  list.offset = 0
  go(1)
})
watch([detailQuery, sessionState], () => {
  if (selected.value) {
    detailPage.value = 1
    if (container.value && details.value && container.value.scrollTop > details.value.offsetTop)
      void nextTick(() => details.value?.scrollIntoView({ block: 'start' }))
  }
})
watch(pages, (n) => {
  if (page.value > n) go(n)
})
watch([activeBackend, live], () => {
  selected.value = ''
  setView('sessions')
  sessionState.value = 'all'
  detailQuery.value = ''
  Object.assign(list, newDeviceList())
  go(1)
})
</script>

<style scoped>
.device-details {
  container-type: inline-size;
}
.device-row {
  grid-template-columns: minmax(0, 1fr);
}
.device-traffic {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.75rem;
  white-space: nowrap;
}
@container (width < 44rem) {
  .session-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .session-row > span:first-child {
    display: contents;
  }
  .session-row .device-traffic {
    grid-template-columns: auto;
    gap: 0;
    text-align: right;
  }
}
@container (min-width: 44rem) {
  .device-row {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) 12rem;
  }
  .device-traffic {
    text-align: right;
  }
}
</style>
