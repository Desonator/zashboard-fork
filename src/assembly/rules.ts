import { activeBackend } from '@/store/setup'
import type { Backend, Rule, RuleProvider } from '@/types'
import { ref, shallowRef } from 'vue'
import { driver } from './driver'

export const rules = ref<Rule[]>([])
export const ruleProviderList = ref<RuleProvider[]>([])
export const ruleSnapshotBackend = shallowRef<Backend>()

let requestId = 0

export const fetchRules = async () => {
  const backend = activeBackend.value
  const id = ++requestId
  const payload = await driver().rules.fetch()
  if (id !== requestId || activeBackend.value !== backend) return

  rules.value = payload.rules
  ruleProviderList.value = payload.providers
  ruleSnapshotBackend.value = backend
}

export const toggleRuleDisabled = (rule: Rule, disabled: boolean) =>
  driver().rules.toggleDisabled(rule, disabled)

export const updateRuleProvider = (name: string) => driver().rules.updateProvider(name)
