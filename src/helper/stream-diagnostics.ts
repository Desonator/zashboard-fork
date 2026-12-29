const channels = ['connections', 'traffic', 'memory', 'logs'] as const
export type ClashChannel = (typeof channels)[number]

// One slot per channel. A late close must not remove a newer subscription.
const slots = new Map<
  ClashChannel,
  () => { status: 'open' | 'connecting' | 'closed'; ageSeconds: number | null }
>()

export const trackChannel = (channel: ClashChannel, readyState: () => number) => {
  let lastFrame: number | undefined
  const read = () => {
    const state = readyState()
    const status =
      state === 1 ? ('open' as const) : state === 0 ? ('connecting' as const) : ('closed' as const)
    return {
      status,
      ageSeconds:
        status === 'open' && lastFrame !== undefined
          ? Math.max(0, Math.floor((Date.now() - lastFrame) / 1000))
          : null,
    }
  }
  slots.set(channel, read)
  return {
    opened: () => {
      lastFrame = undefined
    },
    received: () => {
      lastFrame = Date.now()
    },
    dispose: () => {
      if (slots.get(channel) === read) slots.delete(channel)
    },
  }
}

export const streamSnapshot = () =>
  Object.fromEntries(
    channels.map((channel) => [
      channel,
      slots.get(channel)?.() ?? { status: 'inactive' as const, ageSeconds: null },
    ]),
  )
