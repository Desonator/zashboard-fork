<template>
  <div class="flex w-full flex-col gap-3">
    <div class="flex w-full flex-wrap items-center gap-3">
      <div class="setting-item-label max-sm:w-full max-sm:flex-none">
        {{ $t('DNSQuery') }}
      </div>
      <form
        class="join ml-auto w-96 max-w-full max-sm:w-full"
        @submit.prevent="query"
      >
        <TextInput
          v-model="form.name"
          class="join-item min-w-0 flex-1"
          placeholder="Domain Name"
          :clearable="true"
          :menus="dnsQueryNameHistory"
          :menus-deleteable="true"
          @update:menus="updateDnsQueryNameHistory"
        />
        <TextInput
          v-model="form.type"
          class="join-item w-20"
          placeholder="Type"
          :menus="['A', 'AAAA', 'HTTPS']"
        />
        <button
          type="submit"
          class="btn join-item btn-sm"
          :aria-label="$t('DNSQuery')"
        >
          <MagnifyingGlassIcon class="h-4 w-4" />
        </button>
      </form>
    </div>
    <div class="text-base-content/65 text-xs leading-5">
      <p>{{ $t('dnsQueryApiHint') }}</p>
      <p v-if="activeBackend?.type === 'clash'">{{ $t('dnsQueryFakeIpHint') }}</p>
      <p
        v-if="isAsclashManaged"
        class="mt-1"
      >
        {{ $t('dnsQueryAsclashHint') }}
      </p>
    </div>
    <div
      aria-live="polite"
      class="text-base-content/70 text-xs"
    >
      <span v-if="loading">{{ $t('dnsQueryPending') }}</span>
      <span
        v-else-if="error"
        class="text-error"
        >{{ error }}</span
      >
      <template v-else-if="resultAt">
        <span>{{ $t('dnsQueryResultAt', { time: resultAt.toLocaleString() }) }}</span>
        <span
          v-if="rcode !== null"
          class="ml-2"
          :class="rcode === 0 ? '' : 'text-error'"
        >
          DNS RCODE: {{ rcode }}
        </span>
        <span
          v-if="!resultList?.length"
          class="ml-2"
          >{{ $t('dnsQueryNoAnswers') }}</span
        >
      </template>
    </div>
    <div
      v-if="resultList?.length"
      class="bg-base-200/30 max-h-96 overflow-y-auto rounded-sm"
    >
      <div
        v-for="(item, index) in resultList"
        :key="`${item.name}-${item.type}-${item.data}-${index}`"
        class="border-base-300/30 flex items-center justify-between gap-4 p-2 not-last:border-b"
      >
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="bg-base-200 text-base-content/70 rounded-full px-2 py-0.5 text-[11px]">
              {{ getDnsTypeLabel(item.type) }}
            </span>
            <span class="text-base-content truncate text-sm">
              {{ item.name }}
            </span>
          </div>
          <div class="text-base-content/50 mt-1 text-xs">TTL {{ item.TTL }}</div>
        </div>
        <div class="text-base-content max-w-[50%] text-right text-sm leading-5 break-all">
          {{ item.data }}
        </div>
      </div>
    </div>
    <div
      v-if="details"
      class="text-base-content/70 flex flex-wrap gap-x-3 gap-y-1 text-xs"
    >
      <div
        v-if="details?.country"
        class="mr-3 flex items-center gap-1"
      >
        <MapPinIcon class="h-4 w-4 shrink-0" />
        <template v-if="details?.city && details?.city !== details?.country">
          {{ details?.city }},
        </template>
        <template v-else-if="details?.region && details?.region !== details?.country">
          {{ details?.region }},
        </template>
        {{ details?.country }}
      </div>
      <div class="flex items-center gap-1">
        <ServerIcon class="h-4 w-4 shrink-0" />
        {{ details?.organization }}
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { isAsclashManaged } from '@/assembly/backend'
import { queryDNS } from '@/assembly/config'
import { backendProbe, version } from '@/assembly/version'
import { getIPInfo, type IPInfo } from '@/api/geoip'
import { createLatestRequestGuard } from '@/helper/latest-request'
import { getRequestErrorMessage } from '@/helper/request-error'
import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'
import { useStorage } from '@/composables/use-storage'
import type { DNSQuery } from '@/types'
import { MagnifyingGlassIcon, MapPinIcon, ServerIcon } from '@heroicons/vue/24/outline'
import { onBeforeUnmount, reactive, ref, watch } from 'vue'
import TextInput from '../../common/TextInput.vue'

const DNS_TYPE_LABELS: Record<number, string> = {
  1: 'A',
  5: 'CNAME',
  28: 'AAAA',
  65: 'HTTPS',
}

const form = reactive({
  name: 'www.google.com',
  type: 'A',
})
const details = ref<IPInfo | null>(null)
const resultList = ref<DNSQuery['Answer']>([])
const resultAt = ref<Date | null>(null)
const rcode = ref<number | null>(null)
const loading = ref(false)
const error = ref('')
const guard = createLatestRequestGuard(() => backendLinkEpoch)

const reset = () => {
  guard.invalidate()
  resultList.value = []
  details.value = null
  resultAt.value = null
  rcode.value = null
  loading.value = false
  error.value = ''
}

watch([activeBackend, version, () => form.name, () => form.type], reset, { flush: 'sync' })
watch(
  backendProbe,
  (probe) => {
    if (probe?.status !== 'connected' || probe.stale) reset()
  },
  { flush: 'sync' },
)
onBeforeUnmount(reset)
const dnsQueryNameHistory = useStorage<string[]>('cache/dns-query-name-history', [])
const getDnsTypeLabel = (type: number) => DNS_TYPE_LABELS[type] ?? `TYPE ${type}`
const updateDnsQueryNameHistory = (history: string[]) => {
  dnsQueryNameHistory.value = history
}

const saveQueryName = (name: string) => {
  const queryName = name.trim()

  if (!queryName) {
    return
  }

  const nextHistory = dnsQueryNameHistory.value.filter((item) => item !== queryName)

  nextHistory.unshift(queryName)
  dnsQueryNameHistory.value = nextHistory.slice(0, 8)
}

const query = async () => {
  reset()
  const params = { name: form.name.trim(), type: form.type.trim() }
  if (!activeBackend.value || !params.name || !params.type) return
  saveQueryName(params.name)
  const current = guard.begin()
  loading.value = true

  try {
    const data = await queryDNS(params)
    if (!current()) return
    resultList.value = Array.isArray(data.Answer) ? data.Answer : []
    resultAt.value = new Date()
    rcode.value =
      typeof data.Status === 'number' && Number.isInteger(data.Status) ? data.Status : null
    loading.value = false
  } catch (e) {
    if (current()) {
      error.value = getRequestErrorMessage(e)
      loading.value = false
    }
    return
  }

  const ipAnswer = resultList.value?.find(({ type }) => type === 1 || type === 28)
  if (!ipAnswer) return
  try {
    const info = await getIPInfo(ipAnswer.data)
    if (current()) details.value = info
  } catch {
    // Optional geolocation is not part of the DNS response.
  }
}
</script>
