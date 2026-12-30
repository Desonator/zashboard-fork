import { useStorage } from '@/composables/use-storage'
import { ZASHBOARD_LATEST_RELEASE_API } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { fetchWithLocalCache } from '@/helper/cache'
import { newerDashboardTag } from '@/helper/dashboard-release'
import { dismissNotification, notifyActionPending, showNotification } from '@/helper/notification'
import { notifyRequestError } from '@/helper/request-error'
import { activeBackend } from '@/store/setup'
import { computed, onUnmounted, ref, watch } from 'vue'
import { can } from './backend'
import { backendProbe, upgradeUI, zashboardVersion } from './version'

// Never apply a legacy global opt-in to every controller in the browser.
const preferences = useStorage<Record<string, { enabled?: boolean; applied?: string }>>(
  'setup/dashboard-updates',
  {},
)
const profile = computed(() => activeBackend.value?.uuid)
export const autoUpgradeDashboard = computed({
  get: () => !!profile.value && preferences.value[profile.value]?.enabled === true,
  set: (enabled: boolean) => {
    const id = profile.value
    if (id && can('dashboardUpgrade')) preferences.value[id] = { ...preferences.value[id], enabled }
  },
})
export const dashboardTag = ref('')
export const isUIUpdateAvailable = computed(() =>
  newerDashboardTag(dashboardTag.value, zashboardVersion.value),
)
export const checkingUI = ref(false)
export const isUIUpgrading = ref(false)
export const dashboardConnected = computed(
  () =>
    !!profile.value &&
    backendProbe.value?.uuid === profile.value &&
    backendProbe.value.status === 'connected',
)
let generation = 0
let pendingKey = ''
let reloadTimer: ReturnType<typeof setTimeout> | undefined

export async function installDashboard() {
  const id = profile.value
  if (!id || isUIUpgrading.value || !dashboardConnected.value || !can('dashboardUpgrade')) return
  const owns = captureBackendOperation()
  const tag = dashboardTag.value
  const start = generation
  isUIUpgrading.value = true
  pendingKey = notifyActionPending('upgradeDashboard')
  try {
    await upgradeUI()
    if (start !== generation || !owns()) return
    // Avoid reloading repeatedly if a mirror or a service worker still serves an old build.
    if (tag) preferences.value[id] = { ...preferences.value[id], applied: tag }
    showNotification({ key: pendingKey, content: 'upgradeSuccess', type: 'alert-success' })
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined
      isUIUpgrading.value = false
      if (owns()) window.location.reload()
    }, 1000)
  } catch (error) {
    if (start === generation && owns()) notifyRequestError(error, pendingKey)
  } finally {
    if (start === generation && !reloadTimer) {
      isUIUpgrading.value = false
      if (!owns()) dismissNotification(pendingKey)
    }
  }
}

export async function checkUIUpdate(refresh = false) {
  const id = profile.value
  if (!id || checkingUI.value || !dashboardConnected.value) return
  const owns = captureBackendOperation()
  const start = generation
  checkingUI.value = true
  try {
    const release = await fetchWithLocalCache<{ tag_name?: unknown }>(
      ZASHBOARD_LATEST_RELEASE_API,
      zashboardVersion.value,
      refresh,
    )
    if (start !== generation || !owns()) return
    dashboardTag.value =
      typeof release?.tag_name === 'string' && /^v\d+\.\d+\.\d+$/.test(release.tag_name)
        ? release.tag_name
        : ''
    if (
      !refresh &&
      autoUpgradeDashboard.value &&
      isUIUpdateAvailable.value &&
      preferences.value[id]?.applied !== dashboardTag.value
    )
      void installDashboard()
  } catch {
    if (start === generation) dashboardTag.value = ''
  } finally {
    if (start === generation) checkingUI.value = false
  }
}

export function useDashboardUpdates() {
  function clear() {
    generation++
    clearTimeout(reloadTimer)
    reloadTimer = undefined
    if (pendingKey) dismissNotification(pendingKey)
    pendingKey = ''
    isUIUpgrading.value = false
    checkingUI.value = false
    dashboardTag.value = ''
  }
  watch(activeBackend, clear, { flush: 'sync' })
  watch(
    [activeBackend, dashboardConnected, autoUpgradeDashboard],
    () => {
      if (dashboardConnected.value) void checkUIUpdate()
    },
    { immediate: true },
  )
  const timer = setInterval(() => {
    if (autoUpgradeDashboard.value && document.visibilityState === 'visible') void checkUIUpdate()
  }, 3600000)
  onUnmounted(() => {
    clearInterval(timer)
    clear()
  })
}
