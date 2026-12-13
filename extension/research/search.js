// Isolated world on shopee.co.id, after parse.js, rows.js, format.js and icons.js.
// - Every page: takes the search_items answers page-hook.js passes on, turns them into rows
//   and hands them to the background (searchRows). The latest answer's item ids are this
//   tab's "page" for Get all.
// - /search pages and sorted category pages (R.isResearchPage) only: a stats block inside each
//   product card (matched by the item id in the card's own link, under the photo) and a
//   collapsible research panel, both in shadow roots.
// Never throws into Shopee's page and never asks Shopee for anything.
;(() => {
  if (globalThis.__affSearch) return
  globalThis.__affSearch = true
  const R = globalThis.AffResearch
  const F = R.format
  const ID = /^\d{1,20}$/
  const OFFER_URL = (id) => `https://affiliate.shopee.co.id/offer/product_offer/${id}`
  const RELOADED = 'Helper dimuat ulang. Muat ulang halaman ini.'

  let pageItemIds = [] // the latest search answer on this tab
  let pageUrl = location.pathname + location.search // where the page was when that answer came
  let answerAt = 0
  // An answer often lands just before Shopee updates the address: one younger than this
  // still belongs to the page the address now shows.
  const ANSWER_GRACE_MS = 2000
  let rows = {} // researchRows, kept current from storage while the UI runs
  let rowsVersion = 0 // counts researchRows changes seen, so an older snapshot never wins
  let ui = null // { observer, panel } while on a /search page

  const safe = (fn) => (...a) => { try { return fn(...a) } catch (e) { console.debug('autoeditaff', e) } }
  const alive = () => { try { return !!chrome.runtime?.id } catch { return false } }

  // The helper was reloaded or updated while this page was open: this copy of the script can
  // no longer reach it, and only reloading the page brings the new one in.
  let orphaned = false
  let lastFail = '' // why the last message got no answer, for the panel's note
  const DEAD = /context invalidated|extension context/i

  function send(msg) {
    return new Promise((resolve) => {
      const fail = (why) => {
        lastFail = String(why || 'tidak ada jawaban')
        if (!alive() || DEAD.test(lastFail)) orphaned = true
        console.warn('autoeditaff: no answer to', msg.type, '-', lastFail)
        resolve(null)
      }
      if (!alive()) return fail('extension context invalidated')
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          const err = chrome.runtime.lastError
          if (err || r == null) return fail(err && err.message)
          resolve(r)
        })
      } catch (e) { fail(e && e.message) }
    })
  }

  // The note for a message that got no answer.
  const failText = () => orphaned ? RELOADED : `Helper tidak menjawab (${lastFail}). Coba lagi; kalau tetap gagal, muat ulang halaman ini.`

  // The commission % as a coloured badge in the dashboard's bands (F.pctTier).
  function pctBadge(o) {
    return o.tier ? el('span', `pb ${o.tier}`, o.pct) : document.createTextNode(o.pct)
  }
  // A card's "Komisi" line: the % badge, then the rupiah.
  function pctLine(d, o) {
    const v = d.querySelector('.v')
    v.replaceChildren(pctBadge(o), document.createTextNode(` · ${o.commission}`))
    return d
  }
  // The table's Komisi % cell.
  function pctCell(o) {
    const td = el('td', o.state === 'read' ? 'k' : null)
    td.append(pctBadge(o))
    return td
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = text
    return n
  }

  // ---- Search answers (all shopee.co.id pages) ----

  window.addEventListener('message', safe((e) => {
    const d = e.data
    if (e.source !== window || !d || d.source !== 'autoeditaff-hook' || d.kind !== 'search') return
    const found = R.parseSearch(d.json)
    pageItemIds = found.map((r) => r.item_id)
    pageUrl = location.pathname + location.search
    answerAt = Date.now()
    if (found.length) {
      send({ type: 'searchRows', rows: found, pageItemIds }).then((r) => {
        if (!r && orphaned && ui) ui.panel.note(failText()) // a new search after the helper was reloaded
      })
    }
    if (ui) ui.panel.render()
  }))
  window.postMessage({ source: 'autoeditaff-cs', kind: 'replay-search' }, location.origin)

  // ---- Card blocks ----

  // The old tgtools palette: orange #ff7700, buttons #ff6600, commission #b45309 on #fff7e6,
  // borders #e5e5e5, text #333 / #777. Font: the Roboto Flex the helper ships (see useFont).
  const FONT = '"aff-roboto-flex", Roboto, "Helvetica Neue", Arial, sans-serif'
  const CARD_CSS = `
:host { all: initial; display: block; }
.box { font: 11px/1.35 ${FONT}; color: #333; background: #fff; font-variant-numeric: tabular-nums;
  border-top: 1px solid #e5e5e5; border-bottom: 1px solid #e5e5e5; padding: 6px 8px 8px; cursor: default;
  -webkit-user-select: text; user-select: text; }
.i { width: 13px; height: 13px; flex: none; color: #ff7700; }
.shop { display: flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; color: #222;
  margin-bottom: 4px; min-width: 0; }
.shop .n { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.shop .n.none { color: #777; font-weight: 400; }
.ad { background: #ff7700; color: #fff; border-radius: 3px; padding: 0 4px; font-size: 10px; line-height: 14px;
  font-weight: 600; flex: none; }
.r { display: flex; align-items: center; gap: 5px; padding: 2px 0; color: #777; border-bottom: 1px dotted #eee; min-width: 0; }
.r.end { border-bottom: 0; }
.r .lb { flex: none; white-space: nowrap; }
.r .v { margin-left: auto; min-width: 0; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: 12.5px; font-weight: 650; color: #222; font-variation-settings: 'wdth' 85; }
.r .v.s { font-size: 11px; font-weight: 500; }
.r .v.wait { font-size: 11px; font-weight: 400; color: #999; }
.r .v.warn { font-size: 11px; font-weight: 500; color: #c2410c; }
.r.k, .r.k .i, .r.k .v { color: #b45309; }
.pb { display: inline-block; padding: 0 5px; border-radius: 5px; font-weight: 700; }
.pb.bad { background: #fde7e7; color: #ba1a1a; }
.pb.warn { background: #fff1d6; color: #835500; }
.pb.ok { background: #dcf5ec; color: #006c53; }
.acts { display: flex; gap: 4px; margin-top: 7px; }
button { all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: center; gap: 3px;
  font: 600 11px/1 ${FONT}; padding: 4px 6px; border-radius: 6px; cursor: pointer; white-space: nowrap; }
button .i { width: 12px; height: 12px; color: inherit; }
button:focus-visible { outline: 2px solid #ff7700; outline-offset: 1px; }
.tick { flex: 1; border: 1.5px solid #ff6600; color: #ff6600; background: #fff; }
.tick:hover { background: #fff7e6; }
.tick[aria-checked="true"] { background: #ff6600; color: #fff; }
.link { border: 1px solid #e5e5e5; color: #ff7700; background: #fff; }
.link:hover { background: #fff7e6; }
`

  const SVG_NS = 'http://www.w3.org/2000/svg'
  // An inline Lucide icon (research/icons.js); decorative, so hidden from screen readers.
  function icon(name, cls) {
    const s = document.createElementNS(SVG_NS, 'svg')
    const a = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: cls ? `i ${cls}` : 'i' }
    for (const [k, v] of Object.entries(a)) s.setAttribute(k, v)
    for (const [tag, attrs] of (R.icons && R.icons[name]) || []) {
      const n = document.createElementNS(SVG_NS, tag)
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
      s.append(n)
    }
    return s
  }

  // Roboto Flex from the helper's own files, declared once on the page (a font declared inside a
  // shadow root is not used). Without it the blocks fall back to Roboto/Arial.
  function useFont() {
    if (document.getElementById('aff-font')) return
    try {
      const st = el('style', null, `@font-face { font-family: "aff-roboto-flex"; font-weight: 100 1000; font-display: swap;
  src: url("${chrome.runtime.getURL('fonts/roboto-flex.woff2')}") format("woff2-variations"); }`)
      st.id = 'aff-font'
      ;(document.head || document.documentElement).append(st)
    } catch { /* extension reloaded */ }
  }

  R.ui = { FONT, icon, useFont } // shared with research/shop.js

  // The card's Pilih button: in the research table or not.
  function tickLook(b, on) {
    b.setAttribute('aria-checked', String(on))
    b.replaceChildren(icon(on ? 'check' : 'square'), on ? 'Di tabel' : 'Pilih')
    b.title = on ? 'Keluarkan dari tabel riset' : 'Masukkan ke tabel riset (untuk Baca komisi dan Simpan)'
  }

  // Clicks inside our block never reach Shopee's card link or its handlers.
  function guard(host) {
    for (const t of ['click', 'auxclick', 'dblclick', 'dragstart']) { // dragstart: no dragging the card link
      host.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation() })
    }
    host.addEventListener('contextmenu', (e) => e.stopPropagation()) // the browser menu stays, Shopee's handlers don't see it
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'keyup']) {
      host.addEventListener(t, (e) => e.stopPropagation(), { passive: true })
    }
  }

  function makeBlock(id) {
    const host = document.createElement('aff-stats')
    host.setAttribute('data-aff-block', id)
    const root = host.attachShadow({ mode: 'open' })
    root.append(el('style', null, CARD_CSS), el('div', 'box'))
    guard(host)
    root.addEventListener('click', safe((e) => {
      const b = e.target instanceof Element ? e.target.closest('button[data-act]') : null
      if (!b) return
      const itemId = host.getAttribute('data-aff-block')
      if (!ID.test(itemId)) return
      if (b.dataset.act === 'link') window.open(OFFER_URL(itemId), '_blank', 'noopener')
      if (b.dataset.act === 'tick') {
        const on = b.getAttribute('aria-checked') !== 'true'
        const show = (v) => tickLook(b, v)
        show(on) // storage brings the real state back
        send(on ? { type: 'tick', item_id: itemId, on } : { type: 'untable', item_ids: [itemId] }).then((r) => {
          if (r && r.ok) return
          if (b.isConnected) show(!on) // refused or no answer: back to what it was
          if (!ui) return
          if (!r) ui.panel.note(failText())
          else ui.panel.note(r.error ? `Gagal: ${r.error}` : 'Item ini belum ada di data riset helper. Muat ulang halaman ini supaya datanya terbaca lagi.')
        })
      }
    }))
    return host
  }

  const keyOf = new WeakMap() // host -> the row text it shows

  function renderBlock(host, row) {
    const key = JSON.stringify(row)
    if (keyOf.get(host) === key) return
    keyOf.set(host, key)
    const box = host.shadowRoot.querySelector('.box')
    const shop = el('div', 'shop')
    if (row.is_ad) shop.append(el('span', 'ad', 'Ad'))
    shop.append(icon('store'), el('span', row.seller ? 'n' : 'n none', row.seller || 'Toko –'))
    if (row.seller) shop.title = row.seller
    // label left, value right; vcls: '' (number), 's' (text), 'wait' (not read yet), 'warn'
    const line = (ic, label, value, vcls = '', rcls = '') => {
      const d = el('div', rcls ? `r ${rcls}` : 'r')
      const v = el('span', vcls ? `v ${vcls}` : 'v', value)
      v.title = value
      d.append(icon(ic), el('span', 'lb', label), v)
      return d
    }
    const o = F.offerCells(row)
    const offer = o.state === 'read'
      ? [pctLine(line('percent', 'Komisi', `${o.pct} · ${o.commission}`, '', 'k'), o), line('users', 'Creator', o.creators)]
      : o.state === 'unread'
        ? [line('percent', 'Komisi', 'belum dibaca', 'wait'), line('users', 'Creator', 'belum dibaca', 'wait')]
        : [line('percent', 'Komisi', o.creators, 'warn'), line('users', 'Creator', '–', 'wait')] // no offer / failed
    const lines = [
      line('trending-up', 'Terjual/bln', F.num(row.sold_month)),
      line('banknote', 'Omzet/bln', F.rpShort(row.revenue_month)),
      line('package', 'Total terjual', F.num(row.sold_total)),
      line('heart', 'Suka', F.num(row.likes)),
      ...offer,
      line('map-pin', 'Lokasi', row.location || '–', 's'),
      line('calendar', 'Umur', F.listedText(row.listed_at, Date.now()), 's', 'end'),
    ]
    const acts = el('div', 'acts')
    const tick = el('button', 'tick')
    tick.dataset.act = 'tick'
    tick.setAttribute('role', 'checkbox')
    tickLook(tick, R.inTable(row))
    const link = el('button', 'link')
    link.append(icon('external-link'), 'Offer')
    link.dataset.act = 'link'
    link.title = 'Buka halaman offer affiliate di tab baru'
    acts.append(tick, link)
    box.replaceChildren(shop, ...lines, acts)
  }

  function cardLink(li) {
    for (const a of li.querySelectorAll('a[href]')) {
      const ids = R.itemIdFromHref(a.getAttribute('href'))
      if (ids && ID.test(ids.item_id)) return { a, id: ids.item_id }
    }
    return null
  }

  // The element that holds the card's main photo and nothing else: climb from the first image
  // in the link while the parent adds no text, or adds text without a price in it. The next
  // step up holds the name and price, so the block goes right after this element.
  function photoBox(a) {
    const img = a.querySelector('img')
    if (!img) return null
    const text = (n) => (n.textContent || '').trim()
    let box = img
    while (box.parentElement && box.parentElement !== a) {
      const p = box.parentElement
      const t = text(p)
      if (t !== text(box) && /Rp/.test(t)) break
      box = p
    }
    return box
  }

  function decorate(li) {
    const found = cardLink(li)
    const hosts = li.querySelectorAll('aff-stats')
    for (let i = 1; i < hosts.length; i++) hosts[i].remove() // never two blocks in one card
    let host = hosts[0] || null
    const id = found ? found.id : null
    const row = id ? rows[id] : null
    if (host && (!row || host.getAttribute('data-aff-block') !== id)) { // emptied, or now another item
      host.remove()
      host = null
    }
    if (!row) {
      if (li.hasAttribute('data-aff')) li.removeAttribute('data-aff')
      return
    }
    if (!host || host.hasAttribute('data-aff-fallback')) {
      host = host || makeBlock(id)
      const box = photoBox(found.a)
      if (box && box.parentNode) {
        if (box.nextSibling !== host) box.after(host)
        host.removeAttribute('data-aff-fallback')
      } else if (!host.isConnected) { // no photo yet: at the end of the card rather than over it,
        li.append(host) // moved under the photo by a later scan
        host.setAttribute('data-aff-fallback', '')
      }
    }
    if (li.getAttribute('data-aff') !== id) li.setAttribute('data-aff', id)
    renderBlock(host, row)
  }

  let scanTimer = 0
  function scanSoon() {
    if (!scanTimer) scanTimer = setTimeout(scan, 150)
  }
  const scan = safe(() => {
    scanTimer = 0
    if (!ui) return
    for (const li of document.querySelectorAll('[data-sqe="item"]')) decorate(li)
  })

  // ---- Panel ----

  const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { position: fixed; right: 16px; bottom: 96px; z-index: 2147483000;
  font: 12px/1.4 ${FONT}; color: #333; font-variant-numeric: tabular-nums; }
.i { width: 13px; height: 13px; flex: none; }
button { display: inline-flex; align-items: center; gap: 4px; font: 600 12px/1 ${FONT}; border-radius: 6px;
  padding: 5px 9px; cursor: pointer; border: 1.5px solid #ff6600; background: #fff; color: #ff6600; }
button:hover:not(:disabled) { background: #fff7e6; }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible { outline: 2px solid #ff7700; outline-offset: 1px; }
button.main { background: #ff6600; color: #fff; }
button.main:hover:not(:disabled) { background: #ff5500; }
button.quiet { border-color: #e5e5e5; color: #777; }
button.quiet:hover:not(:disabled) { background: #fafafa; }
.badge { background: #fff; color: #ff7700; border-radius: 999px; padding: 1px 7px; font-size: 11px; font-weight: 700; }
.pill { box-shadow: 0 2px 10px rgba(0,0,0,.2); border: 0; border-radius: 999px; padding: 8px 14px;
  background: #ff7700; color: #fff; gap: 6px; }
.pill:hover:not(:disabled) { background: #ff5500 !important; }
.card { width: min(760px, calc(100vw - 32px)); max-height: min(70vh, calc(100vh - 120px)); display: flex;
  flex-direction: column; background: #fff; border: 1px solid #e5e5e5; border-radius: 12px;
  box-shadow: 0 5px 20px rgba(0,0,0,.2); overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: #ff7700; color: #fff;
  border-bottom: 1px solid #ff9945; }
.head .title { font-weight: 600; }
.head .grow { flex: 1; }
.head button { border: 1px solid rgba(255,255,255,.7); background: transparent; color: #fff; padding: 4px 8px; }
.head button:hover:not(:disabled) { background: rgba(255,255,255,.15) !important; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid #e5e5e5;
  background: #fafafa; }
.status { flex: 1 0 100%; display: flex; align-items: center; gap: 5px; color: #777; font-size: 11.5px; }
.status .i { color: #ff7700; }
.status.warn { color: #b45309; font-weight: 600; }
.status.warn .i { color: #b45309; }
.note { padding: 6px 10px; background: #fff7e6; color: #7a3d06; border-bottom: 1px solid #f1d6ad; }
.note.dead { display: flex; align-items: center; gap: 10px; justify-content: space-between; background: #fdecea; color: #9b1c1c; font-weight: 600; }
.scroll { overflow: auto; flex: 1; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 5px 6px; border-bottom: 1px solid #e5e5e5; text-align: right; white-space: nowrap; vertical-align: top; }
th { position: sticky; top: 0; background: #ff7700; color: #fff; font-weight: 600; z-index: 1; }
th.name, td.name { text-align: left; white-space: normal; min-width: 200px; max-width: 280px; }
th.t, td.t { text-align: center; width: 28px; }
td.t input, th.t input { accent-color: #ff6600; margin: 0; cursor: pointer; }
td.name a { color: #333; text-decoration: none; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
td.name a:hover { text-decoration: underline; color: #ff6600; }
td.name .seller { color: #777; font-size: 11px; }
td.k { color: #b45309; font-weight: 600; }
td.warn { color: #c2410c; text-align: left; }
td.ok { color: #22a745; font-weight: 700; }
td.t .x { border: 0; background: none; color: #999; cursor: pointer; padding: 0 4px; font: inherit; line-height: 1; }
td.t .x:hover { color: #c2410c; }
tr.page td { background: #fffaf4; }
tbody tr:hover td { background: #fff7e6; }
.empty { padding: 16px 10px; color: #777; }
.back { position: fixed; inset: 0; z-index: 2147483001; background: rgba(0,0,0,.35); display: flex;
  align-items: center; justify-content: center; font: 12px/1.4 ${FONT}; color: #333; }
.dlg { width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column;
  background: #fff; border-radius: 12px; box-shadow: 0 8px 32px rgba(0,0,0,.25); overflow: hidden; }
.dlg:focus { outline: none; }
.list { overflow: auto; flex: 1; padding: 0 12px; }
.item { padding: 9px 0; border-bottom: 1px solid #e5e5e5; }
.item:last-child { border-bottom: 0; }
.nm { font-weight: 600; }
.nm .id, .hit .id, .picked .id { color: #777; font-weight: 400; }
.info { margin-top: 3px; color: #555; }
.muted { color: #777; }
.warn { color: #c2410c; }
.ok { color: #22a745; font-weight: 600; }
.bad { color: #c62828; font-weight: 600; }
.wait { color: #ff7700; font-weight: 600; }
.choice { display: flex; gap: 14px; margin-top: 4px; }
.choice label { display: flex; gap: 4px; align-items: center; cursor: pointer; }
.choice input { accent-color: #ff6600; }
.find { margin-top: 6px; }
.find input { width: 100%; padding: 6px 8px; border: 1px solid #e5e5e5; border-radius: 6px; font: 12px ${FONT}; }
.find input:focus { outline: 2px solid #ff7700; outline-offset: 0; }
.find [hidden] { display: none !important; }
.picked:empty { display: none; }
.picked { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; padding: 6px 8px; background: #fff;
  border: 1.5px solid #ff7700; border-radius: 8px; }
.picked .txt { flex: 1; min-width: 0; }
.picked .lbl { color: #ff6600; font-weight: 600; font-size: 11px; }
.picked button { padding: 4px 8px; flex: none; }
.hits { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; max-height: 300px; overflow: auto; }
button.hit { display: flex; align-items: center; gap: 8px; text-align: left; font-weight: 400; border: 1px solid #e5e5e5;
  color: #333; padding: 5px 8px; line-height: 1.3; width: 100%; }
.hit .txt, .picked .txt { display: flex; flex-direction: column; min-width: 0; }
.hit .nm2, .picked .nm2 { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hit .sub, .picked .sub { color: #777; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.th { width: 40px; height: 40px; flex: none; border-radius: 6px; object-fit: cover; background: #f0f0f0; border: 1px solid #eee; }
.err { padding: 8px 12px; background: #fdecea; color: #8c1d18; border-bottom: 1px solid #f3c7c3; }
.foot { display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-top: 1px solid #e5e5e5; }
input[type=checkbox] { accent-color: #ff6600; width: 14px; height: 14px; margin: 0; flex: none; cursor: pointer; }
input[type=checkbox]:disabled { cursor: default; }
.bulk[hidden], .bulk [hidden] { display: none !important; }
.bulk { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; background: #fff7e6; border-bottom: 1px solid #f5d9b8; }
.bulk .top { display: flex; align-items: center; gap: 10px; }
.bulk label.all { display: flex; align-items: center; gap: 6px; font-weight: 600; cursor: pointer; }
.bulk .count { color: #777; }
.bulk .choice { margin-top: 0; flex-wrap: wrap; }
.bulk .find { margin-top: 0; }
.item.row { display: flex; gap: 8px; align-items: flex-start; }
.item.row > input { margin-top: 2px; }
.item.row > .main { flex: 1; min-width: 0; }
.grp { color: #b45309; font-weight: 600; }
.grp label { display: flex; gap: 4px; align-items: center; margin-top: 4px; color: #333; font-weight: 400; cursor: pointer; }
.foot .status { flex: 1 1 auto; }
`

  function makePanel() {
    const host = document.createElement('aff-panel')
    const root = host.attachShadow({ mode: 'open' })
    const wrap = el('div', 'wrap')
    root.append(el('style', null, PANEL_CSS), wrap)
    for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation())

    let open = false
    let st = { queue: [], current: null, done: 0, total: 0, state: 'idle', message: null }
    let noteText = ''
    let noteTimer = 0
    let renderTimer = 0

    // The table holds only what was put there (Pilih, Ambil semua); other rows feed the cards.
    const tableRows = () => Object.values(rows).filter(R.inTable)
    const count = () => tableRows().length
    const running = () => !!st.current || st.queue.length > 0
    const tickedIds = () => tableRows().filter((r) => r.ticked).map((r) => String(r.item_id))
    // What "Baca komisi" would queue: ticked, not read in 24 h, not queued or open now.
    const toRead = () => R.getAllTargets(tickedIds(), rows, Date.now()).filter((id) => !R.offerPending(id, st.queue, st.current))
    const btn = (cls, ic, text) => {
      const b = el('button', cls)
      b.append(icon(ic), text)
      return b
    }

    // New products the app is making after a Simpan (the dialog closed by itself): the panel
    // asks the app every 3 s, which also marks the rows as saved, until none wait.
    let saveRun = null // { ids, total, added, failed, timer }
    const runText = () => saveRun ? `Membuat produk baru ${F.num(saveRun.added + saveRun.failed)} / ${F.num(saveRun.total)}` : ''

    function startRun(ids) {
      if (saveRun) { clearTimeout(saveRun.timer); ids = [...new Set([...saveRun.ids, ...ids])] }
      saveRun = { ids, total: ids.length, added: 0, failed: 0, timer: 0 }
      saveRun.timer = setTimeout(safe(pollRun), 3000)
      render()
    }

    async function pollRun() {
      const run = saveRun
      if (!run) return
      const r = await send({ type: 'saves' })
      if (saveRun !== run) return
      if (!r) { saveRun = null; return note(failText()) }
      if (r.ok && Array.isArray(r.result)) {
        const by = new Map(r.result.filter((x) => x && x.item_id != null).map((x) => [String(x.item_id), x]))
        let open = 0
        let joined = 0
        run.added = 0
        run.failed = 0
        for (const id of run.ids) {
          const x = by.get(id) // none: the app forgot it (restarted)
          const state = x && x.state
          if (state === 'waiting' || state === 'adding') open++
          else if (state === 'added') run.added++
          else run.failed++
          if (state === 'added' && x.joined) joined++
        }
        if (!open) {
          saveRun = null
          refresh()
          return note(`Produk baru selesai: ${F.num(run.added - joined)} dibuat` +
            (joined ? `, ${F.num(joined)} item ditautkan ke produk baru itu` : '') +
            (run.failed ? `, ${F.num(run.failed)} gagal (masih dicentang, tekan Simpan lagi)` : ''))
        }
        renderSoon()
      }
      run.timer = setTimeout(safe(pollRun), 3000) // app offline for a moment: keep asking
    }

    function statusText() {
      const base = offerStatus()
      if (!saveRun || base.warn) return base
      return running() ? { ...base, text: `${base.text} · ${runText()}` } : { text: runText(), warn: false, busy: true }
    }

    function offerStatus() {
      if (st.state === 'needs_check') return { text: 'Shopee minta login atau cek. Selesaikan di tab itu, lalu tekan Lanjutkan.', warn: true }
      if (st.state === 'paused' && running()) return { text: `Dijeda (${st.done} / ${st.total}). Tekan Lanjutkan.`, warn: true }
      if (running()) return { text: `Membaca komisi ${st.done} / ${st.total}`, warn: false, busy: true }
      if (st.total > 0) return { text: `Komisi selesai dibaca ${st.done} / ${st.total}`, warn: false }
      return { text: pageItemIds.length ? `${pageItemIds.length} item di halaman ini` : 'Belum ada hasil pencarian di halaman ini', warn: false }
    }

    function sortedRows() {
      const pos = new Map(pageItemIds.map((id, i) => [id, i]))
      return tableRows().sort((a, b) => (b.seen_at || 0) - (a.seen_at || 0) ||
        (pos.get(a.item_id) ?? 1e9) - (pos.get(b.item_id) ?? 1e9))
    }

    function tableRow(r, onPage) {
      const tr = el('tr', onPage ? 'page' : '')
      const tdT = el('td', 't')
      const cb = el('input')
      cb.type = 'checkbox'
      cb.checked = !!r.ticked
      cb.title = 'Pilih untuk Baca komisi atau Simpan'
      cb.addEventListener('change', safe(() => {
        const want = cb.checked
        send({ type: 'tick', item_id: r.item_id, on: want }).then((x) => {
          if (x && x.ok) return
          cb.checked = !want // refused or no answer: back to what it was
          if (!x) note(failText())
        })
      }))
      tdT.append(cb)
      const tdN = el('td', 'name')
      const name = r.name || r.item_id
      if (ID.test(String(r.shop_id || ''))) {
        const a = el('a', null, name)
        a.href = `https://shopee.co.id/product/${r.shop_id}/${r.item_id}`
        a.target = '_blank'
        a.rel = 'noopener'
        tdN.append(a)
      } else tdN.append(el('div', null, name))
      if (r.seller) tdN.append(el('div', 'seller', r.seller))
      const o = F.offerCells(r)
      const cells = [F.num(r.sold_total), F.num(r.sold_month), F.rp(r.revenue_month)]
      tr.append(tdT, tdN, ...cells.map((c) => el('td', null, c)))
      if (o.state === 'none' || o.state === 'failed') {
        const td = el('td', 'warn', o.creators)
        td.colSpan = 3
        tr.append(td)
      } else tr.append(el('td', null, o.creators), el('td', o.state === 'read' ? 'k' : null, o.commission),
        pctCell(o))
      tr.append(el('td', 't ok', R.isSaved(r) ? '✓' : '')) // a newer read than the save clears it
      const tdX = el('td', 't')
      const x = el('button', 'x', '✕')
      x.title = 'Keluarkan dari tabel'
      x.setAttribute('aria-label', `Keluarkan ${name} dari tabel`)
      x.addEventListener('click', safe(async () => {
        x.disabled = true
        if (!(await send({ type: 'untable', item_ids: [r.item_id] }))) note(failText())
      }))
      tdX.append(x)
      tr.append(tdX)
      return tr
    }

    // The header box: ticks every item in the list, or unticks them all once all are ticked.
    function tickAll(list) {
      const cb = el('input')
      cb.type = 'checkbox'
      const n = list.filter((r) => r.ticked).length
      cb.checked = n > 0 && n === list.length
      cb.indeterminate = n > 0 && n < list.length
      cb.title = cb.checked ? 'Batal pilih semua' : 'Pilih semua'
      cb.setAttribute('aria-label', cb.title)
      cb.addEventListener('change', safe(async () => {
        const on = n < list.length
        cb.disabled = true
        const r = await send({ type: 'tickMany', item_ids: list.map((x) => x.item_id), on })
        if (!r) return note(failText())
        render() // storage brings the new ticks; this puts the box back if nothing changed
      }))
      return cb
    }

    function render() {
      clearTimeout(renderTimer)
      renderTimer = 0
      if (!open) {
        const pill = btn('pill', 'chart-column', `Riset · ${F.num(count())} di tabel`)
        const n = tickedIds().length
        if (n) pill.append(el('span', 'badge', `${F.num(n)} dipilih`))
        if (saveRun) pill.append(el('span', 'badge', runText()))
        pill.title = 'Buka panel riset'
        pill.addEventListener('click', safe(() => { open = true; render(); refresh() }))
        wrap.replaceChildren(pill)
        return
      }
      const card = el('div', 'card')
      const head = el('div', 'head')
      const close = btn(null, 'chevron-down', 'Tutup')
      close.addEventListener('click', safe(() => { open = false; render() }))
      head.append(icon('chart-column'), el('div', 'title', 'Riset produk'), el('span', 'badge', `${F.num(count())} di tabel`),
        el('div', 'grow'), close)

      const bar = el('div', 'bar')
      const s = statusText()
      const want = toRead().length
      // Waiting on a login/check, or paused mid-run: the same Resume as the popup's.
      const waiting = st.state === 'needs_check' || (st.state === 'paused' && running())
      const resume = btn('main', 'play', 'Lanjutkan')
      resume.title = 'Lanjutkan setelah login atau cek di Shopee selesai (sama dengan Resume di popup)'
      resume.addEventListener('click', safe(async () => {
        resume.disabled = true
        if (!(await send({ type: 'resume' }))) note(failText())
        refresh()
      }))
      const read = btn(waiting ? null : 'main', 'percent', `Baca komisi (${F.num(want)})`)
      read.title = want ? 'Baca komisi produk yang dipilih, satu per satu (yang dibaca 24 jam terakhir dilewati)'
        : 'Pilih produk dulu (yang dibaca 24 jam terakhir dilewati)'
      read.disabled = !want
      read.addEventListener('click', safe(async () => {
        read.disabled = true
        const r = await send({ type: 'readTicked' })
        if (!r) return note(failText())
        note(r.added ? `${r.added} item masuk antrean` : 'Semua yang dipilih sudah dibaca atau sudah antre')
        refresh()
      }))
      const all = btn(null, 'list-checks', 'Ambil semua')
      all.title = 'Masukkan semua item di halaman hasil ini ke tabel dan baca offernya (yang dibaca 24 jam terakhir dilewati)'
      all.disabled = !pageItemIds.some((id) => rows[id]) // after "Hapus semua" until the next answer
      all.addEventListener('click', safe(async () => {
        all.disabled = true
        const r = await send({ type: 'getAll', pageItemIds })
        if (!r) return note(failText())
        note(r.added ? `${r.added} item masuk antrean` : 'Semua item di halaman ini sudah dibaca atau sudah antre')
        refresh()
      }))
      const stop = btn(null, 'circle-stop', 'Stop')
      stop.disabled = !running() && st.state !== 'needs_check'
      stop.addEventListener('click', safe(async () => {
        stop.disabled = true
        if (!(await send({ type: 'stopOffers' }))) note(failText())
        refresh()
      }))
      const save = btn(null, 'save', 'Simpan')
      save.disabled = !count()
      save.addEventListener('click', safe(() => openSave(tableRows().filter((r) => r.ticked))))
      const clear = btn('quiet', 'trash', 'Hapus semua')
      clear.disabled = !count()
      clear.addEventListener('click', safe(async () => {
        if (!window.confirm(`Keluarkan semua ${count()} item dari tabel riset? Angka di kartu tetap ada.`)) return
        if (!(await send({ type: 'clearRows' }))) note(failText())
      }))
      const status = el('div', s.warn ? 'status warn' : 'status')
      status.append(icon(s.warn ? 'circle-alert' : s.busy ? 'loader-circle' : 'chart-column'), s.text)
      bar.append(status, ...(waiting ? [resume] : []), read, all, stop, save, clear)

      const parts = [head, bar]
      if (noteText) {
        const n = el('div', orphaned ? 'note dead' : 'note', noteText)
        if (orphaned) { // stays until the page is reloaded: nothing here works any more
          const again = btn('main', 'play', 'Muat ulang halaman')
          again.addEventListener('click', () => location.reload())
          n.append(again)
        }
        parts.push(n)
      }
      const scroll = el('div', 'scroll')
      const list = sortedRows()
      if (!list.length) {
        scroll.append(el('div', 'empty', 'Tabel masih kosong. Tekan Pilih di kartu produk, atau Ambil semua untuk semua item di halaman ini.'))
      } else {
        const table = el('table')
        const hr = el('tr')
        const heads = [['t', '✓'], ['name', 'Nama'], ['', 'Terjual'], ['', 'Terjual/bulan'], ['', 'Omzet/bulan'],
          ['', 'Creator'], ['', 'Komisi'], ['', '% Komisi'], ['t', 'Saved'], ['t', '']]
        for (const [c, t] of heads) hr.append(el('th', c, t))
        hr.firstChild.replaceChildren(tickAll(list))
        const thead = el('thead')
        thead.append(hr)
        const tbody = el('tbody')
        const onPage = new Set(pageItemIds)
        for (const r of list) tbody.append(tableRow(r, onPage.has(r.item_id)))
        table.append(thead, tbody)
        scroll.append(table)
      }
      parts.push(scroll)
      const keepScroll = wrap.querySelector('.scroll')?.scrollTop || 0
      card.append(...parts)
      wrap.replaceChildren(card)
      scroll.scrollTop = keepScroll
    }

    function renderSoon() {
      if (!renderTimer) renderTimer = setTimeout(safe(render), 150)
    }

    function note(text) {
      noteText = text
      clearTimeout(noteTimer)
      if (!orphaned) noteTimer = setTimeout(() => { noteText = ''; renderSoon() }, 6000)
      if (!open) open = true
      render()
    }

    let refreshTimer = 0
    function refresh() { // progress and state from the background (also expires old rows)
      clearTimeout(refreshTimer)
      refreshTimer = setTimeout(safe(async () => {
        const asked = rowsVersion
        const r = await send({ type: 'researchState' })
        if (!r || !ui) return
        st = { queue: Array.isArray(r.queue) ? r.queue : [], current: r.current || null,
          done: Number(r.done) || 0, total: Number(r.total) || 0, state: r.state || 'idle', message: r.message || null }
        // Rows read before a newer storage change (a Pilih, Hapus semua, a search answer) would
        // put the cards and the table back to how they were: keep the newer ones then.
        if (r.rows && typeof r.rows === 'object' && rowsVersion === asked) {
          rows = r.rows
          scanSoon()
        }
        renderSoon()
        if (dlg && dlg.phase !== 'saving') paintAll(dlg) // an offer read finished or started
      }), 200)
    }

    // ---- Save dialog: ticked rows go to the app, each to a new or an existing product ----
    // Lives in this shadow root beside the panel, so panel re-renders leave it alone. Every
    // Shopee or app text goes in through textContent (el()).

    const NO_SHOP = 'Belum bisa disimpan: buka lagi dari halaman pencarian'
    const PENDING = 'Komisi belum dibaca — tunggu sebentar'
    const SKIPPED = 'Tidak disimpan: komisi belum dibaca. Simpan lagi setelah selesai.'
    const APP_ITEM = /^\d{3,20}$/ // what the app takes as an item id
    let dlg = null

    const hitName = (h) => String(h.name || h.cover_title || h.title || h.id)
    const knownText = (k) => `Sudah ada di ${k.product_name || `produk ${k.product_id}`} — angka diperbarui`
    // Its offer page is queued or being read: left out of a save until the commission is in.
    const pending = (it) => R.offerPending(it.row.item_id, st.queue, st.current)
    // The row as it is now (offers read since the dialog opened), not as it was then.
    const liveRow = (it) => rows[it.row.item_id] || it.row

    function closeSave() {
      if (!dlg) return
      dlg.alive = false
      clearTimeout(dlg.poll)
      dlg.back.remove()
      dlg = null
    }

    function openSave(ticked) {
      if (!ticked.length) return note('Centang dulu produk yang mau disimpan')
      closeSave()
      const d = { alive: true, phase: 'checking', poll: 0, items: ticked.map((row) => {
        const item = R.toSaveItem(row, { target: 'new' }) // null without a shop id
        const ok = item && APP_ITEM.test(item.item_id) && ID.test(item.shop_id)
        return { row, item: ok ? item : null, known: null, choice: 'new', product: null, err: '', result: null, save: null, checked: false }
      }), bulk: { mode: 'existing', product: null, err: '' } }
      dlg = d
      d.back = el('div', 'back')
      d.box = el('div', 'dlg')
      d.back.append(d.box)
      d.back.addEventListener('click', safe((e) => { if (e.target === d.back && d.phase !== 'saving') closeSave() }))
      d.back.addEventListener('keydown', safe((e) => { if (e.key === 'Escape' && d.phase !== 'saving') closeSave() }))
      const head = el('div', 'head')
      head.append(icon('save'), el('div', 'title', 'Simpan ke aplikasi'), el('span', 'badge', `${F.num(d.items.length)} item`))
      d.errBox = el('div', 'err')
      d.errBox.hidden = true
      const list = el('div', 'list')
      for (const it of d.items) {
        const nm = el('div', 'nm', it.row.name || it.row.item_id)
        if (it.row.name) nm.append(el('span', 'id', ` · ${it.row.item_id}`))
        it.body = el('div')
        it.cb = el('input')
        it.cb.type = 'checkbox'
        it.cb.title = 'Centang untuk memasukkan item ini ke produk yang sama dengan item lain yang dicentang'
        it.cb.addEventListener('change', safe(() => {
          it.checked = it.cb.checked
          paintAll(d)
        }))
        const main = el('div', 'main')
        main.append(nm, it.body)
        const node = el('div', 'item row')
        node.append(it.cb, main)
        list.append(node)
      }
      const foot = el('div', 'foot')
      d.status = el('div', 'status muted')
      d.cancel = el('button', 'quiet', 'Batal')
      d.cancel.addEventListener('click', safe(closeSave))
      d.ok = el('button', 'main', 'Simpan')
      d.ok.addEventListener('click', safe(() => submit(d)))
      foot.append(d.status, d.cancel, d.ok)
      d.box.append(head, bulkBar(d), d.errBox, list, foot)
      root.append(d.back)
      d.box.tabIndex = -1 // focus inside at once, so Escape works before any click
      d.box.focus()
      check(d)
      refresh() // the offer queue as it is now, for the "Komisi belum dibaca" rows
    }

    function showError(d, text) {
      d.errBox.textContent = text
      d.errBox.hidden = !text
    }

    function lock(d, on) {
      for (const n of d.box.querySelectorAll('input, button')) n.disabled = on
    }

    function paintAll(d) {
      for (const it of d.items) paintItem(d, it)
      if (d.paintBulk) d.paintBulk()
    }

    // Can join the checked group: savable, not on a product yet, not saved, commission read.
    const groupable = (it) => !!it.item && !it.known && !it.result && !pending(it)
    const grouped = (d) => d.items.filter((it) => it.checked && groupable(it))

    // What a checked item will become, in place of its own choice.
    function groupLine(d, it) {
      if (d.bulk.mode === 'existing') {
        const p = d.bulk.product
        return p ? el('div', 'info grp', `→ ke ${p.name} · ${p.id}`) : el('div', 'info warn', '→ ke produk yang dipilih di atas')
      }
      const g = grouped(d)
      if (g.length < 2) return el('div', 'info grp', '→ jadi produk baru')
      const lead = leadOf(d)
      const box = el('div', 'info grp')
      box.append(el('div', null, lead === it
        ? `→ jadi 1 produk baru (judul & foto dari item ini), bersama ${F.num(g.length - 1)} item lain`
        : '→ ditautkan ke produk baru itu'))
      box.append(radioOf('lead', it.row.item_id, 'Jadikan judul utama produk', lead === it, (v) => {
        d.bulk.lead = v
        paintAll(d)
      }))
      return box
    }

    // The checked item whose Shopee title names the new product (and whose photo it takes).
    function leadOf(d) {
      const g = grouped(d)
      return g.find((it) => it.row.item_id === d.bulk.lead) || g[0]
    }

    function paintItem(d, it) {
      it.cb.disabled = d.phase !== 'ready' || !groupable(it)
      it.cb.checked = it.checked && groupable(it)
      if (!it.item) return it.body.replaceChildren(el('div', 'info warn', NO_SHOP))
      if (it.result) return it.body.replaceChildren(resultLine(it))
      if (d.phase === 'done') return it.body.replaceChildren(el('div', 'info muted', SKIPPED))
      if (pending(it)) return it.body.replaceChildren(el('div', 'info wait', PENDING))
      if (d.phase === 'checking') return it.body.replaceChildren(el('div', 'info muted', 'Memeriksa di aplikasi…'))
      if (d.phase === 'checkFailed') return it.body.replaceChildren(el('div', 'info muted', 'Belum diperiksa'))
      if (it.known) return it.body.replaceChildren(el('div', 'info', knownText(it.known)))
      if (it.checked) return it.body.replaceChildren(groupLine(d, it))
      if (!it.choiceUi) it.choiceUi = choiceUi(d, it)
      if (it.body.firstChild !== it.choiceUi) it.body.replaceChildren(it.choiceUi)
    }

    function resultLine(it) {
      const x = it.result
      if (x.state === 'updated') {
        return el('div', 'info ok', knownText(it.known || { product_id: x.product_id || '?', product_name: '' }))
      }
      if (x.state === 'linked') {
        const p = it.product && it.product.id === String(x.product_id) ? `${it.product.name} · ${it.product.id}` : x.product_id
        return el('div', 'info ok', `Ditautkan ke ${p}`)
      }
      if (x.state === 'queued') {
        const s = it.save ? it.save.state : 'waiting'
        const pid = it.save && it.save.product_id ? ` · ${it.save.product_id}` : ''
        if (s === 'added' && it.save.joined) return el('div', 'info ok', `Ditautkan ke produk baru${pid}`)
        if (s === 'added') return el('div', 'info ok', `Produk baru dibuat${pid}`)
        if (s === 'failed') return el('div', 'info bad', `Gagal: ${it.save.error || 'tidak diketahui'}`)
        if (s === 'adding') return el('div', 'info wait', 'Sedang dibuat jadi produk baru…')
        if (s === 'gone') return el('div', 'info muted', 'Aplikasi tidak lagi mencatat item ini. Cek halaman Produk.')
        return el('div', 'info wait', 'Antre jadi produk baru…')
      }
      return el('div', 'info bad', `Gagal: ${x.error || 'tidak diketahui'}`)
    }

    // A product's photo from Shopee's CDN (the app's own photo needs a login this page doesn't have).
    function thumb(src) {
      const ok = typeof src === 'string' && /^https:\/\/[a-z0-9.-]+\.susercontent\.com\/file\/[A-Za-z0-9_-]+$/.test(src)
      if (!ok) return el('div', 'th')
      const img = el('img', 'th')
      img.alt = ''
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
      img.src = src + '_tn'
      img.addEventListener('error', () => img.replaceWith(el('div', 'th')))
      return img
    }

    // What a hit says under its name: id, how many links it has, its Shopee title.
    function hitSub(h) {
      const parts = [String(h.id)]
      if (typeof h.links === 'number') parts.push(h.links ? `${F.num(h.links)} link` : 'belum ada link') // older app: no count
      const t = String(h.title || h.cover_title || '').trim()
      if (t && t !== h.name) parts.push(t)
      return parts.join(' · ')
    }

    function hitText(h) {
      const t = el('span', 'txt')
      t.append(el('span', 'nm2', h.name), el('span', 'sub', hitSub(h)))
      return t
    }

    // The chosen product, with a button to search again; the list of hits is closed meanwhile.
    function pickedCard(p, search) {
      if (!p) return []
      const t = hitText(p)
      t.prepend(el('span', 'lbl', 'Dipilih'))
      const again = el('button', null, 'Ganti')
      again.type = 'button'
      again.addEventListener('click', safe(() => search.edit()))
      return [thumb(p.image), t, again]
    }

    function radioOf(group, value, text, on, pick) {
      const label = el('label')
      const r = el('input')
      r.type = 'radio'
      r.name = group
      r.value = value
      r.checked = on
      r.addEventListener('change', safe(() => pick(value)))
      label.append(r, text)
      return label
    }

    // "Produk baru" (default) or "Produk yang ada" with a search box (productSearch).
    function choiceUi(d, it) {
      const box = el('div')
      const group = `c${it.row.item_id}`
      const find = el('div', 'find')
      const picked = el('div', 'picked')
      const search = productSearch(d, (p) => {
        it.product = p
        it.err = ''
        paint()
      })
      const msg = el('div', 'info')
      function paint() {
        find.hidden = it.choice !== 'existing'
        picked.replaceChildren(...pickedCard(it.product, search))
        search.sync(it.product)
        msg.textContent = it.err
        msg.className = it.err ? 'info bad' : 'info'
      }
      const choose = (value) => {
        it.choice = value
        it.err = ''
        paint()
        if (value === 'existing') search.input.focus()
      }
      const choice = el('div', 'choice')
      choice.append(radioOf(group, 'new', 'Produk baru', it.choice === 'new', choose),
        radioOf(group, 'existing', 'Produk yang ada', it.choice === 'existing', choose))
      find.append(picked, search.input, search.hits)
      box.append(choice, find, msg)
      it.paint = paint
      paint()
      return box
    }

    // Above the list: check all, and where the checked items go (one product they all share).
    function bulkBar(d) {
      const bar = el('div', 'bulk')
      const all = el('input')
      all.type = 'checkbox'
      all.addEventListener('change', safe(() => {
        for (const it of d.items) if (groupable(it)) it.checked = all.checked
        paintAll(d)
      }))
      const allLabel = el('label', 'all')
      allLabel.append(all, 'Pilih semua')
      const count = el('span', 'count')
      const top = el('div', 'top')
      top.append(allLabel, count)
      const choose = (mode) => {
        d.bulk.mode = mode
        d.bulk.err = ''
        showError(d, '')
        paintAll(d)
        if (mode === 'existing') search.input.focus()
      }
      const opts = el('div', 'choice')
      opts.append(el('span', null, 'Masukkan yang dicentang ke:'),
        radioOf('bulk', 'existing', 'Produk yang ada', true, choose),
        radioOf('bulk', 'new', '1 produk baru', false, choose))
      const find = el('div', 'find')
      const picked = el('div', 'picked')
      const search = productSearch(d, (p) => {
        d.bulk.product = p
        d.bulk.err = ''
        showError(d, '')
        paintAll(d)
      })
      search.input.placeholder = 'Cari produk untuk semua yang dicentang'
      find.append(picked, search.input, search.hits)
      const msg = el('div', 'info bad')
      bar.append(top, opts, find, msg)
      d.paintBulk = () => {
        const can = d.items.filter(groupable)
        const n = grouped(d).length
        bar.hidden = d.phase === 'done' || !d.items.some((it) => it.item)
        all.disabled = d.phase !== 'ready' || !can.length
        all.checked = n > 0 && n === can.length
        all.indeterminate = n > 0 && n < can.length
        count.textContent = n ? `${F.num(n)} dicentang` : 'Centang item yang produknya sama'
        opts.hidden = !n
        find.hidden = !n || d.bulk.mode !== 'existing'
        picked.replaceChildren(...pickedCard(d.bulk.product, search))
        search.sync(d.bulk.product)
        msg.textContent = d.bulk.err
        msg.hidden = !d.bulk.err
      }
      return bar
    }

    // A search box for the app's products: 300 ms after typing, the top 8 hits (photo, name,
    // id, links). A click hands the hit to onPick and closes the box and its hits until Ganti.
    function productSearch(d, onPick) {
      const input = el('input')
      input.type = 'search'
      input.placeholder = 'Cari nama atau id produk'
      const hits = el('div', 'hits')
      let timer = 0
      let seq = 0
      let editing = false // Ganti pressed: the box shows although a product is chosen
      input.addEventListener('input', safe(() => {
        clearTimeout(timer)
        const mine = ++seq
        const q = input.value.trim()
        if (q.length < 2) return void hits.replaceChildren()
        timer = setTimeout(safe(async () => {
          hits.replaceChildren(el('div', 'muted', 'Mencari…'))
          const r = await send({ type: 'searchProducts', q })
          if (mine !== seq || !d.alive) return
          if (!r) return void hits.replaceChildren(el('div', 'bad', failText()))
          if (!r.ok) return void hits.replaceChildren(el('div', 'bad', r.error || 'Gagal mencari'))
          const found = (Array.isArray(r.result) ? r.result : []).filter((h) => h && h.id != null).slice(0, 8)
          if (!found.length) return void hits.replaceChildren(el('div', 'muted', 'Tidak ketemu'))
          hits.replaceChildren(...found.map((h) => {
            const p = { id: String(h.id), name: hitName(h), image: h.image || null, links: typeof h.links === 'number' ? h.links : null,
              title: h.title || '', cover_title: h.cover_title || '' }
            const b = el('button', 'hit')
            b.type = 'button'
            b.title = p.name
            b.append(thumb(p.image), hitText(p))
            b.addEventListener('click', safe(() => {
              seq++ // a search still under way never reopens the list
              clearTimeout(timer)
              input.value = ''
              hits.replaceChildren()
              editing = false
              onPick(p)
            }))
            return b
          }))
        }), 300)
      }))
      return {
        input, hits,
        sync(chosen) { // after a paint: with a product chosen, the box waits for Ganti
          const show = !chosen || editing
          input.hidden = !show
          hits.hidden = !show
        },
        edit() {
          editing = true
          input.hidden = false
          hits.hidden = false
          input.focus()
        },
      }
    }

    async function check(d) {
      d.phase = 'checking'
      showError(d, '')
      d.ok.disabled = true
      paintAll(d)
      const ids = d.items.filter((it) => it.item).map((it) => it.item.item_id)
      const r = ids.length ? await send({ type: 'known', item_ids: ids }) : { ok: true, result: {} }
      if (!d.alive) return
      if (!r || !r.ok) { // offline, no key: nothing changes, the user can try again
        d.phase = 'checkFailed'
        showError(d, r ? r.error || 'Gagal' : failText())
        d.ok.textContent = 'Coba lagi'
        d.ok.disabled = false
        return paintAll(d)
      }
      const k = r.result && typeof r.result === 'object' ? r.result : {}
      for (const it of d.items) {
        const x = it.item ? k[it.item.item_id] : null
        it.known = x && typeof x === 'object' ? { product_id: String(x.product_id ?? ''), product_name: String(x.product_name || '') } : null
      }
      d.phase = 'ready'
      d.ok.textContent = 'Simpan'
      d.ok.disabled = !d.items.some((it) => it.item)
      paintAll(d)
    }

    async function submit(d) {
      if (d.phase === 'checkFailed') return check(d)
      if (d.phase === 'done') return closeSave()
      if (d.phase !== 'ready') return
      const todo = d.items.filter((it) => it.item && !it.result && !pending(it))
      if (!todo.length) return showError(d, 'Tunggu komisi selesai dibaca dulu.')
      const group = todo.filter((it) => it.checked && groupable(it))
      if (group.length && d.bulk.mode === 'existing' && !d.bulk.product) {
        d.bulk.err = 'Pilih produknya dulu'
        paintAll(d)
        return showError(d, 'Pilih produk untuk item yang dicentang.')
      }
      let missing = false
      for (const it of todo) {
        if (!it.known && !group.includes(it) && it.choice === 'existing' && !it.product) {
          it.err = 'Pilih produk dulu'
          missing = true
          if (it.paint) it.paint()
        }
      }
      if (missing) return showError(d, 'Ada item yang belum dipilih produknya.')
      const key = `g${Date.now()}`
      const choiceOf = (it) => {
        if (group.includes(it)) {
          if (d.bulk.mode === 'existing') {
            it.product = d.bulk.product // for the "Ditautkan ke" line
            return { target: 'existing', product_id: d.bulk.product.id }
          }
          return group.length > 1 ? { target: 'group', group: key } : { target: 'new' }
        }
        return !it.known && it.choice === 'existing' ? { target: 'existing', product_id: it.product.id } : { target: 'new' }
      }
      const lead = group.length > 1 && d.bulk.mode === 'new' ? leadOf(d) : null
      const items = R.leadFirst(todo.map((it) => R.toSaveItem(liveRow(it), choiceOf(it))).filter(Boolean),
        lead ? lead.row.item_id : null)
      const joined = d.bulk.mode === 'new' && group.length > 1 ? group.length : 0
      if (!items.length) return
      d.phase = 'saving'
      showError(d, '')
      lock(d, true)
      d.status.textContent = 'Menyimpan…'
      const sent = new Set(items.map((x) => x.item_id))
      const r = await send({ type: 'save', items })
      if (!d.alive) return
      if (!r || !r.ok) { // offline, no key, 400: nothing saved, ticks and choices stay
        d.phase = 'ready'
        lock(d, false)
        d.status.textContent = ''
        return showError(d, r ? r.error || 'Gagal' : failText())
      }
      const by = new Map((Array.isArray(r.result?.results) ? r.result.results : [])
        .filter((x) => x && x.item_id != null).map((x) => [String(x.item_id), x]))
      for (const it of todo) {
        if (!sent.has(it.item.item_id)) continue
        it.result = by.get(it.item.item_id) || { state: 'failed', error: 'tidak ada jawaban dari aplikasi' }
      }
      // Nothing failed: the dialog closes; new products are followed in the panel.
      if (!todo.some((it) => it.result && it.result.state === 'failed')) {
        const queued = todo.filter((it) => it.result && it.result.state === 'queued').map((it) => it.item.item_id)
        const saved = todo.length - queued.length
        const later = d.items.filter((it) => it.item && !it.result).length // offer still being read
        closeSave()
        if (queued.length) startRun(queued)
        const alone = queued.length - joined
        const parts = [saved && `${F.num(saved)} item tersimpan`, alone > 0 && `${F.num(alone)} sedang dibuat jadi produk baru`,
          joined && `${F.num(joined)} item sedang dibuat jadi 1 produk baru`,
          later && `${F.num(later)} menunggu komisi (Simpan lagi nanti)`].filter(Boolean)
        return note(parts.join(' · '))
      }
      d.phase = 'done'
      lock(d, false)
      d.cancel.hidden = true
      d.ok.textContent = 'Tutup'
      paintAll(d)
      if (waiting(d).length) {
        d.status.textContent = 'Membuat produk baru…'
        d.poll = setTimeout(safe(() => pollSaves(d)), 3000)
      } else d.status.textContent = 'Selesai'
    }

    const waiting = (d) => d.items.filter((it) => it.result && it.result.state === 'queued' &&
      (!it.save || it.save.state === 'waiting' || it.save.state === 'adding'))

    // While new products are being made: ask the app every 3 s until none wait or are being added.
    async function pollSaves(d) {
      if (!d.alive || !d.back.isConnected) return // closed, or the panel left with the page
      const r = await send({ type: 'saves' })
      if (!d.alive) return
      if (!r) return void showError(d, failText())
      if (r.ok && Array.isArray(r.result)) {
        showError(d, '')
        const by = new Map(r.result.filter((x) => x && x.item_id != null).map((x) => [String(x.item_id), x]))
        // gone: the app forgot it (restart); the background's markAdded cleared its save_queued
        for (const it of waiting(d)) it.save = by.get(it.item.item_id) || { state: 'gone' }
        paintAll(d)
      } else showError(d, r.error || 'Gagal')
      if (waiting(d).length) d.poll = setTimeout(safe(() => pollSaves(d)), 3000)
      else d.status.textContent = 'Selesai'
    }

    return { host, render: renderSoon, refresh, note }
  }

  // ---- Start and stop with the page ----

  const onSearchPage = () => R.isResearchPage(location.pathname, location.search)

  async function start() {
    useFont()
    const observer = new MutationObserver(scanSoon)
    const panel = makePanel()
    ui = { observer, panel }
    try {
      const s = await chrome.storage.local.get('researchRows')
      if (ui && s.researchRows && typeof s.researchRows === 'object') rows = s.researchRows
    } catch { /* extension reloaded */ }
    if (!ui || ui.panel !== panel) return
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href'] })
    document.body.append(panel.host)
    panel.render()
    panel.refresh()
    scan()
  }

  function stop() {
    if (!ui) return
    ui.observer.disconnect()
    ui.panel.host.remove()
    ui = null
    for (const h of document.querySelectorAll('aff-stats')) h.remove()
    for (const li of document.querySelectorAll('[data-aff]')) li.removeAttribute('data-aff')
  }

  const sync = safe(() => {
    if (!document.body) return
    const url = location.pathname + location.search
    if (url !== pageUrl) { // another search or results page: its own answer is still coming
      pageUrl = url
      if (Date.now() - answerAt > ANSWER_GRACE_MS && pageItemIds.length) {
        pageItemIds = []
        if (ui) ui.panel.render()
      }
    }
    if (onSearchPage() && !ui) start().catch(() => {})
    else if (!onSearchPage() && ui) stop()
  })

  try {
    chrome.storage.onChanged.addListener(safe((changes, area) => {
      if (area !== 'local' || !ui) return
      if (changes.researchRows) {
        const v = changes.researchRows.newValue
        rows = v && typeof v === 'object' ? v : {}
        rowsVersion++
        scanSoon()
        ui.panel.render()
      }
      if (changes.offerQueue || changes.offerRun || changes.current || changes.state) ui.panel.refresh()
    }))
  } catch { /* extension reloaded */ }

  sync()
  setInterval(sync, 1000) // Shopee changes pages without reloading
})()
