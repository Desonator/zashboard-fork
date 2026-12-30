<template>
  <div
    :class="[
      'latency-tag bg-base-100 h-5 w-10 rounded-xl text-xs select-none md:hover:shadow-sm',
      color,
    ]"
    :data-health-state="health.state"
    :data-health-alive="health.alive === undefined ? 'unknown' : String(health.alive)"
    :aria-label="healthLabel"
    @mouseenter="handlerHistoryTip"
  >
    <Transition name="latency-state">
      <span
        v-if="state === 'loading'"
        class="latency-state loading loading-dots loading-xs text-base-content/80"
      ></span>
      <BoltIcon
        v-else-if="state === 'empty'"
        class="latency-state text-base-content h-3 w-3"
      />
      <span
        v-else-if="state === 'failed'"
        class="latency-state text-sm font-bold"
        >×</span
      >
      <div
        v-else
        ref="latencyRef"
        class="latency-state tabular-nums"
      >
        {{ latency }}
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { NOT_CONNECTED } from '@/constant'
import { getColorForLatency } from '@/helper'
import { summarizeProbeHistory } from '@/helper/proxy-health'
import { fromNow } from '@/helper/utils'
import { useTooltip } from '@/composables/use-tooltip'
import { getProxyHealth, proxyMap } from '@/assembly/proxies'
import { BoltIcon } from '@heroicons/vue/24/outline'
import { CountUp } from 'countup.js'
import dayjs from 'dayjs'
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { showTip } = useTooltip()
const { t } = useI18n()
const health = computed(() => getProxyHealth(props.name ?? '', props.groupName, props.providerName))
const healthLabel = computed(() => {
  const sample = health.value
  const state = t(
    sample.state === 'unknown'
      ? 'healthNoSample'
      : sample.state === 'passed'
        ? 'healthLastPassed'
        : 'healthLastFailed',
  )
  const availability = t(
    sample.alive === undefined
      ? 'healthUnknown'
      : sample.alive
        ? 'healthEligible'
        : 'healthIneligible',
  )
  return `${state}; ${availability}`
})

const handlerHistoryTip = (e: Event) => {
  const sample = health.value
  const pingConfig =
    !sample.sourceNode && props.groupName ? proxyMap.value[props.groupName]?.pingConfig : undefined
  const content = document.createElement('div')
  content.classList.add('flex', 'max-w-[340px]', 'flex-col', 'gap-1')
  const addLine = (text: string, color = 'text-base-content/80') => {
    const line = document.createElement('div')
    line.className = color
    line.textContent = text
    content.append(line)
  }
  if (sample.sourceNode) addLine(t('probeSourceNode', { node: sample.sourceNode }), 'break-all')
  if (sample.url) {
    addLine(sample.url, 'break-all text-base-content/50 text-xs')
  }
  const availability = t(
    sample.alive === undefined
      ? 'healthUnknown'
      : sample.alive
        ? 'healthEligible'
        : 'healthIneligible',
  )
  addLine(
    `${t(pingConfig ? 'healthPingConfigAvailability' : 'healthAvailability')}: ${availability}`,
    sample.alive === true
      ? 'text-low-latency'
      : sample.alive === false
        ? 'text-high-latency'
        : 'text-base-content/60',
  )
  addLine(
    t(
      sample.state === 'unknown'
        ? 'healthNoSample'
        : sample.state === 'passed'
          ? 'healthLastPassed'
          : 'healthLastFailed',
    ),
  )
  const summary = summarizeProbeHistory(sample)
  if (summary.ageSeconds !== undefined && sample.lastAttempt) {
    const age =
      summary.ageSeconds < 60
        ? t('probeSecondsAgo', { seconds: summary.ageSeconds })
        : fromNow(sample.lastAttempt.time)
    addLine(t('probeAge', { age }))
  }
  const interval = pingConfig?.interval
  if (typeof interval === 'number' && Number.isFinite(interval) && interval > 0)
    addLine(t('probeInterval', { seconds: interval }))
  if (summary.percent !== undefined)
    addLine(
      t('probeSuccessShare', {
        passed: summary.passed,
        total: summary.rows.length,
        percent: summary.percent,
      }),
    )
  if (sample.lastSuccess && dayjs(sample.lastSuccess.time).isValid()) {
    addLine(
      t('healthLastSuccessful', {
        time: dayjs(sample.lastSuccess.time).format('YYYY-MM-DD HH:mm:ss'),
        delay: sample.lastSuccess.delay,
      }),
      'text-base-content/60',
    )
  }
  for (const item of summary.rows) {
    const row = document.createElement('div')
    const time = document.createElement('span')
    const delay = document.createElement('span')
    row.classList.add('flex', 'items-center', 'justify-between', 'gap-2')
    time.textContent =
      item.time && dayjs(item.time).isValid() ? dayjs(item.time).format('YYYY-MM-DD HH:mm:ss') : '—'
    time.classList.add('text-base-content/60', 'whitespace-nowrap')
    delay.textContent = item.delay > NOT_CONNECTED ? `${item.delay}ms` : t('healthLastFailed')
    delay.className =
      item.delay > NOT_CONNECTED ? getColorForLatency(item.delay) : 'text-high-latency'
    row.append(time, delay)
    content.append(row)
  }
  // Eligibility can represent the sampling window, not the result of a
  // particular download. Never attach it to an individual history entry.
  showTip(e, content, { delay: [500, 0], trigger: 'mouseenter', touch: ['hold', 500] })
}

const props = defineProps<{
  name?: string
  loading?: boolean
  groupName?: string
  providerName?: string
}>()
const latencyRef = ref<HTMLElement | null>(null)
const latency = computed(() => health.value.latency)
let countUp: CountUp | null = null
let shownLatency = latency.value

const createCountUp = (el: HTMLElement) => {
  countUp = new CountUp(el, shownLatency, {
    duration: 1,
    separator: '',
    enableScrollSpy: false,
    startVal: shownLatency,
  })

  return countUp
}

watch(
  latencyRef,
  (el) => {
    countUp = null

    if (!el || latency.value === shownLatency) return

    createCountUp(el).update(latency.value)
    shownLatency = latency.value
  },
  { flush: 'post' },
)

watch(latency, (value) => {
  const el = latencyRef.value

  if (!el) return

  const instance = countUp ?? createCountUp(el)

  instance.update(value)
  shownLatency = value
})

onUnmounted(() => {
  countUp = null
})

const color = computed(() => {
  if (health.value.state === 'failed')
    return health.value.alive ? 'text-warning' : 'text-high-latency'
  if (health.value.alive === false) return 'text-high-latency'
  return getColorForLatency(latency.value)
})

type LatencyState = 'loading' | 'empty' | 'failed' | 'value'

const state = computed<LatencyState>(() => {
  if (props.loading) return 'loading'
  if (health.value.state === 'failed') return 'failed'
  if (health.value.state === 'unknown') return 'empty'
  return 'value'
})
</script>

<style scoped>
.latency-tag {
  display: grid;
  place-items: center;
  transition:
    color 0.35s ease-out,
    background-color 0.35s ease-out;
}

.latency-state {
  grid-area: 1 / 1;
}

.latency-state-enter-active,
.latency-state-leave-active {
  transition:
    opacity 0.2s ease-out,
    scale 0.2s cubic-bezier(0.32, 0.72, 0, 1);
}

.latency-state-enter-from,
.latency-state-leave-to {
  opacity: 0;
  scale: 0.6;
}

.latency-state-leave-active {
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .latency-tag,
  .latency-state-enter-active,
  .latency-state-leave-active {
    transition: none;
  }
}

.custom-background .bg-primary\/85 .latency-tag {
  background-color: color-mix(
    in oklab,
    var(--color-base-100) max(var(--app-surface-alpha), 90%),
    transparent
  );
}

@media (prefers-reduced-motion: no-preference) {
  .loading-dots {
    mask-image: url("data:image/svg+xml,%3Csvg width='24' height='24' viewBox='0 0 24 24' xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle cx='4' cy='12' r='3'%3E%3Canimate attributeName='cy' values='12;6;12;12' keyTimes='0;0.286;0.571;1' dur='1.05s' repeatCount='indefinite' keySplines='.33,0,.66,.33;.33,.66,.66,1'/%3E%3C/circle%3E%3Ccircle cx='12' cy='12' r='3'%3E%3Canimate attributeName='cy' values='12;6;12;12' keyTimes='0;0.286;0.571;1' dur='1.05s' repeatCount='indefinite' keySplines='.33,0,.66,.33;.33,.66,.66,1' begin='0.1s'/%3E%3C/circle%3E%3Ccircle cx='20' cy='12' r='3'%3E%3Canimate attributeName='cy' values='12;6;12;12' keyTimes='0;0.286;0.571;1' dur='1.05s' repeatCount='indefinite' keySplines='.33,0,.66,.33;.33,.66,.66,1' begin='0.2s'/%3E%3C/circle%3E%3C/svg%3E");
  }
}
</style>
