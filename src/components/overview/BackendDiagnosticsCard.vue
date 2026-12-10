<template>
  <details
    v-if="isClash"
    class="border-base-content/8 bg-base-200/30 rounded-lg border px-3 py-2 text-sm"
    data-testid="backend-diagnostics"
  >
    <summary class="cursor-pointer font-semibold">{{ $t('diagTitle') }}</summary>
    <dl class="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt class="text-base-content/65">{{ $t('diagCore') }}</dt>
      <dd class="min-w-0 break-words">
        {{ coreName
        }}<span v-if="backendDiagnostics.coreVersion"> · {{ backendDiagnostics.coreVersion }}</span>
      </dd>
      <dt class="text-base-content/65">{{ $t('diagCoreApi') }}</dt>
      <dd data-testid="diag-core-api">{{ $t('diagCore_' + backendDiagnostics.coreResponse) }}</dd>
      <dt class="text-base-content/65">{{ $t('diagConnectionFeed') }}</dt>
      <dd data-testid="diag-connection-feed">{{ $t('diagFeed_' + connectionFeedState) }}</dd>
      <dt class="text-base-content/65">{{ $t('diagLastAnswer') }}</dt>
      <dd>{{ time(backendDiagnostics.lastAnsweredAt) }}</dd>
      <dt class="text-base-content/65">{{ $t('diagProxyProviders') }}</dt>
      <dd data-testid="diag-proxy-providers">
        {{ $t('diagState_' + proxyProviders.state) }}
        <span
          v-if="proxyProviders.checkedAt"
          class="text-base-content/60 text-xs"
          >· {{ time(proxyProviders.checkedAt) }}</span
        >
      </dd>
      <dt class="text-base-content/65">{{ $t('diagRuleProviders') }}</dt>
      <dd data-testid="diag-rule-providers">
        {{ $t('diagState_' + ruleProviders.state) }}
        <span
          v-if="ruleProviders.checkedAt"
          class="text-base-content/60 text-xs"
          >· {{ time(ruleProviders.checkedAt) }}</span
        >
      </dd>
      <dt class="text-base-content/65">{{ $t('diagSmartWeights') }}</dt>
      <dd data-testid="diag-smart-weights">{{ $t('diagState_' + smartState) }}</dd>
    </dl>
    <p class="text-base-content/60 mt-2 text-xs">{{ $t('diagObservedOnly') }}</p>
    <ul
      v-if="backendDiagnostics.sessionEvents.length"
      class="mt-2 flex flex-col gap-1 text-xs"
      data-testid="diag-events"
    >
      <li
        v-for="(event, index) in backendDiagnostics.sessionEvents"
        :key="index"
      >
        <span class="text-base-content/65">{{ time(event.at) }}</span>
        · {{ $t('diagSession_' + event.state) }}
      </li>
    </ul>
    <div
      v-if="isAsclashManaged"
      class="border-base-content/10 mt-2 border-t pt-2"
    >
      <AsclashLuciLinks />
    </div>
  </details>
</template>

<script setup lang="ts">
import { isAsclashManaged } from '@/assembly/backend'
import { connectionFeedState } from '@/assembly/connections'
import { smartWeightsStatus } from '@/assembly/proxies/smart'
import { proxyMap } from '@/assembly/proxies/state'
import { backendProbe, diagnosticCoreName } from '@/assembly/version'
import { PROXY_TYPE } from '@/constant'
import { backendDiagnostics } from '@/store/backend-diagnostics'
import { activeBackend } from '@/store/setup'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AsclashLuciLinks from './AsclashLuciLinks.vue'

const { t, locale } = useI18n()
const isClash = computed(() => activeBackend.value?.type === 'clash')
const proxyProviders = computed(() => backendDiagnostics.value.providers.proxyProviders)
const ruleProviders = computed(() => backendDiagnostics.value.providers.ruleProviders)
const smartState = computed(() => {
  if (
    smartWeightsStatus.value === 'idle' &&
    backendProbe.value?.status === 'connected' &&
    !Object.values(proxyMap.value).some((proxy) => proxy.type?.toLowerCase() === PROXY_TYPE.Smart)
  )
    return 'empty'
  return smartWeightsStatus.value
})
const format = computed(
  () =>
    new Intl.DateTimeFormat(locale.value, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
)
const time = (value: number | null) => (value === null ? '—' : format.value.format(value))
const coreName = computed(
  () =>
    diagnosticCoreName.value ??
    (backendDiagnostics.value.coreVersion ? t('diagClashCompatible') : '—'),
)
</script>
