import { configs } from '@/assembly/config'
import {
  getProxyGroupChains,
  proxyGroupList,
  proxyMap,
  proxyProviederList,
} from '@/assembly/proxies'
import { GLOBAL, PROXY_TAB_TYPE } from '@/constant'
import { isHiddenGroup } from '@/helper'
import { proxiesTabShow } from '@/store/proxies'
import { groupsInActiveFolder, isProxyFolderModeActive } from '@/store/proxy-folders'
import { displayGlobalByMode, manageHiddenGroup } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import isEmpty from 'lodash/isEmpty.js'
import { computed, ref } from 'vue'
import {
  isProxyNodeSearchMode,
  matchProxySearchKeyword,
  proxyGroupContainsMatchingNode,
  proxyProviderContainsMatchingNode,
  proxySearchKeyword,
} from './proxy-search'

export const proxyTabs = computed(() => {
  const tabs = [PROXY_TAB_TYPE.PROXIES]
  if (proxyProviederList.value.length) tabs.push(PROXY_TAB_TYPE.PROVIDER)
  if (activeBackend.value?.type === 'clash') tabs.push(PROXY_TAB_TYPE.SERVERS)
  return tabs
})

const filterProxyGroups = (groups: string[], respectHiddenGroups = true) => {
  if (!proxySearchKeyword.value) {
    if (!respectHiddenGroups || manageHiddenGroup.value) {
      return groups
    }

    return groups.filter((name) => !isHiddenGroup(name))
  }

  const matchesGroup = isProxyNodeSearchMode.value
    ? proxyGroupContainsMatchingNode
    : (name: string) => matchProxySearchKeyword(name)

  return groups.filter(matchesGroup)
}

const getRenderProxyGroups = () => {
  if (isEmpty(proxyMap.value)) {
    return []
  }

  if (displayGlobalByMode.value) {
    if (typeof configs.value?.mode === 'string' && configs.value.mode.toUpperCase() === GLOBAL) {
      return filterProxyGroups(getProxyGroupChains(GLOBAL), false)
    }

    return filterProxyGroups(proxyGroupList.value)
  }

  const globalGroups = proxyMap.value[GLOBAL] ? [GLOBAL] : []
  return filterProxyGroups([...proxyGroupList.value, ...globalGroups])
}

const getRenderProxyProviders = () => {
  const names = proxyProviederList.value.map((provider) => provider.name)

  if (!proxySearchKeyword.value) {
    return names
  }

  const matches = isProxyNodeSearchMode.value
    ? proxyProviderContainsMatchingNode
    : (name: string) => matchProxySearchKeyword(name)

  return names.filter(matches)
}

export const disableProxiesPageScroll = ref(false)

export const renderProxyGroups = computed(getRenderProxyGroups)

export const renderProxyProviders = computed(getRenderProxyProviders)

export const renderProxiesPageItems = computed(() => {
  if (proxiesTabShow.value === PROXY_TAB_TYPE.PROVIDER) {
    return renderProxyProviders.value
  }

  const groups = renderProxyGroups.value
  if (!isProxyFolderModeActive.value) return groups
  const filter = groupsInActiveFolder.value
  if (!filter) return groups
  return groups.filter((name) => filter.has(name))
})
