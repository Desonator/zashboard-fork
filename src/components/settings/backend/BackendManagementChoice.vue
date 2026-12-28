<template>
  <main class="bg-base-200/50 flex h-full w-full items-center justify-center overflow-auto">
    <section
      class="border-base-border bg-base-100 mx-4 flex w-full max-w-md flex-col gap-4 rounded-xl border p-6"
      aria-labelledby="management-title"
      data-management-choice
    >
      <h1
        id="management-title"
        class="text-lg font-semibold"
      >
        {{ $t('backendManagementChoice') }}
      </h1>
      <p class="text-base-content/70 text-sm">{{ $t('backendManagementChoiceHint') }}</p>
      <div
        v-if="activeBackend"
        class="text-base-content/60 text-xs break-all"
      >
        {{ getLabelFromBackend(activeBackend) }} · {{ getHostFromBackend(activeBackend) }}
      </div>
      <button
        class="btn btn-outline flex h-auto min-h-12 flex-col items-start py-2 text-left"
        data-management-mode="asclash"
        @click="$emit('choose', true)"
      >
        {{ $t('asclashManaged') }}
        <span class="text-base-content/60 text-xs font-normal whitespace-normal">
          {{ $t('asclashManagedTip') }}
        </span>
      </button>
      <button
        class="btn btn-outline flex h-auto min-h-12 flex-col items-start py-2 text-left"
        data-management-mode="standalone"
        @click="$emit('choose', false)"
      >
        {{ $t('backendStandalone') }}
        <span class="text-base-content/60 text-xs font-normal whitespace-normal">
          {{ $t('backendStandaloneHint') }}
        </span>
      </button>
      <button
        class="btn btn-ghost btn-sm"
        @click="openBackendManager()"
      >
        {{ $t('manageBackends') }}
      </button>
      <LanguageSelect />
    </section>
  </main>
</template>

<script setup lang="ts">
import LanguageSelect from '@/components/settings/general/LanguageSelect.vue'
import { getHostFromBackend, getLabelFromBackend } from '@/helper/utils'
import { activeBackend, openBackendManager } from '@/store/setup'

defineEmits<{ choose: [managed: boolean] }>()
</script>
