<template>
  <ConnectionDetailSection
    :title="t('connectionRouteTitle')"
    data-testid="connection-route"
  >
    <dt>{{ t('connectionRouteTarget') }}</dt>
    <dd>
      <span
        v-if="route.domain"
        data-testid="route-domain"
        class="block"
      >
        {{ route.domain }}
      </span>
      <span
        v-if="route.destination"
        data-testid="route-destination"
        class="block"
      >
        {{ route.destination }}
      </span>
      <span v-if="!route.domain && !route.destination">
        {{ t('connectionRouteNotReported') }}
      </span>
    </dd>

    <template v-if="route.sniffedDomain">
      <dt>{{ t('connectionRouteSniffed') }}</dt>
      <dd>{{ route.sniffedDomain }}</dd>
    </template>

    <dt>{{ t('connectionRouteRule') }}</dt>
    <dd>
      <span data-testid="route-rule">{{ route.rule || t('connectionRouteNotReported') }}</span>
      <template v-if="route.rulePayload">
        <span v-if="route.rule">: </span>
        <span data-testid="route-rule-payload">{{ route.rulePayload }}</span>
      </template>
    </dd>

    <dt>{{ t('connectionRouteReportedChain') }}</dt>
    <dd>
      <ol
        v-if="route.path.length"
        data-testid="route-chain"
        class="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5"
      >
        <li
          v-for="(hop, index) in route.path"
          :key="index"
          class="flex min-w-0 items-baseline gap-1.5"
        >
          <span
            v-if="index"
            class="text-base-content/60 shrink-0"
            aria-hidden="true"
            >→</span
          >
          <span class="min-w-0 break-all">{{ hop }}</span>
        </li>
      </ol>
      <span
        v-else
        data-testid="route-chain-unknown"
        >{{ t('connectionRouteNotReported') }}</span
      >
    </dd>

    <template v-if="route.dnsMode">
      <dt>{{ t('connectionRouteDnsMode') }}</dt>
      <dd data-testid="route-dns-mode">{{ route.dnsMode }}</dd>
    </template>
    <template v-if="route.remoteDestination">
      <dt>{{ t('connectionRouteRemote') }}</dt>
      <dd data-testid="route-remote">{{ route.remoteDestination }}</dd>
    </template>

    <template #footer>
      <div class="mt-3 flex flex-wrap gap-1">
        <button
          v-for="criterion in filters"
          :key="criterion.kind"
          :data-testid="'route-filter-by-' + criterion.kind"
          class="btn btn-ghost btn-xs h-auto min-h-6 whitespace-normal"
          type="button"
          @click="filterBy(criterion)"
        >
          {{ t(filterActionKey[criterion.kind]) }}
        </button>
        <button
          data-testid="route-copy-report"
          class="btn btn-ghost btn-xs h-auto min-h-6 whitespace-normal"
          type="button"
          @click="copyReport"
        >
          {{ t('connectionRouteCopyRedacted') }}
        </button>
      </div>
      <textarea
        v-if="manualReport"
        ref="reportField"
        :value="manualReport"
        :aria-label="t('connectionRouteCopyManually')"
        class="textarea textarea-bordered mt-2 w-full text-xs"
        rows="4"
        readonly
      />
      <p class="text-base-content/60 mt-3 text-xs leading-relaxed">
        {{ t('connectionRouteObservedOnly') }}
      </p>
    </template>
  </ConnectionDetailSection>
</template>

<script setup lang="ts">
import {
  connectionRouteCriterion,
  createPrivateConnectionRouteReport,
  explainClashConnectionRoute,
  type ConnectionRouteCriterion,
} from '@/helper/clash-connection-route'
import { showNotification } from '@/helper/notification'
import { setConnectionRouteFilter } from '@/store/connections'
import type { ClashConnectionRawMessage } from '@/types'
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ConnectionDetailSection from './ConnectionDetailSection.vue'

const props = defineProps<{ connection: ClashConnectionRawMessage }>()
const emit = defineEmits<{ filter: [] }>()
const { t } = useI18n()
const route = computed(() => explainClashConnectionRoute(props.connection))
const filterActionKey = {
  domain: 'connectionRouteFilterDomain',
  rule: 'connectionRouteFilterRule',
  outbound: 'connectionRouteFilterOutbound',
} as const
const filters = computed(() =>
  (['domain', 'rule', 'outbound'] as const).flatMap((kind) => {
    const criterion = connectionRouteCriterion(route.value, kind)
    return criterion ? [criterion] : []
  }),
)
const filterBy = (criterion: ConnectionRouteCriterion) => {
  setConnectionRouteFilter(criterion)
  emit('filter')
}

const manualReport = ref('')
const reportField = ref<HTMLTextAreaElement>()
const copyReport = async () => {
  const report = createPrivateConnectionRouteReport(route.value)
  try {
    await navigator.clipboard.writeText(report)
    manualReport.value = ''
    showNotification({ content: 'copySuccess', type: 'alert-success', timeout: 2000 })
  } catch {
    // HTTP on a LAN may not have the secure Clipboard API. Never claim success
    // in this case; offer a selectable copy of the same redacted report.
    manualReport.value = report
    await nextTick()
    reportField.value?.focus()
    reportField.value?.select()
  }
}
</script>
