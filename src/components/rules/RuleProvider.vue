<template>
  <div class="hover:bg-base-200/40 px-4 py-2.5 sm:flex sm:items-center sm:gap-4">
    <div class="flex min-w-0 items-center gap-2 sm:flex-1">
      <span
        v-if="index !== undefined"
        class="text-base-content/50 shrink-0 text-xs tabular-nums"
        >{{ index }}</span
      >
      <span :class="['min-w-0 text-sm', summary ? 'wrap-anywhere' : 'truncate']">
        <HighlightText
          :text="ruleProvider.name"
          :filter="summary ? '' : rulesFilter"
        />
      </span>
      <span class="text-base-content/50 shrink-0 text-xs tabular-nums">
        · {{ ruleProvider.ruleCount }} {{ $t('rules') }}
      </span>
    </div>
    <div
      class="text-base-content/50 mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs wrap-anywhere sm:mt-0"
    >
      <span v-if="ruleProvider.behavior">
        <HighlightText
          :text="ruleProvider.behavior"
          :filter="summary ? '' : rulesFilter"
        />
      </span>
      <span v-if="ruleProvider.behavior && ruleProvider.vehicleType">·</span>
      <span v-if="ruleProvider.vehicleType">
        <HighlightText
          :text="ruleProvider.vehicleType"
          :filter="summary ? '' : rulesFilter"
        />
      </span>
    </div>
    <div class="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 sm:mt-0">
      <ProviderFreshness
        :updated-at="ruleProvider.updatedAt"
        :vehicle-type="ruleProvider.vehicleType"
        class="text-xs"
      />
      <button
        v-if="!summary && ruleProvider.vehicleType !== 'Inline' && can('ruleProviderUpdate')"
        :class="
          twMerge('btn btn-circle btn-ghost btn-xs shrink-0', isUpdating ? 'animate-spin' : '')
        "
        @click="updateRuleProviderClickHandler"
      >
        <ArrowPathIcon class="h-3.5 w-3.5 opacity-60" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { can } from '@/assembly/backend'
import { rulesFilter } from '@/store/rules'
import { updateRuleProvider } from '@/assembly/rules'
import HighlightText from '@/components/common/HighlightText.vue'
import { useBounceOnVisible } from '@/composables/use-bounce-on-visible'
import { notifyRequestError } from '@/helper/request-error'
import ProviderFreshness from '@/components/common/ProviderFreshness.vue'
import { fetchRules } from '@/assembly/rules'
import type { RuleProvider } from '@/types'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import { twMerge } from 'tailwind-merge'
import { ref } from 'vue'
const isUpdating = ref(false)
const props = defineProps<{
  ruleProvider: RuleProvider
  index?: number
  summary?: boolean
}>()

const updateRuleProviderClickHandler = async () => {
  if (isUpdating.value) return

  isUpdating.value = true
  try {
    await updateRuleProvider(props.ruleProvider.name)
    await fetchRules()
  } catch (e) {
    notifyRequestError(e)
  } finally {
    isUpdating.value = false
  }
}

useBounceOnVisible()
</script>
