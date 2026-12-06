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
      tr.append(el('td', 't', r.saved_at ? '✓' : ''))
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
      save.addEventListener('click', safe(() => openSaveDialog(Object.values(rows).filter((r) => r.ticked))))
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
      }), 200)
    }

    return { host, render: renderSoon, refresh, note }
  }

  // Task 6 replaces this with the save dialog (new or existing product per ticked item).
  function openSaveDialog(ticked) {
    if (!ui) return
    ui.panel.note(ticked.length ? `Segera: simpan ${ticked.length} item ke aplikasi.` : 'Segera. Centang item dulu.')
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
