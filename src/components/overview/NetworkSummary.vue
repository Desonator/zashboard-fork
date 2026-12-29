<template>
  <section
    class="base-container min-w-0 p-4"
    data-testid="network-summary"
  >
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <h2 class="font-semibold">{{ t('networkSummary') }}</h2>
      <span
        v-if="isPaused"
        class="badge badge-warning badge-sm"
        >{{ t('summaryPaused') }}</span
      >
    </div>
    <div
      class="grid grid-cols-2 gap-2"
      :class="activeBackend?.type === 'clash' ? 'lg:grid-cols-5' : 'lg:grid-cols-4'"
    >
      <button
        v-if="activeBackend?.type === 'clash'"
        class="bg-base-200/60 hover:bg-base-200 col-span-2 flex min-w-0 cursor-pointer flex-col items-start rounded-xl p-3 text-left text-sm lg:col-span-1"
        data-summary="offline"
        @click="showOffline"
      >
        <strong
          class="text-xl tabular-nums"
          :class="offlineTargets.size > 0 && 'text-warning'"
          >{{ offlineTargets.size }}</strong
        >
        {{ t('summaryOffline') }}
      </button>
      <button
        v-for="item in metrics"
        :key="item.key"
        :data-summary="item.key"
        class="bg-base-200/60 hover:bg-base-200 flex min-w-0 cursor-pointer flex-col items-start rounded-xl p-3 text-left text-sm"
        @click="router.push({ name: ROUTE_NAME.devices, query: { live: item.key } })"
      >
        <strong class="text-xl tabular-nums">{{ item.value }}</strong
        >{{ item.label }}
      </button>
    </div>
    <p class="text-base-content/70 mt-3 text-xs">{{ t('summaryHint') }}</p>
  </section>
</template>
<script setup lang="ts">
import { activeConnections, connectionAccessor, isPaused } from '@/assembly/connections'
import { offlineTargets } from '@/assembly/proxies/catalog'
import { PROXY_TAB_TYPE, ROUTE_NAME } from '@/constant'
import { summarizeClients } from '@/helper/device-monitor'
import { proxiesTabShow } from '@/store/proxies'
import { activeBackend } from '@/store/setup'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

const { t } = useI18n()
const router = useRouter()
const metrics = computed(() => {
  const totals = summarizeClients(activeConnections.value, connectionAccessor())
  return [
    { key: 'all', value: totals.devices, label: t('summaryClients') },
    { key: 'proxy', value: totals.proxy, label: t('routeProxy') },
    { key: 'direct', value: totals.direct, label: 'DIRECT' },
    { key: 'unknown', value: totals.unknown, label: t('unknown') },
  ]
})
const showOffline = () => {
  proxiesTabShow.value = PROXY_TAB_TYPE.SERVERS
  router.push({ name: ROUTE_NAME.proxies, state: { summaryOffline: true } })
}
</script>
