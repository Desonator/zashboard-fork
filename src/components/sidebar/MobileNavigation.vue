<template>
  <span
    v-if="activeIndex >= 0"
    class="tab-bar-indicator"
    :style="{ '--tab-count': pinnedRoutes.length + 1, '--tab-index': activeIndex }"
  />
  <button
    v-for="r in pinnedRoutes"
    :key="r"
    class="tab-bar-item"
    :data-tab="r"
    :aria-label="t(r)"
    :aria-current="r === route.name ? 'page' : undefined"
    @click="go(r)"
  >
    <component
      :is="ROUTE_ICON_MAP[r]"
      class="tab-bar-icon"
    />
    <span class="tab-bar-label">{{ r === ROUTE_NAME.connections ? t('navSessions') : t(r) }}</span>
  </button>
  <button
    ref="more"
    class="tab-bar-item"
    data-tab="more"
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-current="activeIndex === pinnedRoutes.length ? 'page' : undefined"
    @click="showMore"
  >
    <EllipsisHorizontalIcon class="tab-bar-icon" />
    <span class="tab-bar-label">{{ t('navMore') }}</span>
  </button>
  <DialogWrapper
    v-model="open"
    :title="t(editing ? 'navQuick' : 'navMore')"
    box-class="max-w-md"
  >
    <div
      v-if="!editing"
      class="flex flex-col gap-2"
    >
      <button
        type="button"
        data-testid="global-open"
        :aria-label="t('globalSearch')"
        class="btn btn-soft min-h-11 shrink-0 justify-start"
        @click="showSearch"
      >
        <MagnifyingGlassIcon class="size-5" /><span>{{ t('globalSearch') }}</span>
      </button>
      <button
        v-for="r in extraRoutes"
        :key="r"
        :data-extra="r"
        :aria-current="r === route.name ? 'page' : undefined"
        class="btn btn-soft min-h-11 justify-start"
        :class="r === route.name && 'btn-primary'"
        @click="go(r)"
      >
        <component
          :is="ROUTE_ICON_MAP[r]"
          class="size-5"
        />{{ t(r) }}
      </button>
      <button
        class="btn btn-ghost mt-2 min-h-11"
        data-testid="edit-navigation"
        @click="customize"
      >
        <AdjustmentsHorizontalIcon class="size-5" />{{ t('customize') }}
      </button>
    </div>
    <div v-else>
      <p class="text-base-content/70 mb-2 text-sm">{{ t('navHint') }}</p>
      <div
        v-for="(r, i) in choices"
        :key="r"
        class="flex items-center gap-1"
      >
        <button
          class="btn btn-ghost h-11 min-w-0 flex-1 justify-start px-2"
          :data-pin="r"
          :aria-pressed="i < draft.length"
          :disabled="i >= draft.length && draft.length >= defaultPins.length"
          @click="toggle(r)"
        >
          <span
            class="flex size-6 items-center justify-center rounded-full"
            :class="i < draft.length ? 'bg-primary text-primary-content' : 'bg-base-200'"
            >{{ i < draft.length ? i + 1 : '+' }}</span
          >
          {{ t(r) }}
        </button>
        <template v-if="i < draft.length">
          <button
            class="btn btn-ghost size-11"
            :data-up="r"
            :aria-label="t(r) + ' · ' + t('moveUp')"
            :disabled="i === 0"
            @click="move(i, -1)"
          >
            <ChevronUpIcon class="size-4" />
          </button>
          <button
            class="btn btn-ghost size-11"
            :aria-label="t(r) + ' · ' + t('moveDown')"
            :disabled="i === draft.length - 1"
            @click="move(i, 1)"
          >
            <ChevronDownIcon class="size-4" />
          </button>
        </template>
      </div>
      <div class="mt-3 flex gap-2">
        <button
          class="btn flex-1"
          data-testid="reset-navigation"
          @click="draft = [...defaultPins]"
        >
          {{ t('reset') }}
        </button>
        <button
          class="btn btn-primary flex-1"
          :disabled="!draft.length"
          data-testid="save-navigation"
          @click="save"
        >
          {{ t('save') }}
        </button>
      </div>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import { searchOpen } from '@/store/global-search'
import { MagnifyingGlassIcon } from '@heroicons/vue/24/outline'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import { ROUTE_ICON_MAP, ROUTE_NAME } from '@/constant'
import { defaultPins, extraRoutes, pinnedRoutes, renderRoutes } from '@/helper'
import { mobileNavigation } from '@/store/settings'
import {
  AdjustmentsHorizontalIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  EllipsisHorizontalIcon,
} from '@heroicons/vue/24/outline'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const more = ref<HTMLButtonElement>()
const open = ref(false)
const editing = ref(false)
const draft = ref<ROUTE_NAME[]>([])
const activeIndex = computed(() =>
  extraRoutes.value.some((r) => r === route.name)
    ? pinnedRoutes.value.length
    : pinnedRoutes.value.findIndex((r) => r === route.name),
)
const choices = computed(() => [
  ...draft.value,
  ...renderRoutes.value.filter((r) => !draft.value.includes(r)),
])
const showSearch = () => {
  open.value = false
  searchOpen.value = true
}
const showMore = () => {
  editing.value = false
  open.value = true
}
const customize = () => {
  draft.value = [...pinnedRoutes.value]
  editing.value = true
}
const go = (name: ROUTE_NAME) => {
  open.value = false
  router.push({ name, replace: true })
}
const toggle = (r: ROUTE_NAME) => {
  draft.value = draft.value.includes(r)
    ? draft.value.filter((name) => name !== r)
    : [...draft.value, r]
}
const move = (index: number, offset: number) => {
  const [item] = draft.value.splice(index, 1)
  draft.value.splice(index + offset, 0, item)
}
const save = () => {
  mobileNavigation.value = [...draft.value]
  open.value = false
}
watch([renderRoutes, () => route.name], () => {
  open.value = false
})
watch(
  open,
  (value) => {
    if (!value) more.value?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)
</script>
