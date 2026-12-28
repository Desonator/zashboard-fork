import DaeLogo from '@/assets/images/dae.jpg'
import HonkLogo from '@/assets/images/honk.svg'
import MetacubexLogo from '@/assets/images/metacubex.jpg'
import { MIHOMO, MIHOMO_CHANNEL, ZASHBOARD_LATEST_RELEASE_API } from '@/constant'
import { fetchWithLocalCache } from '@/helper/cache'
import { getRequestErrorMessage } from '@/helper/request-error'
import { autoUpgradeDashboard } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Backend } from '@/types'
import { computed, nextTick, ref } from 'vue'
import { can, core, Core, resetCore } from './backend'
import { fetchCapabilities, resetCapabilities } from './capabilities'
import { driver } from './driver'

export const version = ref()
export const isCoreUpdateAvailable = ref(false)
export const isUIUpdateAvailable = ref(false)
export const zashboardVersion = ref(__APP_VERSION__)

export type BackendProbe = {
  uuid: string
  status: 'probing' | 'connected' | 'failed'
  latency: number
  message: string
  reason?: 'unreachable' | 'unauthorized'
  stale?: boolean
}

export const backendProbe = ref<BackendProbe | undefined>()

const detectCore = (versionString: string): Core => {
  if (/\bhonk\b/i.test(versionString)) return Core.Honk
  if (activeBackend.value?.type === 'dae') return Core.Dae
  if (/prizrak/i.test(versionString)) return Core.Prizrak
  if (!versionString) return Core.Unknown
  return /\bmihomo\b/i.test(versionString) ? Core.Mihomo : Core.ClashCompatible
}

// A bare version from the Clash API cannot distinguish compatible cores.
// A manually declared source changes labels and documentation only, not capabilities.
export const coreIdentity = computed(() => {
  if (core.value === Core.ClashCompatible) {
    const source = activeBackend.value?.coreSource
    if (source === 'mihomo') return { type: Core.Mihomo, declared: true }
    if (source === 'prizrak') return { type: Core.Prizrak, declared: true }
  }
  return { type: core.value, declared: false }
})

export const coreBrand = computed(() => {
  switch (coreIdentity.value.type) {
    case Core.Honk:
      return { logo: HonkLogo, url: 'https://github.com/Glassyiris/honk' }
    case Core.Unknown:
    case Core.ClashCompatible:
      return { logo: null, url: 'https://wiki.metacubex.one/en/api/' }
    case Core.Prizrak:
      return { logo: MetacubexLogo, url: 'https://core.prizrak.app/' }
    case Core.Dae:
      return { logo: DaeLogo, url: 'https://github.com/daeuniverse/dae' }
    default:
      return {
        logo: MetacubexLogo,
        url: MIHOMO_CHANNEL[mihomo.value?.[0] ?? MIHOMO.Meta].url,
      }
  }
})

export const mihomo = computed<[MIHOMO, string] | undefined>(() => {
  if (core.value !== Core.Mihomo) return undefined

  const match = /(alpha-smart|alpha|beta|meta)-?(\w+)/.exec(version.value)
  switch (match?.[1]) {
    case 'alpha':
      return [MIHOMO.Alpha, match[2] ?? version.value]
    case 'alpha-smart':
      return [MIHOMO.Smart, match[2] ?? version.value]
    case 'meta':
      return [MIHOMO.Meta, match[2] ?? version.value]
    default:
      return [MIHOMO.Meta, version.value]
  }
})

export const restartCore = () => driver().system.restartCore()

export const upgradeCore = (channel: 'release' | 'alpha' | 'auto') =>
  driver().system.upgradeCore(channel)

export const upgradeUI = () => driver().system.upgradeUI()

const probeBackendVersion = async (backend: Backend) => {
  const startAt = Date.now()
  let versionString: string

  try {
    versionString = await driver().system.fetchVersion()
  } catch (e) {
    if (activeBackend.value === backend) {
      backendProbe.value = {
        uuid: backend.uuid,
        status: 'failed',
        latency: 0,
        message: getRequestErrorMessage(e),
      }
    }
    throw e
  }

  if (activeBackend.value !== backend) return

  version.value = versionString
  core.value = detectCore(version.value)

  if (backend.type === 'dae') {
    await fetchCapabilities()
  }

  if (activeBackend.value !== backend) return
  backendProbe.value = {
    uuid: backend.uuid,
    status: 'connected',
    latency: Date.now() - startAt,
    message: '',
  }
}

let probe: Promise<void> = Promise.resolve()

export const coreReady = async () => {
  await nextTick()
  await probe
}

export const resetBackendProbe = () => {
  const backend = activeBackend.value
  resetCore()
  resetCapabilities()
  version.value = ''
  isCoreUpdateAvailable.value = false
  backendProbe.value = backend
    ? { uuid: backend.uuid, status: 'probing', latency: 0, message: '' }
    : undefined
}

export const setClashVersion = (value: string) => {
  version.value = value
  core.value = detectCore(value)
}

export const trackCoreProbe = (task: Promise<unknown>) => {
  probe = task.then(
    () => {},
    () => {},
  )
}

export const probeActiveBackend = () => {
  const backend = activeBackend.value
  resetBackendProbe()
  probe = backend ? probeBackendVersion(backend).catch(() => {}) : Promise.resolve()
  return probe
}

export const checkUIUpdate = async () => {
  try {
    const { tag_name } = await fetchWithLocalCache<{ tag_name: string }>(
      ZASHBOARD_LATEST_RELEASE_API,
      zashboardVersion.value,
    )

    isUIUpdateAvailable.value = Boolean(tag_name && tag_name !== `v${zashboardVersion.value}`)

    if (isUIUpdateAvailable.value && autoUpgradeDashboard.value && can('dashboardUpgrade')) {
      upgradeUI().catch(() => {})
    }
  } catch {
    isUIUpdateAvailable.value = false
  }
}
