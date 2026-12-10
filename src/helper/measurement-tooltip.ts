import type { Props } from 'tippy.js'

export const measurementTipOptions: Partial<Props> = {
  // Native themed panel, appended to #app-content by useTooltip.
  theme: 'base measurement',
  maxWidth: 'min(22rem, calc(100vw - 24px))',
  interactive: true,
  trigger: 'mouseenter focus',
  touch: false,
  allowHTML: false,
  popperOptions: {
    modifiers: [
      { name: 'flip', options: { fallbackPlacements: ['bottom', 'top'] } },
      { name: 'preventOverflow', options: { padding: 8, altAxis: true } },
    ],
  },
}

export const measurementPanel = (kind: string) => {
  const panel = document.createElement('div')
  panel.className = 'measurement-tooltip'
  panel.dataset.measurementPanel = kind
  return panel
}

export const measurementText = (text: string, style?: 'muted' | 'time') => {
  const element = document.createElement(style === 'time' ? 'time' : 'span')
  if (style) element.classList.add(`measurement-tooltip-${style}`)
  element.textContent = text
  return element
}

export const measurementRow = (...parts: HTMLElement[]) => {
  const row = document.createElement('div')
  row.className = 'measurement-tooltip-row'
  row.append(...parts)
  return row
}
