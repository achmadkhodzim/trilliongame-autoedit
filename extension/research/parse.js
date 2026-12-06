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

  function itemIdFromHref(href) {
    if (typeof href !== 'string') return null
    let m = href.match(/-i\.(\d+)\.(\d+)/)
    if (!m) m = href.match(/\/product\/(\d+)\/(\d+)/)
    return m ? { shop_id: m[1], item_id: m[2] } : null
  }

  const api = { parseSearch, parseOffer, rupiah, percent, itemIdFromHref }
  if (typeof module !== 'undefined') module.exports = api
  else root.AffResearch = Object.assign(root.AffResearch || {}, api)
})(globalThis)
