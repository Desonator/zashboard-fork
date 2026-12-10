<template>
  <div
    :class="[
      'latency-tag bg-base-100 min-h-5 min-w-10 shrink-0 rounded-xl px-1 text-xs select-none md:hover:shadow-sm',
      color,
    ]"
    :aria-label="evidenceDescription"
    :title="history.length ? undefined : evidenceDescription"
    :tabindex="history.length ? 0 : undefined"
    data-testid="latency-freshness"
    :data-freshness="evidence.stale ? 'stale' : evidence.outcome"
    @mouseenter="handlerHistoryTip"
    @focus="handlerHistoryTip"
    @keydown.esc.stop="hideTip"
  >
    <Transition name="latency-state">
      <span
        v-if="state === 'loading'"
        class="latency-state loading loading-dots loading-xs text-base-content/80"
      ></span>
      <span
        v-else-if="state === 'failed'"
        class="latency-state font-semibold"
        aria-hidden="true"
        >×</span
      >
      <BoltIcon
        v-else-if="state === 'empty'"
        class="latency-state text-base-content h-3 w-3"
      />
      <div
        v-else
        class="latency-state tabular-nums"
      >
        <span
          v-if="evidence.stale"
          aria-hidden="true"
          >~</span
        ><span ref="latencyRef">{{ latency }}</span>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { NOT_CONNECTED } from '@/constant'
import { getColorForLatency } from '@/helper'
import { useTooltip } from '@/composables/use-tooltip'
import {
  getDisplayedLatencyHistory,
  getLatencyByName,
  getTestUrl,
  proxyMap,
} from '@/assembly/proxies'
import { useFreshnessClock } from '@/composables/use-freshness-clock'
import { describeLatencyEvidence, MEASUREMENT_STALE_MINUTES } from '@/helper/data-freshness'
import {
  measurementPanel,
  measurementRow,
  measurementText,
  measurementTipOptions,
} from '@/helper/measurement-tooltip'
import { BoltIcon } from '@heroicons/vue/24/outline'
import { CountUp } from 'countup.js'
import dayjs from 'dayjs'
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { showTip, hideTip } = useTooltip()
const { t } = useI18n()
const formattedTime = (value?: string) => {
  if (!value) return t('freshnessMeasurementUnknown')
  const parsed = dayjs(value)
  return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : t('freshnessMeasurementUnknown')
}

const handlerHistoryTip = (event: Event) => {
  if (!history.value.length) return

  const proxy = proxyMap.value[props.name ?? '']
  const group = props.groupName ? proxyMap.value[props.groupName] : undefined
  const testUrl = group?.testUrl || (props.groupName ? getTestUrl(props.groupName) : '')
  const profile = group?.pingConfig && testUrl ? proxy?.extra?.[testUrl] : undefined
  const reportedStatus = typeof profile?.alive === 'boolean' ? profile.alive : undefined
  const profileTime = profile?.history?.at(-1)?.time
  const profileTimestamp = profileTime ? dayjs(profileTime).valueOf() : Number.NaN
  const samples = history.value.slice(-12)
  let statusIndex = -1
  if (reportedStatus !== undefined && Number.isFinite(profileTimestamp)) {
    for (let index = samples.length - 1; index >= 0; index--) {
      const time = samples[index].time
      if (time && dayjs(time).valueOf() === profileTimestamp) {
        statusIndex = index
        break
      }
    }
  }

  const createStatus = (ok: boolean) => {
    const status = document.createElement('span')
    const label = measurementText(t('dataTransferLabel'), 'muted')
    const result = measurementText(t(ok ? 'dataTransferStatusOk' : 'dataTransferStatusFailed'))
    result.classList.add(ok ? 'text-low-latency' : 'text-high-latency')
    status.append(label, ' ', result)
    status.dataset.measurementTransfer = ''
    return status
  }

  const panel = measurementPanel('latency-history')
  if (evidence.value.stale) {
    panel.append(
      measurementText(
        t('freshnessMeasurementAgeHint', { minutes: MEASUREMENT_STALE_MINUTES }),
        'muted',
      ),
    )
  }

  samples.forEach((item, index) => {
    const result = measurementText(
      item.delay === NOT_CONNECTED
        ? t('latencyHistorySampleFailed')
        : Number.isFinite(item.delay) && item.delay > 0
          ? `${item.delay} ms`
          : t('noData'),
    )
    if (item.delay === NOT_CONNECTED) result.classList.add('text-error')
    else if (Number.isFinite(item.delay) && item.delay > 0)
      result.classList.add(getColorForLatency(item.delay))
    const row = measurementRow(measurementText(formattedTime(item.time), 'time'), result)
    row.dataset.measurementSample = ''
    if (index === statusIndex && reportedStatus !== undefined) {
      const status = createStatus(reportedStatus)
      status.classList.add('measurement-tooltip-status')
      row.append(status)
    }
    panel.append(row)
  })

  // Keep the observed status if it falls outside the displayed history, without
  // attributing it to a different latency sample.
  if (
    statusIndex < 0 &&
    reportedStatus !== undefined &&
    profileTime &&
    Number.isFinite(profileTimestamp)
  ) {
    panel.append(
      measurementRow(
        measurementText(formattedTime(profileTime), 'time'),
        createStatus(reportedStatus),
      ),
    )
  }

  showTip(event, panel, { ...measurementTipOptions, delay: [750, 100] })
}

const props = defineProps<{
  name?: string
  loading?: boolean
  groupName?: string
}>()
const latencyRef = ref<HTMLElement | null>(null)
const latency = computed(() => getLatencyByName(props.name ?? '', props.groupName))
const history = computed(() => getDisplayedLatencyHistory(props.name ?? '', props.groupName) ?? [])
const now = useFreshnessClock()
const evidence = computed(() => describeLatencyEvidence(history.value, now.value))
const evidenceDescription = computed(() => {
  const { outcome, stale, timestamp } = evidence.value
  if (outcome === 'missing') return t('freshnessNoMeasurement')
  if (outcome === 'unknown') return t('freshnessMeasurementUnknown')
  const result = outcome === 'failed' ? t('freshnessCheckFailed') : `${latency.value} ms`
  if (timestamp === undefined) return `${result} · ${t('freshnessMeasurementUnknown')}`
  const measuredAt = t('freshnessMeasuredAt', { time: new Date(timestamp).toLocaleString() })
  const ageHint = stale
    ? t('freshnessMeasurementAgeHint', { minutes: MEASUREMENT_STALE_MINUTES })
    : ''
  return [result, measuredAt, ageHint].filter(Boolean).join(' · ')
})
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
  if (props.loading) return ''
  if (evidence.value.stale || evidence.value.timestamp === undefined) return 'text-base-content/60'
  if (evidence.value.outcome === 'failed') return 'text-error'
  return getColorForLatency(latency.value)
})

type LatencyState = 'loading' | 'empty' | 'failed' | 'value'

const state = computed<LatencyState>(() => {
  if (props.loading) return 'loading'
  if (evidence.value.outcome === 'failed') return 'failed'
  if (latency.value === NOT_CONNECTED || !latency.value) return 'empty'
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
  min-inline-size: 0;
  overflow-wrap: anywhere;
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
