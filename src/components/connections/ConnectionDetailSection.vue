<template>
  <section
    :aria-label="title"
    class="border-base-content/8 bg-base-200/40 rounded-lg border p-3 text-sm"
  >
    <h3 class="text-primary mb-2 text-sm font-semibold">{{ title }}</h3>
    <dl
      v-if="fieldGrid"
      class="[&>dt]:text-base-content/60 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] [&>dd]:min-w-0 [&>dd]:break-all [&>dt]:min-w-0 [&>dt]:break-words"
    >
      <slot />
    </dl>
    <slot v-else />
    <slot name="footer" />
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ title: string; fieldGrid?: boolean }>(), { fieldGrid: true })
</script>
