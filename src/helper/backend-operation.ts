import { backendLinkEpoch } from '@/store/backend-link'
import { activeBackend } from '@/store/setup'

// A queued action belongs to the profile and session that started it, even
// when the user switches away and back to the same saved profile.
export const captureBackendOperation = () => {
  const backend = activeBackend.value
  const epoch = backendLinkEpoch
  return () => !!backend && activeBackend.value === backend && backendLinkEpoch === epoch
}
