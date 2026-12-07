;(function (root) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const str = (v) => (typeof v === 'string' && v !== '' ? v : null)

  function percent(s) {
    if (typeof s !== 'string') return null
    const m = s.trim().match(/^(\d+(?:[.,]\d+)?)\s*%$/)
    return m ? Number(m[1].replace(',', '.')) : null
  }

  function rupiah(s) {
    if (typeof s !== 'string') return null
    const m = s.trim().match(/^Rp\s*(\d{1,3}(?:\.\d{3})*|\d+)$/i)
    return m ? Number(m[1].replace(/\./g, '')) : null
  }

  function parseSearch(json) {
    const items = json && Array.isArray(json.items) ? json.items : []
    const rows = []
    for (const it of items) {
      if (!it || it.itemid == null || it.shopid == null) continue
      const d = it.item_data || {}
      const a = it.item_card_displayed_asset || {}
      const sold = d.item_card_display_sold_count || {}
      const rawPrice = num(d.item_card_display_price && d.item_card_display_price.price)
      const price = rawPrice == null ? null : rawPrice / 100000
      const sold_month = num(sold.monthly_sold_count)
      rows.push({
        item_id: String(it.itemid),
        shop_id: String(it.shopid),
        name: str(a.name) ?? str(d.name),
        image: str(a.image) ?? str(d.image) ?? (Array.isArray(d.images) ? str(d.images[0]) : null),
        seller: str(d.shop_data && d.shop_data.shop_name),
        price,
        sold_total: num(sold.historical_sold_count),
        sold_month,
        revenue_month: sold_month != null && price != null ? Math.round(sold_month * price) : null,
        likes: num(d.liked_count),
        location: str(a.shop_location),
        listed_at: num(d.ctime),
        rating: num(d.item_rating && d.item_rating.rating_star),
        is_ad: it.adsid != null,
      })
    }
    return rows
  }

  function parseOffer(json) {
    const data = json && json.code === 0 && json.data ? json.data : null
    if (!data) {
      return { item_id: null, creators: null, commission: null, commission_pct: null, seller: null, no_offer: true }
    }
    const rawCreators = data.affiliate_promoted_last_7days
    const creators = typeof rawCreators === 'string' && rawCreators.trim() === '' ? NaN : Number(rawCreators)
    return {
      item_id: data.item_id == null ? null : String(data.item_id),
      creators: rawCreators != null && Number.isFinite(creators) ? creators : null,
      commission: rupiah(data.commission),
      commission_pct: percent(data.commission_rate && data.commission_rate.max_commission_rate),
      seller: str(data.batch_item_for_item_card_full && data.batch_item_for_item_card_full.shop_name),
      no_offer: false,
    }
  }

  // Offer page fallback when no API answer was seen: only numbers that identify themselves.
  // Needs exactly one distinct percentage among the texts and exactly one rupiah amount that
  // is that percentage of another amount shown (the price). Anything else is unsure: null.
  function offerFromTexts(texts) {
    const pcts = new Set()
    const amounts = new Set()
    for (const t of Array.isArray(texts) ? texts : []) {
      const p = percent(t)
      if (p != null && p > 0 && p <= 100) pcts.add(p)
      const a = rupiah(t)
      if (a != null && a > 0) amounts.add(a)
    }
    if (pcts.size !== 1) return null
    const pct = [...pcts][0]
    const hits = new Set()
    for (const c of amounts) {
      for (const price of amounts) if (price > c && Math.abs((price * pct) / 100 - c) <= 1) hits.add(c)
    }
    if (hits.size !== 1) return null
    return { item_id: null, creators: null, commission: [...hits][0], commission_pct: pct, seller: null, no_offer: false }
  }

  function itemIdFromHref(href) {
    if (typeof href !== 'string') return null
    let m = href.match(/-i\.(\d+)\.(\d+)/)
    if (!m) m = href.match(/\/product\/(\d+)\/(\d+)/)
    return m ? { shop_id: m[1], item_id: m[2] } : null
  }

  const SHOP_ID = /^\d{1,20}$/

  // A shop-info answer from a shop page (/api/v4/shop/get_shop_*): its shop id, and the username
  // it was asked for (from the answer, else the request's username= parameter). Null otherwise.
  function shopFromAnswer(json, url) {
    const d = json && typeof json === 'object' ? json.data : null
    if (!d || typeof d !== 'object') return null
    const id = String(d.shopid ?? d.shop_id ?? '')
    if (!SHOP_ID.test(id)) return null
    let username = (d.account && d.account.username) || d.username || d.shop_username || null
    if (!username && typeof url === 'string') {
      try { username = new URL(url, 'https://shopee.co.id').searchParams.get('username') } catch { /* bad url */ }
    }
    return { shop_id: id, username: username ? String(username) : null }
  }

  // A shop page loads several shop answers (get_shop_base_v2 with the username, then get_shop_tab
  // without it): one without a username keeps the username already known for the same shop.
  function mergeShop(prev, found) {
    if (!found) return prev || null
    if (!found.username && prev && prev.shop_id === found.shop_id) return prev
    return found
  }

  // The shop id of the shop page at pathname, or null when it is not a shop page:
  // /shop/<id>[/...] directly; /<username>[/...] when a shop answer for that username came by.
  // /search (already the research page), product pages and other Shopee pages give null.
  function shopForPage(pathname, shop) {
    const path = String(pathname || '')
    const m = path.match(/^\/shop\/(\d{1,20})(\/search)?\/?$/) // the shop's home or its product list
    if (m) return m[1]
    if (/^\/shop\//.test(path) || /^\/search\/?$/.test(path) || CATEGORY.test(path) || /-i\.\d+\.\d+/.test(path) || /^\/product\//.test(path)) return null
    const seg = path.split('/')[1]
    if (!seg || !shop || !shop.username) return null
    let name = seg
    try { name = decodeURIComponent(seg) } catch { /* keep it raw */ }
    return name.toLowerCase() === shop.username.toLowerCase() ? shop.shop_id : null
  }

  // A category page: /<name>-cat.<id>[.<id>...]. Shopee shows its products through the same
  // search_items answer as /search only once a sort is picked (?sortBy=...), so a plain category
  // page gets a button to its ?page=0&sortBy=sales form and that form gets the cards and panel.
  const CATEGORY = /^\/[^/]*-cat\.\d{1,20}(?:\.\d{1,20})*\/?$/

  function sortParam(search) {
    try { return new URLSearchParams(String(search || '')).get('sortBy') } catch { return null }
  }

  // The research form of the category page at pathname?search, or null when it is not a plain
  // category page (not a category, or already sorted).
  function categoryResearchUrl(pathname, search) {
    const path = String(pathname || '')
    if (!CATEGORY.test(path) || sortParam(search)) return null
    return `https://shopee.co.id${path.replace(/\/$/, '')}?page=0&sortBy=sales`
  }

  // Pages whose product cards come from search_items: /search, and sorted category pages.
  function isResearchPage(pathname, search) {
    const path = String(pathname || '')
    if (/^\/search\/?$/.test(path)) return true
    return CATEGORY.test(path) && !!sortParam(search)
  }

  const api = { parseSearch, parseOffer, offerFromTexts, rupiah, percent, itemIdFromHref, shopFromAnswer, mergeShop, shopForPage, categoryResearchUrl, isResearchPage }
  if (typeof module !== 'undefined') module.exports = api
  else root.AffResearch = Object.assign(root.AffResearch || {}, api)
})(globalThis)
