import { useStorage } from '@/composables/use-storage'
import { normalizeLuciBase } from '@/helper/asclash-luci'
import { backendList } from '@/store/setup'
import { watch } from 'vue'

export const luciBaseByProfile = useStorage<Record<string, string>>(
  'config/luci-base-by-profile',
  {},
)

export const setLuciBase = (uuid: string, value: string) => {
  if (!backendList.value.some((entry) => entry.uuid === uuid && entry.managedBy === 'asclash')) {
    return false
  }
  if (!value.trim()) {
    delete luciBaseByProfile.value[uuid]
    return true
  }
  const normalized = normalizeLuciBase(value)
  if (!normalized) return false
  luciBaseByProfile.value[uuid] = normalized
  return true
}

watch(
  () => backendList.value.map((profile) => profile.uuid),
  (ids) => {
    for (const uuid of Object.keys(luciBaseByProfile.value)) {
      if (!ids.includes(uuid)) delete luciBaseByProfile.value[uuid]
    }
  },
)
