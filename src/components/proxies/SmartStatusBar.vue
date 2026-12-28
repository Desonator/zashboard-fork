<template>
  <div
    v-if="smartNodes.length"
    class="bg-base-100 flex w-full min-w-0 items-center overflow-hidden rounded-xl px-2 py-1 shadow-xs"
  >
    <div
      class="text-base-content/75 flex shrink-0 items-center gap-1.5 px-1.5 py-1 text-xs font-medium"
    >
      {{ t('smartStatusBar') }}
      <span
        v-if="smartStatusMessage"
        class="text-warning"
        :title="t(smartStatusMessage)"
        >⚠</span
      >
      <span class="bg-base-200 text-base-content/85 rounded-full px-1.5 py-0.5 tabular-nums">
        {{ smartNodes.length }}
      </span>
    </div>
    <div class="relative min-w-0 flex-1">
      <div
        ref="scrollElement"
        class="smart-status-scroll scrollbar-hidden flex w-full min-w-0 flex-nowrap overflow-x-auto overscroll-x-contain select-none md:cursor-grab md:active:cursor-grabbing"
        @scroll.passive="updateScrollFades"
        @pointerdown="startPointerDrag"
        @pointermove="movePointerDrag"
        @pointerup="endPointerDrag"
        @pointercancel="endPointerDrag"
        @lostpointercapture="endPointerDrag"
      >
        <div
          v-for="node in smartNodes"
          :key="`${node.groupName}:${node.name}`"
          class="border-base-content/15 flex w-max shrink-0 items-center gap-1.5 border-l px-2 py-1 text-xs"
          @pointerenter="showNodeDetails($event, node)"
        >
          <span class="text-base-content/80 shrink-0">{{ shortenName(node.name) }}</span>
          <span
            class="shrink-0 rounded px-1 text-[10px] leading-4 tabular-nums"
            :class="weightAccent(node.rank)"
          >
            {{ formatWeight(node.weight) }}
          </span>
          <span
            class="shrink-0 tabular-nums"
            :class="node.latency > 0 ? getColorForLatency(node.latency) : 'text-base-content/45'"
          >
            {{ node.latency > 0 ? `${node.latency} ms` : '—' }}
          </span>
        </div>
      </div>
      <div
        v-if="hasScrollLeft"
        aria-hidden="true"
        class="smart-status-fade smart-status-fade-left"
      ></div>
      <div
        v-if="hasScrollRight"
        aria-hidden="true"
        class="smart-status-fade smart-status-fade-right"
      ></div>
    </div>
  </div>
  <div
    v-else-if="smartStatusMessage"
    class="bg-base-100 rounded-xl px-3 py-2 text-xs"
  >
    {{ t(smartStatusMessage) }}
  </div>
</template>

<script setup lang="ts">
import {
  getLatencyByName,
  proxyMap,
  smartWeightsMap,
  smartWeightsStatus,
  smartWeightUpdatedAt,
} from '@/assembly/proxies'
import { useTooltip } from '@/composables/use-tooltip'
import { getColorForLatency } from '@/helper'
import type { NodeRank } from '@/types'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const smartStatusMessage = computed(() => {
  switch (smartWeightsStatus.value) {
    case 'empty':
      return 'smartWeightsEmpty'
    case 'unsupported':
      return 'smartWeightsUnsupported'
    case 'unavailable':
      return 'smartWeightsUnavailable'
    default:
      return ''
  }
})
const { showTip } = useTooltip()
const scrollElement = ref<HTMLElement | null>(null)
const hasScrollLeft = ref(false)
const hasScrollRight = ref(false)
const isDragging = ref(false)
let dragStart: { pointerId: number; x: number; scrollLeft: number } | undefined

const updateScrollFades = () => {
  const element = scrollElement.value

  if (!element) {
    hasScrollLeft.value = false
    hasScrollRight.value = false
    return
  }

  const maxScrollLeft = element.scrollWidth - element.clientWidth
  hasScrollLeft.value = element.scrollLeft > 1
  hasScrollRight.value = maxScrollLeft - element.scrollLeft > 1
}

const startPointerDrag = (event: PointerEvent) => {
  if (event.pointerType !== 'mouse' || event.button !== 0) return

  const element = event.currentTarget as HTMLElement
  if (element.scrollWidth <= element.clientWidth) return

  dragStart = {
    pointerId: event.pointerId,
    x: event.clientX,
    scrollLeft: element.scrollLeft,
  }
  element.setPointerCapture(event.pointerId)
}

const movePointerDrag = (event: PointerEvent) => {
  if (!dragStart || dragStart.pointerId !== event.pointerId) return

  const delta = event.clientX - dragStart.x
  if (Math.abs(delta) > 2) {
    isDragging.value = true
    event.preventDefault()
  }

  const element = event.currentTarget as HTMLElement
  element.scrollLeft = dragStart.scrollLeft - delta
}

const endPointerDrag = (event: PointerEvent) => {
  if (dragStart?.pointerId !== event.pointerId) return

  dragStart = undefined
  isDragging.value = false
}

onUnmounted(() => {
  dragStart = undefined
})

type SmartStatusNode = {
  groupName: string
  name: string
  rank: string
  weight: number
  latency: number
}

const smartNodes = computed(() =>
  Object.entries(smartWeightsMap.value)
    .filter(([groupName]) => proxyMap.value[groupName]?.type.toLowerCase() === 'smart')
    .flatMap(([groupName, weights]) =>
      Object.values(weights).map((weight: NodeRank) => ({
        groupName,
        name: weight.Name,
        rank: weight.Rank,
        weight: weight.Weight,
        latency: getLatencyByName(weight.Name, groupName),
      })),
    )
    .sort((left, right) => right.weight - left.weight),
)

useResizeObserver(scrollElement, updateScrollFades)
watch(smartNodes, () => nextTick(updateScrollFades), { flush: 'post' })
onMounted(() => nextTick(updateScrollFades))

const shortenName = (name: string) => {
  const characters = Array.from(name)

  return characters.length > 13 ? `${characters.slice(0, 12).join('')}…` : name
}

const formatWeight = (weight: number) =>
  Number.isInteger(weight) ? weight.toString() : weight.toFixed(1)

const showNodeDetails = (event: PointerEvent, node: SmartStatusNode) => {
  if (event.pointerType !== 'mouse' || isDragging.value) return

  const content = document.createElement('div')
  content.classList.add('flex', 'flex-col', 'gap-1')

  for (const line of [
    node.groupName,
    node.name,
    ...(smartWeightUpdatedAt.value[node.groupName]
      ? [
          t('smartWeightsUpdated', {
            time: new Date(smartWeightUpdatedAt.value[node.groupName]).toLocaleTimeString(),
          }),
        ]
      : []),
    `${t(node.rank)} · ${formatWeight(node.weight)}`,
    node.latency > 0 ? `${node.latency} ms` : t('noData'),
  ]) {
    const row = document.createElement('div')
    row.textContent = line
    content.append(row)
  }

  showTip(event, content, {
    delay: [500, 0],
    trigger: 'mouseenter',
    touch: false,
  })
}

const weightAccent = (rank: string) => {
  switch (rank) {
    case 'MostUsed':
      return 'bg-success/15 text-success'
    case 'OccasionalUsed':
      return 'bg-warning/15 text-warning'
    default:
      return 'bg-base-300/70 text-base-content/70'
  }
}
</script>

<style scoped>
.smart-status-scroll {
  -webkit-overflow-scrolling: touch;
}

.smart-status-fade {
  position: absolute;
  z-index: 1;
  inset-block: 0;
  width: 1.25rem;
  pointer-events: none;
}

.smart-status-fade-left {
  left: 0;
  background: linear-gradient(to right, var(--color-base-100), transparent);
}

.smart-status-fade-right {
  right: 0;
  background: linear-gradient(to left, var(--color-base-100), transparent);
}
</style>
