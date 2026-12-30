const measure = (url: string) => (signal: AbortSignal, timeoutMs: number) =>
  new Promise<number>((resolve) => {
    if (signal.aborted) return resolve(0)
    const img = new Image()
    const start = performance.now()
    const finish = (value: number) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      img.onload = img.onerror = null
      img.removeAttribute('src')
      resolve(value)
    }
    const cancel = () => finish(0)
    const timer = setTimeout(cancel, timeoutMs)
    signal.addEventListener('abort', cancel, { once: true })
    img.onload = () => finish(Math.max(1, Math.round(performance.now() - start)))
    img.onerror = cancel
    img.referrerPolicy = 'no-referrer'
    img.src = url + '?_=' + Date.now()
  })

export const getCloudflareLatencyAPI = measure('https://www.cloudflare.com/favicon.ico')
export const getYouTubeLatencyAPI = measure('https://yt3.ggpht.com/favicon.ico')
export const getGithubLatencyAPI = measure('https://github.githubassets.com/favicon.ico')
export const getBaiduLatencyAPI = measure('https://apps.bdimg.com/favicon.ico')
