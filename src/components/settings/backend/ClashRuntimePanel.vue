<template>
  <details
    v-if="
      config && backendProbe?.status === 'connected' && backendProbe.uuid === activeBackend?.uuid
    "
    class="border-base-content/10 border-t pt-2"
    data-testid="clash-runtime"
  >
    <summary class="cursor-pointer text-sm font-medium">
      {{ t('runtimeSnapshot') }}
      <span class="text-base-content/65 ml-1 break-all">{{ config.mode ?? t('unknown') }}</span>
    </summary>
    <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
      <template
        v-for="[label, value] in rows"
        :key="label"
      >
        <dt class="text-base-content/70 break-words">{{ label }}</dt>
        <dd class="text-right break-words tabular-nums">{{ value }}</dd>
      </template>
    </dl>
    <p class="text-base-content/60 mt-2 text-xs">{{ t('runtimeSnapshotHint') }}</p>
  </details>
</template>

<script setup lang="ts">
import {
  runtimeConfig as config,
  proxyProviderSupport,
  ruleProviderSupport,
} from '@/assembly/clash-runtime'
import { proxyProviederList, smartGroupCount, smartWeightsStatus } from '@/assembly/proxies'
import { rules, ruleProviderList } from '@/assembly/rules'
import { backendProbe } from '@/assembly/version'
import { hasRuleCounters } from '@/helper/clash-runtime'
import { activeBackend } from '@/store/setup'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const flag = (value?: boolean) =>
  value === undefined ? t('unknown') : t(value ? 'runtimeOn' : 'runtimeOff')
const providers = (support: boolean | undefined, count: number) =>
  support === undefined ? t('unknown') : support ? String(count) : t('runtimeNoApi')
const counters = computed(() => rules.value.some(hasRuleCounters))
const rows = computed(() => {
  const cfg = config.value
  if (!cfg) return []
  const result = [
    ['IPv6', flag(cfg.ipv6)],
    ['TUN', cfg.stack ?? flag(cfg.tun)],
    ['DNS', cfg.dnsMode ?? flag(cfg.dns)],
    [t('logLevel'), cfg.logLevel ?? t('unknown')],
    [t('proxyProvider'), providers(proxyProviderSupport.value, proxyProviederList.value.length)],
    [t('ruleProvider'), providers(ruleProviderSupport.value, ruleProviderList.value.length)],
    [t('rules'), String(rules.value.length)],
    [t('hitMissCount'), counters.value ? t('runtimeReported') : t('noData')],
  ]
  if (smartGroupCount.value) {
    const weights = {
      idle: 'unknown',
      ready: 'runtimeReported',
      empty: 'smartWeightsEmpty',
      unsupported: 'smartWeightsUnsupported',
      unavailable: 'smartWeightsUnavailable',
    } as const
    result.push(
      [t('smartStatusBar'), String(smartGroupCount.value)],
      [t('runtimeWeights'), t(weights[smartWeightsStatus.value])],
    )
  }
  return result
})
</script>
