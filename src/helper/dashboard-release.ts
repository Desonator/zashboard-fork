// The fork publishes stable vMAJOR.MINOR.PATCH tags. Ignore pre-releases,
// malformed metadata and older versions even if a cached tag differs.
export const newerDashboardTag = (tag: unknown, current: string) => {
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) || !/^\d+\.\d+\.\d+$/.test(current))
    return false
  const next = tag.slice(1).split('.').map(Number)
  const installed = current.split('.').map(Number)
  if (![...next, ...installed].every(Number.isSafeInteger)) return false
  for (let i = 0; i < 3; i++) if (next[i] !== installed[i]) return next[i] > installed[i]
  return false
}
