import { captureBackendOperation } from '@/helper/backend-operation'
import type { Rule, RuleProvider } from '@/types'
import { ref } from 'vue'
import { ruleProviderSupport } from './clash-runtime'
import { driver } from './driver'

export const rules = ref<Rule[]>([])
export const ruleProviderList = ref<RuleProvider[]>([])

let requestId = 0

export const fetchRules = async () => {
  const owns = captureBackendOperation()
  const id = ++requestId
  const payload = await driver().rules.fetch()
  if (id !== requestId || !owns()) return

  ruleProviderSupport.value = payload.providerSupport
  rules.value = payload.rules
  ruleProviderList.value = payload.providers
}

export const toggleRuleDisabled = (rule: Rule, disabled: boolean) =>
  driver().rules.toggleDisabled(rule, disabled)

export const updateRuleProvider = (name: string) => driver().rules.updateProvider(name)
