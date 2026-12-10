<template>
  <span
    v-if="vehicleType?.toLowerCase() !== 'inline'"
    data-testid="provider-freshness"
    :data-freshness="
      evidence.timestamp === undefined ? 'unknown' : evidence.stale ? 'stale' : 'recent'
    "
    class="text-base-content/60 min-w-0 wrap-anywhere"
    :title="tooltip"
  >
    <template v-if="evidence.timestamp !== undefined">
      <time :datetime="new Date(evidence.timestamp).toISOString()">
        {{ t('providerUpdatedAt', { time: dayjs(evidence.timestamp).from(dayjs(now)) }) }}
      </time>
      <span
        v-if="evidence.stale"
        class="text-warning"
      >
        · {{ t('freshnessProviderStale') }}</span
      >
    </template>
    <template v-else>{{ t('freshnessProviderUnknown') }}</template>
  </span>
</template>

<script setup lang="ts">
import { useFreshnessClock } from '@/composables/use-freshness-clock'
import { describeProviderEvidence, PROVIDER_STALE_HOURS } from '@/helper/data-freshness'
import dayjs from 'dayjs'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ updatedAt?: string; vehicleType?: string }>()
const { t } = useI18n()
const now = useFreshnessClock()
const evidence = computed(() => describeProviderEvidence(props.updatedAt, now.value))
const tooltip = computed(() => {
  if (evidence.value.timestamp === undefined) return t('freshnessProviderUnknown')
  const time = new Date(evidence.value.timestamp).toLocaleString()
  const exact = t('providerUpdatedAt', { time })
  return evidence.value.stale
    ? `${exact}. ${t('freshnessProviderAgeHint', { hours: PROVIDER_STALE_HOURS })}`
    : exact
})
</script>
