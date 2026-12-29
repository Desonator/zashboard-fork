<template>
  <div
    ref="container"
    class="h-full overflow-y-auto"
    :style="{ paddingBottom }"
    data-testid="devices-page"
  >
    <div class="mx-auto max-w-5xl px-3 pb-4 sm:px-5">
      <div
        class="bg-base-100/95 sticky top-0 z-10 flex flex-wrap items-center gap-2 py-3 backdrop-blur"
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
          class="text-lg font-semibold"
        >
          {{ t('devices') }} · {{ devices.length }}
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
          class="input input-sm min-w-0 flex-1 sm:ml-auto sm:max-w-72"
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
      </div>
      <p class="text-base-content/70 mb-3 text-xs leading-relaxed">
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
          class="border-base-content/10 bg-base-200/50 min-w-0 rounded-xl border p-4 text-left"
          :class="!selected && 'hover:border-primary/60 cursor-pointer'"
          @click="!selected && choose(device.ip)"
        >
          <div class="flex items-center gap-2">
            <span
              class="size-2 shrink-0 rounded-full"
              :class="device.active ? 'bg-success' : 'bg-base-content/30'"
            ></span>
            <span class="min-w-0 flex-1 font-semibold break-all">{{
              getManualIPLabel(device.ip) || device.ip
            }}</span>
            <span
              v-if="!selected"
              class="text-primary"
              aria-hidden="true"
              >→</span
            >
          </div>
          <div
            v-if="getManualIPLabel(device.ip)"
            class="text-base-content/70 mt-1 text-xs break-all"
          >
            {{ device.ip }}
          </div>
          <div class="my-3 grid grid-cols-2 gap-2 tabular-nums">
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
        class="divide-base-content/10 mt-3 divide-y"
      >
        <button
          v-for="{ connection, active } in rows"
          :key="connection.id"
          data-testid="device-connection"
          class="hover:bg-base-200 flex w-full flex-col gap-1 rounded-lg px-2 py-3 text-left text-sm break-all"
          @click="handlerInfo(connection)"
        >
          <span class="font-medium">{{
            access.hostname(connection) || access.destination(connection) || t('unknown')
          }}</span>
          <span class="text-base-content/70 text-xs"
            >{{ t(active ? 'activeConnections' : 'closedConnections') }} ·
            {{ access.network(connection) }} · ↓
            {{ prettyBytesHelper(access.download(connection)) }} ↑
            {{ prettyBytesHelper(access.upload(connection)) }}</span
          >
          <span class="text-xs">{{ access.rule(connection) || t('unknown') }}</span>
          <span class="text-primary text-xs">{{ path(connection) || t('unknown') }}</span>
        </button>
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
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  activeConnections,
  closedConnections,
  connectionAccessor,
  isPaused,
} from '@/assembly/connections'
import ConnectionDetails from '@/components/connections/ConnectionDetails.vue'
import SparklineChart from '@/components/charts/SparklineChart.vue'
import type { CartesianChartPoint } from '@/components/charts/chart-types'
import { useConnections } from '@/composables/use-connections'
import { usePaddingForViews } from '@/composables/use-padding-for-views'
import { collectDevices } from '@/helper/device-monitor'
import { getManualIPLabel } from '@/helper/source-ip'
import { prettyBytesHelper } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import type { Connection } from '@/types'

const { t } = useI18n()
const { paddingBottom } = usePaddingForViews()
const { handlerInfo } = useConnections()
const selected = ref('')
const query = ref('')
const page = ref(1)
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
  const chain = access.value.chains(c)
  if (!Array.isArray(chain)) return ''
  return [...chain].reverse().join(' → ')
}
const filtered = computed(() =>
  term.value
    ? devices.value.filter((d) =>
        [d.ip, getManualIPLabel(d.ip)].some((v) => v?.toLowerCase().includes(term.value)),
      )
    : devices.value,
)
const matches = computed(() => {
  const items = current.value?.connections ?? []
  if (!term.value) return items
  return items.filter(({ connection: c }) =>
    [access.value.hostname(c), access.value.destination(c), access.value.rule(c), path(c)].some(
      (v) => v?.toLowerCase().includes(term.value),
    ),
  )
})
const count = computed(() => (selected.value ? matches.value.length : filtered.value.length))
const pages = computed(() => Math.max(1, Math.ceil(count.value / size)))
const cards = computed(() =>
  selected.value
    ? current.value
      ? [current.value]
      : []
    : filtered.value.slice((page.value - 1) * size, page.value * size),
)
const rows = computed(() => matches.value.slice((page.value - 1) * size, page.value * size))
const go = (n: number) => {
  page.value = n
  container.value?.scrollTo(0, 0)
}
const choose = (ip: string) => {
  selected.value = ip
  query.value = ''
  go(1)
}
watch(query, () => go(1))
watch(pages, (n) => {
  if (page.value > n) go(n)
})
watch([activeBackend, live], () => choose(''))
</script>
