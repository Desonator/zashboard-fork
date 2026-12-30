<template>
  <section
    class="mx-auto max-w-7xl px-3 pb-4"
    data-testid="server-catalog"
  >
    <div class="flex flex-wrap items-center gap-2 py-2">
      <h2 class="font-semibold tabular-nums">{{ t('serverCatalog') }} · {{ filtered.length }}</h2>
      <input
        v-model="search"
        type="search"
        class="input input-sm order-last min-w-0 flex-1 basis-full sm:order-none sm:basis-80"
        :placeholder="t('search')"
        :title="t('catalogHintSearch')"
        :aria-label="t('catalogHintSearch')"
      />
      <select
        v-model="filter"
        class="select select-sm ml-auto w-auto max-w-full"
        :aria-label="t('serverCatalog')"
        data-testid="server-filter"
      >
        <option
          v-for="value in filters"
          :key="value"
          :value="value"
        >
          {{ value === 'ipv6' ? 'IPv6' : t(value) }}
        </option>
      </select>
    </div>
    <p class="text-base-content/70 mb-3 text-xs">{{ t('catalogHint') }}</p>
    <div class="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
      <article
        v-for="{ row, group, url, health, stats, ipv6, spread } in cards"
        :key="row.key"
        data-testid="server-card"
        :data-provider="row.provider"
        :data-server="row.node.name"
        class="bg-base-200/60 border-base-content/10 min-w-0 rounded-xl border p-4"
      >
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <h3 class="font-semibold break-all">{{ row.node.name }}</h3>
            <div class="text-base-content/70 mt-1 text-xs wrap-anywhere">
              {{
                [row.provider, row.node.type, row.node.udp && 'UDP', ipv6 && 'IPv6']
                  .filter(Boolean)
                  .join(' · ')
              }}
            </div>
          </div>
          <button
            v-if="can('nodeLatencyTest')"
            class="btn btn-sm btn-soft btn-primary"
            :disabled="isLatencyPending(row.node.name, group, row.provider)"
            :aria-label="t('catalogTest') + ' · ' + row.node.name"
            data-testid="server-test"
            @click="proxyLatencyTest(row.node.name, group, row.provider)"
          >
            <BoltIcon class="size-4" />{{
              isLatencyPending(row.node.name, group, row.provider)
                ? t('checking')
                : t('catalogTest')
            }}
          </button>
        </div>
        <div
          v-if="row.ambiguous"
          class="text-warning mt-3 text-xs"
        >
          {{ t('catalogAmbiguous') }}
        </div>
        <div
          v-else
          class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
        >
          <span>{{ t('catalogGroups') }} · {{ row.groups.length }}</span>
          <span>{{ t('activeConnections') }} · {{ usage.get(row.key)?.active ?? 0 }}</span>
          <span>{{ prettyBytesHelper(usage.get(row.key)?.bytes ?? 0) }}</span>
        </div>
        <p
          v-if="row.pinned.length"
          class="text-primary mt-2 text-xs break-all"
        >
          {{ t('smartPinned') }} · {{ row.pinned.join(', ') }}
        </p>
        <select
          v-if="row.groups.length"
          :value="group || ''"
          :aria-label="t('proxyGroup')"
          class="select select-sm mt-3 w-full min-w-0"
          data-testid="server-group"
          @change="choices.set(row.key, ($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="name in row.groups"
            :key="name"
            :value="name"
          >
            {{ name }}
          </option>
          <option
            v-if="row.provider"
            value=""
          >
            {{ t('proxyProvider') }} · {{ row.provider }}
          </option>
        </select>
        <div
          class="text-base-content/70 mt-2 truncate text-xs"
          :title="url"
          data-testid="server-url"
        >
          {{ url }}
        </div>
        <div class="mt-3 flex flex-wrap items-center justify-between gap-1 text-xs">
          <span
            :class="
              health.alive === false
                ? 'text-error'
                : health.alive
                  ? 'text-success'
                  : 'text-base-content/60'
            "
          >
            {{
              t(
                health.alive === undefined
                  ? 'healthUnknown'
                  : health.alive
                    ? 'smartAvailable'
                    : 'smartOffline',
              )
            }}
          </span>
          <span v-if="health.lastAttempt && Number.isFinite(Date.parse(health.lastAttempt.time))">{{
            fromNow(health.lastAttempt.time)
          }}</span>
          <button
            type="button"
            aria-haspopup="dialog"
            :aria-label="t('latency') + ' · ' + t('moreDetails') + ' · ' + row.node.name"
            @click="
              openProbeDetails?.({
                name: row.node.name,
                group,
                provider: row.provider,
                catalog: true,
              })
            "
            class="min-h-6 cursor-pointer text-sm font-bold tabular-nums underline decoration-dotted underline-offset-4"
            data-testid="server-delay"
          >
            {{
              health.state === 'unknown'
                ? t('catalogNone')
                : health.state === 'failed'
                  ? t('smartFailed')
                  : ms(health.latency)
            }}
          </button>
        </div>
        <div
          v-if="stats.samples.length > 1"
          class="mt-3 flex h-7 items-end gap-0.5"
          role="img"
          :aria-label="t('smartLegend')"
        >
          <span
            v-for="(sample, i) in stats.samples"
            :key="i"
            class="max-w-3 flex-1 rounded-sm"
            :class="sample.delay ? 'bg-primary/60' : 'bg-error'"
            :style="{
              height: sample.delay
                ? Math.max(12, Math.min(100, (100 * sample.delay) / (stats.p95 || 1))) + '%'
                : '100%',
            }"
            :title="sample.time + ' · ' + (sample.delay ? ms(sample.delay) : t('smartFailed'))"
          />
        </div>
        <div
          v-if="stats.samples.length"
          class="text-base-content/75 mt-2 flex flex-wrap justify-between gap-1 text-xs tabular-nums"
        >
          <span>{{ t('smartSuccess') }} · {{ stats.success }}% ({{ stats.samples.length }})</span>
          <span v-if="spread !== undefined"
            >P50 / P95 · {{ stats.median }} / {{ ms(stats.p95) }}</span
          >
          <span v-if="spread !== undefined">{{ t('catalogSpread') }} · {{ ms(spread) }}</span>
        </div>
      </article>
    </div>
    <p
      v-if="!filtered.length"
      class="py-8 text-center"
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
      {{ page }} / {{ pages }}
      <button
        class="btn btn-sm"
        :disabled="page === pages"
        :aria-label="t('deviceNext')"
        @click="go(page + 1)"
      >
        →
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { can } from '@/assembly/backend'
import { activeConnections } from '@/assembly/connections'
import {
  proxyMap,
  getTestUrl,
  getIPv6ByName,
  proxyLatencyTest,
  isLatencyPending,
} from '@/assembly/proxies'
import { observedClashEgress } from '@/helper/clash-egress'
import { readProxyHealth } from '@/helper/proxy-health'
import { catalogRows as rows, offlineTargets } from '@/assembly/proxies/catalog'
import { serverUsage, serverOwners, type ServerRow } from '@/helper/server-catalog'
import { smartProbes } from '@/helper/smart-analytics'
import { fromNow, prettyBytesHelper } from '@/helper/utils'
import { BoltIcon } from '@heroicons/vue/24/outline'
import { computed, inject, reactive, ref, watch } from 'vue'
import { openProbeDetailsKey } from '@/store/proxies'
import { useI18n } from 'vue-i18n'

const emit = defineEmits<{ reset: [] }>()
const openProbeDetails = inject(openProbeDetailsKey, null)
const { t } = useI18n()
const ms = (v?: number) => (v === undefined ? '—' : v + ' ms')
const search = ref('')
const filters = [
  'all',
  'smartAvailable',
  'smartOffline',
  'summaryOffline',
  'catalogMixed',
  'catalogNone',
  'activeConnections',
  'smartPinned',
  'ipv6',
] as const
const filter = ref<(typeof filters)[number]>(
  history.state?.summaryOffline === true ? 'summaryOffline' : 'all',
)
const page = ref(1)
const size = 18
const choices = reactive(new Map<string, string>())
watch(rows, (list) => {
  const keys = new Set(list.map((row) => row.key))
  for (const key of choices.keys()) if (!keys.has(key)) choices.delete(key)
})
const owners = computed(() => serverOwners(rows.value))
const usage = computed(() =>
  serverUsage(owners.value, activeConnections.value, (flow) => {
    if (!('metadata' in flow)) return
    const { exit } = observedClashEgress(flow, proxyMap.value)
    return exit.kind === 'proxy' ? exit.provider : undefined
  }),
)
const target = (row: ServerRow) => {
  const choice =
    choices.get(row.key) ??
    (filter.value === 'summaryOffline' ? offlineTargets.value.get(row.key) : undefined)
  const group =
    choice === '' && row.provider
      ? undefined
      : choice && row.groups.includes(choice)
        ? choice
        : row.groups[0]
  const url = getTestUrl(group, row.provider)
  return { group, url, health: readProxyHealth(row.node, url) }
}
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase()
  return rows.value.filter((row) => {
    if (
      term &&
      ![row.node.name, row.provider, row.node.type, ...row.groups].some((text) =>
        text.toLowerCase().includes(term),
      )
    )
      return false
    switch (filter.value) {
      case 'all':
        return true
      case 'summaryOffline':
        return offlineTargets.value.has(row.key)
      case 'smartPinned':
        return row.pinned.length > 0
      case 'activeConnections':
        return usage.value.has(row.key)
      case 'ipv6':
        return !!getIPv6ByName(row.node.name, row.provider)
      case 'catalogMixed': {
        const { success } = smartProbes(row.node, target(row).url)
        return success !== undefined && success > 0 && success < 100
      }
      case 'catalogNone':
        return target(row).health.state === 'unknown'
      default:
        return target(row).health.alive === (filter.value === 'smartAvailable')
    }
  })
})
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / size)))
const cards = computed(() =>
  filtered.value.slice((page.value - 1) * size, page.value * size).map((row) => {
    const spec = target(row)
    const stats = smartProbes(row.node, spec.url)
    const delays = stats.samples.map((s) => s.delay).filter((d) => d > 0)
    return {
      row,
      ...spec,
      stats,
      ipv6: getIPv6ByName(row.node.name, row.provider),
      spread: delays.length > 1 ? Math.max(...delays) - Math.min(...delays) : undefined,
    }
  }),
)
const go = (n: number) => {
  page.value = n
  emit('reset')
}
watch([search, filter], () => go(1))
watch(pages, (n) => {
  if (page.value > n) go(n)
})
</script>
