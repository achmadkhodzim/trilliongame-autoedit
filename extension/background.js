// Every 30 s: ask the app for one product that still needs a name or photo, or whose data the
// dashboard asked to update, open its normal Shopee page (never the affiliate link) in a
// background tab, take the data the page loads, post it to the app, close the tab. At most one
// page at a time; while more are waiting, the next opens 10 s after the last one did.
// A login or check page pauses everything until the user deals with it and presses Resume.
//
// Product research shares that one slot: ticked items queue their affiliate offer page
// (offerQueue), served first, one at a time in one visible reused tab (offerTab), 3 s apart.
// The offer queue never needs the app. Rows live only in chrome.storage.local (researchRows).
// The dashboard's "Update data" (Products) adds saved links to that same queue: they come with
// /api/shopee/pending (`offers`), are remembered in appOffers, and each result is posted back
// to /api/shopee/offer. Stop tells the app (/api/shopee/offers/stop) so they don't come back.

importScripts('research/parse.js', 'research/rows.js')
const R = globalThis.AffResearch

const VERSION = chrome.runtime.getManifest().version
const TICK_MIN = 0.5
const PAGE_TIMEOUT = 45_000
// A product page we opened: research/pdp.js sends its full row (with item/get's sold numbers)
// soon after the page answer; without it, the name and photo alone go to the app after this.
const PDP_WAIT = 12_000
// While the app has more product pages waiting: one every 10 s (start to start), never sooner
// than 2 s after the last one finished.

// Wait between two Shopee pages (product or offer): a random number of seconds in the range the
// user set in the popup, so the pages do not come at a machine's even pace.
const DEFAULT_WAIT = { min: 10, max: 20 }
const fin = (v) => typeof v === 'number' && Number.isFinite(v)
function readWait(w) {
  if (!w || typeof w !== 'object') return { ...DEFAULT_WAIT }
  const min = fin(w.min) ? Math.max(0, w.min) : DEFAULT_WAIT.min
  return { min, max: fin(w.max) ? Math.max(min, w.max) : min }
}
// The popup's setting: whole seconds, at least 2, at most 10 minutes, max never below min.
function cleanWait(min, max) {
  const clamp = (v, lo) => Math.min(600, Math.max(lo, Math.round(Number(v))))
  const lo = fin(Number(min)) ? clamp(min, 2) : 2
  return { min: lo, max: fin(Number(max)) ? clamp(max, lo) : lo }
}

const store = {
  async get() {
    const s = await chrome.storage.local.get(['app', 'paused', 'state', 'message', 'current', 'watch', 'watchTab', 'key', 'settling', 'workTab', 'wait', 'nextAt'])
    return { app: s.app || 'http://localhost:8000', paused: !!s.paused, state: s.state || 'idle', message: s.message || null, current: s.current || null, watch: !!s.watch, watchTab: s.watchTab || null, key: s.key || '', settling: s.settling || null, workTab: s.workTab ?? null,
      wait: readWait(s.wait), nextAt: s.nextAt || 0 }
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
  if (!r.ok) {
    const e = new Error(typeof j.detail === 'string' ? j.detail : `app answered ${r.status}`)
    e.status = r.status
    throw e
  }
  return j
}

// For the research save dialog: {ok, result} or {ok: false, error}. An error without a status
// never got an answer from the app.
async function appReply(fn) {
  try {
    return { ok: true, result: await fn() }
  } catch (e) {
    return { ok: false, error: e.status ? e.message : `Can't reach the app at ${(await store.get()).app}` }
  }
}

// A Shopee check waits for the user: one notification (not one per tick); clicking it opens
// the waiting tab. It goes when the helper leaves the check state.
const CHECK_NOTE = 'check'
function noteCheck(was, state) {
  if (!chrome.notifications) return
  if (state === 'needs_check' && was !== 'needs_check') {
    chrome.notifications.create(CHECK_NOTE, { type: 'basic', iconUrl: 'icons/check.png', priority: 2, requireInteraction: true,
      title: 'Shopee needs you', message: 'A Shopee check (captcha or login) is waiting. Click to open the tab, finish it, and the helper goes on.' })
  } else if (state !== 'needs_check' && was === 'needs_check') chrome.notifications.clear(CHECK_NOTE)
}

async function showCurrentTab() {
  const { current } = await store.get()
  if (!current) return
  try {
    const t = await chrome.tabs.update(current.tabId, { active: true })
    await chrome.windows.update(t.windowId, { focused: true })
  } catch { /* gone */ }
}

async function setState(state, message = null) {
  const was = (await store.get()).state
  await store.set({ state, message })
  noteCheck(was, state)
  const badge = { needs_check: '!', needs_key: '!', app_offline: 'off', paused: '||' }[state] || ''
  chrome.action.setBadgeText({ text: badge })
  chrome.action.setBadgeBackgroundColor({ color: state === 'needs_check' || state === 'needs_key' ? '#a46b00' : '#455e8e' })
  api('/api/shopee/status', { state, message, version: VERSION }).catch(() => {})
}

async function closeTab(id) {
  try { await chrome.tabs.remove(id) } catch { /* already closed */ }
}

// "Open all now": go through the list in one visible tab, a few seconds apart, so the user
// can watch. Between two pages, in either mode, the set wait (restAfterPage).
const WATCH_GAP = 3000

async function after() {
  const { watch } = await store.get()
  const { queue } = await research()
  if (watch || queue.length) setTimeout(tick, WATCH_GAP)
}

// ---- Product research: rows and the offer queue (no app calls here) ----

const OFFER_URL = (id) => `https://affiliate.shopee.co.id/offer/product_offer/${id}`
const OFFER_PAGE = /^https:\/\/affiliate\.shopee\.co\.id\/offer\/product_offer\//
const SHOPEE_TAB = /^https:\/\/([a-z0-9-]+\.)*shopee\.co\.id\//
const ID = /^\d{1,20}$/
const CHECK_MSG = 'Shopee wants a login or a check. Open the waiting tab, finish it, then press Resume.'
// A Shopee login or check page (captcha), in any of our tabs.
const CHECK_URL = /^https:\/\/(?:[a-z0-9-]+\.)*shopee\.co\.id\/(?:verify|buyer\/login)|^https:\/\/accounts\.shopee\.co\.id\//
// A product page's tab is kept this long after its data, in case Shopee shows a check right
// after (the data came first); only then is it closed or sent to the next item.
const SETTLE = 5000
// One working tab for product pages and offer pages alike (`workTab`): reused from page to page,
// closed only when nothing is left. A product page of ours in it may be navigated onward.
const PRODUCT_PAGE = /^https:\/\/shopee\.co\.id\/(?:product\/\d+\/\d+|[^?#]*-i\.\d+\.\d+)/

// Nothing left to do: close the working tab (never one held for a check or still in use).
async function closeWork() {
  const { workTab, current } = await store.get()
  if (workTab == null || current) return
  const { offerTab } = await research()
  if (offerTab === workTab) return
  await store.set({ workTab: null })
  closeTab(workTab)
}
const NO_DATA_MSG = 'The page gave no data in 45 s: maybe a Shopee check on the page. Open the waiting tab and finish it; if there is none, press Resume to skip that page.'
const NO_RUN = { done: 0, total: 0 }

// Storage read-modify-writes of the research keys run one after another.
let chain = Promise.resolve()
function serial(fn) {
  const p = chain.then(fn)
  chain = p.catch(() => {})
  return p
}

async function research() {
  const s = await chrome.storage.local.get(['researchRows', 'offerQueue', 'offerRun', 'offerTab', 'offerResume'])
  const run = s.offerRun && typeof s.offerRun === 'object' ? s.offerRun : {}
  return {
    rows: s.researchRows && typeof s.researchRows === 'object' ? s.researchRows : {},
    queue: Array.isArray(s.offerQueue) ? s.offerQueue.map(String) : [],
    run: { done: Number(run.done) || 0, total: Number(run.total) || 0 },
    offerTab: typeof s.offerTab === 'number' ? s.offerTab : null,
    resumed: s.offerResume === true, // the user pressed Resume: the offer tab may be navigated again
  }
}

const offerItem = (cur) => (cur && cur.kind === 'offer' ? cur.item_id : null)
// The same offer page as when we looked: a late answer or timeout must not touch the next one.
const sameOffer = (a, b) => !!a && !!b && a.kind === 'offer' && b.kind === 'offer' &&
  a.item_id === b.item_id && a.started === b.started && a.tabId === b.tabId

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

// ---- Offers the dashboard asked for: results go back to the app ----

async function appOffers() {
  const s = await chrome.storage.local.get('appOffers')
  return Array.isArray(s.appOffers) ? s.appOffers.map(String) : []
}

// Call inside serial(): forget `id` as an app offer. True when it was one.
async function takeAppOffer(id) {
  const list = await appOffers()
  if (!list.includes(id)) return false
  await chrome.storage.local.set({ appOffers: list.filter((x) => x !== id) })
  return true
}

// Not awaited; a lost post is handed out again by the app later.
const postOffer = (body) => { api('/api/shopee/offer', body).catch(() => {}) }

// Call inside serial(): the app's list joins the offer queue. Returns how many were queued.
async function addAppOffers(ids) {
  const list = await appOffers()
  await chrome.storage.local.set({ appOffers: [...new Set([...list, ...ids])] })
  return addOffers(await research(), ids)
}

// The offer run stopped (Stop, Hapus semua, offer tab closed, browser restart): the app must
// not hand those out again.
async function stopAppOffers() {
  const ids = await serial(async () => {
    const list = await appOffers()
    if (list.length) await chrome.storage.local.set({ appOffers: [] })
    return list
  })
  if (ids.length) api('/api/shopee/offers/stop', { item_ids: ids }).catch(() => {})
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

// Every offer read goes into the browser's rows (the product page panel and the search cards
// show it from there, no second visit needed), and to the app, which keeps it only for items
// saved there (and ticks it off when the dashboard asked for it).
function keepOffer(rows, id, data, now) {
  const out = R.applyOffer(rows, cleanOffer(data), now, id)
  delete out[id].offer_failed_at // applyOffer returned a fresh copy of this row
  return out
}
function sendOffer(id, data, now) {
  const c = cleanOffer(data)
  postOffer({ item_id: id, seller: c.seller, captured_at: now / 1000,
    stats: { creators: c.creators, commission: c.commission, commission_pct: c.commission_pct, no_offer: c.no_offer } })
}

// A page is done (read, failed or skipped): the next one opens only after the set wait.
async function restAfterPage() {
  const { wait } = await store.get()
  const ms = Math.round((wait.min + Math.random() * (wait.max - wait.min)) * 1000)
  await store.set({ nextAt: Date.now() + ms })
  setTimeout(tick, ms + 200)
}

async function finishOffer(cur, data) {
  const now = Date.now()
  const applied = await serial(async () => {
    const { current } = await store.get()
    if (!sameOffer(current, cur)) return false // timed out or stopped meanwhile
    const r = await research()
    await chrome.storage.local.set({ researchRows: keepOffer(r.rows, cur.item_id, data, now),
      offerRun: { done: r.run.done + 1, total: Math.max(r.run.total, r.run.done + 1) } })
    await store.set({ current: null })
    await takeAppOffer(cur.item_id)
    sendOffer(cur.item_id, data, now)
    return true
  })
  if (!applied) return
  await restAfterPage()
  await setState('working', data.no_offer ? `No affiliate offer for ${cur.item_id}` : `Read the offer of ${cur.item_id}`)
  setTimeout(tick, WATCH_GAP) // next offer, or close the tab when the queue is empty
}

// Timeout of the offer page `cur`. False when its answer (or a stop) got there first.
async function offerFailed(cur) {
  const now = Date.now()
  return serial(async () => {
    const { current } = await store.get()
    if (!sameOffer(current, cur)) return false
    const r = await research()
    const id = cur.item_id
    const o = r.rows[id] ? { researchRows: { ...r.rows, [id]: { ...r.rows[id], offer_failed_at: now } } } : {}
    await chrome.storage.local.set({ ...o, offerRun: { done: r.run.done + 1, total: Math.max(r.run.total, r.run.done + 1) } })
    await store.set({ current: null })
    if (await takeAppOffer(id)) postOffer({ item_id: id, error: 'no offer data on the page in 45 s' })
    return true
  })
}

// Call inside serial(). Opens the offer page of `id` in the offer tab. A tab that left the offer
// pages (login, check, portal home) is never navigated onward until the user presses Resume:
// the item waits as a check instead. Returns 'open' or 'check'.
async function openOffer(id, r) {
  const url = OFFER_URL(id)
  const started = Date.now()
  let tabId = null
  const own = await store.get()
  const reuse = r.offerTab ?? own.workTab ?? own.watchTab // the working tab of the last product page
  if (reuse != null) {
    let t = null
    try { t = await chrome.tabs.get(reuse) } catch { t = null }
    const at = t ? t.pendingUrl || t.url || '' : '' // pending first: never cancel a redirect under way
    if (t && SHOPEE_TAB.test(at)) { // otherwise the tab is gone or the user took it elsewhere: leave it
      if (!OFFER_PAGE.test(at) && !PRODUCT_PAGE.test(at) && !r.resumed) {
        await store.set({ current: { kind: 'offer', item_id: id, tabId: t.id, started } })
        await setState('needs_check', CHECK_MSG)
        return 'check'
      }
      await store.set({ current: { kind: 'offer', item_id: id, tabId: t.id, started } })
      try { await chrome.tabs.update(t.id, { url }); tabId = t.id } catch { tabId = null }
    }
  }
  if (tabId == null) {
    const tab = await chrome.tabs.create({ url, active: false }) // in the background: never pulls the user away
    tabId = tab.id
    await store.set({ current: { kind: 'offer', item_id: id, tabId, started } })
  }
  await chrome.storage.local.set({ offerTab: tabId, offerResume: false })
  await store.set({ workTab: tabId })
  setTimeout(tick, PAGE_TIMEOUT + 500) // notice a page that never gives data
  return 'open'
}

// Serve the offer queue first. Returns true when it used the slot this step. Pop and open
// happen in one serial step, so a Stop or untick can never land between them.
async function serveOffers() {
  const res = await serial(async () => {
    const { current } = await store.get()
    if (current) return { busy: true }
    const r = await research()
    const queue = r.queue.filter((x) => ID.test(x)) // the key can be set by hand; only item ids reach a URL
    if (!queue.length) {
      if (r.offerTab == null) return { busy: false }
      // The tab stays as the working tab: the next product page reuses it, or it closes when
      // nothing is left (closeWork).
      await chrome.storage.local.set({ offerTab: null, offerResume: false })
      return { busy: true, done: r.run }
    }
    const [id, ...rest] = queue
    let run = r.run
    if (r.offerTab == null && run.done >= run.total) run = { done: 0, total: queue.length } // queue set directly
    else if (run.done + queue.length > run.total) run = { done: run.done, total: run.done + queue.length }
    await chrome.storage.local.set({ offerQueue: rest, offerRun: run })
    return { busy: true, id, left: rest.length, how: await openOffer(id, r) }
  })
  if (res.done) {
    await setState('idle', `Offers done (${res.done.done} / ${res.done.total})`)
    setTimeout(tick, WATCH_GAP) // the next product page in the same tab, or close it
  }
  else if (res.how === 'open') await setState('working', `Reading the offer of ${res.id} (${res.left} left)`)
  return res.busy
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
  await store.set({ current: null, settling: { tabId: cur?.tabId ?? null, until: Date.now() + SETTLE } })
  await restAfterPage()
  try {
    const r = await api('/api/shopee/product', data)
    await setState('idle', r.incomplete ? `Read ${r.name || data.item_id}, still missing a name or photo` : `Added ${r.name}`)
  } catch (e) {
    await setState('idle', `App refused ${data.item_id}: ${e.message}`)
  }
  after() // the tab is closed (or reused) once it has settled (heldByCheck), after the wait
  setTimeout(tick, SETTLE + 200)
}

// Hold the run on a tab of ours that shows a Shopee check: nothing closes, refreshes or reuses
// it, and nothing else opens, until the check is done (the tab leaves the check page) or Resume.
async function holdTab(tabId) {
  await store.set({ current: { kind: 'check', item_id: null, tabId, started: Date.now() }, settling: null })
  await setState('needs_check', CHECK_MSG)
}

// Before anything opens or reuses a tab: any of our tabs on a check page holds the run (a check
// can come after a page's data, or between pages); a product page still settling waits its few
// seconds, then is closed (the watch tab stays for the next item). True: wait.
async function heldByCheck(s) {
  const { offerTab } = await research()
  const { checkWaived } = await chrome.storage.local.get('checkWaived')
  if (checkWaived) await chrome.storage.local.set({ checkWaived: false }) // Resume: the user says go on
  const ids = checkWaived ? [] : [...new Set([s.settling?.tabId, s.watchTab, s.workTab, offerTab].filter((x) => x != null))]
  for (const id of ids) {
    let t = null
    try { t = await chrome.tabs.get(id) } catch { continue }
    if (CHECK_URL.test(t.pendingUrl || t.url || '')) {
      await holdTab(id)
      return true
    }
  }
  if (!s.settling) return false
  const left = s.settling.until - Date.now()
  if (left > 0) {
    setTimeout(tick, left + 100)
    return true
  }
  await store.set({ settling: null })
  const id = s.settling.tabId
  if (id != null && id !== s.watchTab && id !== s.workTab) closeTab(id) // the working tab stays for the next page
  return false
}

async function stopWatch(message) {
  const { watchTab, workTab } = await store.get()
  await store.set({ watch: false, watchTab: null, ...(workTab === watchTab ? { workTab: null } : {}) })
  if (watchTab) closeTab(watchTab)
  if (message) await setState('idle', message)
}

async function openPage(item, watch) {
  const { watchTab, workTab } = await store.get()
  const reuse = workTab ?? (watch ? watchTab : null) // heldByCheck made sure it shows no check
  let tab = null
  if (reuse != null) {
    try {
      const t = await chrome.tabs.get(reuse)
      if (SHOPEE_TAB.test(t.pendingUrl || t.url || '')) tab = await chrome.tabs.update(reuse, { url: item.page })
    } catch { tab = null }
  }
  if (!tab) tab = await chrome.tabs.create({ url: item.page, active: false }) // the user keeps their own tab
  await store.set({ workTab: tab.id, ...(watch ? { watchTab: tab.id } : {}) })
  await store.set({ current: { ...item, tabId: tab.id, started: Date.now() } })
  setTimeout(tick, PAGE_TIMEOUT + 500) // notice a page that never gives data
  return tab
}

// Mark the page `cur` as waiting for the user. False when it is no longer the open page.
async function holdForCheck(cur) {
  return serial(async () => {
    const { current } = await store.get()
    if (!current || current.item_id !== cur.item_id || current.tabId !== cur.tabId || current.started !== cur.started) return false
    await store.set({ current: { ...current, noData: true } })
    return true
  })
}

// Resume on a page held for giving no data: the user found no check there, so skip it, as a
// timeout did before: an offer counts as failed, a product page is reported to the app.
async function skipNoData(cur) {
  await restAfterPage()
  if (offerItem(cur)) {
    if (await offerFailed(cur)) await chrome.storage.local.set({ offerResume: true }) // the user saw that tab
    return
  }
  const { watchTab, workTab } = await store.get()
  await store.set({ current: null })
  if (cur.tabId !== watchTab && cur.tabId !== workTab) closeTab(cur.tabId)
  await api('/api/shopee/fail', { item_id: cur.item_id, reason: 'the page gave no product data in 45 s' }).catch(() => {})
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
    if (cur.kind !== 'offer' && cur.pdp && Date.now() - (cur.pdpAt || 0) >= PDP_WAIT) return finish(cur, cur.pdp)
    if (Date.now() - cur.started < PAGE_TIMEOUT) return
    // No data in 45 s. Often a Shopee check (captcha) drawn on the page itself, with the address
    // unchanged, or a redirect that came before `current` was stored. Never move on by itself:
    // the tab is the user's until the check is done (the page's data then finishes the item and
    // the run goes on) or Resume skips the page.
    if (await holdForCheck(cur)) return setState('needs_check', NO_DATA_MSG)
    return // its data came first; that goes on with the run
  }
  if (await heldByCheck(s)) return
  if (s.paused) return setState('paused', s.state === 'paused' && s.message ? s.message : 'Paused from the extension')
  const rest = s.nextAt - Date.now()
  if (rest > 0) { // the set wait after the last page
    setTimeout(tick, rest + 200)
    return
  }
  if (await serveOffers()) return // offers first; the app path below runs only when none are queued
  let next
  try {
    next = await api('/api/shopee/pending')
  } catch (e) {
    if (s.watch) await stopWatch()
    await closeWork()
    if (e.status === 401) return setState('needs_key', NEEDS_KEY)
    return setState('app_offline', `Can't reach the app at ${s.app}`)
  }
  const asked = Array.isArray(next.offers) ? [...new Set(next.offers.map(String))].filter((x) => ID.test(x)) : []
  if (asked.length) {
    await serial(() => addAppOffers(asked))
    if (!next.item && (await serveOffers())) return // an item's offer, after its page and before the next page
  }
  if (!next.item) {
    if (s.watch) return stopWatch('Done: went through the whole list')
    await closeWork()
    return setState('idle', next.left ? null : 'Nothing to fill')
  }
  await openPage({ ...next.item, more: (Number(next.left) || 0) > 1 }, s.watch)
  await setState('working', `Reading product ${next.item.item_id}` + (s.watch ? ` (${next.left} left)` : ''))
}

chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('tick', { periodInMinutes: TICK_MIN, delayInMinutes: 0.1 }))
// Closing the browser counts as Stop for the offer run (tab ids also start over).
async function startupStop() {
  const wasOffer = await serial(async () => {
    const { current } = await store.get()
    const was = !!offerItem(current)
    if (was) await store.set({ current: null })
    await chrome.storage.local.set({ offerTab: null, offerQueue: [], offerRun: NO_RUN, offerResume: false, workTab: null, settling: null })
    return was
  })
  await stopAppOffers()
  if (wasOffer) await setState('idle', 'Browser restarted: stopped reading offers')
}

// Stop pressed while a check page waits (offer or product page): the user may be halfway
// through a login there. Pause everything, leave that tab open and forget it (never closed,
// never navigated); nothing opens a Shopee tab until Resume. `stopOffers` also empties the
// offer queue; otherwise an interrupted offer item goes back to the front. False: no check.
const STOP_CHECK_MSG = 'Stopped during a Shopee check. Finish it, then press Resume.'
async function pauseOnCheck(stopOffers) {
  return serial(async () => {
    const { current, state, watchTab } = await store.get()
    if (!current || state !== 'needs_check') return false
    const r = await research()
    const { workTab } = await store.get()
    await store.set({ current: null, paused: true, ...(current.tabId === watchTab ? { watchTab: null } : {}),
      ...(current.tabId === workTab ? { workTab: null } : {}) })
    const o = r.offerTab === current.tabId ? { offerTab: null, offerResume: false } : {}
    if (stopOffers) Object.assign(o, { offerQueue: [], offerRun: NO_RUN, offerResume: false })
    else if (offerItem(current)) o.offerQueue = [current.item_id, ...r.queue.filter((x) => x !== current.item_id)]
    await chrome.storage.local.set(o)
    return true
  })
}

// The research panel's Stop (and "Hapus semua"): empty the offer queue and close the offer
// tab. During a pending check: pause instead and leave that tab to the user.
async function stopOffers() {
  await stopAppOffers()
  if (await pauseOnCheck(true)) return setState('paused', STOP_CHECK_MSG)
  const r = await serial(async () => {
    const { offerTab } = await research()
    const { current, state } = await store.get()
    const wasOffer = !!offerItem(current)
    if (wasOffer) await store.set({ current: null })
    await chrome.storage.local.set({ offerQueue: [], offerTab: null, offerRun: NO_RUN, offerResume: false })
    if (offerTab != null) {
      if ((await store.get()).workTab === offerTab) await store.set({ workTab: null })
      closeTab(offerTab)
    }
    return { wasOffer, hadTab: offerTab != null, state }
  })
  if (r.wasOffer || (r.hadTab && r.state === 'working')) await setState('idle', 'Stopped reading offers')
}

// ---- Product research: saving to the app ----

const APP_ITEM = /^\d{3,20}$/ // what the app takes as an item id (one bad id refuses the whole save)
const SEARCH_HITS = 8
const BAD_ITEM = 'not a Shopee item or shop id'

// One POST /api/shopee/save for the well-formed items; malformed ones fail here instead.
// Rows whose item was updated or linked get saved_at now and are unticked; a queued item gets
// save_queued, and its saved_at (and the untick) once /api/shopee/saves reports it added
// (markAdded: from the dialog's poll, or from the alarm when the dialog was closed early).
async function saveItems(items) {
  const good = []
  const bad = []
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it !== 'object') continue
    const id = String(it.item_id ?? '')
    if (APP_ITEM.test(id) && ID.test(String(it.shop_id ?? ''))) good.push({ ...it, item_id: id, shop_id: String(it.shop_id) })
    else if (id) bad.push({ item_id: id, state: 'failed', product_id: null, error: BAD_ITEM })
  }
  if (!good.length) return { ok: true, result: { results: bad } }
  const r = await appReply(() => api('/api/shopee/save', { items: good }))
  if (!r.ok) return r
  const results = Array.isArray(r.result?.results) ? r.result.results : []
  const now = Date.now()
  await serial(async () => {
    const { rows } = await research()
    const out = { ...rows }
    let changed = false
    for (const x of results) {
      const id = String(x?.item_id ?? '')
      if (!out[id] || x.state === 'failed') continue
      out[id] = x.state === 'queued' ? { ...out[id], save_queued: now } : { ...out[id], saved_at: now, ticked: false }
      if (x.state !== 'queued') delete out[id].save_queued
      changed = true
    }
    if (changed) await chrome.storage.local.set({ researchRows: out })
  })
  return { ok: true, result: { ...r.result, results: [...results, ...bad] } }
}

// GET /api/shopee/saves answered. A queued row the app has added gets its saved_at and is
// unticked; one that failed, or that the app no longer lists (restarted), just stops waiting
// and looks unsaved again. Rows still waiting or adding stay as they are.
async function markAdded(saves) {
  const state = new Map(saves.filter((x) => x && x.item_id != null).map((x) => [String(x.item_id), x.state]))
  const now = Date.now()
  await serial(async () => {
    const { rows } = await research()
    const out = { ...rows }
    let changed = false
    for (const [id, row] of Object.entries(rows)) {
      if (!row.save_queued) continue
      const st = state.get(id)
      if (st === 'waiting' || st === 'adding') continue
      out[id] = { ...row, ...(st === 'added' ? { saved_at: now, ticked: false } : {}) }
      delete out[id].save_queued
      changed = true
    }
    if (changed) await chrome.storage.local.set({ researchRows: out })
  })
}

// Alarm: follow up a Save the user pressed whose new products were still being made when the
// dialog closed. Only while some row has save_queued, at most once a minute; never otherwise.
const SAVES_EVERY = 60_000
let savesAt = 0
async function followSaves() {
  const { rows } = await research()
  if (!Object.values(rows).some((r) => r && r.save_queued)) return
  if (Date.now() - savesAt < SAVES_EVERY) return
  savesAt = Date.now()
  const list = await api('/api/shopee/saves')
  if (Array.isArray(list)) await markAdded(list)
}

chrome.runtime.onStartup.addListener(() => {
  startupStop().catch(() => {})
  chrome.alarms.create('tick', { periodInMinutes: TICK_MIN })
})
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== 'tick') return
  tick()
  expireRows().catch(() => {})
  followSaves().catch(() => {})
})

// A login or check page in our tab: stop and let the user handle it in that tab. For an offer
// page, any web address other than /offer/product_offer/ on the affiliate portal is a check
// (portal home, accounts.shopee.co.id login, anything else).
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url) return
  const { current, watchTab, settling } = await store.get()
  if (!current) { // between pages: a check in one of our tabs holds the run
    const { offerTab } = await research()
    if ([watchTab, offerTab, settling?.tabId].includes(tabId) && CHECK_URL.test(info.url)) await holdTab(tabId)
    return
  }
  if (current.tabId !== tabId) return
  if (current.kind === 'check') { // held on a check: leaving it for a Shopee page means it is done
    if (!CHECK_URL.test(info.url) && SHOPEE_TAB.test(info.url)) {
      await store.set({ current: null })
      await setState('idle', 'Shopee check done: going on')
      tick()
    }
    return
  }
  const leftOffer = current.kind === 'offer' && /^https?:/.test(info.url) && !OFFER_PAGE.test(info.url)
  if (leftOffer || CHECK_URL.test(info.url)) {
    await setState('needs_check', CHECK_MSG)
  }
})

if (chrome.notifications) {
  chrome.notifications.onClicked.addListener((id) => {
    if (id === CHECK_NOTE) showCurrentTab().catch(() => {})
  })
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { watchTab, workTab } = await store.get()
  if (watchTab === tabId) await store.set({ watch: false, watchTab: null }) // closing it stops the run
  if (workTab === tabId) await store.set({ workTab: null })
  const r = await serial(async () => {
    const { current, state } = await store.get()
    const { offerTab } = await research()
    const offerTabClosed = offerTab === tabId // closing the offer tab stops the offer run
    if (offerTabClosed) await chrome.storage.local.set({ offerTab: null, offerQueue: [], offerRun: NO_RUN, offerResume: false })
    const wasCurrent = !!current && current.tabId === tabId
    if (wasCurrent) await store.set({ current: null })
    return { offerTabClosed, wasCurrent, state }
  })
  if (r.offerTabClosed) await stopAppOffers()
  const msg = r.offerTabClosed ? 'Offer tab closed: stopped reading offers' : null
  if (r.wasCurrent && r.state === 'needs_check') await setState('paused', 'The check tab was closed. Press Resume when ready.')
  else if (r.state === 'working' && (r.wasCurrent || r.offerTabClosed)) await setState('idle', msg)
})

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === 'pdp') { // name and photo of a page we opened: kept until the full row comes
      const { current } = await store.get()
      if (current && current.kind !== 'offer' && sender.tab && sender.tab.id === current.tabId &&
        msg.data.item_id === current.item_id && !current.pdp) {
        await store.set({ current: { ...current, pdp: { ...msg.data, shop_id: msg.data.shop_id || current.shop_id }, pdpAt: Date.now() } })
        setTimeout(tick, PDP_WAIT + 500)
      }
      return reply({ ok: true })
    }
    if (msg.type === 'pdpRow') { // research/pdp.js: the page's numbers, complete once item/get answered
      const { current } = await store.get()
      const row = msg.row && typeof msg.row === 'object' ? msg.row : null
      if (msg.complete && row && current && current.kind !== 'offer' && sender.tab && sender.tab.id === current.tabId &&
        String(row.item_id) === current.item_id) {
        const shop = String(row.shop_id || current.shop_id || '')
        const item = R.toSaveItem({ ...row, shop_id: shop }, { target: 'new' })
        await finish(current, { item_id: current.item_id, shop_id: shop || null,
          title: row.name || current.pdp?.title || null, image: row.image || current.pdp?.image || null,
          stats: item ? item.stats : {}, captured_at: Date.now() / 1000 })
      }
      return reply({ ok: true })
    }
    if (msg.type === 'readOffer') { // the product page panel's "Baca komisi": this item, read before or not
      const id = String(msg.item_id ?? '')
      if (!ID.test(id)) return reply({ ok: false })
      const added = await serial(async () => addOffers(await research(), [id]))
      if (added) tick()
      return reply({ ok: true, added })
    }
    if (msg.type === 'add') { // "Add this product" from the popup
      try {
        const r = await api('/api/shopee/product', msg.data)
        reply({ ok: true, result: r })
      } catch (e) { reply({ ok: false, error: e.message }) }
      return
    }
    if (msg.type === 'resume') {
      const held = (await store.get()).current
      if (held && held.noData) await skipNoData(held)
      else await serial(async () => {
        const { current } = await store.get()
        if (current) await store.set({ current: null })
        if (offerItem(current)) { // the interrupted offer page goes back to the front of the queue
          const r = await research()
          await chrome.storage.local.set({ offerQueue: [current.item_id, ...r.queue.filter((x) => x !== current.item_id)],
            offerResume: true }) // the user dealt with the check: the offer tab may be used again
        }
      })
      await store.set({ paused: false })
      await chrome.storage.local.set({ checkWaived: true }) // the next step does not hold on a check page again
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
      if (await pauseOnCheck(false)) { // the offer queue keeps its items for after Resume
        await stopWatch(null)
        await setState('paused', STOP_CHECK_MSG)
        return reply({ ok: true })
      }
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
      await showCurrentTab()
      return reply({ ok: true })
    }
    if (msg.type === 'status') {
      const s = await store.get()
      let app = null
      try { app = await api('/api/shopee/status') } catch { /* offline */ }
      return reply({ ...s, appStatus: app })
    }
    if (msg.type === 'setWait') {
      await store.set({ wait: cleanWait(msg.min, msg.max) })
      return reply({ ok: true, wait: (await store.get()).wait })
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
      const id = String(msg.item_id ?? '')
      if (!ID.test(id) || !msg.data || typeof msg.data !== 'object') return reply({ ok: false })
      if (offerItem(current) && sender.tab && sender.tab.id === current.tabId && id === current.item_id) {
        await finishOffer(current, msg.data)
      } else { // an offer page opened by hand (or not the one the queue waits for): keep it too
        const now = Date.now()
        await serial(async () => chrome.storage.local.set({ researchRows: keepOffer((await research()).rows, id, msg.data, now) }))
        sendOffer(id, msg.data, now)
      }
      return reply({ ok: true })
    }
    // tick (Pilih on a card, a box in the table) and tickMany (the table's header box) only mark
    // rows; ticking also puts a row in the table, unticking leaves it there; "Baca komisi"
    // (readTicked) reads offers. Unticking drops a row's offer from the queue if not yet open.
    if (msg.type === 'tick' || msg.type === 'tickMany') {
      const ids = [...new Set((msg.type === 'tick' ? [msg.item_id] : Array.isArray(msg.item_ids) ? msg.item_ids : [])
        .map((x) => String(x ?? '')).filter((x) => ID.test(x)))]
      const on = !!msg.on
      let count = 0
      await serial(async () => {
        const r = await research()
        const rows = { ...r.rows }
        for (const id of ids) {
          if (!rows[id]) continue // only rows a search answer made; an unknown id is never created
          rows[id] = on ? { ...rows[id], ticked: true, in_table: true } : { ...rows[id], ticked: false }
          count++
        }
        if (!count) return
        const set = { researchRows: rows }
        const asked = new Set(await appOffers()) // the dashboard's items stay queued
        const gone = on ? [] : r.queue.filter((x) => ids.includes(x) && rows[x] && !asked.has(x))
        if (gone.length) {
          set.offerQueue = r.queue.filter((x) => !gone.includes(x))
          set.offerRun = { done: r.run.done, total: Math.max(r.run.done, r.run.total - gone.length) }
        }
        await chrome.storage.local.set(set)
      })
      return reply(msg.type === 'tick' ? { ok: count > 0 } : { ok: true, count })
    }
    if (msg.type === 'untable') { // "Di tabel" on a card, ✕ in the table: out of the table, unticked
      const ids = [...new Set((Array.isArray(msg.item_ids) ? msg.item_ids : []).map((x) => String(x ?? '')).filter((x) => ID.test(x)))]
      const count = await serial(async () => {
        const r = await research()
        const rows = { ...r.rows }
        let n = 0
        for (const id of ids) {
          if (!rows[id]) continue
          rows[id] = { ...rows[id], ticked: false, in_table: false }
          n++
        }
        if (!n) return 0
        const asked = new Set(await appOffers()) // the dashboard's items stay queued
        const gone = r.queue.filter((x) => ids.includes(x) && rows[x] && !asked.has(x))
        const set = { researchRows: rows }
        if (gone.length) {
          set.offerQueue = r.queue.filter((x) => !gone.includes(x))
          set.offerRun = { done: r.run.done, total: Math.max(r.run.done, r.run.total - gone.length) }
        }
        await chrome.storage.local.set(set)
        return n
      })
      return reply({ ok: count > 0, count })
    }
    if (msg.type === 'readTicked') { // "Baca komisi": every ticked row, skipping offers read in 24 h
      const added = await serial(async () => {
        const r = await research()
        const ticked = Object.values(r.rows).filter((x) => x && x.ticked).map((x) => String(x.item_id))
        return addOffers(r, R.getAllTargets(ticked, r.rows, Date.now()).filter((id) => ID.test(id)))
      })
      if (added) tick()
      return reply({ ok: true, added })
    }
    if (msg.type === 'getAll') {
      const ids = (Array.isArray(msg.pageItemIds) ? msg.pageItemIds : []).map(String)
      const added = await serial(async () => {
        const r = await research()
        // Only rows a search answer made (after "Hapus semua" the page's ids have none).
        const onPage = ids.filter((id) => ID.test(id) && r.rows[id])
        if (onPage.length) { // every item of the page joins the table, ticked
          const rows = { ...r.rows }
          for (const id of onPage) rows[id] = { ...rows[id], ticked: true, in_table: true }
          await chrome.storage.local.set({ researchRows: rows })
        }
        return addOffers(r, R.getAllTargets(onPage, r.rows, Date.now())) // read in 24 h: not again
      })
      if (added) tick()
      return reply({ ok: true, added })
    }
    if (msg.type === 'stopOffers') {
      await stopOffers()
      return reply({ ok: true })
    }
    if (msg.type === 'researchState') {
      await expireRows().catch(() => {})
      const r = await research()
      const s = await store.get()
      return reply({ rows: r.rows, queue: r.queue, current: offerItem(s.current), done: r.run.done, total: r.run.total,
        state: s.state, message: s.message })
    }
    if (msg.type === 'clearRows') { // "Hapus semua": the table empties and the offer run stops;
      await stopOffers() // the cards keep their numbers (rows still drop out after 3 days)
      await serial(async () => {
        const { rows } = await research()
        const out = {}
        for (const [id, row] of Object.entries(rows)) out[id] = { ...row, ticked: false, in_table: false }
        await chrome.storage.local.set({ researchRows: out })
      })
      return reply({ ok: true })
    }
    // ---- Product research: the save dialog (calls the app with the extension key) ----
    if (msg.type === 'known') {
      const ids = [...new Set((Array.isArray(msg.item_ids) ? msg.item_ids : []).map(String))].filter((x) => APP_ITEM.test(x))
      return reply(ids.length ? await appReply(() => api('/api/shopee/known', { item_ids: ids })) : { ok: true, result: {} })
    }
    if (msg.type === 'searchProducts') {
      const q = String(msg.q ?? '').trim().slice(0, 100)
      if (q.length < 2) return reply({ ok: true, result: [] })
      return reply(await appReply(async () => {
        const hits = await api(`/api/products/search?q=${encodeURIComponent(q)}&limit=${SEARCH_HITS}`)
        return Array.isArray(hits) ? hits.slice(0, SEARCH_HITS) : []
      }))
    }
    if (msg.type === 'save') return reply(await saveItems(msg.items))
    if (msg.type === 'saves') {
      const r = await appReply(() => api('/api/shopee/saves'))
      if (r.ok && Array.isArray(r.result)) await markAdded(r.result)
      return reply(r)
    }
    reply({ ok: false })
  })().catch((e) => { // never leave the page without an answer: it would read as "helper reloaded"
    console.error('autoeditaff', msg && msg.type, e)
    reply({ ok: false, error: String((e && e.message) || e) })
  })
  return true
})
