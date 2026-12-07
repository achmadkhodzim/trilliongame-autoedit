// Runs in the page itself (MAIN world). Shopee's own pages ask its API for data; we read
// those answers as they pass by (no extra requests) and hand them to the isolated-world
// scripts with postMessage:
// - product page: the name and main photo id (kind 'pdp', for content.js), and the raw page
//   answer and item/get answer (kinds 'pdpjson' and 'item', for research/pdp.js's panel)
// - search page: the raw search_items answer (kind 'search', parsed in the isolated world)
// - affiliate offer page: the raw offer answer (kind 'offer', parsed by research/offer.js)
// - shop page: the raw shop-info answer (kind 'shop', for research/shop.js's button)
// One request of our own: on a product page whose answer came by, item/get once for that item
// (its exact sold numbers are nowhere else), through the page's fetch like the page's own
// requests. Not when an item/get answer for it already came by, not on a check page, and after
// any refusal none for 30 minutes in this tab.
(() => {
  if (window.__autoeditaffHook) return
  window.__autoeditaffHook = true
  const PDP = /\/api\/v4\/pdp\/get/
  const ITEM = /\/api\/v4\/item\/get(?:\?|$)/
  const SEARCH = /\/api\/v4\/search\/search_items/
  const OFFER = /\/api\/v3\/offer\/product(?:\?|$)/
  const SHOP = /\/api\/v4\/shop\/get_shop/

  function kindOf(url) {
    if (PDP.test(url)) return 'pdp'
    if (ITEM.test(url)) return 'item'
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
  const last = { search: null, shop: null, pdpjson: null, item: null }

  const pageIds = () => {
    const p = location.pathname
    const m = p.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/) || p.match(/-i\.(\d+)\.(\d+)/)
    return m ? { shop_id: m[1], item_id: m[2] } : null
  }
  const checkPage = () => /\/(verify|buyer\/login)\b/.test(location.pathname)
  const BLOCK_KEY = 'autoeditaff.itemGetBlockedUntil'
  const BLOCK_MS = 30 * 60000
  const blockedUntil = () => { try { return Number(sessionStorage.getItem(BLOCK_KEY)) || 0 } catch { return 0 } }
  const block = () => { try { sessionStorage.setItem(BLOCK_KEY, String(Date.now() + BLOCK_MS)) } catch { /* private mode */ } }
  const seenItem = new Set() // item/get answers that came by (ours or anyone's)
  const asked = new Set() // items we asked for on this page

  const idOf = (json) => {
    const d = json && json.data
    const it = d && (d.item || d)
    const id = it && (it.item_id ?? it.itemid)
    return id == null ? null : String(id)
  }

  function post(kind, url, json) {
    window.postMessage({ source: 'autoeditaff-hook', kind, url, json }, location.origin)
  }

  // A refused item/get (an error answer, a check, a failed request): our panel says so and we
  // ask for none again for a while. No retry.
  function itemFailed(itemId, reason) {
    block()
    post('item', null, { error: 'refused', error_msg: reason, data: null, item_id: itemId })
  }

  function askItem(shopId, itemId) {
    if (asked.has(itemId) || seenItem.has(itemId) || checkPage() || Date.now() < blockedUntil()) return
    asked.add(itemId)
    setTimeout(() => {
      const ids = pageIds()
      if (seenItem.has(itemId) || !ids || ids.item_id !== itemId || checkPage()) return // left the page, or already here
      const url = `/api/v4/item/get?itemid=${encodeURIComponent(itemId)}&shopid=${encodeURIComponent(shopId)}`
      window.fetch(url, { credentials: 'include' })
        .then((r) => { if (!r.ok) itemFailed(itemId, `HTTP ${r.status}`) })
        .catch(() => itemFailed(itemId, 'request failed'))
    }, 1500)
  }

  function send(kind, url, text) {
    try {
      const json = JSON.parse(text)
      if (kind === 'pdp' || kind === 'item') {
        const p = pick(json)
        if (p) window.postMessage({ source: 'autoeditaff-hook', kind: 'pdp', url, ...p }, location.origin)
        const id = idOf(json)
        const ids = pageIds()
        if (kind === 'item') {
          if (id) seenItem.add(id)
          if (json && json.error != null && json.error !== 0) block()
          last.item = { url, json }
          post('item', url, json)
        } else if (id && ids && ids.item_id === id) { // this page's product, not a recommendation
          last.pdpjson = { url, json }
          post('pdpjson', url, json)
          askItem(ids.shop_id, id)
        }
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
      if (d.kind === 'replay-product') {
        for (const kind of ['pdpjson', 'item']) if (last[kind]) post(kind, last[kind].url, last[kind].json)
        return
      }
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
