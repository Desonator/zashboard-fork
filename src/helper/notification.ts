import { LANG } from '@/constant'
import { i18n } from '@/i18n'
import { type Ref } from 'vue'

const t = i18n.global.t

type NotificationType = 'alert-warning' | 'alert-success' | 'alert-error' | 'alert-info' | ''
type NotificationKind = 'warning' | 'success' | 'error' | 'info' | 'neutral'

const NOTIFICATION_ICON_PATHS: Record<NotificationKind, string> = {
  success: 'm4.5 12.75 6 6 9-13.5',
  error: 'M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z',
  warning:
    'M12 9v3.75m9.303 3.376c.866 1.5-.217 3.374-1.948 3.374H4.645c-1.73 0-2.813-1.874-1.948-3.374L10.052 3.37c.866-1.5 3.03-1.5 3.896 0l7.355 12.756ZM12 15.75h.008v.008H12v-.008Z',
  info: 'm11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z',
  neutral:
    'M11.25 4.533A9.707 9.707 0 0 0 6 3c-1.846 0-3.543.507-5 1.395v15.36A9.697 9.697 0 0 1 6 18c1.956 0 3.77.578 5.25 1.566m0-15.033A9.707 9.707 0 0 1 16.5 3c1.846 0 3.543.507 5 1.395v15.36A9.697 9.697 0 0 0 16.5 18a9.707 9.707 0 0 0-5.25 1.566m0-15.033v15.033',
}

const svgNamespace = 'http://www.w3.org/2000/svg'

const createToastIcon = (pathData: string, sizeClass: string, strokeWidth = '2') => {
  const icon = document.createElementNS(svgNamespace, 'svg')
  const path = document.createElementNS(svgNamespace, 'path')
  icon.classList.add(sizeClass)
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('fill', 'none')
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', strokeWidth)
  icon.setAttribute('aria-hidden', 'true')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  path.setAttribute('d', pathData)
  icon.append(path)
  return icon
}

const TOAST_CLASS =
  'app-toast border-base-border bg-base-100/95 pointer-events-auto relative grid w-full items-start gap-x-3 overflow-hidden rounded-xl border p-3 shadow-lg backdrop-blur origin-top-right'

const getNotificationKind = (type: NotificationType): NotificationKind => {
  return type ? (type.replace('alert-', '') as NotificationKind) : 'neutral'
}

const alertMap = new Map<
  string,
  {
    timer: number
    alert: HTMLElement
    progressBar: HTMLElement
    startTime: number
    remainingTime: number
    isPaused: boolean
  }
>()
let toastRef: Ref<HTMLElement> | null = null

export const initNotification = (toast: Ref<HTMLElement>) => {
  toastRef = toast
}

const pauseTimer = (alertKey: string) => {
  const alertData = alertMap.get(alertKey)
  if (alertData && alertData.timer !== -1 && !alertData.isPaused) {
    clearTimeout(alertData.timer)
    alertData.isPaused = true
    alertData.remainingTime = alertData.remainingTime - (Date.now() - alertData.startTime)
    alertData.progressBar.style.animationPlayState = 'paused'
  }
}

const resumeTimer = (alertKey: string) => {
  const alertData = alertMap.get(alertKey)
  if (alertData && alertData.timer !== -1 && alertData.isPaused) {
    alertData.isPaused = false
    alertData.startTime = Date.now()
    alertData.timer = setTimeout(() => {
      alertMap.delete(alertKey)
      removeAlert(alertData.alert)
    }, alertData.remainingTime)
    alertData.progressBar.style.animationPlayState = 'running'
  }
}

const setTimer = (
  alert: HTMLElement,
  timeout: number,
  alertKey?: string,
  progressBar?: HTMLElement | null,
) => {
  let timer = -1

  progressBar?.parentElement?.toggleAttribute('hidden', timeout === 0)

  if (timeout !== 0) {
    if (progressBar) {
      progressBar.style.animation = 'none'
      void progressBar.offsetWidth
      progressBar.style.animation = `progressBar ${timeout}ms linear forwards`
    }

    timer = setTimeout(() => {
      if (alertKey) {
        alertMap.delete(alertKey)
      }
      removeAlert(alert)
    }, timeout)
  }

  if (alertKey && progressBar) {
    alertMap.set(alertKey, {
      alert,
      timer,
      progressBar,
      startTime: Date.now(),
      remainingTime: timeout,
      isPaused: false,
    })
  }
}

const removeAlert = (alert: HTMLElement) => {
  if (alert.classList.contains('is-leaving')) return

  alert.classList.add('is-leaving')
  window.setTimeout(() => alert.remove(), 160)
}

const closeAlert = (alert: HTMLElement, alertKey?: string) => {
  if (alertKey) {
    const alertData = alertMap.get(alertKey)
    if (alertData) {
      clearTimeout(alertData.timer)
      alertMap.delete(alertKey)
    }
  }
  removeAlert(alert)
}

const setAlert = (
  alert: HTMLElement,
  content: string,
  params: Record<string, string>,
  type: NotificationType,
  alertKey: string,
  literal: boolean,
): HTMLElement | null => {
  const kind = getNotificationKind(type)

  alert.className = TOAST_CLASS
  alert.dataset.toastType = kind
  alert.setAttribute('role', kind === 'error' ? 'alert' : 'status')
  alert.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite')

  const accent = document.createElement('div')
  accent.className = 'bg-(--toast-accent) h-full min-h-7 w-1 rounded-full'
  accent.setAttribute('aria-hidden', 'true')

  const icon = document.createElement('div')
  icon.className =
    'bg-(--toast-accent)/12 text-(--toast-accent) grid size-7 place-items-center rounded-lg'
  icon.setAttribute('aria-hidden', 'true')
  icon.append(createToastIcon(NOTIFICATION_ICON_PATHS[kind], 'size-4'))

  const contentDiv = document.createElement('div')
  contentDiv.className = 'app-toast__content'
  const isTranslation = !literal && (i18n.global.te(content) || i18n.global.te(content, LANG.EN_US))
  contentDiv.textContent = isTranslation ? t(content, params) : content

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className =
    'btn btn-circle btn-ghost btn-xs text-base-content/48 hover:bg-base-content/8 hover:text-base-content size-6 min-h-6 p-0'
  closeButton.setAttribute('aria-label', t('close'))
  closeButton.append(createToastIcon('M6 18L18 6M6 6l12 12', 'size-3.5', '1.75'))
  closeButton.addEventListener('click', () => closeAlert(alert, alertKey))

  const progressContainer = document.createElement('div')
  progressContainer.className =
    'bg-base-content/6 absolute right-3 bottom-1 left-3 h-0.5 overflow-hidden rounded-full'

  const progressBar = document.createElement('div')
  progressBar.className = 'bg-(--toast-accent)/55 h-full w-full origin-left rounded-[inherit]'

  progressContainer.appendChild(progressBar)

  alert.replaceChildren(accent, icon, contentDiv, closeButton, progressContainer)

  alert.onmouseenter = () => pauseTimer(alertKey)
  alert.onmouseleave = () => resumeTimer(alertKey)

  return progressBar
}

export const dismissNotification = (key: string) => {
  const alertData = alertMap.get(key)

  if (!alertData) return

  closeAlert(alertData.alert, key)
}

export const notifyActionPending = (label: string) => {
  const key = `action:${label}`

  showNotification({
    key,
    content: 'actionRunning',
    params: { action: t(label) },
    type: 'alert-info',
    timeout: 0,
  })

  return key
}

export const showNotification = ({
  content,
  params = {},
  key,
  type = 'alert-warning',
  timeout = 3000,
  literal = false,
}: {
  content: string
  params?: Record<string, string>
  key?: string
  type?: NotificationType
  timeout?: number
  literal?: boolean
}) => {
  const alertKey = key || content

  if (alertKey && alertMap.has(alertKey)) {
    const { alert, timer } = alertMap.get(alertKey)!
    clearTimeout(timer)

    const progressBar = setAlert(alert, content, params, type, alertKey, literal)
    setTimer(alert, timeout, alertKey, progressBar)
    return
  }

  const alert = document.createElement('div')

  const progressBar = setAlert(alert, content, params, type, alertKey, literal)
  toastRef?.value?.insertBefore(alert, toastRef?.value?.firstChild)
  setTimer(alert, timeout, alertKey, progressBar)
}
