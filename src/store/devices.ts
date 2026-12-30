import { watch } from 'vue'
import { activeBackend } from './setup'

export const deviceFilters = [
  'all',
  'active',
  'history',
  'proxy',
  'direct',
  'unknown',
  'ipv4',
  'ipv6',
] as const
export const deviceSorts = ['default', 'speed', 'bytes', 'sessions', 'name', 'ip'] as const
export const newDeviceList = () => ({
  query: '',
  filter: 'all' as (typeof deviceFilters)[number],
  sort: 'default' as (typeof deviceSorts)[number],
  page: 1,
  offset: 0,
})

// Keep just the list position in this tab, never the device snapshot.
export let savedDeviceList = newDeviceList()
export const saveDeviceList = (list: ReturnType<typeof newDeviceList>) => {
  savedDeviceList = { ...list }
}
watch(
  activeBackend,
  () => {
    savedDeviceList = newDeviceList()
  },
  { flush: 'sync' },
)
