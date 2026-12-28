import { can } from '@/assembly/backend'
import { driver } from '@/assembly/driver'
import { IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE, SPEEDTEST_MODE, TEST_URL } from '@/constant'
import { captureBackendOperation } from '@/helper/backend-operation'
import { dismissNotification, showNotification } from '@/helper/notification'
import { notifyRequestError } from '@/helper/request-error'
import { independentLatencyTest, IPv6test, speedtestMode, speedtestTimeout } from '@/store/settings'
import pLimit from 'p-limit'
import { fetchProxies } from './actions'
import {
  getHistoryByName,
  getLatencyByName,
  getNowProxyNodeName,
  getProviderNameByProxy,
  getTestUrl,
  IPv6Map,
  isLatencyTestable,
  proxyGroupList,
  proxyMap,
} from './state'

const testNodeLatency = (proxyName: string, url: string, timeout: number) => {
  const providerName = getProviderNameByProxy(proxyName)

  if (providerName) {
    return driver().proxies.testProviderNode(providerName, proxyName, url, timeout)
  }

  return driver().proxies.testNode(proxyName, url, timeout)
}

const latencyTestForSingle = async (
  proxyName: string,
  url: string,
  timeout: number,
  owns: () => boolean,
) => {
  if (!owns()) return undefined
  const now = getNowProxyNodeName(proxyName)

  if (IPv6test.value) {
    try {
      const delay = await testNodeLatency(now, IPV6_TEST_URL, 2000)
      if (owns()) IPv6Map.value[now] = delay > NOT_CONNECTED
    } catch {
      if (owns()) IPv6Map.value[now] = false
    }
  }

  if (!owns()) return undefined
  return await testNodeLatency(
    independentLatencyTest && can('independentLatency') ? proxyName : now,
    url,
    timeout,
  )
}

const getNameForNotification = (name: string, url: string) => {
  if (independentLatencyTest && can('independentLatency')) {
    return `${name}\n@${url}`
  }

  return name
}

export const proxyLatencyTest = async (
  proxyName: string,
  url = TEST_URL,
  timeout = speedtestTimeout.value,
) => {
  if (!can('latencyTest')) return

  const owns = captureBackendOperation()
  try {
    await latencyTestForSingle(proxyName, url, timeout, owns)
  } catch {
    if (!owns()) return
    showNotification({
      content: 'testFailedTip',
      params: {
        name: getNameForNotification(proxyName, url),
      },
      type: 'alert-error',
    })
  } finally {
    if (owns()) await fetchProxies().catch(() => {})
  }
}

const setHistory = (proxyName: string, delay: number, groupName?: string) => {
  const history = getHistoryByName(proxyName, groupName)

  history?.push({
    time: new Date().toISOString(),
    delay,
  })
}

const TIP_KEY = 'testLatencyOneByOneWithTip'
const limiter = pLimit(5)
let latencyRunId = 0

const testLatencyOneByOneWithTip = async (
  tipName: string,
  nodes: string[],
  url = TEST_URL,
  groupName?: string,
  owns = captureBackendOperation(),
) => {
  const total = nodes.length
  let testDone = 0
  let testFailed = 0
  const notifyKey = TIP_KEY + tipName + ':' + ++latencyRunId

  await Promise.allSettled(
    nodes.map((name) =>
      limiter(async () => {
        if (!owns()) return
        try {
          const delay = await latencyTestForSingle(name, url, speedtestTimeout.value, owns)

          if (owns() && delay !== undefined) setHistory(name, delay, groupName)
        } catch {
          if (owns()) {
            testFailed++
            setHistory(name, NOT_CONNECTED, groupName)
          }
        } finally {
          if (owns()) {
            testDone++
            showNotification({
              content: 'testFinishedTip',
              key: notifyKey,
              params: {
                name: getNameForNotification(tipName, url),
                total: total.toString(),
                number: testDone.toString(),
              },
              type: 'alert-info',
              timeout: 0,
            })
          }
        }
      }),
    ),
  )

  if (owns()) await fetchProxies().catch(() => {})
  if (!owns()) {
    dismissNotification(notifyKey)
    return
  }

  showNotification({
    content: 'testFinishedResultTip',
    key: notifyKey,
    params: {
      name: getNameForNotification(tipName, url),
      total: total.toString(),
      success: `${total - testFailed}`,
      failed: `${testFailed}`,
    },
    type: testFailed ? 'alert-warning' : 'alert-success',
    timeout: 3000,
  })
}

export const proxyGroupLatencyTest = async (
  proxyGroupName: string,
  owns = captureBackendOperation(),
) => {
  if (!owns() || !can('latencyTest')) return

  const proxyNode = proxyMap.value[proxyGroupName]
  if (!proxyNode) return
  const all = (proxyNode.all ?? []).filter(isLatencyTestable)
  const url = getTestUrl(proxyGroupName)

  if (
    speedtestMode.value === SPEEDTEST_MODE.DASHBOARD &&
    can('nodeLatencyTest') &&
    [PROXY_TYPE.Selector, PROXY_TYPE.LoadBalance, PROXY_TYPE.Smart].includes(
      proxyNode.type.toLowerCase() as PROXY_TYPE,
    )
  ) {
    if (proxyNode.fixed) {
      driver()
        .proxies.clearFixed(proxyGroupName)
        .catch(() => {})
    }
    return testLatencyOneByOneWithTip(proxyGroupName, all, url, proxyGroupName, owns)
  }

  const timeout = Math.max(5000, speedtestTimeout.value)

  if (IPv6test.value) {
    try {
      const ipv6LatencyResult = await driver().proxies.testGroup(
        proxyGroupName,
        IPV6_TEST_URL,
        timeout,
      )

      if (owns())
        all?.forEach((name) => {
          IPv6Map.value[getNowProxyNodeName(name)] = ipv6LatencyResult[name] > NOT_CONNECTED
        })
    } catch {
      if (owns())
        all?.forEach((name) => {
          IPv6Map.value[getNowProxyNodeName(name)] = false
        })
    }
  }
  if (!owns()) return
  try {
    await driver().proxies.testGroup(proxyGroupName, url, timeout)
  } catch (e) {
    if (owns()) notifyRequestError(e)
    return
  } finally {
    if (owns()) await fetchProxies().catch(() => {})
  }

  if (!owns()) return
  const total = all.length
  const testFailed = all.filter(
    (name) => getLatencyByName(name, proxyGroupName) === NOT_CONNECTED,
  ).length

  showNotification({
    content: 'testFinishedResultTip',
    key: TIP_KEY + proxyGroupName,
    params: {
      name: getNameForNotification(proxyGroupName, url),
      total: total.toString(),
      success: `${total - testFailed}`,
      failed: `${testFailed}`,
    },
    type: testFailed ? 'alert-warning' : 'alert-success',
    timeout: 3000,
  })
}

export const allProxiesLatencyTest = async () => {
  if (!can('latencyTest')) return

  const limit = pLimit(3)
  const owns = captureBackendOperation()

  return await Promise.all(
    proxyGroupList.value.map((proxyGroupName) =>
      limit(async () => {
        await proxyGroupLatencyTest(proxyGroupName, owns)
      }),
    ),
  )
}
