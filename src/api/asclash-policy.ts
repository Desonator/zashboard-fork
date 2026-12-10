const asclashOwnedPath =
  /^(?:\/configs(?:\/|$)|\/restart$|\/upgrade(?:\/|$)|\/rules(?:\/|$)|\/providers(?:\/|$)|\/cache\/|\/storage\/zashboard$)/

export const isAsclashOwnedRequest = (method = 'get', url = '') =>
  !['get', 'head', 'options'].includes(method.toLowerCase()) &&
  asclashOwnedPath.test(url.split('?')[0])
