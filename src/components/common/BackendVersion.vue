<template>
  <div class="flex items-center gap-1 overflow-hidden">
    <span
      v-if="isAsclashManaged"
      class="badge badge-sm"
      :title="$t('asclashManagedTip')"
      >ASClash</span
    >
    <img
      v-if="coreBrand.logo"
      :src="coreBrand.logo"
      class="h-4 w-4 rounded-xs"
    />
    <span
      v-if="coreIdentity.type === Core.ClashCompatible"
      class="text-base-content/60 shrink-0 text-xs"
      :title="$t('coreSourceAuto')"
      >Clash API</span
    >
    <span
      v-else-if="coreIdentity.declared"
      class="text-base-content/60 shrink-0 text-xs"
      :title="$t('coreSourceHint')"
      >{{ coreIdentity.type === Core.Prizrak ? 'Prizrak-Core' : 'Mihomo' }}*</span
    >
    <span
      class="text-base-content/60 truncate"
      @mouseenter="checkTruncation"
    >
      {{ version }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { Core, isAsclashManaged } from '@/assembly/backend'
import { coreBrand, coreIdentity, version } from '@/assembly/version'
import { checkTruncation } from '@/helper/tooltip'
</script>
