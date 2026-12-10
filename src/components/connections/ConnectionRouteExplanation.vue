<template>
  <section
    aria-labelledby="connection-route-heading"
    data-testid="connection-route"
    class="border-primary/20 bg-primary/5 rounded-lg border p-3"
  >
    <h3
      id="connection-route-heading"
      class="text-primary mb-3 text-sm font-semibold"
    >
      {{ t('connectionRouteTitle') }}
    </h3>
    <dl class="grid gap-3 text-sm sm:grid-cols-2">
      <div>
        <dt class="text-base-content/65 text-xs">{{ t('connectionRouteTarget') }}</dt>
        <dd
          v-if="route.domain"
          data-testid="route-domain"
          class="mt-1 break-all"
        >
          {{ route.domain }}
        </dd>
        <dd
          v-if="route.destination"
          data-testid="route-destination"
          class="mt-1 font-mono text-xs break-all"
        >
          {{ route.destination }}
        </dd>
        <dd
          v-if="route.sniffedDomain"
          class="mt-1 text-xs break-all"
        >
          <span class="text-base-content/65">{{ t('connectionRouteSniffed') }}:</span>
          {{ route.sniffedDomain }}
        </dd>
        <dd
          v-if="!route.domain && !route.destination && !route.sniffedDomain"
          class="text-base-content/65 mt-1 text-xs"
        >
          {{ t('connectionRouteNotReported') }}
        </dd>
      </div>
      <div>
        <dt class="text-base-content/65 text-xs">{{ t('connectionRouteRule') }}</dt>
        <dd
          data-testid="route-rule"
          class="mt-1 break-all"
        >
          {{ route.rule || t('connectionRouteNotReported') }}
        </dd>
        <dd
          v-if="route.rulePayload"
          data-testid="route-rule-payload"
          class="text-base-content/75 mt-1 font-mono text-xs break-all"
        >
          {{ route.rulePayload }}
        </dd>
      </div>
      <div class="sm:col-span-2">
        <dt class="text-base-content/65 text-xs">{{ t('connectionRouteReportedChain') }}</dt>
        <dd class="mt-1">
          <ol
            v-if="route.path.length"
            data-testid="route-chain"
            class="flex flex-wrap items-baseline gap-1"
          >
            <li
              v-for="(hop, index) in route.path"
              :key="index"
              class="flex min-w-0 items-baseline gap-1"
            >
              <span
                v-if="index"
                class="text-base-content/55 shrink-0"
                aria-hidden="true"
                >→</span
              >
              <span class="bg-base-200 min-w-0 rounded px-1.5 py-0.5 text-xs break-all">{{
                hop
              }}</span>
            </li>
          </ol>
          <span
            v-else
            data-testid="route-chain-unknown"
            class="text-base-content/65 text-xs"
          >
            {{ t('connectionRouteNotReported') }}
          </span>
        </dd>
      </div>
      <div
        v-if="route.dnsMode"
        class="min-w-0"
      >
        <dt class="text-base-content/65 text-xs">{{ t('connectionRouteDnsMode') }}</dt>
        <dd
          data-testid="route-dns-mode"
          class="mt-1 font-mono text-xs break-all"
        >
          {{ route.dnsMode }}
        </dd>
      </div>
      <div
        v-if="route.remoteDestination"
        class="min-w-0"
      >
        <dt class="text-base-content/65 text-xs">{{ t('connectionRouteRemote') }}</dt>
        <dd
          data-testid="route-remote"
          class="mt-1 font-mono text-xs break-all"
        >
          {{ route.remoteDestination }}
        </dd>
      </div>
    </dl>
    <p class="text-base-content/65 mt-3 text-xs leading-relaxed">
      {{ t('connectionRouteObservedOnly') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { explainClashConnectionRoute } from '@/helper/clash-connection-route'
import type { ClashConnectionRawMessage } from '@/types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ connection: ClashConnectionRawMessage }>()
const { t } = useI18n()
const route = computed(() => explainClashConnectionRoute(props.connection))
</script>
