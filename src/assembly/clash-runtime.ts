import type { readRuntimeConfig } from '@/helper/clash-runtime'
import { shallowRef } from 'vue'

export const runtimeConfig = shallowRef<ReturnType<typeof readRuntimeConfig>>()
export const proxyProviderSupport = shallowRef<boolean>()
export const ruleProviderSupport = shallowRef<boolean>()

export const resetClashRuntime = () => {
  runtimeConfig.value = undefined
  proxyProviderSupport.value = undefined
  ruleProviderSupport.value = undefined
}
