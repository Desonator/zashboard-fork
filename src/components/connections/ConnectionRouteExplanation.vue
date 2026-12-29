<template>
  <ConnectionDetailSection
    :title="t('connectionRouteTitle')"
    data-testid="connection-route"
  >
    <dt>{{ t('routeClient') }}</dt>
    <dd data-testid="route-source">
      <span
        v-if="label"
        class="block font-medium"
        >{{ label }}</span
      >
      {{ source || t('connectionRouteNotReported') }}
    </dd>
    <dt>{{ t('protocol') }}</dt>
    <dd data-testid="route-network">{{ network || t('connectionRouteNotReported') }}</dd>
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

    <dt>{{ t('routeExit') }}</dt>
    <dd data-testid="route-exit">
      <span
        class="font-medium"
        :class="{ 'text-primary': exit.kind === 'proxy' }"
      >
        {{ t(exitLabels[exit.kind]) }}
      </span>
      <span
        v-if="exit.kind !== 'unknown'"
        class="block"
        >{{ exit.name }}</span
      >
    </dd>
    <template v-if="exit.kind === 'proxy' && exit.provider">
      <dt>{{ t('proxyProvider') }}</dt>
      <dd data-testid="route-provider">{{ exit.provider }}</dd>
    </template>

    <template v-if="route.dnsMode">
      <dt>{{ t('connectionRouteDnsMode') }}</dt>
      <dd data-testid="route-dns-mode">{{ route.dnsMode }}</dd>
    </template>
    <template v-if="route.remoteDestination">
      <dt>{{ t('connectionRouteRemote') }}</dt>
      <dd data-testid="route-remote">{{ route.remoteDestination }}</dd>
    </template>

    <template #footer>
      <details
        v-if="source && (route.domain || route.sniffedDomain)"
        class="border-base-content/10 mt-3 border-t pt-2"
        data-testid="route-comparison"
        @toggle="compare"
      >
        <summary class="text-primary cursor-pointer font-medium">{{ t('routeCompare') }}</summary>
        <p class="text-base-content/70 mt-1 text-xs">{{ t('routeCompareHint') }}</p>
        <ol
          v-if="recent.length"
          class="divide-base-content/10 divide-y"
        >
          <li
            v-for="entry in recent"
            :key="entry.id"
            class="py-2 text-xs break-all"
          >
            <div class="text-base-content/70">
              {{ new Date(entry.start).toLocaleString() }} · {{ entry.network || t('unknown') }}
            </div>
            <div class="my-1 font-medium">
              {{ entry.route.path.join(' → ') || t('connectionRouteNotReported') }}
            </div>
            {{
              [entry.route.rule, entry.route.rulePayload].filter(Boolean).join(' · ') ||
              t('connectionRouteNotReported')
            }}
          </li>
        </ol>
        <p
          v-else
          class="mt-2 text-xs"
        >
          {{ t('routeNoMatches') }}
        </p>
      </details>
      <p class="text-base-content/60 mt-3 text-xs leading-relaxed">
        <span v-if="exit.kind !== 'unknown'">{{ t('routeNodeHint') }} </span>
        {{ t('connectionRouteObservedOnly') }}
      </p>
    </template>
  </ConnectionDetailSection>
</template>

<script setup lang="ts">
import { activeConnections, closedConnections } from '@/assembly/connections'
import { proxyMap } from '@/assembly/proxies/state'
import { explainClashConnectionRoute, recentClashRoutes } from '@/helper/clash-connection-route'
import { inspectClashEgress } from '@/helper/clash-egress'
import { getManualIPLabel } from '@/helper/source-ip'
import type { ClashConnectionRawMessage } from '@/types'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import ConnectionDetailSection from './ConnectionDetailSection.vue'

const props = defineProps<{ connection: ClashConnectionRawMessage }>()
const { t } = useI18n()
const route = computed(() => explainClashConnectionRoute(props.connection))
const source = computed(() => {
  const ip = props.connection.metadata?.sourceIP
  return typeof ip === 'string' && ip.trim() !== '-' ? ip.trim() : ''
})
const label = computed(() => source.value && getManualIPLabel(source.value))
const network = computed(() => {
  const value = props.connection.metadata?.network
  return typeof value === 'string' ? value.trim().toUpperCase() : ''
})
const exit = computed(() => inspectClashEgress(props.connection.chains, proxyMap.value))
const exitLabels = {
  proxy: 'routeProxy',
  direct: 'routeDirect',
  reject: 'routeReject',
  unknown: 'unknown',
} as const
const recent = shallowRef<ReturnType<typeof recentClashRoutes>>([])
const compare = (event: Event) => {
  recent.value = (event.currentTarget as HTMLDetailsElement).open
    ? recentClashRoutes(props.connection, activeConnections.value, closedConnections.value)
    : []
}
</script>
