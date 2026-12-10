<template>
  <div
    v-if="profile"
    class="flex flex-col gap-2"
    data-testid="asclash-luci"
  >
    <div class="flex flex-wrap items-center gap-2">
      <template v-if="links">
        <a
          class="btn btn-ghost btn-xs"
          :href="links.status"
          target="_blank"
          rel="noopener noreferrer"
          >{{ $t('diagLuciStatus') }}</a
        >
        <a
          class="btn btn-ghost btn-xs"
          :href="links.diagnostics"
          target="_blank"
          rel="noopener noreferrer"
          >{{ $t('diagLuciDiagnostics') }}</a
        >
      </template>
      <button
        type="button"
        class="btn btn-ghost btn-xs"
        :aria-expanded="editing"
        @click="toggleEditor"
      >
        {{ $t('diagLuciAddress') }}
      </button>
    </div>
    <form
      v-if="editing"
      class="flex flex-col gap-2"
      @submit.prevent="save"
    >
      <label class="flex flex-col gap-1">
        <span class="text-base-content/65 text-xs">{{ $t('diagLuciAddressHint') }}</span>
        <input
          v-model="draft"
          type="text"
          inputmode="url"
          class="input input-sm w-full"
          placeholder="http://192.168.1.1/cgi-bin/luci"
          autocomplete="off"
          spellcheck="false"
          data-testid="luci-base-input"
        />
      </label>
      <span
        v-if="invalid"
        role="alert"
        class="text-error text-xs"
        >{{ $t('diagLuciAddressInvalid') }}</span
      >
      <button
        type="submit"
        class="btn btn-sm self-start"
      >
        {{ $t('save') }}
      </button>
    </form>
  </div>
</template>

<script setup lang="ts">
import { luciLinks } from '@/helper/asclash-luci'
import { luciBaseByProfile, setLuciBase } from '@/store/luci-links'
import { activeBackend } from '@/store/setup'
import { computed, ref, watch } from 'vue'

const profile = computed(() => {
  const backend = activeBackend.value
  return backend?.type === 'clash' && backend.managedBy === 'asclash' ? backend : undefined
})
const draft = ref('')
const editing = ref(false)
const invalid = ref(false)
const saved = computed(() =>
  profile.value ? (luciBaseByProfile.value[profile.value.uuid] ?? '') : '',
)
const links = computed(() => luciLinks(saved.value))

watch(profile, () => {
  draft.value = ''
  invalid.value = false
  editing.value = false
})

const toggleEditor = () => {
  editing.value = !editing.value
  draft.value = saved.value
  invalid.value = false
}

const save = () => {
  if (!profile.value) return
  invalid.value = !setLuciBase(profile.value.uuid, draft.value)
  if (!invalid.value) editing.value = false
}
</script>
