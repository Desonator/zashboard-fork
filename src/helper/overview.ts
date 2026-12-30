import { getPublicIPInfo, type IPInfo } from '@/api/geoip'
import type { IP_INFO_API } from '@/constant'
import { browserTimeout } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import { ref, watch } from 'vue'

export type IPCheckResult = {
  api: IP_INFO_API | null
  ip: string[]
  ipWithPrivacy: string[]
  info: IPInfo | null
}

export const clearIPResult = (): IPCheckResult => ({
  api: null,
  ip: [],
  ipWithPrivacy: [],
  info: null,
})

export const ipCheckPrimaryResult = ref(clearIPResult())
export const ipCheckSecondaryResult = ref(clearIPResult())

export const getCachedPublicIPInfo = (api: IP_INFO_API) =>
  [ipCheckPrimaryResult.value, ipCheckSecondaryResult.value].find(
    (result) => result.api === api && result.info,
  )?.info ?? null

export const baiduLatency = ref<number[]>([])
export const githubLatency = ref<number[]>([])
export const youtubeLatency = ref<number[]>([])
export const cloudflareLatency = ref<number[]>([])

watch(
  activeBackend,
  () => {
    ipCheckPrimaryResult.value = clearIPResult()
    ipCheckSecondaryResult.value = clearIPResult()
    for (const samples of [baiduLatency, githubLatency, youtubeLatency, cloudflareLatency])
      samples.value = []
  },
  { flush: 'sync' },
)

export const startIPCheck = (api: IP_INFO_API) => {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timer = setTimeout(cancel, browserTimeout.value * 1000)
  const result = getPublicIPInfo(api, controller.signal).finally(() => clearTimeout(timer))
  return { cancel, result }
}
