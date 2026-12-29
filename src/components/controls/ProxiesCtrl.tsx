import { can } from '@/assembly/backend'
import { configs, updateConfigs } from '@/assembly/config'
import {
  allProxiesLatencyTest,
  fetchProxies,
  hasSmartGroup,
  lastMassProbe,
  massModes,
  proxyGroupList,
  proxyProviederList,
  updateProxyProvider,
  type MassMode,
} from '@/assembly/proxies'
import { useCtrlsBar } from '@/composables/use-ctrls-bar'
import { PROXY_SORT_TYPE, PROXY_TAB_TYPE, ROUTE_NAME, SETTINGS_MENU_KEY } from '@/constant'
import { proxyTabs, renderProxiesPageItems } from '@/helper/proxies'
import { isProxyNodeSearchMode, toggleProxySearchMode } from '@/helper/proxy-search'
import { getMinCardWidth } from '@/helper/utils'
import { proxiesFilter, proxiesTabShow } from '@/store/proxies'
import { isProxyFolderModeActive } from '@/store/proxy-folders'
import {
  automaticDisconnection,
  collapseGroupMap,
  disableProxiesPageTextSelect,
  displayFinalOutbound,
  displaySmartStatusBar,
  displaySmartTopNodes,
  groupProxiesByProvider,
  hideUnavailableProxies,
  manageHiddenGroup,
  minProxyCardWidth,
  proxyCardSize,
  proxySortType,
  twoColumnProxyGroup,
  useSmartGroupSort,
} from '@/store/settings'
import { activeBackend } from '@/store/setup'
import {
  ArrowPathIcon,
  BoltIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  GlobeAltIcon,
  RectangleGroupIcon,
  RectangleStackIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/vue/24/outline'
import every from 'lodash/every.js'
import { computed, defineComponent, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import CtrlsBar from '../common/CtrlsBar.vue'
import DialogWrapper from '../common/DialogWrapper.vue'
import SegmentedControl from '../common/SegmentedControl.vue'
import SelectInput from '../common/SelectInput.vue'
import TextInput from '../common/TextInput.vue'
import DaeEntryModal from '../proxies/DaeEntryModal.vue'

export default defineComponent({
  name: 'ProxiesCtrl',
  setup() {
    const { t } = useI18n()
    const router = useRouter()
    const isUpgrading = ref(false)
    const isAllLatencyTesting = ref(false)
    const menuOpen = ref(false)
    watch([activeBackend, proxiesTabShow], () => {
      menuOpen.value = false
    })
    const settingsModel = ref(false)
    const entryManagerModel = ref(false)
    const { isLargeCtrlsBar } = useCtrlsBar()
    const handlerClickUpdateAllProviders = async () => {
      if (isUpgrading.value) return
      isUpgrading.value = true
      try {
        await Promise.all(
          proxyProviederList.value.map((provider) => updateProxyProvider(provider.name)),
        )
        await fetchProxies()
        isUpgrading.value = false
      } catch {
        await fetchProxies()
        isUpgrading.value = false
      }
    }

    const showTabs = computed(() => proxyTabs.value.length > 1)

    const foldersUiVisible = computed(
      () => isProxyFolderModeActive.value && proxiesTabShow.value === PROXY_TAB_TYPE.PROXIES,
    )

    const defaultModes = ['direct', 'rule', 'global']
    const modeList = computed(() => {
      return configs.value?.['mode-list'] || configs.value?.['modes'] || defaultModes
    })
    const needTranslateModes = computed(() => {
      return every(modeList.value, (mode) => defaultModes.includes(mode.toLowerCase()))
    })

    const handlerModeChange = (mode: string) => {
      updateConfigs({ mode })
    }

    // Resolve a hold on release. Only the click starts work, so a long
    // press never fires both the forced and ordinary action.
    let pressedAt: number | undefined
    let held = false
    const cancelPress = () => {
      pressedAt = undefined
      held = false
    }
    const handlerClickLatencyTestAll = async (event: MouseEvent) => {
      const force = event.shiftKey || (event.detail > 0 && held)
      cancelPress()
      return runMass(force ? 'full' : 'all')
    }
    const runMass = async (mode: MassMode) => {
      if (isAllLatencyTesting.value) return
      menuOpen.value = false
      isAllLatencyTesting.value = true
      try {
        await allProxiesLatencyTest(mode)
      } finally {
        isAllLatencyTesting.value = false
      }
    }

    const hasNotCollapsed = computed(() => {
      return renderProxiesPageItems.value.some((name) => collapseGroupMap.value[name])
    })

    const handlerClickToggleCollapse = () => {
      collapseGroupMap.value = Object.fromEntries(
        renderProxiesPageItems.value.map((name) => [name, !hasNotCollapsed.value]),
      )
    }

    const handlerResetProxyCardWidth = () => {
      minProxyCardWidth.value = getMinCardWidth(proxyCardSize.value)
    }

    const tabsWithNumbers = computed(() => {
      return proxyTabs.value.map((type) => {
        return {
          type,
          count:
            type === PROXY_TAB_TYPE.PROXIES
              ? proxyGroupList.value.length
              : type === PROXY_TAB_TYPE.PROVIDER
                ? proxyProviederList.value.length
                : undefined,
        }
      })
    })
    return () => {
      const tabs = (
        <SegmentedControl
          modelValue={proxiesTabShow.value}
          onUpdate:modelValue={(value) => (proxiesTabShow.value = value as PROXY_TAB_TYPE)}
          options={tabsWithNumbers.value.map(({ type, count }) => ({
            value: type,
            label: t(
              type === PROXY_TAB_TYPE.PROVIDER && !isLargeCtrlsBar.value
                ? 'catalogProviders'
                : type,
            ),
            count,
          }))}
        />
      )
      if (proxiesTabShow.value === PROXY_TAB_TYPE.SERVERS)
        return (
          <CtrlsBar solid>
            <div class="p-2">{tabs}</div>
          </CtrlsBar>
        )
      const manageEntriesIcon = (can('entryManage') || can('groupConfigPatch')) && (
        <>
          <button
            class="btn btn-circle btn-sm"
            title={t('daeEntries')}
            onClick={() => (entryManagerModel.value = true)}
          >
            <RectangleStackIcon class="h-4 w-4" />
          </button>
          <DaeEntryModal v-model={entryManagerModel.value} />
        </>
      )
      const upgradeAllIcon = proxiesTabShow.value === PROXY_TAB_TYPE.PROVIDER &&
        can('proxyProviderUpdate') && (
          <button
            class="btn btn-circle btn-sm"
            onClick={handlerClickUpdateAllProviders}
          >
            <ArrowPathIcon class={['h-4 w-4', isUpgrading.value && 'animate-spin']} />
          </button>
        )
      const modeSelect = configs.value && can('configPatch') && (
        <SelectInput
          class={['select select-sm', isLargeCtrlsBar.value ? 'min-w-40' : 'min-w-24']}
          modelValue={configs.value.mode}
          onUpdate:modelValue={(value) => (configs.value!.mode = value as string)}
          onChange={(value) => handlerModeChange(value as string)}
          options={modeList.value.map((value) => ({
            value,
            label: needTranslateModes.value ? t(value.toLowerCase()) : value,
          }))}
        />
      )
      const sort = (
        <SelectInput
          class={['select select-sm']}
          modelValue={proxySortType.value}
          onUpdate:modelValue={(value) => (proxySortType.value = value as PROXY_SORT_TYPE)}
          options={Object.values(PROXY_SORT_TYPE).map((value) => ({
            value,
            label: t(value),
          }))}
        />
      )

      const previous = lastMassProbe.value
      const latencyTestAll = can('latencyTest') && (
        <div class="flex shrink-0 items-center">
          <button
            class="btn btn-circle btn-sm"
            data-testid="test-all-proxies"
            aria-label={t('testAllProxyNodes')}
            title={t('testAllProxyNodes') + ' · ' + t('forceProbeHint')}
            aria-description={t('forceProbeHint')}
            onPointerdown={(event: PointerEvent) => {
              cancelPress()
              if (event.isPrimary && event.button === 0) pressedAt = event.timeStamp
            }}
            onPointerup={(event: PointerEvent) => {
              held = pressedAt !== undefined && event.timeStamp - pressedAt >= 600
              pressedAt = undefined
            }}
            onPointercancel={cancelPress}
            onPointerleave={() => {
              // Touch releases implicit capture before dispatching the click.
              if (pressedAt !== undefined) cancelPress()
            }}
            onContextmenu={(event: MouseEvent) => {
              if (pressedAt !== undefined) event.preventDefault()
            }}
            onClick={handlerClickLatencyTestAll}
          >
            {isAllLatencyTesting.value ? (
              <span class="loading loading-spinner loading-sm"></span>
            ) : (
              <BoltIcon class="h-4 w-4" />
            )}
          </button>
          {can('independentLatency') && can('nodeLatencyTest') && (
            <>
              <button
                class="btn btn-ghost btn-sm w-7 px-1"
                type="button"
                aria-haspopup="dialog"
                data-testid="probe-menu-open"
                title={t('massTitle')}
                aria-label={t('massTitle')}
                onClick={() => (menuOpen.value = true)}
              >
                <ChevronDownIcon class="size-4" />
              </button>
              <DialogWrapper
                v-model={menuOpen.value}
                title={t('massTitle')}
                boxClass="max-w-md"
              >
                <div class="flex flex-col gap-2">
                  {(Object.keys(massModes) as MassMode[]).map((mode) => (
                    <button
                      key={mode}
                      class={[
                        'btn h-auto min-h-10 justify-start py-2 text-left whitespace-normal',
                        mode === 'all' ? 'btn-primary' : 'btn-soft',
                      ]}
                      disabled={isAllLatencyTesting.value}
                      data-probe-mode={mode}
                      onClick={() => runMass(mode)}
                    >
                      {t(massModes[mode])}
                    </button>
                  ))}
                  <p class="text-base-content/70 text-xs">{t('forceProbeHint')}</p>
                  {previous && (
                    <section
                      data-testid="last-mass-probe"
                      class="bg-base-200 mt-2 rounded-xl p-3 text-sm"
                    >
                      <div class="mb-1 font-semibold">
                        {t('massLast')} · {new Date(previous.time).toLocaleTimeString()}
                      </div>
                      <p class="whitespace-pre-line">
                        {t('healthTestResultTip', {
                          ...previous,
                          name: t(massModes[previous.mode]),
                        })}
                      </p>
                      <p class="text-base-content/70 mt-1 text-xs">
                        {previous.success + previous.failed + previous.unknown
                          ? t('healthReuseTip', { ...previous })
                          : t('massEmpty')}
                      </p>
                    </section>
                  )}
                </div>
              </DialogWrapper>
            </>
          )}
        </div>
      )

      const toggleCollapseAll = (
        <button
          class={[
            'btn btn-circle btn-sm',
            twoColumnProxyGroup.value &&
              proxiesTabShow.value === PROXY_TAB_TYPE.PROXIES &&
              'max-sm:hidden',
          ]}
          onClick={handlerClickToggleCollapse}
        >
          {hasNotCollapsed.value ? (
            <ChevronUpIcon class="h-4 w-4" />
          ) : (
            <ChevronDownIcon class="h-4 w-4" />
          )}
        </button>
      )

      const searchPlaceholder = isProxyNodeSearchMode.value
        ? `${t('searchProxyNode')} | Regex`
        : `${t('searchProxyGroup')} | Regex`
      const searchInput = (
        <div class={['relative w-32 flex-1', isLargeCtrlsBar.value && 'max-w-80']}>
          <button
            class="btn btn-circle btn-ghost btn-xs absolute top-1/2 left-1 z-20 h-6 min-h-6 w-6 -translate-y-1/2 p-0"
            title={
              isProxyNodeSearchMode.value ? t('proxySearchModeGlobal') : t('proxySearchModeGroup')
            }
            onClick={toggleProxySearchMode}
          >
            {isProxyNodeSearchMode.value ? (
              <GlobeAltIcon class="h-3.5 w-3.5" />
            ) : (
              <RectangleGroupIcon class="h-3.5 w-3.5" />
            )}
          </button>
          <TextInput
            v-model={proxiesFilter.value}
            placeholder={searchPlaceholder}
            clearable={true}
            class="w-full pl-7"
          />
        </div>
      )

      const settingsModal = (
        <>
          <button
            class="btn btn-circle btn-sm"
            onClick={() => (settingsModel.value = true)}
          >
            <WrenchScrewdriverIcon class="h-4 w-4" />
          </button>
          <DialogWrapper
            v-model={settingsModel.value}
            title={t('proxySettings')}
          >
            <div class="flex flex-col gap-3 text-sm">
              <div class="settings-grid">
                <div class="setting-item">
                  <div class="setting-item-label">{t('sortBy')}</div>
                  {sort}
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('groupProxiesByProvider')}</div>
                  <input
                    type="checkbox"
                    class="toggle"
                    v-model={groupProxiesByProvider.value}
                  />
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('unavailableProxy')}</div>
                  <input
                    type="checkbox"
                    class="toggle"
                    v-model={hideUnavailableProxies.value}
                  />
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('manageHiddenGroup')}</div>
                  <input
                    class="toggle"
                    type="checkbox"
                    v-model={manageHiddenGroup.value}
                  />
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('automaticDisconnection')}</div>
                  <input
                    class="toggle"
                    type="checkbox"
                    v-model={automaticDisconnection.value}
                  />
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('displayFinalOutbound')}</div>
                  <input
                    class="toggle"
                    type="checkbox"
                    v-model={displayFinalOutbound.value}
                  />
                </div>
                {hasSmartGroup.value && (
                  <>
                    <div class="setting-item">
                      <div class="setting-item-label">{t('displaySmartStatusBar')}</div>
                      <input
                        class="toggle"
                        type="checkbox"
                        v-model={displaySmartStatusBar.value}
                      />
                    </div>
                    <div class="setting-item">
                      <div class="setting-item-label">{t('displaySmartTopNodes')}</div>
                      <input
                        class="toggle"
                        type="checkbox"
                        v-model={displaySmartTopNodes.value}
                      />
                    </div>
                    <div class="setting-item">
                      <div class="setting-item-label">{t('useSmartGroupSort')}</div>
                      <input
                        class="toggle"
                        type="checkbox"
                        v-model={useSmartGroupSort.value}
                      />
                    </div>
                  </>
                )}
                <div class="setting-item">
                  <div class="setting-item-label">{t('disableProxiesPageTextSelect')}</div>
                  <input
                    class="toggle"
                    type="checkbox"
                    v-model={disableProxiesPageTextSelect.value}
                  />
                </div>
                <div class="setting-item">
                  <div class="setting-item-label">{t('minProxyCardWidth')}</div>
                  <div class="join">
                    <input
                      class="input input-sm join-item w-20"
                      type="number"
                      v-model={minProxyCardWidth.value}
                    />
                    <button
                      class="btn join-item btn-sm"
                      onClick={handlerResetProxyCardWidth}
                    >
                      {t('reset')}
                    </button>
                  </div>
                </div>
              </div>
              <button
                class="btn btn-block"
                onClick={() => {
                  settingsModel.value = false
                  router.push({
                    name: ROUTE_NAME.settings,
                    query: { section: SETTINGS_MENU_KEY.proxies },
                  })
                }}
              >
                {t('moreSettings')}
              </button>
            </div>
          </DialogWrapper>
        </>
      )

      const content = !isLargeCtrlsBar.value ? (
        <div class="flex flex-col gap-2 p-2">
          {showTabs.value && (
            <div class="flex gap-2">
              {tabs}
              {upgradeAllIcon}
            </div>
          )}
          <div class="flex w-full gap-2">
            {modeSelect}
            {searchInput}
            {settingsModal}
            {manageEntriesIcon}
            {toggleCollapseAll}
            {latencyTestAll}
          </div>
        </div>
      ) : (
        <div class="flex gap-2 p-2">
          {showTabs.value && tabs}
          {modeSelect}
          <div class="flex flex-1">{searchInput}</div>
          {upgradeAllIcon}
          {settingsModal}
          {manageEntriesIcon}
          {toggleCollapseAll}
          {latencyTestAll}
        </div>
      )

      return <CtrlsBar solid={foldersUiVisible.value}>{content}</CtrlsBar>
    }
  },
})
