import type { Backend } from '@/types'
import { shallowRef } from 'vue'

// Bound to the profile object: saving edited credentials creates a new object.
export const rejectedClashBackend = shallowRef<Backend>()

export let backendLinkEpoch = 0
export const nextBackendLinkEpoch = () => ++backendLinkEpoch
