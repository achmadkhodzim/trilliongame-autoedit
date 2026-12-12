;(function (root) {
  const TTL_MS = 3 * 86400000
  const RECENT_MS = 86400000
  const STAT_FIELDS = ['price', 'sold_total', 'sold_month', 'revenue_month', 'likes', 'location', 'listed_at',
    'rating', 'is_ad', 'creators', 'commission', 'commission_pct', 'no_offer']
  const KEEP = ['in_table', 'ticked', 'saved_at', 'offer_at', 'creators', 'commission', 'commission_pct', 'no_offer']

  function mergeRows(store, rows, now) {
    const out = { ...store }
    for (const r of rows) {
      const old = out[r.item_id] || {}
      const kept = {}
      for (const k of KEEP) if (k in old) kept[k] = old[k]
      const incoming = {}
      for (const [k, v] of Object.entries(r)) if (v !== null && v !== undefined) incoming[k] = v
      out[r.item_id] = { ...old, ...incoming, ...kept, seen_at: now }
    }
    return out
  }

  function applyOffer(store, offer, now, itemId) {
    const rawId = itemId ?? offer.item_id
    if (rawId == null || rawId === '') return store
    const out = { ...store }
    const id = String(rawId)
    const row = { ...(out[id] || { item_id: id }) }
    row.creators = offer.creators ?? null
    row.commission = offer.commission ?? null
    row.commission_pct = offer.commission_pct ?? null
    row.no_offer = !!offer.no_offer
    row.offer_at = now
    if (!row.seller && offer.seller) row.seller = offer.seller
    out[id] = row
    return out
  }

  function expire(store, now) {
    const out = {}
    for (const [id, r] of Object.entries(store)) {
      if (Math.max(r.seen_at ?? 0, r.offer_at ?? 0) + TTL_MS > now) out[id] = r
    }
    return out
  }

  function getAllTargets(pageItemIds, store, now) {
    return [...new Set(pageItemIds)].filter((id) => {
      const at = store[id] && store[id].offer_at
      return !(typeof at === 'number' && now - at < RECENT_MS)
    })
  }

  // Append item ids to the offer queue: digits only, no duplicates, not the page open now.
  function enqueue(queue, ids, currentId) {
    const out = Array.isArray(queue) ? queue.map(String) : []
    const added = []
    for (const raw of Array.isArray(ids) ? ids : []) {
      if (raw == null) continue
      const id = String(raw)
      if (!/^\d{1,20}$/.test(id) || id === currentId || out.includes(id)) continue
      out.push(id)
      added.push(id)
    }
    return { queue: out, added }
  }

  // In the panel's table: put there with Pilih or Ambil semua (rows saved before the table had
  // its own flag are in it when ticked). Every other row only feeds the numbers on its card.
  const inTable = (row) => !!row && (row.in_table === true || (row.in_table === undefined && row.ticked === true))

  // When the row's numbers were last read (ms): the newer of the search answer and the offer page.
  const capturedAt = (row) => Math.max(Number(row.seen_at) || 0, Number(row.offer_at) || 0)

  // Saved, and nothing newer read since: a later read means the row needs saving again.
  function isSaved(row) {
    return typeof row.saved_at === 'number' && row.saved_at >= capturedAt(row)
  }

  // The offer page of this item is queued or being read now: its commission is not in yet.
  function offerPending(itemId, queue, current) {
    const id = String(itemId)
    return (current != null && String(current) === id) || (Array.isArray(queue) && queue.map(String).includes(id))
  }

  function toSaveItem(row, choice) {
    if (row.shop_id == null || row.shop_id === '') return null
    const stats = {}
    for (const k of STAT_FIELDS) if (row[k] !== undefined && row[k] !== null) stats[k] = row[k]
    const item = {
      item_id: String(row.item_id),
      shop_id: String(row.shop_id),
      name: row.name || '',
      image: row.image || '',
      seller: row.seller || '',
      stats,
      target: choice.target,
    }
    if (choice.target === 'existing') item.product_id = choice.product_id
    if (choice.target === 'group') item.group = String(choice.group) // the items with this key: one new product
    const at = capturedAt(row)
    if (at > 0) item.captured_at = at / 1000 // unix seconds, for the app's "numbers from"
    return item
  }

  // The app makes a group's first item into the new product (its Shopee title becomes the
  // name, its photo the photo) and links the rest: the chosen item goes first.
  function leadFirst(items, leadId) {
    const lead = items.find((x) => x.item_id === leadId)
    return lead ? [lead, ...items.filter((x) => x !== lead)] : [...items]
  }

  const api = { TTL_MS, RECENT_MS, mergeRows, applyOffer, expire, getAllTargets, enqueue, toSaveItem, leadFirst, capturedAt, isSaved,
    offerPending, inTable }
  if (typeof module !== 'undefined') module.exports = api
  else root.AffResearch = Object.assign(root.AffResearch || {}, api)
})(globalThis)
