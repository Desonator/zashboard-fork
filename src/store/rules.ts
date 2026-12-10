import { ruleProviderList, rules, ruleSnapshotBackend } from '@/assembly/rules'
import { RULE_TAB_TYPE } from '@/constant'
import { toSearchRegex } from '@/helper/search'
import { computed, ref, watch } from 'vue'
import { activeBackend } from './setup'

export const rulesFilter = ref('')
export const rulesTabShow = ref(RULE_TAB_TYPE.RULES)
export const focusedRuleProviderName = ref('')

// Provider names are literal, not a regex or a partial match. Never use a
// snapshot fetched for another profile while the current one is loading.
export const findRuleProvider = (name: string) =>
  name && activeBackend.value?.type === 'clash' && ruleSnapshotBackend.value === activeBackend.value
    ? ruleProviderList.value.find((provider) => provider.name === name)
    : undefined

watch(activeBackend, (backend) => {
  focusedRuleProviderName.value = ''
  if (backend) rulesTabShow.value = RULE_TAB_TYPE.RULES
})

export const renderRules = computed(() => {
  const searchRegex = toSearchRegex(rulesFilter.value)

  if (!searchRegex) {
    return rules.value
  }

  return rules.value.filter((rule) => {
    return searchRegex.testAny([rule.type, rule.payload, rule.proxy])
  })
})

export const renderRulesProvider = computed(() => {
  const searchRegex = toSearchRegex(rulesFilter.value)

  if (!searchRegex) {
    return ruleProviderList.value
  }

  return ruleProviderList.value.filter((ruleProvider) => {
    return searchRegex.testAny([ruleProvider.name, ruleProvider.behavior, ruleProvider.vehicleType])
  })
})
