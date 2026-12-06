// Runs in the page itself (MAIN world). Shopee's own pages ask its API for data; we read
// those answers as they pass by (no extra requests) and hand them to the isolated-world
// scripts with postMessage:
// - product page: the name and main photo id (kind 'pdp', for content.js)
// - search page: the raw search_items answer (kind 'search', parsed in the isolated world)
// - affiliate offer page: the raw offer answer (kind 'offer', parsed by research/offer.js)
// - shop page: the raw shop-info answer (kind 'shop', for research/shop.js's button)
(() => {
  if (window.__autoeditaffHook) return
  window.__autoeditaffHook = true
  const PDP = /\/api\/v4\/(pdp\/get|item\/get)/
  const SEARCH = /\/api\/v4\/search\/search_items/
  const OFFER = /\/api\/v3\/offer\/product(?:\?|$)/
  const SHOP = /\/api\/v4\/shop\/get_shop/

  function kindOf(url) {
    if (PDP.test(url)) return 'pdp'
    if (SEARCH.test(url)) return 'search'
    if (OFFER.test(url)) return 'offer'
    if (SHOP.test(url)) return 'shop'
    return null
  }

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

  // research/search.js and shop.js start at document_idle, often after the first answer went by:
  // keep the latest search and shop answers and post them again when those scripts ask.
  const last = { search: null, shop: null }

  function send(kind, url, text) {
    try {
      const json = JSON.parse(text)
      if (kind === 'pdp') {
        const p = pick(json)
        if (p) window.postMessage({ source: 'autoeditaff-hook', kind: 'pdp', url, ...p }, location.origin)
      } else if (json && typeof json === 'object') {
        if (kind in last) last[kind] = { url, json }
        window.postMessage({ source: 'autoeditaff-hook', kind, url, json }, location.origin)
      }
    } catch { /* not JSON, ignore */ }
  }

  window.addEventListener('message', (e) => {
    try {
      const d = e.data
      if (e.source !== window || !d || d.source !== 'autoeditaff-cs') return
      const kind = d.kind === 'replay-search' ? 'search' : d.kind === 'replay-shop' ? 'shop' : null
      if (kind && last[kind]) window.postMessage({ source: 'autoeditaff-hook', kind, ...last[kind] }, location.origin)
    } catch { /* never break the page */ }
  })

  const origFetch = window.fetch
  window.fetch = function (input, init) {
    const res = origFetch.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input || '')
      const kind = kindOf(url)
      if (kind) res.then((r) => r.clone().text()).then((t) => send(kind, url, t)).catch(() => {})
    } catch { /* never break the page */ }
    return res
  }

  const origOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      const kind = kindOf(String(url))
      if (kind) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') send(kind, String(url), this.responseText)
            else if (this.responseType === 'json') send(kind, String(url), JSON.stringify(this.response))
          } catch { /* ignore */ }
        })
      }
    } catch { /* never break the page */ }
    return origOpen.apply(this, arguments)
  }
})()
