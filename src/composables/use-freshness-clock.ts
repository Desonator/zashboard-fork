import { createSharedComposable, useTimestamp } from '@vueuse/core'

// One client-side clock for all visible timestamps; no API requests.
export const useFreshnessClock = createSharedComposable(() => useTimestamp({ interval: 30_000 }))
