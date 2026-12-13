// Isolated world on shopee.co.id, after parse.js, rows.js, format.js, icons.js and search.js.
// On a product page (/product/<shop>/<item> or ...-i.<shop>.<item>): a data panel under the buy
// buttons with the numbers the page answer and item/get gave (page-hook.js), the commission once
// its offer page was read, and buttons to read that commission and to save the product to the
// app. The row also goes to the research store (searchRows), like a search card's, so offer
// reads and saves work the same way. Never throws into Shopee's page; asks Shopee for nothing
// itself (the one item/get request is page-hook.js's).
;(() => {
  if (globalThis.__affPdp) return
  globalThis.__affPdp = true
  const R = globalThis.AffResearch
  const F = R.format
  const OFFER_URL = (id) => `https://affiliate.shopee.co.id/offer/product_offer/${id}`
  const RELOADED = 'Helper dimuat ulang. Muat ulang halaman ini.'
  const HIDE_KEY = 'autoeditaff.pdpHidden'

  const safe = (fn) => (...a) => { try { return fn(...a) } catch (e) { console.debug('autoeditaff', e) } }
  const alive = () => { try { return !!chrome.runtime?.id } catch { return false } }
  function send(msg) {
    return new Promise((resolve) => {
      if (!alive()) return resolve(null)
      try {
        chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r ?? null) })
      } catch { resolve(null) }
    })
  }
  function el(tag, cls, text) {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  const pageIds = () => {
    const p = location.pathname
    const m = p.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/) || p.match(/-i\.(\d+)\.(\d+)/)
    return m ? { shop_id: m[1], item_id: m[2] } : null
  }

  // This page's product: the two answers, what the app knows about it, and the save state.
  let page = null // { item_id, shop_id, pdp, item, refused, known, saving, note, picking }
  let rows = {}
  let app = 'http://localhost:8000'
  let queue = []
  let current = null

  function resetFor(ids) {
    page = { ...ids, pdp: null, item: null, refused: null, known: undefined, saving: false, note: null, picking: false, at: Date.now(), slow: false }
    checkKnown()
  }

  // ---- Answers from page-hook.js ----

  window.addEventListener('message', safe((e) => {
    const d = e.data
    if (e.source !== window || !d || d.source !== 'autoeditaff-hook' || (d.kind !== 'pdpjson' && d.kind !== 'item')) return
    const ids = pageIds()
    if (!ids) return
    if (!page || page.item_id !== ids.item_id) resetFor(ids)
    if (d.kind === 'pdpjson') {
      const r = R.parsePdp(d.json)
      if (!r || r.item_id !== ids.item_id) return
      page.pdp = r
    } else {
      const forId = d.json && (d.json.item_id ?? (d.json.data && d.json.data.itemid))
      if (forId != null && String(forId) !== ids.item_id) return
      const r = R.parseItemGet(d.json)
      if (r && r.item_id === ids.item_id) { page.item = r; page.refused = null } else page.refused = R.refusal(d.json)
    }
    const row = R.mergeProduct(page.pdp, page.item)
    if (row) send({ type: 'searchRows', rows: [row], pageItemIds: [] })
    if (row) send({ type: 'pdpRow', row, complete: !!page.item || !!page.refused })
    render()
  }))

  // ---- The app ----

  async function checkKnown() {
    const id = page && page.item_id
    if (!id) return
    const r = await send({ type: 'known', item_ids: [id] })
    if (!page || page.item_id !== id) return
    page.known = r && r.ok ? (r.result && r.result[id]) || null : undefined
    if (r && !r.ok) page.note = { warn: true, text: r.error ? `App: ${r.error}` : 'App tidak bisa dihubungi' }
    render()
  }

  async function save(choice) {
    const id = page.item_id
    const row = rows[id] || R.mergeProduct(page.pdp, page.item)
    const item = row && R.toSaveItem({ ...row, shop_id: row.shop_id || page.shop_id }, choice)
    if (!item) return
    page.saving = true
    page.picking = false
    page.note = null
    render()
    const r = await send({ type: 'save', items: [item] })
    if (!page || page.item_id !== id) return
    page.saving = false
    if (!r) page.note = { warn: true, text: RELOADED }
    else if (!r.ok) page.note = { warn: true, text: r.error || 'App menolak' }
    else {
      const x = (r.result && r.result.results || []).find((y) => String(y.item_id) === id) || {}
      if (x.state === 'failed') page.note = { warn: true, text: x.error || 'Gagal disimpan' }
      else if (x.state === 'queued') { page.note = { text: 'Produk baru sedang dibuat di app…' }; followNew(id) }
      else { page.note = { text: x.state === 'linked' ? 'Ditambahkan ke produk itu' : 'Data diperbarui di app' }; checkKnown() }
    }
    render()
  }

  // A new product is made in the background: ask the app until it is done.
  function followNew(id) {
    let n = 0
    const t = setInterval(safe(async () => {
      n += 1
      const r = await send({ type: 'saves' })
      const x = r && r.ok && Array.isArray(r.result) ? r.result.find((y) => String(y.item_id) === id) : null
      const over = !x || x.state === 'added' || x.state === 'failed' || n > 60
      if (!over) return
      clearInterval(t)
      if (!page || page.item_id !== id) return
      page.note = x && x.state === 'failed' ? { warn: true, text: x.error || 'Gagal dibuat' } : { text: 'Produk dibuat di app' }
      checkKnown()
    }), 5000)
  }

  // ---- The panel ----

  const CSS = (FONT) => `
:host { all: initial; display: block; margin: 16px 0; }
.p { container: aff / inline-size; font: 13px/1.4 ${FONT}; color: #333; background: #fff; border: 1.5px solid #ff7700; border-radius: 10px;
  overflow: hidden; font-variant-numeric: tabular-nums; -webkit-user-select: text; user-select: text; }
.hd { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: #ff7700; color: #fff; }
.hd .t { font-weight: 700; font-size: 14px; }
.hd .s { font-size: 12px; opacity: .9; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hd .tg { margin-left: auto; }
.acts { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px; background: #fff7e6; border-bottom: 1px solid #ffe2bf; }
.note { padding: 8px 14px; font-size: 12px; color: #555; border-bottom: 1px solid #eee; }
.note.warn { color: #c2410c; background: #fff7ed; }
.sec { padding: 10px 14px 4px; }
.sec h3 { all: unset; display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; color: #222; margin-bottom: 6px; }
.sec h3 .i { color: #ff7700; }
.g { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px 16px; padding-bottom: 8px; }
.c { display: flex; gap: 6px; align-items: baseline; min-width: 0; padding: 3px 0; border-bottom: 1px dotted #eee; }
.c .lb { color: #777; font-size: 12px; white-space: nowrap; }
.c .v { margin-left: auto; font-weight: 650; color: #222; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.c .v.k { color: #b45309; }
.pb { display: inline-block; padding: 0 5px; border-radius: 5px; font-weight: 700; }
.pb.bad { background: #fde7e7; color: #ba1a1a; }
.pb.warn { background: #fff1d6; color: #835500; }
.pb.ok { background: #dcf5ec; color: #006c53; }
.c .v.dim { color: #999; font-weight: 400; }
.pick { display: grid; gap: 6px; padding: 10px 14px; border-bottom: 1px solid #eee; }
.pick input { all: unset; box-sizing: border-box; border: 1px solid #ddd; border-radius: 6px; padding: 6px 8px; font: 13px ${FONT}; background: #fff; }
.pick input:focus { border-color: #ff7700; }
.hits { display: grid; gap: 4px; max-height: 180px; overflow: auto; }
.hit { justify-content: flex-start !important; border: 1px solid #eee; color: #333 !important; font-weight: 500 !important; }
.hit:hover { background: #fff7e6; }
.i { width: 14px; height: 14px; flex: none; }
button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  font: 600 12px/1 ${FONT}; padding: 7px 10px; border-radius: 6px; cursor: pointer; white-space: nowrap; }
button:focus-visible { outline: 2px solid #ff7700; outline-offset: 1px; }
button[disabled] { opacity: .5; cursor: default; }
.pri { background: #ff6600; color: #fff; }
.pri:hover:not([disabled]) { background: #f05a00; }
.sec2 { border: 1.5px solid #ff6600; color: #ff6600; background: #fff; }
.sec2:hover:not([disabled]) { background: #fff7e6; }
.hd button { color: #fff; padding: 4px 6px; font-weight: 600; }
.hd button:hover { background: rgba(255,255,255,.15); }
.spin { animation: r 1s linear infinite; }
@keyframes r { to { transform: rotate(360deg) } }
@container aff (max-width: 680px) { .g { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container aff (max-width: 360px) { .g { grid-template-columns: minmax(0, 1fr); } }
`

  let host = null
  let root = null
  let floating = false
  let slots = null // the panel's parts, kept so the picker's search box keeps its text and focus

  // Where the panel goes: right after the buy-button block, inside the column that holds the
  // product title (the info column next to the photos). Shopee's class names change, so this
  // goes by the title (h1) and the buy button's text ("Beli Sekarang", "Beli Dengan Voucher").
  function placeOnPage() {
    const main = document.getElementById('sll2-normal-pdp-main') || document
    const title = main.querySelector('h1')
    if (!title) return null
    const buy = [...main.querySelectorAll('button')].find((b) => {
      const t = (b.textContent || '').trim()
      return /^beli\b/i.test(t) && !/keranjang/i.test(t)
    })
    let node = buy && title.parentElement && !buy.contains(title) ? buy : null
    while (node && node.parentElement && !node.parentElement.contains(title)) node = node.parentElement
    if (node && node.parentElement) return node // the buy block, a child of the info column
    // No buy button (sold out, not for sale): after the last block of the title's column.
    let col = title
    while (col.parentElement && col.parentElement !== main && col.parentElement.children.length < 3) col = col.parentElement
    const last = col.parentElement && col.parentElement.lastElementChild
    return last && last !== host ? last : null
  }

  function ensureHost() {
    if (!host) {
      slots = null
      host = document.createElement('aff-pdp')
      root = host.attachShadow({ mode: 'open' })
      R.ui.useFont()
      for (const t of ['click', 'mousedown', 'pointerdown', 'keydown', 'keyup', 'touchstart']) {
        host.addEventListener(t, (e) => e.stopPropagation(), { passive: t !== 'click' })
      }
    }
    if (host.isConnected && !floating) return true
    // In the product info column, under Shopee's buy buttons when they can be found; otherwise
    // floating at the bottom right.
    const spot = placeOnPage()
    if (spot) {
      spot.after(host)
      floating = false
      host.style.cssText = ''
      return true
    }
    if (!host.isConnected && document.body) {
      document.body.append(host)
      floating = true
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;width:min(560px,calc(100vw - 32px));max-height:80vh;overflow:auto;z-index:2147483000;'
    }
    return host.isConnected
  }

  const cell = (label, value, cls) => {
    const c = el('div', 'c')
    c.append(el('span', 'lb', label), el('span', `v${cls ? ' ' + cls : ''}`, value))
    return c
  }
  // Wrap the value of the "Komisi %" cell in the dashboard's coloured band (F.pctTier).
  const pctCell = (c, tier) => {
    if (!tier) return c
    const v = c.querySelector('.v')
    v.replaceChildren(el('span', `pb ${tier}`, v.textContent))
    return c
  }
  const section = (iconName, title, cells) => {
    const s = el('div', 'sec')
    const h = el('h3')
    h.append(R.ui.icon(iconName), title)
    const g = el('div', 'g')
    g.append(...cells)
    s.append(h, g)
    return s
  }
  function button(cls, iconName, text, onClick, opts = {}) {
    const b = el('button', cls)
    b.type = 'button'
    if (iconName) b.append(R.ui.icon(iconName, opts.spin ? 'spin' : ''))
    b.append(text)
    if (opts.title) b.title = opts.title
    if (opts.disabled) b.disabled = true
    b.addEventListener('click', safe((e) => { e.preventDefault(); onClick() }))
    return b
  }
  const hidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1' } catch { return false } }

  const render = safe(() => {
    const ids = pageIds()
    if (!ids || !page || page.item_id !== ids.item_id) { if (host) host.remove(); return }
    const row = { ...(R.mergeProduct(page.pdp, page.item) || {}), ...pickOffer(rows[ids.item_id]) }
    const ready = !!(page.pdp || page.item)
    if (!ensureHost()) return
    if (!slots) {
      slots = { p: el('div', 'p'), hd: el('div', 'hd'), acts: el('div'), pick: el('div'), body: el('div') }
      slots.p.append(slots.hd, slots.acts, slots.pick, slots.body)
      root.replaceChildren(el('style', null, CSS(R.ui.FONT)), slots.p)
    }
    const hd = slots.hd
    hd.replaceChildren()
    const k = page.known
    hd.append(el('span', 't', 'autoeditaff'),
      el('span', 's', k ? `Di app: ${k.product_name || k.product_id}` : k === null ? 'Belum ada di app' : 'Data produk'))
    const tg = button('tg', 'chevron-down', hidden() ? 'Tampilkan' : 'Sembunyikan', () => {
      try { localStorage.setItem(HIDE_KEY, hidden() ? '0' : '1') } catch { /* private mode */ }
      render()
    })
    hd.append(tg)
    const show = !hidden()
    slots.acts.replaceChildren(...(show && ready ? [actions(row)] : []))
    if (!show || !page.picking) slots.pick.replaceChildren()
    else if (!slots.pick.firstChild) slots.pick.append(picker())
    const p = slots.body
    p.replaceChildren()
    if (show && !ready) {
      p.append(el('div', page.slow ? 'note warn' : 'note', page.slow
        ? 'Data produk dari halaman belum tertangkap. Muat ulang halaman ini (F5); kalau helper baru di-reload, tab lama perlu dimuat ulang.'
        : 'Menunggu data produk dari halaman…'))
    } else if (show) {
      if (page.note) p.append(el('div', page.note.warn ? 'note warn' : 'note', page.note.text))
      if (page.refused) p.append(el('div', 'note warn', `Shopee menolak data penjualan (${page.refused}). Tidak dicoba lagi selama 30 menit di tab ini.`))
      else if (!page.item) p.append(el('div', 'note', 'Mengambil data penjualan…'))
      const offer = F.offerCells(rows[ids.item_id])
      const pend = R.offerPending(ids.item_id, queue, current && current.kind === 'offer' ? current.item_id : null)
      const offerVal = (v) => (pend ? 'Sedang dibaca…' : v)
      const price = row.price == null ? F.rp(null) : row.price_max ? `${F.rp(row.price)} – ${F.rp(row.price_max)}` : F.rp(row.price)
      p.append(
        section('package', 'Informasi dasar', [
          cell('ID produk', ids.item_id),
          cell('Umur listing', F.listedText(row.listed_at, Date.now())),
          cell('Kategori', row.category || '–'),
          cell('Merek', row.brand || '–'),
          cell('Rating', row.rating == null ? '–' : `★ ${String(Math.round(row.rating * 10) / 10).replace('.', ',')} · ${F.num(row.rating_count)}`),
          cell('Favorit', F.num(row.likes)),
        ]),
        section('trending-up', 'Penjualan', [
          cell('Terjual 30 hari', F.num(row.sold_month), row.sold_month == null ? 'dim' : ''),
          cell('Omzet 30 hari', F.rpShort(row.revenue_month), row.revenue_month == null ? 'dim' : ''),
          cell('Total terjual', row.sold_total != null ? F.num(row.sold_total) : row.sold_text || '–'),
          cell('Harga', price),
          cell('Stok', F.num(row.stock)),
          cell('Diskon', F.pct(row.discount)),
        ]),
        section('percent', 'Affiliate', [
          cell('Komisi', offerVal(offer.commission || offer.creators), offer.state === 'read' ? 'k' : 'dim'),
          pctCell(cell('Komisi %', offerVal(offer.pct || '–'), offer.state === 'read' ? 'k' : 'dim'), pend ? '' : offer.tier),
          cell('Kreator (7 hari)', offerVal(offer.state === 'read' ? offer.creators : '–'), offer.state === 'read' ? '' : 'dim'),
        ]),
        section('store', 'Toko', [
          cell('Nama toko', row.seller || '–'),
          cell('Lokasi', row.location || '–'),
          cell('Follower', F.num(row.shop_followers)),
          cell('Jumlah produk', F.num(row.shop_items)),
          cell('Buka sejak', row.shop_since ? F.dateText(row.shop_since * 1000) : '–'),
        ]),
      )
    }
  })

  // The offer fields of the stored row (read on the offer page, kept by the research store).
  function pickOffer(r) {
    if (!r) return {}
    const out = {}
    for (const k of ['creators', 'commission', 'commission_pct', 'no_offer', 'offer_at']) if (r[k] != null) out[k] = r[k]
    return out
  }

  function actions(row) {
    const a = el('div', 'acts')
    const id = page.item_id
    const k = page.known
    const ready = !!(page.pdp || page.item) && !page.saving
    if (k) {
      a.append(button('pri', page.saving ? 'loader-circle' : 'save', 'Perbarui di app', () => save({ target: 'existing', product_id: k.product_id }),
        { disabled: !ready, spin: page.saving, title: 'Kirim angka terbaru produk ini ke app' }))
      a.append(button('sec2', 'external-link', 'Buka di app', () => window.open(`${app}/products/${encodeURIComponent(k.product_id)}`, '_blank', 'noopener')))
    } else {
      a.append(button('pri', page.saving ? 'loader-circle' : 'save', 'Simpan ke app', () => { page.picking = !page.picking; render() },
        { disabled: !ready || k === undefined, spin: page.saving, title: 'Jadikan produk baru, atau tambahkan ke produk yang ada' }))
    }
    const pend = R.offerPending(id, queue, current && current.kind === 'offer' ? current.item_id : null)
    a.append(button('sec2', 'percent', pend ? 'Komisi sedang dibaca' : 'Baca komisi', async () => {
      const r = await send({ type: 'readOffer', item_id: id })
      page.note = !r ? { warn: true, text: RELOADED } : r.added ? { text: 'Halaman offer dibuka di tab lain untuk membaca komisi' } : { text: 'Komisi sudah dibaca atau sedang antre' }
      render()
    }, { disabled: pend, title: 'Baca komisi dan kreator dari halaman offer affiliate' }))
    a.append(button('sec2', 'external-link', 'Halaman offer', () => window.open(OFFER_URL(id), '_blank', 'noopener')))
    void row
    return a
  }

  // Simpan ke app for an item the app does not have: a new product, or one of the existing ones.
  function picker() {
    const box = el('div', 'pick')
    box.append(button('pri', 'save', 'Jadikan produk baru', () => save({ target: 'new' })))
    const q = el('input')
    q.placeholder = 'atau cari produk yang ada (min. 2 huruf)…'
    const hits = el('div', 'hits')
    let seq = 0
    q.addEventListener('input', safe(async () => {
      const mine = ++seq
      const text = q.value.trim()
      if (text.length < 2) { hits.replaceChildren(); return }
      const r = await send({ type: 'searchProducts', q: text })
      if (mine !== seq) return
      const list = r && r.ok && Array.isArray(r.result) ? r.result : []
      hits.replaceChildren(...(list.length ? list.map((h) => button('hit', null, `${h.name || h.id} · ${h.id}`,
        () => save({ target: 'existing', product_id: h.id }))) : [el('div', 'note', 'Tidak ada yang cocok')]))
    }))
    for (const t of ['keydown', 'keyup', 'keypress', 'input']) q.addEventListener(t, (e) => e.stopPropagation())
    box.append(q, hits)
    setTimeout(() => q.focus(), 0)
    return box
  }

  // ---- Keeping up with the page, the store and the app address ----

  chrome.storage.local.get(['researchRows', 'app', 'offerQueue', 'current'], safe((s) => {
    rows = s.researchRows && typeof s.researchRows === 'object' ? s.researchRows : {}
    if (s.app) app = String(s.app).replace(/\/$/, '')
    queue = Array.isArray(s.offerQueue) ? s.offerQueue.map(String) : []
    current = s.current || null
    render()
  }))
  chrome.storage.onChanged.addListener(safe((changes, area) => {
    if (area !== 'local') return
    if (changes.researchRows) rows = changes.researchRows.newValue || {}
    if (changes.app) app = String(changes.app.newValue || 'http://localhost:8000').replace(/\/$/, '')
    if (changes.offerQueue) queue = Array.isArray(changes.offerQueue.newValue) ? changes.offerQueue.newValue.map(String) : []
    if (changes.current) current = changes.current.newValue || null
    if (changes.researchRows || changes.offerQueue || changes.current) render()
  }))

  // Shopee changes product without loading a page: follow the address; put the panel back when
  // Shopee's re-render drops it.
  let lastPath = ''
  setInterval(safe(() => {
    if (!alive()) return
    if (location.pathname !== lastPath) {
      lastPath = location.pathname
      const ids = pageIds()
      if (!ids) { page = null; if (host) host.remove(); return }
      if (!page || page.item_id !== ids.item_id) {
        resetFor(ids)
        window.postMessage({ source: 'autoeditaff-cs', kind: 'replay-product' }, location.origin)
      }
    }
    if (page && !page.pdp && !page.item && !page.slow && Date.now() - page.at > 10000) { page.slow = true; render() }
    if (page && host && !host.isConnected) render()
    else if (host && floating) ensureHost() // the buy buttons showed up later: move under them
  }), 1000)
})()
