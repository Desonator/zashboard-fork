<template>
  <details
    class="bg-base-200/60 mt-3 rounded-xl p-3 text-sm"
    data-testid="exit-history"
    @toggle="expanded = ($event.currentTarget as HTMLDetailsElement).open"
  >
    <summary class="text-primary cursor-pointer font-medium">{{ t('exitHistory') }}</summary>
    <template v-if="expanded">
      <p class="text-base-content/70 my-2 text-xs">{{ t('exitHistoryHint') }}</p>
      <div class="divide-base-content/10 divide-y">
        <button
          type="button"
          v-for="row in history"
          :key="row.connection.id"
          data-testid="exit-run"
          :data-count="row.count"
          :data-changed="String(row.changed)"
          class="hover:bg-base-100 flex w-full flex-col items-start gap-1 rounded-lg p-2 text-left"
          @click="handlerInfo(row.connection)"
        >
          <span class="text-base-content/70 text-xs tabular-nums">
            <template v-if="row.oldest !== row.time">{{ stamp(row.oldest) }} — </template
            >{{ stamp(row.time) }}
          </span>
          <span class="flex w-full flex-wrap items-center gap-2">
            <span class="min-w-0 font-medium break-all">{{
              row.exit.kind === 'unknown' ? t('unknown') : row.exit.name
            }}</span>
            <span
              v-if="row.exit.kind === 'proxy' && row.exit.provider"
              class="text-base-content/70 text-xs break-all"
              >{{ row.exit.provider }}</span
            >
            <span
              v-if="row.ambiguous"
              class="text-warning text-xs"
              >{{ t('exitSimultaneous') }}</span
            >
            <span
              v-else-if="row.changed"
              class="text-primary text-xs"
              >{{ t('exitChanged') }}</span
            >
            <span class="ml-auto text-xs whitespace-nowrap">× {{ row.count }} →</span>
          </span>
        </button>
      </div>
      <p v-if="!history.length">{{ t('noData') }}</p>
    </template>
  </details>
</template>
<script setup lang="ts">
import { useConnections } from '@/composables/use-connections'
import { exitHistory } from '@/helper/clash-egress'
import type { Connection } from '@/types'
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ sessions: { connection: Connection }[] }>()
const expanded = ref(false)
const history = computed(() => (expanded.value ? exitHistory(props.sessions) : []))
const { t } = useI18n()
const { handlerInfo } = useConnections()
const stamp = (time: number) => new Date(time).toLocaleString()
</script>
