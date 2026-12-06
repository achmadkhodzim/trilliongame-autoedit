// Isolated world on shopee.co.id, after parse.js, rows.js and format.js.
// - Every page: takes the search_items answers page-hook.js passes on, turns them into rows
//   and hands them to the background (searchRows). The latest answer's item ids are this
//   tab's "page" for Get all.
// - /search pages only: a stats block inside each product card (matched by the item id in the
//   card's own link, under the photo) and a collapsible research panel, both in shadow roots.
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
  let ui = null // { observer, panel } while on a /search page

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

  // ---- Search answers (all shopee.co.id pages) ----

  window.addEventListener('message', safe((e) => {
    const d = e.data
    if (e.source !== window || !d || d.source !== 'autoeditaff-hook' || d.kind !== 'search') return
    const found = R.parseSearch(d.json)
    pageItemIds = found.map((r) => r.item_id)
    pageUrl = location.pathname + location.search
    answerAt = Date.now()
    if (found.length) send({ type: 'searchRows', rows: found, pageItemIds })
    if (ui) ui.panel.render()
  }))
  window.postMessage({ source: 'autoeditaff-cs', kind: 'replay-search' }, location.origin)

  // ---- Card blocks ----

  const CARD_CSS = `
:host { all: initial; display: block; }
.box { font: 11px/1.4 Roboto, "Helvetica Neue", Arial, sans-serif; color: #222; background: #f4f6fb;
  border-top: 1px solid #dde3f0; border-bottom: 1px solid #dde3f0; padding: 5px 8px 6px; cursor: default;
  -webkit-user-select: text; user-select: text; }
.l { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
b { font-weight: 600; color: #111; }
.ad { display: inline-block; background: #ee4d2d; color: #fff; border-radius: 2px; padding: 0 4px;
  margin-right: 4px; font-size: 10px; line-height: 14px; font-weight: 600; }
.muted { color: #777; }
.warn { color: #a46b00; }
.acts { display: flex; gap: 4px; margin-top: 5px; }
button { all: unset; box-sizing: border-box; font: 600 11px/1 Roboto, Arial, sans-serif; padding: 5px 6px;
  border-radius: 3px; cursor: pointer; text-align: center; white-space: nowrap; }
button:focus-visible { outline: 2px solid #455e8e; outline-offset: 1px; }
.link { flex: 1; background: #455e8e; color: #fff; }
.link:hover { background: #374b73; }
.tick { border: 1px solid #455e8e; color: #455e8e; background: #fff; }
.tick[aria-checked="true"] { background: #e3e9f6; }
`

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
        const show = (v) => { b.setAttribute('aria-checked', String(v)); b.textContent = v ? '☑ Dipilih' : '☐ Pilih' }
        show(on) // storage brings the real state back
        send({ type: 'tick', item_id: itemId, on }).then((r) => {
          if (r && r.ok) return
          if (b.isConnected) show(!on) // refused or no answer: back to what it was
          if (!r && ui) ui.panel.note(RELOADED)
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
    const top = el('div', 'l')
    if (row.is_ad) top.append(el('span', 'ad', 'Ad'))
    top.append(el('b', null, F.num(row.sold_total)), ' Terjual')
    const lines = [
      top,
      [el('b', null, F.num(row.sold_month)), ' Terjual/bulan'],
      [el('b', null, F.rp(row.revenue_month)), '/bulan'],
      ['♥ ', el('b', null, F.num(row.likes))],
    ]
    const o = F.offerCells(row)
    if (o.state === 'read' || o.state === 'unread') {
      lines.push([el('b', null, o.creators), ' Creator'], ['Komisi ', el('b', null, o.commission)],
        ['Komisi ', el('b', null, o.pct)])
    } else {
      lines.push(el('div', 'l warn', o.creators))
    }
    lines.push(el('div', 'l muted', row.location || '–'), el('div', 'l muted', F.listedText(row.listed_at, Date.now())))
    const acts = el('div', 'acts')
    const link = el('button', 'link', 'Link Affiliate')
    link.dataset.act = 'link'
    link.title = 'Buka halaman offer affiliate di tab baru'
    const tick = el('button', 'tick', row.ticked ? '☑ Dipilih' : '☐ Pilih')
    tick.dataset.act = 'tick'
    tick.setAttribute('role', 'checkbox')
    tick.setAttribute('aria-checked', String(!!row.ticked))
    tick.title = 'Centang untuk membaca Creator dan Komisi'
    acts.append(link, tick)
    box.replaceChildren(...lines.map((x) => {
      if (x instanceof Element) return x
      const d = el('div', 'l')
      d.append(...x)
      return d
    }), acts)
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
    for (const li of document.querySelectorAll('li[data-sqe="item"]')) decorate(li)
  })

  // ---- Panel ----

  const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { position: fixed; right: 16px; bottom: 96px; z-index: 2147483000;
  font: 12px/1.4 Roboto, "Helvetica Neue", Arial, sans-serif; color: #222; }
button { font: 600 12px/1 Roboto, Arial, sans-serif; border-radius: 4px; padding: 7px 10px; cursor: pointer;
  border: 1px solid #455e8e; background: #fff; color: #455e8e; }
button:hover:not(:disabled) { background: #eef2fa; }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible { outline: 2px solid #455e8e; outline-offset: 1px; }
button.main { background: #455e8e; color: #fff; }
button.main:hover:not(:disabled) { background: #374b73; }
button.danger { border-color: #b3261e; color: #b3261e; }
.pill { box-shadow: 0 2px 10px rgba(0,0,0,.2); border-radius: 18px; padding: 9px 14px; background: #455e8e; color: #fff; }
.pill:hover { background: #374b73 !important; }
.card { width: min(760px, calc(100vw - 32px)); max-height: min(70vh, calc(100vh - 120px)); display: flex;
  flex-direction: column; background: #fff; border: 1px solid #ccd3e2; border-radius: 8px;
  box-shadow: 0 6px 24px rgba(0,0,0,.18); overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 8px 10px; background: #455e8e; color: #fff; }
.head .title { font-weight: 600; flex: 1; }
.head button { border-color: #fff; background: transparent; color: #fff; padding: 5px 8px; }
.head button:hover { background: rgba(255,255,255,.15) !important; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid #e4e8f0; }
.status { flex: 1; min-width: 140px; color: #444; }
.status.warn { color: #a46b00; font-weight: 600; }
.note { padding: 6px 10px; background: #fff7e0; color: #5a4300; border-bottom: 1px solid #f0e2b0; }
.scroll { overflow: auto; flex: 1; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 5px 6px; border-bottom: 1px solid #eef0f5; text-align: right; white-space: nowrap; vertical-align: top; }
th { position: sticky; top: 0; background: #f4f6fb; font-weight: 600; color: #444; z-index: 1; }
th.name, td.name { text-align: left; white-space: normal; min-width: 200px; max-width: 280px; }
th.t, td.t { text-align: center; width: 28px; }
td.name a { color: #222; text-decoration: none; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
td.name a:hover { text-decoration: underline; }
td.name .seller { color: #777; font-size: 11px; }
td.warn { color: #a46b00; text-align: left; }
tr.page td { background: #fbfcff; }
.empty { padding: 16px 10px; color: #666; }
.back { position: fixed; inset: 0; z-index: 2147483001; background: rgba(0,0,0,.35); display: flex;
  align-items: center; justify-content: center; font: 12px/1.4 Roboto, "Helvetica Neue", Arial, sans-serif; color: #222; }
.dlg { width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column;
  background: #fff; border-radius: 8px; box-shadow: 0 8px 32px rgba(0,0,0,.25); overflow: hidden; }
.dlg:focus { outline: none; }
.list { overflow: auto; flex: 1; padding: 0 12px; }
.item { padding: 9px 0; border-bottom: 1px solid #eef0f5; }
.item:last-child { border-bottom: 0; }
.nm { font-weight: 600; }
.nm .id, .hit .id, .picked .id { color: #777; font-weight: 400; }
.info { margin-top: 3px; color: #444; }
.muted { color: #777; }
.warn { color: #a46b00; }
.ok { color: #2e6b2e; font-weight: 600; }
.bad { color: #b3261e; font-weight: 600; }
.wait { color: #455e8e; font-weight: 600; }
.choice { display: flex; gap: 14px; margin-top: 4px; }
.choice label { display: flex; gap: 4px; align-items: center; cursor: pointer; }
.find { margin-top: 6px; }
.find input { width: 100%; padding: 6px 8px; border: 1px solid #ccd3e2; border-radius: 4px; font: 12px Roboto, Arial, sans-serif; }
.find input:focus { outline: 2px solid #455e8e; outline-offset: 0; }
.picked { margin-bottom: 4px; }
.hits { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
button.hit { text-align: left; font-weight: 400; border-color: #e0e5ef; color: #222; padding: 6px 8px; line-height: 1.3; }
.err { padding: 8px 12px; background: #fdecea; color: #8c1d18; border-bottom: 1px solid #f3c7c3; }
.foot { display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-top: 1px solid #e4e8f0; }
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

    const count = () => Object.keys(rows).length
    const running = () => !!st.current || st.queue.length > 0

    function statusText() {
      if (st.state === 'needs_check') return { text: 'Shopee minta login atau cek. Selesaikan di tab itu, lalu tekan Resume di helper.', warn: true }
      if (st.state === 'paused' && running()) return { text: `Dijeda (${st.done} / ${st.total}). Tekan Resume di helper.`, warn: true }
      if (running()) return { text: `Membaca offer ${st.done} / ${st.total}`, warn: false }
      if (st.total > 0) return { text: `Offer selesai ${st.done} / ${st.total}`, warn: false }
      return { text: pageItemIds.length ? `${pageItemIds.length} item di halaman ini` : 'Belum ada hasil pencarian di halaman ini', warn: false }
    }

    function sortedRows() {
      const pos = new Map(pageItemIds.map((id, i) => [id, i]))
      return Object.values(rows).sort((a, b) => (b.seen_at || 0) - (a.seen_at || 0) ||
        (pos.get(a.item_id) ?? 1e9) - (pos.get(b.item_id) ?? 1e9))
    }

    function tableRow(r, onPage) {
      const tr = el('tr', onPage ? 'page' : '')
      const tdT = el('td', 't')
      const cb = el('input')
      cb.type = 'checkbox'
      cb.checked = !!r.ticked
      cb.title = 'Centang untuk membaca Creator dan Komisi'
      cb.addEventListener('change', safe(() => {
        const want = cb.checked
        send({ type: 'tick', item_id: r.item_id, on: want }).then((x) => {
          if (x && x.ok) return
          cb.checked = !want // refused or no answer: back to what it was
          if (!x) note(RELOADED)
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
      } else tr.append(el('td', null, o.creators), el('td', null, o.commission), el('td', null, o.pct))
      tr.append(el('td', 't', R.isSaved(r) ? '✓' : '')) // a newer read than the save clears it
      return tr
    }

    function render() {
      clearTimeout(renderTimer)
      renderTimer = 0
      if (!open) {
        const pill = el('button', 'pill', `Riset · ${F.num(count())} item  ▴`)
        pill.title = 'Buka panel riset'
        pill.addEventListener('click', safe(() => { open = true; render(); refresh() }))
        wrap.replaceChildren(pill)
        return
      }
      const card = el('div', 'card')
      const head = el('div', 'head')
      const close = el('button', null, 'Tutup ▾')
      close.addEventListener('click', safe(() => { open = false; render() }))
      head.append(el('div', 'title', `Riset produk · ${F.num(count())} item`), close)

      const bar = el('div', 'bar')
      const s = statusText()
      const all = el('button', 'main', 'Ambil semua')
      all.title = 'Centang dan baca offer semua item di halaman hasil ini (yang dibaca 24 jam terakhir dilewati)'
      all.disabled = !pageItemIds.some((id) => rows[id]) // after "Hapus semua" until the next answer
      all.addEventListener('click', safe(async () => {
        all.disabled = true
        const r = await send({ type: 'getAll', pageItemIds })
        if (!r) return note(RELOADED)
        note(r.added ? `${r.added} item masuk antrean` : 'Semua item di halaman ini sudah dibaca atau sudah antre')
        refresh()
      }))
      const stop = el('button', null, 'Stop')
      stop.disabled = !running() && st.state !== 'needs_check'
      stop.addEventListener('click', safe(async () => {
        stop.disabled = true
        if (!(await send({ type: 'stopOffers' }))) note(RELOADED)
        refresh()
      }))
      const save = el('button', null, 'Simpan')
      save.disabled = !count()
      save.addEventListener('click', safe(() => openSave(Object.values(rows).filter((r) => r.ticked))))
      const clear = el('button', 'danger', 'Hapus semua')
      clear.disabled = !count()
      clear.addEventListener('click', safe(async () => {
        if (!window.confirm(`Hapus semua ${count()} item dari daftar riset?`)) return
        if (!(await send({ type: 'clearRows' }))) note(RELOADED)
      }))
      bar.append(el('div', s.warn ? 'status warn' : 'status', s.text), all, stop, save, clear)

      const parts = [head, bar]
      if (noteText) parts.push(el('div', 'note', noteText))
      const scroll = el('div', 'scroll')
      const list = sortedRows()
      if (!list.length) {
        scroll.append(el('div', 'empty', 'Belum ada item. Cari produk di Shopee, hasilnya masuk ke sini.'))
      } else {
        const table = el('table')
        const hr = el('tr')
        const heads = [['t', '✓'], ['name', 'Nama'], ['', 'Terjual'], ['', 'Terjual/bulan'], ['', 'Omset/bulan'],
          ['', 'Creator'], ['', 'Komisi'], ['', '% Komisi'], ['t', 'Saved']]
        for (const [c, t] of heads) hr.append(el('th', c, t))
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
      noteTimer = setTimeout(() => { noteText = ''; renderSoon() }, 6000)
      if (!open) open = true
      render()
    }

    let refreshTimer = 0
    function refresh() { // progress and state from the background (also expires old rows)
      clearTimeout(refreshTimer)
      refreshTimer = setTimeout(safe(async () => {
        const r = await send({ type: 'researchState' })
        if (!r || !ui) return
        st = { queue: Array.isArray(r.queue) ? r.queue : [], current: r.current || null,
          done: Number(r.done) || 0, total: Number(r.total) || 0, state: r.state || 'idle', message: r.message || null }
        if (r.rows && typeof r.rows === 'object') rows = r.rows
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
        return { row, item: ok ? item : null, known: null, choice: 'new', product: null, err: '', result: null, save: null }
      }) }
      dlg = d
      d.back = el('div', 'back')
      d.box = el('div', 'dlg')
      d.back.append(d.box)
      d.back.addEventListener('click', safe((e) => { if (e.target === d.back && d.phase !== 'saving') closeSave() }))
      d.back.addEventListener('keydown', safe((e) => { if (e.key === 'Escape' && d.phase !== 'saving') closeSave() }))
      const head = el('div', 'head')
      head.append(el('div', 'title', `Simpan ke aplikasi · ${F.num(d.items.length)} item`))
      d.errBox = el('div', 'err')
      d.errBox.hidden = true
      const list = el('div', 'list')
      for (const it of d.items) {
        const nm = el('div', 'nm', it.row.name || it.row.item_id)
        if (it.row.name) nm.append(el('span', 'id', ` · ${it.row.item_id}`))
        it.body = el('div')
        const node = el('div', 'item')
        node.append(nm, it.body)
        list.append(node)
      }
      const foot = el('div', 'foot')
      d.status = el('div', 'status muted')
      d.cancel = el('button', null, 'Batal')
      d.cancel.addEventListener('click', safe(closeSave))
      d.ok = el('button', 'main', 'Simpan')
      d.ok.addEventListener('click', safe(() => submit(d)))
      foot.append(d.status, d.cancel, d.ok)
      d.box.append(head, d.errBox, list, foot)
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
    }

    function paintItem(d, it) {
      if (!it.item) return it.body.replaceChildren(el('div', 'info warn', NO_SHOP))
      if (it.result) return it.body.replaceChildren(resultLine(it))
      if (d.phase === 'done') return it.body.replaceChildren(el('div', 'info muted', SKIPPED))
      if (pending(it)) return it.body.replaceChildren(el('div', 'info wait', PENDING))
      if (d.phase === 'checking') return it.body.replaceChildren(el('div', 'info muted', 'Memeriksa di aplikasi…'))
      if (d.phase === 'checkFailed') return it.body.replaceChildren(el('div', 'info muted', 'Belum diperiksa'))
      if (it.known) return it.body.replaceChildren(el('div', 'info', knownText(it.known)))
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
        if (s === 'added') return el('div', 'info ok', `Produk baru dibuat${it.save.product_id ? ` · ${it.save.product_id}` : ''}`)
        if (s === 'failed') return el('div', 'info bad', `Gagal: ${it.save.error || 'tidak diketahui'}`)
        if (s === 'adding') return el('div', 'info wait', 'Sedang dibuat jadi produk baru…')
        if (s === 'gone') return el('div', 'info muted', 'Aplikasi tidak lagi mencatat item ini. Cek halaman Produk.')
        return el('div', 'info wait', 'Antre jadi produk baru…')
      }
      return el('div', 'info bad', `Gagal: ${x.error || 'tidak diketahui'}`)
    }

    // "Produk baru" (default) or "Produk yang ada" with a search box: 300 ms after typing,
    // the app's top 8 hits (name · id); a click picks one.
    function choiceUi(d, it) {
      const box = el('div')
      const group = `c${it.row.item_id}`
      const find = el('div', 'find')
      const picked = el('div', 'picked')
      const input = el('input')
      input.type = 'search'
      input.placeholder = 'Cari nama atau id produk'
      const hits = el('div', 'hits')
      const msg = el('div', 'info')
      function paint() {
        find.hidden = it.choice !== 'existing'
        picked.replaceChildren(...(it.product
          ? [el('span', null, 'Dipilih: '), el('b', null, it.product.name), el('span', 'id', ` · ${it.product.id}`)]
          : []))
        msg.textContent = it.err
        msg.className = it.err ? 'info bad' : 'info'
      }
      const radio = (value, text) => {
        const label = el('label')
        const r = el('input')
        r.type = 'radio'
        r.name = group
        r.value = value
        r.checked = it.choice === value
        r.addEventListener('change', safe(() => {
          it.choice = value
          it.err = ''
          paint()
          if (value === 'existing') input.focus()
        }))
        label.append(r, text)
        return label
      }
      const choice = el('div', 'choice')
      choice.append(radio('new', 'Produk baru'), radio('existing', 'Produk yang ada'))
      let timer = 0
      let seq = 0
      input.addEventListener('input', safe(() => {
        clearTimeout(timer)
        const mine = ++seq
        const q = input.value.trim()
        if (q.length < 2) return void hits.replaceChildren()
        timer = setTimeout(safe(async () => {
          hits.replaceChildren(el('div', 'muted', 'Mencari…'))
          const r = await send({ type: 'searchProducts', q })
          if (mine !== seq || !d.alive) return
          if (!r) return void hits.replaceChildren(el('div', 'bad', RELOADED))
          if (!r.ok) return void hits.replaceChildren(el('div', 'bad', r.error || 'Gagal mencari'))
          const found = (Array.isArray(r.result) ? r.result : []).filter((h) => h && h.id != null).slice(0, 8)
          if (!found.length) return void hits.replaceChildren(el('div', 'muted', 'Tidak ketemu'))
          hits.replaceChildren(...found.map((h) => {
            const b = el('button', 'hit')
            b.type = 'button'
            b.append(el('span', null, hitName(h)), el('span', 'id', ` · ${h.id}`))
            b.addEventListener('click', safe(() => {
              it.product = { id: String(h.id), name: hitName(h) }
              it.err = ''
              paint()
            }))
            return b
          }))
        }), 300)
      }))
      find.append(picked, input, hits)
      box.append(choice, find, msg)
      it.paint = paint
      paint()
      return box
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
        showError(d, r ? r.error || 'Gagal' : RELOADED)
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
      let missing = false
      for (const it of todo) {
        if (!it.known && it.choice === 'existing' && !it.product) {
          it.err = 'Pilih produk dulu'
          missing = true
          if (it.paint) it.paint()
        }
      }
      if (missing) return showError(d, 'Ada item yang belum dipilih produknya.')
      const items = todo.map((it) => R.toSaveItem(liveRow(it), !it.known && it.choice === 'existing'
        ? { target: 'existing', product_id: it.product.id } : { target: 'new' })).filter(Boolean)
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
        return showError(d, r ? r.error || 'Gagal' : RELOADED)
      }
      const by = new Map((Array.isArray(r.result?.results) ? r.result.results : [])
        .filter((x) => x && x.item_id != null).map((x) => [String(x.item_id), x]))
      for (const it of todo) {
        if (!sent.has(it.item.item_id)) continue
        it.result = by.get(it.item.item_id) || { state: 'failed', error: 'tidak ada jawaban dari aplikasi' }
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
      if (!r) return void showError(d, RELOADED)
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

  const onSearchPage = () => /^\/search\/?$/.test(location.pathname)

  async function start() {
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
    for (const li of document.querySelectorAll('li[data-aff]')) li.removeAttribute('data-aff')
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
        scanSoon()
        ui.panel.render()
      }
      if (changes.offerQueue || changes.offerRun || changes.current || changes.state) ui.panel.refresh()
    }))
  } catch { /* extension reloaded */ }

  sync()
  setInterval(sync, 1000) // Shopee changes pages without reloading
})()
