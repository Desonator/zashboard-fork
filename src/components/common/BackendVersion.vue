<template>
  <div class="flex items-center gap-1 overflow-hidden">
    <span
      v-if="isAsclashManaged"
      class="badge badge-sm"
      :title="$t('asclashManagedTip')"
      >ASClash</span
    >
    <img
      :src="coreBrand.logo"
      class="h-4 w-4 rounded-xs"
    />
    <span
      class="text-base-content/60 truncate"
      @mouseenter="checkTruncation"
    >
      {{ version }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { isAsclashManaged } from '@/assembly/backend'
import { coreBrand, version } from '@/assembly/version'
import { checkTruncation } from '@/helper/tooltip'
</script>
