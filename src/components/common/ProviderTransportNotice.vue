<template>
  <div
    v-if="show"
    class="border-warning/25 bg-warning/10 text-base-content rounded-lg border px-3 py-2 text-sm"
    :data-testid="'provider-transport-' + feature"
    role="status"
  >
    <span class="font-semibold">{{ $t(labelKey) }}:</span>
    {{ $t(statusKey) }}
  </div>
</template>

<script setup lang="ts">
import { backendDiagnostics, type ProviderFeature } from '@/store/backend-diagnostics'
import { activeBackend } from '@/store/setup'
import { computed } from 'vue'

const props = defineProps<{ feature: ProviderFeature }>()
const state = computed(() => backendDiagnostics.value.providers[props.feature])
const show = computed(
  () => activeBackend.value?.type === 'clash' && state.value.state === 'unavailable',
)
const labelKey = computed(() =>
  props.feature === 'proxyProviders' ? 'diagProxyProviders' : 'diagRuleProviders',
)
const statusKey = computed(() =>
  state.value.usingCache ? 'providerTransportUsingCache' : 'providerTransportUnavailable',
)
</script>
