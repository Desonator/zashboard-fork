<template>
  <section
    class="space-y-3 text-sm"
    data-testid="probe-details"
  >
    <header class="break-all">
      <h3 class="font-semibold">{{ target.name }}</h3>
      <p class="text-base-content/70">
        {{ [target.provider, target.group].filter(Boolean).join(' · ') }}
      </p>
      <p v-if="health.sourceNode">{{ t('probeSourceNode', { node: health.sourceNode }) }}</p>
      <p
        v-if="health.url"
        class="text-base-content/60 text-xs"
      >
        {{ health.url }}
      </p>
    </header>
    <div class="bg-base-200 space-y-1 rounded-xl p-3">
      <div class="flex flex-wrap justify-between gap-1">
        <span>{{ t(ping ? 'healthPingConfigAvailability' : 'healthAvailability') }}</span>
        <strong
          :class="health.alive === undefined ? '' : health.alive ? 'text-success' : 'text-error'"
        >
          {{
            t(
              health.alive === undefined
                ? 'healthUnknown'
                : health.alive
                  ? 'healthEligible'
                  : 'healthIneligible',
            )
          }}
        </strong>
      </div>
      <p>
        {{
          t(
            health.state === 'unknown'
              ? 'healthNoSample'
              : health.state === 'passed'
                ? 'healthLastPassed'
                : 'healthLastFailed',
          )
        }}
      </p>
      <p v-if="summary.ageSeconds !== undefined && health.lastAttempt">
        {{ t('probeAge', { age: fromNow(health.lastAttempt.time) }) }}
      </p>
      <p
        v-if="
          health.state !== 'passed' &&
          health.lastSuccess?.time &&
          dayjs(health.lastSuccess.time).isValid()
        "
      >
        {{
          t('healthLastSuccessful', {
            time: dayjs(health.lastSuccess.time).format('YYYY-MM-DD HH:mm:ss'),
            delay: health.lastSuccess.delay,
          })
        }}
      </p>
      <p v-if="ping?.interval && Number.isFinite(ping.interval) && ping.interval > 0">
        {{ t('probeInterval', { seconds: ping.interval }) }}
      </p>
      <p v-if="summary.percent !== undefined">
        {{
          t('probeSuccessShare', {
            passed: summary.passed,
            total: summary.rows.length,
            percent: summary.percent,
          })
        }}
      </p>
    </div>
    <ul class="divide-base-content/10 divide-y tabular-nums">
      <li
        v-for="(row, i) in latest"
        :key="i"
        class="flex flex-wrap items-center justify-between gap-2 py-2"
      >
        <time class="text-base-content/70 text-xs">{{
          row.time && dayjs(row.time).isValid()
            ? dayjs(row.time).format('YYYY-MM-DD HH:mm:ss')
            : '—'
        }}</time>
        <span :class="row.delay ? getColorForLatency(row.delay) : 'text-error'">{{
          row.delay ? row.delay + ' ms' : t('smartFailed')
        }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import dayjs from 'dayjs'
import { getProxyHealth, getProxyHealthForUrl, getTestUrl, proxyMap } from '@/assembly/proxies'
import { getColorForLatency } from '@/helper'
import { summarizeProbeHistory } from '@/helper/proxy-health'
import { fromNow } from '@/helper/utils'
import type { ProbeTarget } from '@/store/proxies'

const { t } = useI18n()
const props = defineProps<{ target: ProbeTarget }>()
const ping = computed(() =>
  !health.value.sourceNode && props.target.group
    ? proxyMap.value[props.target.group]?.pingConfig
    : undefined,
)
const health = computed(() => {
  const { name, provider, group, catalog } = props.target
  return catalog
    ? getProxyHealthForUrl(name, getTestUrl(group, provider), provider)
    : getProxyHealth(name, group, provider)
})
const summary = computed(() => summarizeProbeHistory(health.value))
const latest = computed(() => [...summary.value.rows].reverse())
</script>
