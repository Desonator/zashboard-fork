<template>
  <div
    class="min-w-0 space-y-3 text-sm"
    data-testid="smart-analytics"
  >
    <div class="flex flex-wrap gap-2">
      <select
        class="select select-sm max-w-full min-w-0 flex-auto"
        v-model="group"
        :aria-label="t('smartStatusBar')"
      >
        <option
          v-for="name in groups"
          :key="name"
          :value="name"
        >
          {{ name }}
        </option>
      </select>
      <input
        v-model="query"
        type="search"
        class="input input-sm min-w-0 flex-1 basis-32"
        :placeholder="t('search')"
        :aria-label="t('search')"
      />
      <select
        v-model="sort"
        class="select select-sm w-auto max-w-full"
        :aria-label="t('sortBy')"
      >
        <option value="weight">{{ t('smartScore') }}</option>
        <option value="usage">{{ t('connections') }}</option>
        <option value="traffic">{{ t('traffic') }}</option>
      </select>
    </div>
    <p class="text-base-content/70 text-xs leading-relaxed">{{ t('smartAnalyticsHint') }}</p>
    <div class="bg-base-200 rounded-lg p-3">
      <div class="flex flex-wrap justify-between gap-2 font-medium">
        <span>{{ t('connections') }} · {{ stats.total }}</span>
        <span v-if="stats.unmatched">{{ t('smartUnmatched') }} · {{ stats.unmatched }}</span>
        <span
          v-if="updated"
          class="text-xs"
          >{{ t('smartWeightsUpdated', { time: new Date(updated).toLocaleTimeString() }) }}</span
        >
      </div>
      <p
        v-if="fixed"
        class="mt-1 break-all"
        data-testid="smart-fixed"
      >
        {{ t('smartPinned') }} · {{ fixed }}
      </p>
      <p
        v-if="notice"
        class="text-warning mt-1"
        data-testid="smart-notice"
      >
        {{ t(notice) }}
      </p>
    </div>
    <details
      class="bg-base-200 rounded-lg p-3 text-xs"
      data-testid="smart-comparison"
      @toggle="compareOpen = ($event.target as HTMLDetailsElement).open"
    >
      <summary class="text-primary cursor-pointer font-medium">{{ t('smartCompare') }}</summary>
      <div
        v-if="compareOpen"
        class="mt-2 space-y-2"
      >
        <select
          v-if="others.length"
          v-model="peer"
          :aria-label="t('smartCompare')"
          class="select select-sm w-full min-w-0"
        >
          <option
            v-for="name in others"
            :key="name"
            :value="name"
          >
            {{ name }}
          </option>
        </select>
        <p
          v-if="peer && getTestUrl(peer) !== getTestUrl(group)"
          class="text-warning"
          data-testid="smart-target-warning"
        >
          {{ t('smartDifferentTarget') }}
        </p>
        <div class="grid gap-2 sm:grid-cols-2">
          <div
            v-for="entry in comparison"
            :key="entry.name"
            data-testid="smart-window"
            class="bg-base-100 min-w-0 space-y-1 rounded-lg p-2 tabular-nums"
          >
            <p class="font-semibold break-all">{{ entry.name }}</p>
            <p>{{ t('smartCoverage') }} · {{ entry.covered }} / {{ entry.members }}</p>
            <p>{{ t('smartRecent') }} · {{ entry.attempts }}</p>
            <p>
              {{ t('smartSuccess') }} · {{ percent(entry.recent.success) }} · P50
              {{ ms(entry.recent.median) }}
            </p>
            <div class="border-base-content/10 mt-2 border-t pt-2">
              <template v-if="entry.paired">
                <p>{{ t('smartPaired') }} · {{ entry.paired }} / {{ entry.members }}</p>
                <p
                  class="mt-1"
                  data-testid="smart-success-trend"
                >
                  {{ t('smartSuccess') }} · {{ percent(entry.before.success) }} →
                  {{ percent(entry.after.success) }}
                </p>
                <p
                  class="mt-1"
                  data-testid="smart-delay-trend"
                >
                  P50 · {{ ms(entry.before.median) }} → {{ ms(entry.after.median) }}
                </p>
              </template>
              <p
                v-else
                class="text-base-content/70"
                data-testid="smart-short"
              >
                {{ t('smartShortHistory') }}
              </p>
            </div>
          </div>
        </div>
        <p class="text-base-content/70 leading-relaxed">{{ t('smartWindowHint') }}</p>
      </div>
    </details>
    <div
      v-if="!rows.length"
      class="p-4 text-center"
    >
      {{ t('noData') }}
    </div>
    <article
      v-for="row in rows"
      :key="row.name"
      class="border-base-content/15 rounded-xl border p-3"
      data-testid="smart-member"
      :data-node="row.name"
    >
      <div class="flex flex-wrap items-start justify-between gap-1">
        <strong class="min-w-0 break-all">{{ row.name }}</strong>
        <span
          class="text-primary font-semibold tabular-nums"
          data-testid="smart-score"
          >{{ t('smartScore') }} · {{ row.weight ?? '—' }}</span
        >
      </div>
      <div
        class="bg-base-content/10 my-2 h-1.5 overflow-hidden rounded-full"
        aria-hidden="true"
      >
        <div
          class="bg-primary h-full"
          :style="{ width: row.share + '%' }"
        ></div>
      </div>
      <div
        class="flex flex-wrap justify-between gap-x-2 text-xs tabular-nums"
        data-testid="smart-usage"
      >
        <span
          >{{ t('connections') }} · {{ row.count }}
          {{ stats.total ? '(' + row.share + '%)' : '' }}</span
        >
        <span>{{ t('activeConnections') }} · {{ row.active }}</span>
        <span>↕ {{ prettyBytesHelper(row.bytes) }}</span>
      </div>
      <div class="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div>
          <span class="text-base-content/65">{{ t('smartEligibility') }}</span>
          <p data-testid="smart-alive">
            {{
              row.health.alive === undefined
                ? t('unknown')
                : t(row.health.alive ? 'smartAvailable' : 'smartOffline')
            }}
          </p>
        </div>
        <div>
          <span class="text-base-content/65">{{ t('smartLast') }}</span>
          <p data-testid="smart-last">
            {{ row.health.last === 0 ? t('smartFailed') : ms(row.health.last) }}
          </p>
        </div>
        <div>
          <span class="text-base-content/65">{{ t('smartSuccess') }}</span>
          <p data-testid="smart-success">
            {{
              row.health.success === undefined
                ? '—'
                : row.health.success + '% (' + row.health.samples.length + ')'
            }}
          </p>
        </div>
        <div>
          <span class="text-base-content/65">P50 / P95</span>
          <p>{{ ms(row.health.median) }} / {{ ms(row.health.p95) }}</p>
        </div>
      </div>
      <details
        class="mt-2 text-xs"
        :open="expanded === row.name"
      >
        <summary
          class="text-primary cursor-pointer"
          @click.prevent="expanded = expanded === row.name ? '' : row.name"
        >
          {{ t('smartTrends') }}
        </summary>
        <div
          v-if="expanded === row.name"
          class="mt-2 grid min-w-0 gap-4 sm:grid-cols-2"
        >
          <div class="min-w-0">
            <p class="mb-2">{{ t('smartScore') }}</p>
            <p v-if="!history.length">{{ t('smartWeightHistoryEmpty') }}</p>
            <div
              v-for="entry in history"
              :key="entry.time"
              class="relative py-0.5"
              data-testid="weight-change"
            >
              <div
                class="bg-primary/15 absolute inset-y-0.5 rounded"
                :style="{ width: (Math.abs(entry.weight) / peakWeight) * 100 + '%' }"
              ></div>
              <div class="relative flex justify-between gap-2 break-all">
                <span>{{ new Date(entry.time).toLocaleString() }}</span
                ><span>{{ entry.rank }} · {{ entry.weight }}</span>
              </div>
            </div>
          </div>
          <div class="min-w-0">
            <p>{{ t('latency') }}</p>
            <p v-if="!row.health.samples.length">{{ t('noData') }}</p>
            <div
              v-else
              class="mt-2 flex h-20 items-end gap-px"
              data-testid="probe-trend"
            >
              <span
                v-for="(sample, i) in row.health.samples"
                :key="i"
                class="max-w-5 flex-1 rounded-t-sm"
                :class="sample.delay ? 'bg-primary' : 'bg-error'"
                :style="{
                  height: sample.delay
                    ? Math.max(3, (sample.delay / peakDelay) * 100) + '%'
                    : '10%',
                }"
                :title="
                  (sample.time || '') + ' · ' + (sample.delay ? ms(sample.delay) : t('smartFailed'))
                "
              ></span>
            </div>
            <p class="text-base-content/70 mt-1">{{ t('smartLegend') }}</p>
          </div>
        </div>
      </details>
    </article>
    <div
      v-if="pages > 1"
      class="flex items-center justify-center gap-3"
    >
      <button
        class="btn btn-sm"
        :aria-label="t('devicePrev')"
        :disabled="page === 1"
        @click="page--"
      >
        ←
      </button>
      {{ page }} / {{ pages }}
      <button
        class="btn btn-sm"
        :aria-label="t('deviceNext')"
        :disabled="page >= pages"
        @click="page++"
      >
        →
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { activeConnections, closedConnections } from '@/assembly/connections'
import {
  proxyMap,
  getTestUrl,
  getSmartWeightHistory,
  smartWeightGroupStatus,
  smartWeightsMap,
  smartWeightUpdatedAt,
} from '@/assembly/proxies'
import { smartGroupTrend, smartProbes, smartUsage } from '@/helper/smart-analytics'
import { prettyBytesHelper } from '@/helper/utils'

const { t } = useI18n()
const ms = (value?: number) => (value === undefined ? '—' : value + ' ms')
const groups = computed(() =>
  Object.keys(proxyMap.value).filter(
    (name) => proxyMap.value[name]?.type?.toLowerCase() === 'smart',
  ),
)
const group = ref('')
const compareOpen = ref(false)
const others = computed(() => groups.value.filter((name) => name !== group.value))
const peer = ref('')
watch(
  others,
  (names) => {
    if (!names.includes(peer.value)) peer.value = names[0] ?? ''
  },
  { immediate: true },
)
const percent = (value?: number) => (value === undefined ? '—' : value + '%')
const comparison = computed(() =>
  [group.value, peer.value].filter(Boolean).map((name) => {
    const all = proxyMap.value[name]?.all
    return {
      name,
      ...smartGroupTrend(Array.isArray(all) ? all : [], proxyMap.value, getTestUrl(name)),
    }
  }),
)
const query = ref('')
const sort = ref('weight')
const expanded = ref('')
const page = ref(1)
const pageSize = 12
watch(
  groups,
  (names) => {
    if (!names.includes(group.value)) group.value = names[0] ?? ''
  },
  { immediate: true },
)
watch(group, () => {
  query.value = ''
})
watch([group, query, sort], () => {
  page.value = 1
  expanded.value = ''
})
const selected = computed(() => proxyMap.value[group.value])
const fixed = computed(() =>
  typeof selected.value?.fixed === 'string' ? selected.value.fixed : '',
)
const members = computed(() => [
  ...new Set((selected.value?.all ?? []).filter((name) => typeof name === 'string' && name)),
])
const updated = computed(() => smartWeightUpdatedAt.value[group.value])
const notice = computed(() => {
  switch (smartWeightGroupStatus.value[group.value]) {
    case 'unsupported':
      return 'smartWeightsUnsupported'
    case 'empty':
      return 'smartWeightsEmpty'
    case 'unavailable':
      return 'smartWeightsUnavailable'
    default:
      return ''
  }
})
const stats = computed(() =>
  smartUsage(group.value, members.value, activeConnections.value, closedConnections.value),
)
// Weight ordering and probe summaries need not be recomputed on every traffic frame.
const ranked = computed(() => {
  const term = query.value.trim().toLowerCase()
  const weights = smartWeightsMap.value[group.value]
  const result = members.value
    .filter((name) => name.toLowerCase().includes(term))
    .map((name) => {
      const weight = weights?.[name]?.Weight
      if (sort.value === 'weight') return { name, weight, score: weight ?? -Infinity }
      const { active, closed, bytes } = stats.value.usage.get(name)!
      return { name, weight, score: sort.value === 'traffic' ? bytes : active + closed }
    })
  return result.sort((a, b) => b.score - a.score)
})
const pages = computed(() => Math.max(1, Math.ceil(ranked.value.length / pageSize)))
watch(pages, (n) => {
  if (page.value > n) page.value = n
})
const visibleMembers = computed(() =>
  ranked.value.slice((page.value - 1) * pageSize, page.value * pageSize).map((row) => ({
    ...row,
    health: smartProbes(proxyMap.value[row.name], getTestUrl(group.value)),
  })),
)
const rows = computed(() =>
  visibleMembers.value.map((row) => {
    const { active, closed, bytes } = stats.value.usage.get(row.name)!
    const count = active + closed
    return {
      ...row,
      active,
      bytes,
      count,
      share: stats.value.total ? Math.round((1000 * count) / stats.value.total) / 10 : 0,
    }
  }),
)
const history = computed(() => getSmartWeightHistory(group.value, expanded.value).reverse())
const peakWeight = computed(() =>
  Math.max(1, ...history.value.map((entry) => Math.abs(entry.weight))),
)
const peakDelay = computed(() =>
  Math.max(
    1,
    ...(rows.value.find((row) => row.name === expanded.value)?.health.samples ?? []).map(
      (item) => item.delay,
    ),
  ),
)
</script>
