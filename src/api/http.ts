import { showNotification } from '@/helper/notification'
import { getUrlFromBackend } from '@/helper/utils'
import { backendLinkEpoch, rejectedClashBackend } from '@/store/backend-link'
import { activeBackend, activeUuid, backendManagerView, openBackendManager } from '@/store/setup'
import type { Backend } from '@/types'
import axios, { type AxiosError, CanceledError } from 'axios'
import { nextTick } from 'vue'
import { isAsclashOwnedRequest } from './asclash-policy'
import { daeBearer, dropDaeSession, ensureDaeSession, isDaePasswordMode } from './dae-auth'

declare module 'axios' {
  interface AxiosRequestConfig {
    daeReauth?: boolean
    dashboardBackendUuid?: string
    dashboardLinkEpoch?: number
  }
}

const matchesBackend = (
  config: { dashboardBackendUuid?: string; baseURL?: string },
  backend: Backend | undefined,
): backend is Backend =>
  !!backend &&
  config.dashboardBackendUuid === backend.uuid &&
  config.baseURL === getUrlFromBackend(backend)

axios.interceptors.request.use(async (config) => {
  const backend = activeBackend.value

  if (backend?.type === 'clash' && rejectedClashBackend.value === backend) {
    throw new CanceledError('Controller rejected this profile’s credentials')
  }

  if (
    config.url === '/upgrade/ui' &&
    (backend?.type !== 'clash' ||
      config.dashboardBackendUuid !== backend.uuid ||
      config.dashboardLinkEpoch !== backendLinkEpoch ||
      config.params != null ||
      config.data != null)
  ) {
    throw new CanceledError('Invalid dashboard update request or session changed')
  }

  if (config.daeReauth && !matchesBackend(config, backend)) {
    throw new CanceledError('Backend changed before retry')
  }

  if (backend?.type !== 'dae' && isAsclashOwnedRequest(config.method, config.url)) {
    throw new CanceledError('This operation is managed by ASClash in LuCI')
  }

  if (backend) {
    config.dashboardBackendUuid = backend.uuid
    config.dashboardLinkEpoch = backendLinkEpoch
    config.baseURL = getUrlFromBackend(backend)

    const token = isDaePasswordMode(backend)
      ? await ensureDaeSession(backend).catch(() => '')
      : backend.password

    if (token) {
      config.headers['Authorization'] = 'Bearer ' + token
    } else {
      delete config.headers['Authorization']
    }
  }
  return config
})

axios.interceptors.response.use(
  null,
  async (
    error: AxiosError<{
      message: string
    }>,
  ) => {
    const backend = activeBackend.value
    const config = error.config

    if (error.status !== 401 || !config || !matchesBackend(config, backend)) throw error

    if (backend.type === 'clash') {
      // Ignore a response for credentials that have since been edited.
      if (
        config.dashboardLinkEpoch === backendLinkEpoch &&
        (config.headers?.Authorization || '') ===
          (backend.password ? 'Bearer ' + backend.password : '')
      ) {
        rejectedClashBackend.value = backend
      }
      throw error
    }

    if (isDaePasswordMode(backend) && !config.daeReauth) {
      const current = daeBearer(backend)

      if (!current || config.headers?.Authorization === `Bearer ${current}`) {
        dropDaeSession(backend)
      }

      try {
        await ensureDaeSession(backend)
        if (activeBackend.value !== backend) throw new CanceledError('Backend changed before retry')

        return await axios.request({ ...config, daeReauth: true })
      } catch (retryError) {
        if (axios.isAxiosError(retryError)) throw retryError
      }
    }

    if (activeBackend.value === backend && activeUuid.value === backend.uuid) {
      const uuid = backend.uuid
      const alreadyEditing =
        backendManagerView.value?.mode === 'edit' && backendManagerView.value.uuid === uuid

      if (!alreadyEditing) {
        openBackendManager({ mode: 'edit', uuid })
        nextTick(() => {
          showNotification({ content: 'unauthorizedTip' })
        })
      }
    }

    return Promise.reject(error)
  },
)
