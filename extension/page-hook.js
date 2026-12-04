// Runs in the page itself (MAIN world). Shopee's own product page asks its API for the
// product; we read that answer as it passes by (no extra requests) and hand the name and
// main photo id to content.js with postMessage.
(() => {
  if (window.__autoeditaffHook) return
  window.__autoeditaffHook = true
  const WANT = /\/api\/v4\/(pdp\/get|item\/get)/

  function pick(json) {
    const d = json && json.data
    if (!d) return null
    const it = d.item || d
    const id = it.item_id ?? it.itemid
    const shop = it.shop_id ?? it.shopid
    const title = it.title || it.name
    const image = it.image || (Array.isArray(it.images) ? it.images[0] : null)
    if (!id || !title) return null
    return { item_id: String(id), shop_id: shop ? String(shop) : null, title: String(title), image: image ? String(image) : null }
  }

  function send(url, text) {
    try {
      const p = pick(JSON.parse(text))
      if (p) window.postMessage({ source: 'autoeditaff-hook', kind: 'pdp', url, ...p }, location.origin)
    } catch { /* not JSON, ignore */ }
  }

  const origFetch = window.fetch
  window.fetch = function (input, init) {
    const res = origFetch.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || ''
      if (WANT.test(url)) res.then((r) => r.clone().text()).then((t) => send(url, t)).catch(() => {})
    } catch { /* never break the page */ }
    return res
  }

  const origOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      if (WANT.test(String(url))) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') send(String(url), this.responseText)
            else if (this.responseType === 'json') send(String(url), JSON.stringify(this.response))
          } catch { /* ignore */ }
        })
      }
    } catch { /* never break the page */ }
    return origOpen.apply(this, arguments)
  }
})()
