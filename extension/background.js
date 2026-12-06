// Every 30 s: ask the app for one product that still needs a name or photo, open its normal
// Shopee page (never the affiliate link) in a background tab, take the data the page loads,
// post it to the app, close the tab. At most one page at a time, about 2 a minute.
// A login or check page pauses everything until the user deals with it and presses Resume.
//
// Product research shares that one slot: ticked items queue their affiliate offer page
// (offerQueue), served first, one at a time in one visible reused tab (offerTab), 3 s apart.
// The offer queue never needs the app. Rows live only in chrome.storage.local (researchRows).

importScripts('research/parse.js', 'research/rows.js')
const R = globalThis.AffResearch

const VERSION = chrome.runtime.getManifest().version
const TICK_MIN = 0.5
const PAGE_TIMEOUT = 45_000

const store = {
  async get() {
    const s = await chrome.storage.local.get(['app', 'paused', 'state', 'message', 'current', 'watch', 'watchTab', 'key'])
    return { app: s.app || 'http://localhost:8000', paused: !!s.paused, state: s.state || 'idle', message: s.message || null, current: s.current || null, watch: !!s.watch, watchTab: s.watchTab || null, key: s.key || '' }
  },
  set: (o) => chrome.storage.local.set(o),
}

const NEEDS_KEY = "Add your extension key in the helper's settings"

async function api(path, body) {
  const { app, key } = await store.get()
  const headers = key ? { 'X-Api-Key': key } : {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  const r = await fetch(app.replace(/\/+$/, '') + path, body === undefined ? { headers } : {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  const j = await r.json().catch(() => ({}))
  if (r.status === 401) {
    const e = new Error(NEEDS_KEY)
    e.status = 401
    throw e
  }
  if (!r.ok) throw new Error(j.detail || `app answered ${r.status}`)
  return j
}

async function setState(state, message = null) {
  await store.set({ state, message })
  const badge = { needs_check: '!', needs_key: '!', app_offline: 'off', paused: '||' }[state] || ''
  chrome.action.setBadgeText({ text: badge })
  chrome.action.setBadgeBackgroundColor({ color: state === 'needs_check' || state === 'needs_key' ? '#a46b00' : '#455e8e' })
  api('/api/shopee/status', { state, message, version: VERSION }).catch(() => {})
}

async function closeTab(id) {
  try { await chrome.tabs.remove(id) } catch { /* already closed */ }
}

// "Open all now": go through the list in one visible tab, a few seconds apart, so the user
// can watch. Otherwise one background tab every 30 s.
const WATCH_GAP = 3000

async function after() {
  const { watch } = await store.get()
  const { queue } = await research()
  if (watch || queue.length) setTimeout(tick, WATCH_GAP)
}

// ---- Product research: rows and the offer queue (no app calls here) ----

const OFFER_URL = (id) => `https://affiliate.shopee.co.id/offer/product_offer/${id}`
const SHOPEE_TAB = /^https:\/\/([a-z0-9-]+\.)*shopee\.co\.id\//
const ID = /^\d{1,20}$/

// Storage read-modify-writes of the research keys run one after another.
let chain = Promise.resolve()
function serial(fn) {
  const p = chain.then(fn)
  chain = p.catch(() => {})
  return p
}

async function research() {
  const s = await chrome.storage.local.get(['researchRows', 'offerQueue', 'offerRun', 'offerTab'])
  const run = s.offerRun && typeof s.offerRun === 'object' ? s.offerRun : {}
  return {
    rows: s.researchRows && typeof s.researchRows === 'object' ? s.researchRows : {},
    queue: Array.isArray(s.offerQueue) ? s.offerQueue.map(String) : [],
    run: { done: Number(run.done) || 0, total: Number(run.total) || 0 },
    offerTab: typeof s.offerTab === 'number' ? s.offerTab : null,
  }
}

const offerItem = (cur) => (cur && cur.kind === 'offer' ? cur.item_id : null)

// Call inside serial(): append ids, starting a fresh {done, total} when nothing was running.
async function addOffers(r, ids) {
  const { current } = await store.get()
  const busy = offerItem(current)
  const { queue, added } = R.enqueue(r.queue, ids, busy)
  if (!added.length) return 0
  const fresh = !r.queue.length && !busy
  const run = fresh ? { done: 0, total: added.length } : { done: r.run.done, total: r.run.total + added.length }
  await chrome.storage.local.set({ offerQueue: queue, offerRun: run })
  return added.length
}

function cleanOffer(d) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return {
    creators: n(d.creators),
    commission: n(d.commission),
    commission_pct: n(d.commission_pct),
    seller: typeof d.seller === 'string' && d.seller ? d.seller : null,
    no_offer: d.no_offer === true,
  }
}

async function finishOffer(cur, data) {
  const now = Date.now()
  await serial(async () => {
    const r = await research()
    const rows = R.applyOffer(r.rows, cleanOffer(data), now, cur.item_id)
    delete rows[cur.item_id].offer_failed_at // applyOffer returned a fresh copy of this row
    await chrome.storage.local.set({ researchRows: rows, offerRun: { done: r.run.done + 1, total: Math.max(r.run.total, r.run.done + 1) } })
    await store.set({ current: null })
  })
  await setState('working', data.no_offer ? `No affiliate offer for ${cur.item_id}` : `Read the offer of ${cur.item_id}`)
  setTimeout(tick, WATCH_GAP) // next offer, or close the tab when the queue is empty
}

async function offerFailed(id) {
  const now = Date.now()
  await serial(async () => {
    const r = await research()
    const rows = { ...r.rows, [id]: { ...(r.rows[id] || { item_id: id }), offer_failed_at: now } }
    await chrome.storage.local.set({ researchRows: rows, offerRun: { done: r.run.done + 1, total: Math.max(r.run.total, r.run.done + 1) } })
  })
}

async function openOffer(id) {
  const url = OFFER_URL(id)
  const { offerTab } = await research()
  let tab = null
  if (offerTab != null) {
    try {
      const t = await chrome.tabs.get(offerTab)
      // Reuse it only while it is still on Shopee (tab ids can be reused after a restart).
      if (SHOPEE_TAB.test(t.url || t.pendingUrl || '')) tab = await chrome.tabs.update(offerTab, { url, active: true })
    } catch { tab = null }
  }
  if (!tab) tab = await chrome.tabs.create({ url, active: true })
  await chrome.storage.local.set({ offerTab: tab.id })
  await store.set({ current: { kind: 'offer', item_id: id, tabId: tab.id, started: Date.now() } })
  setTimeout(tick, PAGE_TIMEOUT + 500) // notice a page that never gives data
}

// Serve the offer queue first. Returns true when it used the slot this step.
async function serveOffers() {
  const pick = await serial(async () => {
    const r = await research()
    r.queue = r.queue.filter((x) => ID.test(x)) // the key can be set by hand; only item ids reach a URL
    if (!r.queue.length) {
      if (r.offerTab != null) await chrome.storage.local.set({ offerTab: null }) // before closing: onRemoved must not see it
      return { id: null, closeTab: r.offerTab }
    }
    const [id, ...rest] = r.queue
    let run = r.run
    if (r.offerTab == null && run.done >= run.total) run = { done: 0, total: r.queue.length } // queue set directly
    else if (run.done + r.queue.length > run.total) run = { done: run.done, total: run.done + r.queue.length }
    await chrome.storage.local.set({ offerQueue: rest, offerRun: run })
    return { id, left: rest.length }
  })
  if (!pick.id) {
    if (pick.closeTab == null) return false
    closeTab(pick.closeTab)
    const { run } = await research()
    await setState('idle', `Offers done (${run.done} / ${run.total})`)
    return true
  }
  await openOffer(pick.id)
  await setState('working', `Reading the offer of ${pick.id} (${pick.left} left)`)
  return true
}

async function expireRows() {
  await serial(async () => {
    const r = await research()
    const rows = R.expire(r.rows, Date.now())
    if (Object.keys(rows).length !== Object.keys(r.rows).length) await chrome.storage.local.set({ researchRows: rows })
    return rows
  })
}

async function finish(cur, data) {
  await store.set({ current: null })
  try {
    const r = await api('/api/shopee/product', data)
    await setState('idle', r.incomplete ? `Read ${r.name || data.item_id}, still missing a name or photo` : `Added ${r.name}`)
  } catch (e) {
    await setState('idle', `App refused ${data.item_id}: ${e.message}`)
  }
  const { watchTab } = await store.get()
  if (cur?.tabId && cur.tabId !== watchTab) closeTab(cur.tabId)
  after()
}

async function stopWatch(message) {
  const { watchTab } = await store.get()
  await store.set({ watch: false, watchTab: null })
  if (watchTab) closeTab(watchTab)
  if (message) await setState('idle', message)
}

async function openPage(item, watch) {
  const { watchTab } = await store.get()
  let tab = null
  if (watch && watchTab) {
    try { tab = await chrome.tabs.update(watchTab, { url: item.page, active: true }) } catch { tab = null }
  }
  if (!tab) tab = await chrome.tabs.create({ url: item.page, active: !!watch })
  if (watch) await store.set({ watchTab: tab.id })
  await store.set({ current: { ...item, tabId: tab.id, started: Date.now() } })
  setTimeout(tick, PAGE_TIMEOUT + 500) // notice a page that never gives data
  return tab
}

function summarize(rows) {
  const busy = rows.filter((r) => r.state === 'waiting' || r.state === 'adding').length
  return { total: rows.length, busy: busy > 0, done: rows.length - busy,
    added: rows.filter((r) => r.state === 'added').length, failed: rows.filter((r) => r.state === 'failed').length }
}

// After pasted links are added in the app, start "Open all now" for them.
async function watchImports() {
  const { openAfterImport } = await chrome.storage.local.get('openAfterImport')
  if (!openAfterImport) return
  let im
  try { im = summarize(await api('/api/product-imports')) } catch { return }
  if (im.busy) return void setTimeout(watchImports, 2000)
  await chrome.storage.local.set({ openAfterImport: false })
  await store.set({ watch: true, paused: false })
  tick()
}

let ticking = false
async function tick() {
  if (ticking) return
  ticking = true
  try { await step() } finally { ticking = false }
}

async function step() {
  const s = await store.get()
  const cur = s.current
  if (cur) {
    if (s.state === 'needs_check') return setState('needs_check', s.message) // still waiting for the user
    if (Date.now() - cur.started < PAGE_TIMEOUT) return
    await store.set({ current: null })
    if (cur.kind === 'offer') { // the offer tab stays for the next item; no app call
      await offerFailed(cur.item_id)
      await setState('idle', `No offer data on the page of ${cur.item_id}`)
    } else {
      if (cur.tabId !== s.watchTab) closeTab(cur.tabId)
      await api('/api/shopee/fail', { item_id: cur.item_id, reason: 'the page gave no product data in 45 s' }).catch(() => {})
      await setState('idle', `No product data on the page of ${cur.item_id}`)
      if (s.watch) return after()
    }
  }
  if (s.paused) return setState('paused', 'Paused from the extension')
  if (await serveOffers()) return // offers first; the app path below runs only when none are queued
  let next
  try {
    next = await api('/api/shopee/pending')
  } catch (e) {
    if (s.watch) await stopWatch()
    if (e.status === 401) return setState('needs_key', NEEDS_KEY)
    return setState('app_offline', `Can't reach the app at ${s.app}`)
  }
  if (!next.item) {
    if (s.watch) return stopWatch('Done: went through the whole list')
    return setState('idle', next.left ? null : 'Nothing to fill')
  }
  await openPage(next.item, s.watch)
  await setState('working', `Reading product ${next.item.item_id}` + (s.watch ? ` (${next.left} left)` : ''))
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('tick', { periodInMinutes: TICK_MIN, delayInMinutes: 0.1 }))
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.set({ offerTab: null }) // tab ids start over after a browser restart
  chrome.alarms.create('tick', { periodInMinutes: TICK_MIN })
})
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'tick') { tick(); watchImports(); expireRows().catch(() => {}) } })

// A login or check page in our tab: stop and let the user handle it in that tab. On the
// affiliate portal, leaving /offer/product_offer/ (e.g. to its login page) counts as a check.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url) return
  const { current } = await store.get()
  if (!current || current.tabId !== tabId) return
  const leftOffer = current.kind === 'offer' && /^https:\/\/affiliate\.shopee\.co\.id\//.test(info.url) &&
    !info.url.includes('/offer/product_offer/')
  if (leftOffer || /shopee\.co\.id\/(verify|buyer\/login)/.test(info.url)) {
    await setState('needs_check', 'Shopee wants a login or a check. Open the waiting tab, finish it, then press Resume.')
  }
})

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { current, state, watchTab } = await store.get()
  if (watchTab === tabId) await store.set({ watch: false, watchTab: null }) // closing it stops the run
  const offerTabClosed = await serial(async () => { // closing the offer tab stops the offer run
    const { offerTab } = await research()
    if (offerTab !== tabId) return false
    await chrome.storage.local.set({ offerTab: null, offerQueue: [] })
    return true
  })
  if (current && current.tabId === tabId) {
    await store.set({ current: null })
    if (state === 'needs_check') await setState('paused', 'The check tab was closed. Press Resume when ready.')
    else if (state === 'working') await setState('idle', offerTabClosed ? 'Offer tab closed: stopped reading offers' : null)
  } else if (offerTabClosed && state === 'working') {
    await setState('idle', 'Offer tab closed: stopped reading offers')
  }
})

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === 'pdp') {
      const { current } = await store.get()
      if (current && current.kind !== 'offer' && sender.tab && sender.tab.id === current.tabId && msg.data.item_id === current.item_id) {
        await finish(current, { ...msg.data, shop_id: msg.data.shop_id || current.shop_id })
      }
      return reply({ ok: true })
    }
    if (msg.type === 'add') { // "Add this product" from the popup
      try {
        const r = await api('/api/shopee/product', msg.data)
        reply({ ok: true, result: r })
      } catch (e) { reply({ ok: false, error: e.message }) }
      return
    }
    if (msg.type === 'resume') {
      const { current } = await store.get()
      if (current) await store.set({ current: null })
      if (offerItem(current)) { // the interrupted offer page goes back to the front of the queue
        await serial(async () => {
          const r = await research()
          await chrome.storage.local.set({ offerQueue: [current.item_id, ...r.queue.filter((x) => x !== current.item_id)] })
        })
      }
      await store.set({ paused: false })
      await setState('idle', 'Resumed')
      tick()
      return reply({ ok: true })
    }
    if (msg.type === 'watch') {
      await store.set({ watch: true, paused: false })
      tick() // a page already open in the background finishes first, then the list follows
      return reply({ ok: true })
    }
    if (msg.type === 'stopWatch') {
      const { current } = await store.get()
      if (current && current.kind !== 'offer') await store.set({ current: null }) // an offer page keeps going
      await stopWatch('Stopped')
      return reply({ ok: true })
    }
    if (msg.type === 'pause') {
      await store.set({ paused: true })
      await setState('paused', 'Paused from the extension')
      return reply({ ok: true })
    }
    if (msg.type === 'showTab') {
      const { current } = await store.get()
      if (current) {
        try {
          const t = await chrome.tabs.update(current.tabId, { active: true })
          await chrome.windows.update(t.windowId, { focused: true })
        } catch { /* gone */ }
      }
      return reply({ ok: true })
    }
    if (msg.type === 'status') {
      const s = await store.get()
      let app = null
      let imports = null
      try {
        app = await api('/api/shopee/status')
        imports = summarize(await api('/api/product-imports'))
      } catch { /* offline */ }
      const { openAfterImport } = await chrome.storage.local.get('openAfterImport')
      return reply({ ...s, appStatus: app, imports, openAfterImport: !!openAfterImport })
    }
    if (msg.type === 'addLinks') { // pasted links: the app adds them one by one (resolving short links)
      try {
        await api('/api/product-imports', { urls: msg.urls })
        await chrome.storage.local.set({ openAfterImport: !!msg.open })
        if (msg.open) watchImports()
        reply({ ok: true })
      } catch (e) { reply({ ok: false, error: e.message }) }
      return
    }
    if (msg.type === 'setApp') {
      await store.set({ app: msg.app, key: (msg.key || '').trim() })
      await setState('idle')
      return reply({ ok: true })
    }
    // ---- Product research (never calls the app) ----
    if (msg.type === 'searchRows') {
      const rows = (Array.isArray(msg.rows) ? msg.rows : []).filter((r) => r && ID.test(String(r.item_id)))
        .map((r) => ({ ...r, item_id: String(r.item_id) }))
      await serial(async () => {
        const r = await research()
        await chrome.storage.local.set({ researchRows: R.mergeRows(r.rows, rows, Date.now()) })
      })
      return reply({ ok: true })
    }
    if (msg.type === 'offer') {
      const { current } = await store.get()
      if (offerItem(current) && sender.tab && sender.tab.id === current.tabId &&
        String(msg.item_id) === current.item_id && msg.data && typeof msg.data === 'object') {
        await finishOffer(current, msg.data)
      }
      return reply({ ok: true })
    }
    if (msg.type === 'tick') {
      const id = String(msg.item_id ?? '')
      if (!ID.test(id)) return reply({ ok: false })
      const on = !!msg.on
      const added = await serial(async () => {
        const r = await research()
        const rows = { ...r.rows, [id]: { ...(r.rows[id] || { item_id: id }), ticked: on } }
        await chrome.storage.local.set({ researchRows: rows })
        if (on) return addOffers(r, R.getAllTargets([id], rows, Date.now())) // skips offers read in 24 h
        if (r.queue.includes(id)) { // unticked before its turn: drop it from the queue
          await chrome.storage.local.set({ offerQueue: r.queue.filter((x) => x !== id),
            offerRun: { done: r.run.done, total: Math.max(r.run.done, r.run.total - 1) } })
        }
        return 0
      })
      if (added) tick()
      return reply({ ok: true })
    }
    if (msg.type === 'getAll') {
      const ids = (Array.isArray(msg.pageItemIds) ? msg.pageItemIds : []).map(String)
      const added = await serial(async () => {
        const r = await research()
        return addOffers(r, R.getAllTargets(ids, r.rows, Date.now()))
      })
      if (added) tick()
      return reply({ ok: true, added })
    }
    if (msg.type === 'stopOffers') {
      const tabId = await serial(async () => {
        const r = await research()
        await chrome.storage.local.set({ offerQueue: [], offerTab: null })
        return r.offerTab
      })
      const { current, state } = await store.get()
      const wasOffer = !!offerItem(current)
      if (wasOffer) await store.set({ current: null })
      if (tabId != null) closeTab(tabId)
      if (wasOffer || (tabId != null && state === 'working')) {
        await setState('idle', 'Stopped reading offers')
      }
      return reply({ ok: true })
    }
    if (msg.type === 'researchState') {
      await expireRows().catch(() => {})
      const r = await research()
      const s = await store.get()
      return reply({ rows: r.rows, queue: r.queue, current: offerItem(s.current), done: r.run.done, total: r.run.total,
        state: s.state, message: s.message })
    }
    if (msg.type === 'clearRows') {
      await serial(() => chrome.storage.local.set({ researchRows: {} }))
      return reply({ ok: true })
    }
    reply({ ok: false })
  })()
  return true
})
