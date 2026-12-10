<template>
  <CollapseCard :name="proxyProvider.name">
    <template v-slot:title>
      <div
        class="flex min-w-0 items-start justify-between gap-2"
        data-testid="proxy-provider-header"
      >
        <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <span
            class="text-base-content min-w-0 wrap-anywhere"
            data-testid="proxy-provider-name"
            >{{ proxyProvider.name }}</span
          >
          <span
            class="text-base-content/60 min-w-0 text-[11px] tracking-wider wrap-anywhere uppercase tabular-nums"
            @mouseenter="showProviderHealthTip"
          >
            {{ proxyProvider.vehicleType }} · {{ proxiesCount }}
          </span>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            v-if="can('proxyProviderHealthCheck')"
            class="btn btn-circle btn-ghost btn-sm z-30"
            @click.stop="healthCheckClickHandler"
          >
            <span
              v-if="isHealthChecking"
              class="loading loading-spinner loading-sm"
            ></span>
            <BoltIcon
              v-else
              class="h-3.5 w-3.5 opacity-60"
            />
          </button>
          <button
            v-if="proxyProvider.vehicleType !== 'Inline' && can('proxyProviderUpdate')"
            :class="
              twMerge('btn btn-circle btn-ghost btn-sm z-30', isUpdating ? 'animate-spin' : '')
            "
            @click.stop="updateProviderClickHandler"
          >
            <ArrowPathIcon class="h-3.5 w-3.5 opacity-60" />
          </button>
        </div>
      </div>
      <div class="mt-2 space-y-1.5">
        <div
          v-if="subscriptionInfo"
          class="space-y-1"
        >
          <div class="bg-base-content/10 h-1.5 w-full overflow-hidden rounded-full">
            <div
              class="h-full rounded-full transition-all duration-500"
              :class="usageBarColor"
              :style="{ width: `${subscriptionInfo.percentage}%` }"
            />
          </div>
          <div
            class="text-base-content/60 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs"
            data-testid="proxy-provider-usage"
          >
            <span class="min-w-0 wrap-anywhere">{{ subscriptionInfo.usageStr }}</span>
            <span class="min-w-0 wrap-anywhere">{{ subscriptionInfo.expireStr }}</span>
          </div>
        </div>
        <ProviderFreshness
          :updated-at="proxyProvider.updatedAt"
          :vehicle-type="proxyProvider.vehicleType"
          class="text-xs"
        />
      </div>
    </template>
    <template v-slot:preview>
      <ProxyPreview :nodes="renderProxies" />
    </template>
    <template v-slot:content>
      <ProxiesContent :render-proxies="renderProxies" />
    </template>
  </CollapseCard>
</template>

<script setup lang="ts">
import { can } from '@/assembly/backend'
import { useTooltip } from '@/composables/use-tooltip'
import { proxyProviderHealthCheck, updateProxyProvider } from '@/assembly/proxies'
import { useBounceOnVisible } from '@/composables/use-bounce-on-visible'
import { useRenderProxyList } from '@/composables/use-render-proxy-list'
import { notifyRequestError } from '@/helper/request-error'
import { prettyBytesHelper } from '@/helper/utils'
import { fetchProxies } from '@/assembly/proxies'
import { proxyProviederList } from '@/assembly/proxies'
import { ArrowPathIcon, BoltIcon } from '@heroicons/vue/24/outline'
import dayjs from 'dayjs'
import { toFinite } from 'lodash'
import { twMerge } from 'tailwind-merge'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import CollapseCard from '../common/CollapseCard.vue'
import ProviderFreshness from '../common/ProviderFreshness.vue'
import ProxiesContent from './ProxiesContent.vue'
import ProxyPreview from './ProxyPreview.vue'

const props = defineProps<{
  name: string
}>()

const proxyProvider = computed(() =>
  proxyProviederList.value.find((group) => group.name === props.name)!,
)
const allProxies = computed(() => proxyProvider.value.proxies.map((node) => node.name) ?? [])
const { renderProxies, proxiesCount } = useRenderProxyList(allProxies)
const { t } = useI18n()
const { showTip } = useTooltip()

const providerHealthTitle = computed(() => {
  const knownHealth = proxyProvider.value.proxies.filter(
    (proxy) => typeof proxy.alive === 'boolean',
  )

  if (!knownHealth.length) return ''

  return t('providerHealthSummary', {
    available: knownHealth.filter((proxy) => proxy.alive).length,
    total: knownHealth.length,
  })
})

const showProviderHealthTip = (event: MouseEvent) => {
  if (!providerHealthTitle.value) return
  showTip(event, providerHealthTitle.value, { delay: [500, 0], touch: false })
}

const subscriptionInfo = computed(() => {
  const info = proxyProvider.value.subscriptionInfo

  if (info) {
    const { Download = 0, Upload = 0, Total = 0, Expire = 0 } = info

    if (Download === 0 && Upload === 0 && Total === 0 && Expire === 0) {
      return null
    }

    const total = prettyBytesHelper(Total, { binary: true })
    const used = prettyBytesHelper(Download + Upload, { binary: true })
    const percentage = toFinite((((Download + Upload) / Total) * 100).toFixed(2))
    const expireStr =
      Expire === 0
        ? `${t('expire')}: ${t('noExpire')}`
        : `${t('expire')}: ${dayjs(Expire * 1000).format('YYYY-MM-DD')}`

    const usedStr = `${used} / ${total}`
    const usageStr = Total === 0 ? usedStr : `${usedStr} ( ${percentage}% )`

    return {
      expireStr,
      usageStr,
      percentage: Math.min(percentage, 100),
    }
  }

  return null
})

const usageBarColor = computed(() => {
  const pct = subscriptionInfo.value?.percentage ?? 0

  if (pct >= 90) return 'bg-error'
  if (pct >= 70) return 'bg-warning'
  return 'bg-primary'
})

const isUpdating = ref(false)
const isHealthChecking = ref(false)

const healthCheckClickHandler = async () => {
  if (isHealthChecking.value) return

  isHealthChecking.value = true
  try {
    await proxyProviderHealthCheck(props.name)
    await fetchProxies()
  } catch (e) {
    notifyRequestError(e)
  } finally {
    isHealthChecking.value = false
  }
}

const updateProviderClickHandler = async () => {
  if (isUpdating.value) return

  isUpdating.value = true
  try {
    await updateProxyProvider(props.name)
    await fetchProxies()
  } catch (e) {
    notifyRequestError(e)
  } finally {
    isUpdating.value = false
  }
}

useBounceOnVisible()
</script>
