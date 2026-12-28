// Controller snapshots can be incomplete or contain cycles in custom cores.
export const walkProxyChain = (
  name: string,
  proxies: Record<string, { now?: string } | undefined>,
  follow: (name: string) => boolean = () => true,
): string[] => {
  const chain: string[] = []
  const seen = new Set<string>()
  let current = name
  while (current && Object.hasOwn(proxies, current) && proxies[current] && !seen.has(current)) {
    seen.add(current)
    chain.push(current)
    const next = proxies[current]?.now
    if (!next || !follow(next)) break
    current = next
  }
  return chain
}
