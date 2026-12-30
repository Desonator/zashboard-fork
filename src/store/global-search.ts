import { ref, watch } from 'vue'
import { activeBackend } from './setup'

export const searchOpen = ref(false)
watch(
  activeBackend,
  () => {
    searchOpen.value = false
  },
  { flush: 'sync' },
)
