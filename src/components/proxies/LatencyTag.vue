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
      <XMarkIcon
        v-else-if="state === 'failed'"
        aria-hidden="true"
        class="latency-state size-3.5 stroke-[2.75]"
      />
      <div
        v-else
        ref="latencyRef"
        class="latency-state leading-none tabular-nums"
      >
        {{ latency }}
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { NOT_CONNECTED } from '@/constant'
import { getColorForLatency } from '@/helper'
import { useTooltip } from '@/composables/use-tooltip'
import { getProxyHealth } from '@/assembly/proxies'
import { BoltIcon, XMarkIcon } from '@heroicons/vue/24/outline'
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
  const rows = health.value.history.slice(-5).reverse()
  const content = document.createElement('div')
  content.className = 'flex flex-col gap-1 text-xs tabular-nums'
  if (!rows.length) content.textContent = t('healthNoSample')
  for (const item of rows) {
    const row = document.createElement('div')
    const time = document.createElement('time')
    const delay = document.createElement('span')
    row.className = 'flex items-center justify-between gap-4 whitespace-nowrap'
    time.className = 'text-base-content/60'
    const stamp = dayjs(item.time)
    time.textContent = item.time && stamp.isValid() ? stamp.format('HH:mm:ss') : '—'
    if (item.delay > NOT_CONNECTED) {
      delay.textContent = item.delay + ' ms'
      delay.className = getColorForLatency(item.delay)
    } else {
      delay.textContent = '×'
      delay.className = 'text-high-latency'
      delay.setAttribute('aria-label', t('healthLastFailed'))
    }
    row.append(time, delay)
    content.append(row)
  }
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
