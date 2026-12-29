<template>
  <button
    class="btn btn-soft w-full"
    data-testid="diag-open"
    aria-haspopup="dialog"
    @click="show"
  >
    <SignalIcon class="size-5" />{{ t('panelDiagnostics') }}
  </button>
  <DialogWrapper
    v-model="open"
    :title="t('panelDiagnostics')"
    box-class="max-w-lg"
  >
    <div
      v-if="report"
      data-testid="diag-panel"
      class="flex flex-col gap-3 text-sm"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-base-content/70">{{ t('diagSnapshot') }} · {{ captured }}</span>
        <button
          data-testid="diag-refresh"
          class="btn btn-sm"
          @click="refresh"
        >
          {{ t('refresh') }}
        </button>
      </div>
      <div class="bg-base-200 rounded-xl p-3">
        <div class="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>API · {{ report.driver }}</span>
          <span :class="report.api.status === 'connected' ? 'text-success' : 'text-warning'"
            >{{ t(apiLabels[report.api.status])
            }}<template v-if="report.api.latencyMs !== null">
              · {{ report.api.latencyMs }} ms</template
            ></span
          >
        </div>
        <p
          v-if="report.api.stale"
          class="text-warning"
        >
          {{ t('diagStale') }}
        </p>
        <template v-if="report.streams">
          <p class="text-base-content/70 mt-3 text-xs">WebSocket · {{ t('diagFrame') }}</p>
          <div
            v-for="(stream, key) in report.streams"
            :key="key"
            class="flex flex-wrap justify-between gap-1 pt-1 tabular-nums"
          >
            <span>/{{ key }}</span>
            <span
              >{{ t(streamLabels[stream.status]) }} ·
              {{
                stream.ageSeconds === null ? '—' : t('diagSeconds', { n: stream.ageSeconds })
              }}</span
            >
          </div>
        </template>
        <p
          v-else
          class="mt-2 text-xs"
        >
          {{ t('diagDae') }}
        </p>
      </div>
      <dl class="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 tabular-nums">
        <dt>
          {{ t('connections') }} · {{ t('activeConnections') }} / {{ t('closedConnections') }}
        </dt>
        <dd>{{ report.buffers.active }} / {{ report.buffers.closed }}</dd>
        <dt>{{ t('logs') }}</dt>
        <dd>{{ report.buffers.logs }}</dd>
        <dt>{{ t('diagCache') }} · Ping / IPv6</dt>
        <dd>{{ report.cache.latency }} / {{ report.cache.ipv6 }}</dd>
        <dt>{{ t('diagPending') }} · Ping / IPv6</dt>
        <dd>{{ report.cache.pending }} / {{ report.cache.pendingIPv6 }}</dd>
        <dt>{{ t('diagSmart') }}</dt>
        <dd>{{ report.cache.smartGroups }}</dd>
        <dt>{{ t('diagStorage') }} · local / session</dt>
        <dd>{{ report.storage.local ?? '—' }} / {{ report.storage.session ?? '—' }}</dd>
      </dl>
      <p
        v-if="report.buffers.logsPaused || report.buffers.connectionsPaused"
        class="text-warning"
      >
        {{ t('summaryPaused') }} ·
        {{
          [
            report.buffers.connectionsPaused && t('connections'),
            report.buffers.logsPaused && t('logs'),
          ]
            .filter(Boolean)
            .join(', ')
        }}
      </p>
      <p class="text-base-content/70 text-xs">{{ t('diagHint') }}</p>
      <details>
        <summary class="cursor-pointer">{{ t('diagPreview') }}</summary>
        <pre
          class="bg-base-200 mt-2 max-h-60 overflow-auto rounded-xl p-2 text-xs"
          data-testid="diag-json"
          >{{ json }}</pre>
      </details>
      <button
        class="btn btn-primary"
        data-testid="diag-export"
        @click="download"
      >
        {{ t('diagSave') }}
      </button>
    </div>
  </DialogWrapper>
</template>
<script setup lang="ts">
import { diagnosticReport } from '@/assembly/diagnostics'
import { backendProbe } from '@/assembly/version'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import { activeBackend } from '@/store/setup'
import { SignalIcon } from '@heroicons/vue/24/outline'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const apiLabels = {
  connected: 'backendReachable',
  probing: 'backendConnecting',
  failed: 'backendUnreachable',
  unauthorized: 'backendCredentialsRejected',
  unknown: 'unknown',
} as const
const streamLabels = {
  open: 'backendReachable',
  connecting: 'backendConnecting',
  closed: 'backendUnreachable',
  inactive: 'diagInactive',
} as const
const open = ref(false)
const captured = ref('')
const report = shallowRef<ReturnType<typeof diagnosticReport>>()
const json = computed(() => JSON.stringify(report.value, null, 2))
const refresh = () => {
  report.value = diagnosticReport()
  captured.value = new Date().toLocaleTimeString()
}
const show = () => {
  refresh()
  open.value = true
}
watch(
  activeBackend,
  () => {
    open.value = false
    report.value = undefined
  },
  { flush: 'sync' },
)
watch(
  () => backendProbe.value?.status,
  () => {
    if (open.value) refresh()
  },
  { flush: 'post' },
)
const download = () => {
  if (!report.value) return
  const url = URL.createObjectURL(new Blob([json.value], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'zashboard-diagnostics.json'
  link.click()
  URL.revokeObjectURL(url)
}
</script>
