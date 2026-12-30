// New controller mutations require an explicit review before the dashboard can send them.
export const isAsclashOwnedRequest = (method = 'get', url = '') => {
  const verb = method.toLowerCase()
  if (['get', 'head', 'options'].includes(verb)) return false
  if (verb === 'post' && url === '/upgrade/ui') return false
  if (verb === 'delete' && /^\/connections(?:\/(?:smart\/)?[\w-]+)?$/.test(url)) return false
  if (verb !== 'put' && verb !== 'delete') return true
  // Group names are encoded with encodeURIComponent, including embedded slashes.
  const group = /^\/proxies\/([^/?#\\]+)$/.exec(url)?.[1]
  return !group || /^((\.|%2e){1,2})$/i.test(group)
}
