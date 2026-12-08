// background.js in a vm with a fake chrome API. No network (fetch always fails, as if the app
// were offline), no real Chrome. Timers are collected and run by hand.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const DIR = path.join(__dirname, '..')
const OFFER = 'https://affiliate.shopee.co.id/offer/product_offer/'

// The app, when a test wants one: /api/shopee/pending always has this product to fill.
const PENDING = { item: { item_id: '77', shop_id: '1', page: 'https://shopee.co.id/product/1/77' }, left: 1 }
const appWithWork = async (url) => {
  const body = String(url).endsWith('/api/shopee/pending') ? PENDING : {}
  return { status: 200, ok: true, json: async () => structuredClone(body) }
}

function makeEnv(opts = {}) {
  const data = { wait: opts.wait ?? { min: 0, max: 0 } } // no wait between pages unless a test sets one
  const listeners = {}
  const tabs = new Map()
  const log = []
  const fetched = []
  const timers = []
  const notes = []
  const cleared = []
  let nextTab = 100
  const on = (name) => ({ addListener: (f) => { listeners[name] = f } })
  const chrome = {
    runtime: { getManifest: () => ({ version: 'test' }), onInstalled: on('installed'), onStartup: on('startup'), onMessage: on('message') },
    alarms: { create() {}, onAlarm: on('alarm') },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    storage: { local: {
      get: async (keys) => {
        const o = {}
        for (const k of [].concat(keys)) if (k in data) o[k] = structuredClone(data[k])
        return o
      },
      set: async (o) => { Object.assign(data, structuredClone(o)) },
    } },
    tabs: {
      create: async ({ url, active }) => { const t = { id: nextTab++, url, active: active !== false }; tabs.set(t.id, t); log.push(`create ${url}`); return { ...t } },
      update: async (id, props) => {
        const t = tabs.get(id)
        if (!t) throw new Error('no tab')
        if (props.url) { t.url = props.url; log.push(`update ${id} ${props.url}`) }
        if (props.active) { t.active = true; log.push(`focus ${id}`) }
        return { ...t }
      },
      get: async (id) => { const t = tabs.get(id); if (!t) throw new Error('no tab'); return { ...t } },
      remove: async (id) => {
        if (!tabs.delete(id)) throw new Error('no tab')
        log.push(`remove ${id}`)
        setImmediate(() => listeners.removed && listeners.removed(id)) // like Chrome: fires after
      },
      onUpdated: on('updated'), onRemoved: on('removed'),
    },
    windows: { update: async () => {} },
    notifications: {
      create: (id, o) => { notes.push({ id, ...o }) }, // own lists: `log` is for tab actions
      clear: (id) => { cleared.push(id) },
      onClicked: on('noteClicked'),
    },
  }
  const ctx = {
    chrome, console, structuredClone, Promise, Date, Number, String, Array, Object, Math, Set, JSON, Error,
    setTimeout: (f) => { timers.push(f); return timers.length },
    fetch: async (url, init) => {
      fetched.push(String(url))
      if (opts.fetch) return opts.fetch(url, init)
      throw new Error('offline')
    },
  }
  ctx.globalThis = ctx
  ctx.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f })
  }
  vm.createContext(ctx)
  vm.runInContext(fs.readFileSync(path.join(DIR, 'background.js'), 'utf8'), ctx, { filename: 'background.js' })

  const settle = () => new Promise((r) => setTimeout(r, 15))
  const env = {
    ctx, data, tabs, log, fetched, listeners, settle, notes, cleared,
    send: async (msg, tabId) => {
      const r = await new Promise((res) => listeners.message(msg, tabId ? { tab: { id: tabId } } : {}, res))
      await settle()
      return r == null ? r : JSON.parse(JSON.stringify(r)) // Chrome sends replies as JSON too
    },
    alarm: async () => { listeners.alarm({ name: 'tick' }); await settle() },
    runTimers: async () => { for (const f of timers.splice(0)) f(); await settle() },
    nav: async (tabId, url) => { tabs.get(tabId).url = url; await listeners.updated(tabId, { url }); await settle() },
    addTab: (url) => { const t = { id: nextTab++, url }; tabs.set(t.id, t); return t.id },
    moves: () => log.filter((l) => l.startsWith('create') || l.startsWith('update')).length,
    expire: () => { data.current.started = Date.now() - 46_000 },
    settled: () => { if (data.settling) data.settling.until = 0 }, // the few seconds after a page's data are over
    seed: (ids) => env.send({ type: 'searchRows', rows: ids.map((item_id) => ({ item_id })) }), // rows from a search answer
  }
  return env
}

const answer = (n) => ({ creators: n, commission: 47464, commission_pct: 17, seller: 'S', no_offer: false })

test('queue set directly runs offline: opens, reads, closes; the app path waits', async () => {
  const e = makeEnv()
  await e.seed(['43874202159']) // the row a search answer made (an offer never makes one)
  e.data.offerQueue = ['43874202159']
  await e.alarm()
  assert.equal(e.data.current.kind, 'offer')
  const tab = e.data.current.tabId
  assert.equal(e.tabs.get(tab).url, OFFER + '43874202159')
  assert.deepEqual(e.data.offerRun, { done: 0, total: 1 })
  assert.ok(!e.fetched.some((u) => u.includes('/pending')))
  await e.send({ type: 'offer', item_id: '43874202159', data: answer(1) }, 999) // another tab
  await e.send({ type: 'offer', item_id: '1', data: answer(1) }, tab) // another item
  assert.ok(e.data.current)
  await e.send({ type: 'offer', item_id: '43874202159', data: answer(12) }, tab)
  const row = e.data.researchRows['43874202159']
  assert.deepEqual([row.creators, row.commission, row.commission_pct, typeof row.offer_at], [12, 47464, 17, 'number'])
  assert.equal(e.data.current, null)
  await e.runTimers() // the gap: queue empty, the tab stays as the working tab
  assert.equal(e.tabs.has(tab), true)
  assert.equal(e.data.offerTab, null)
  await e.runTimers() // nothing else to do (the app is offline): now it closes
  assert.ok(e.fetched.some((u) => u.includes('/pending')))
  assert.equal(e.tabs.has(tab), false)
  assert.equal(e.data.state, 'app_offline')
})

test('a late answer never touches the next page, and a timeout never counts twice', async () => {
  const e = makeEnv()
  await e.seed(['1', '2', '3'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3'] })
  const cur1 = { ...e.data.current }
  assert.equal(cur1.item_id, '1')
  e.expire()
  await e.alarm() // timeout of 1: maybe a check drawn on the page, so the tab waits for the user
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.data.current.item_id, '1')
  await e.send({ type: 'resume' }) // no check after all: 1 failed, 2 opens in the same tab
  assert.equal(e.data.current.item_id, '2')
  assert.equal(e.data.current.tabId, cur1.tabId)
  await e.ctx.finishOffer(cur1, answer(5)) // 1's answer arrives late
  await e.settle()
  assert.equal(e.data.current.item_id, '2')
  assert.equal(e.data.researchRows['1'].offer_at, undefined)
  assert.equal(typeof e.data.researchRows['1'].offer_failed_at, 'number')
  assert.deepEqual(e.data.offerRun, { done: 1, total: 3 })
  // the other order: 2's answer is applied, then its (stale) timeout runs
  const cur2 = { ...e.data.current }
  await e.send({ type: 'offer', item_id: '2', data: answer(7) }, cur2.tabId)
  assert.equal(await e.ctx.offerFailed(cur2), false)
  assert.equal(e.data.researchRows['2'].offer_failed_at, undefined)
  assert.equal(e.data.researchRows['2'].creators, 7)
  assert.deepEqual(e.data.offerRun, { done: 2, total: 3 })
})

test('the idle "Open all now" tab is reused for an offer page; the watch run goes on', async () => {
  const e = makeEnv()
  const watchTab = e.addTab('https://shopee.co.id/product/1/2')
  Object.assign(e.data, { watch: true, watchTab })
  await e.seed(['5'])
  await e.send({ type: 'tick', item_id: '5', on: true })
  await e.send({ type: 'readTicked' })
  assert.equal(e.data.watch, true)
  assert.equal(e.data.current.item_id, '5')
  assert.equal(e.data.current.tabId, watchTab) // the same tab: no new one
  assert.equal(e.tabs.get(watchTab).url, OFFER + '5')
  assert.equal([...e.tabs.values()].filter((t) => /shopee\.co\.id/.test(t.url)).length, 1)
})

test('an offer tab sent to accounts.shopee.co.id waits for Resume, then goes on in that tab', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  await e.nav(tab, 'https://accounts.shopee.co.id/authenticate/login?next=x')
  assert.equal(e.data.state, 'needs_check')
  const moves = e.moves()
  e.expire()
  await e.alarm()
  await e.runTimers()
  await e.alarm()
  assert.equal(e.moves(), moves) // nothing opened or navigated
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.data.current.item_id, '1')
  await e.send({ type: 'resume' })
  assert.equal(e.data.current.item_id, '1') // re-queued at the front
  assert.equal(e.data.current.tabId, tab)
  assert.equal(e.tabs.get(tab).url, OFFER + '1')
  assert.deepEqual(e.data.offerQueue, ['2'])
})

test('a portal page reached between two offers is not navigated onward', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  await e.send({ type: 'offer', item_id: '1', data: answer(1) }, tab)
  e.tabs.get(tab).url = 'https://affiliate.shopee.co.id/' // redirected in the gap (no current)
  const moves = e.moves()
  await e.runTimers()
  assert.equal(e.moves(), moves)
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.data.current.item_id, '2')
})

const STOP_CHECK = 'Stopped during a Shopee check. Finish it, then press Resume.'

test('Stop during an offer check pauses; with app work waiting nothing opens until Resume', async () => {
  const e = makeEnv({ fetch: appWithWork })
  await e.seed(['1', '2', '3'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3'] })
  const tab = e.data.current.tabId
  await e.nav(tab, 'https://shopee.co.id/verify/traffic')
  assert.equal(e.data.state, 'needs_check')
  const before = e.log.length
  await e.send({ type: 'stopOffers' })
  assert.deepEqual([e.data.state, e.data.paused, e.data.message], ['paused', true, STOP_CHECK])
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.log.length, before) // no tabs.create, tabs.update or tabs.remove
  assert.equal(e.data.message, STOP_CHECK)
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/verify/traffic') // left open
  assert.equal(e.data.current, null)
  assert.equal(e.data.offerTab, null) // forgotten
  assert.deepEqual(e.data.offerQueue, [])
  const st = await e.send({ type: 'researchState' })
  assert.deepEqual([st.done, st.total, st.current, st.queue.length], [0, 0, null, 0])
  await e.send({ type: 'resume' }) // now the app's product page may open, in a new tab
  assert.ok(e.log.slice(before).some((l) => l === 'create https://shopee.co.id/product/1/77'))
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/verify/traffic')
})

test("the popup's Stop during an offer check pauses and keeps the item for after Resume", async () => {
  const e = makeEnv({ fetch: appWithWork })
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  await e.nav(tab, 'https://accounts.shopee.co.id/authenticate/login')
  const before = e.log.length
  await e.send({ type: 'stopWatch' })
  assert.deepEqual([e.data.state, e.data.paused, e.data.message], ['paused', true, STOP_CHECK])
  assert.deepEqual(e.data.offerQueue, ['1', '2'])
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.log.length, before)
  await e.send({ type: 'resume' })
  assert.equal(e.data.current.item_id, '1')
  assert.notEqual(e.data.current.tabId, tab) // a new offer tab; the check tab is the user's
  assert.equal(e.tabs.get(tab).url, 'https://accounts.shopee.co.id/authenticate/login')
})

test('Stop during a product page check pauses too (watch run)', async () => {
  const e = makeEnv({ fetch: appWithWork })
  await e.send({ type: 'watch' })
  const tab = e.data.current.tabId
  assert.equal(e.data.watchTab, tab)
  await e.nav(tab, 'https://shopee.co.id/buyer/login?next=x')
  assert.equal(e.data.state, 'needs_check')
  const before = e.log.length
  await e.send({ type: 'stopWatch' })
  assert.deepEqual([e.data.state, e.data.paused, e.data.message, e.data.watch], ['paused', true, STOP_CHECK, false])
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.log.length, before) // the login tab was not closed, and nothing opened
  assert.equal(e.data.watchTab, null)
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/buyer/login?next=x')
})

test('a pending login redirect in the offer tab is not cancelled by the next page', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  await e.send({ type: 'offer', item_id: '1', data: answer(1) }, tab)
  e.tabs.get(tab).pendingUrl = 'https://accounts.shopee.co.id/authenticate/login' // committed url still the offer
  const moves = e.moves()
  await e.runTimers()
  assert.equal(e.moves(), moves)
  assert.equal(e.data.state, 'needs_check')
})

test('Stop racing the open leaves no offer page behind', async () => {
  const orders = new Set()
  const cases = []
  for (const stopFirst of [false, true]) for (const y of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55]) cases.push([stopFirst, y])
  for (const [stopFirst, yields] of cases) { // Stop lands at different points of the open
    const e = makeEnv()
    e.data.offerQueue = ['1', '2']
    const stop = () => new Promise((res) => e.listeners.message({ type: 'stopOffers' }, {}, res))
    let stopped
    if (stopFirst) stopped = stop()
    else e.listeners.alarm({ name: 'tick' })
    for (let i = 0; i < yields; i++) await Promise.resolve()
    if (stopFirst) e.listeners.alarm({ name: 'tick' })
    else stopped = stop()
    await stopped
    await e.settle()
    await e.runTimers()
    orders.add(e.log.some((l) => l.startsWith('create')) ? 'opened then stopped' : 'stopped first')
    assert.ok(!e.data.current)
    assert.deepEqual(e.data.offerQueue, [])
    assert.equal([...e.tabs.values()].filter((t) => t.url.startsWith(OFFER)).length, 0)
  }
  assert.equal(orders.size, 2) // both orders were exercised
})

test('browser startup empties the queue and drops the offer page', async () => {
  const e = makeEnv()
  await e.seed(['1', '2', '3'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3'] })
  assert.equal(e.data.current.kind, 'offer')
  e.listeners.startup()
  await e.settle()
  assert.deepEqual(e.data.offerQueue, [])
  assert.equal(e.data.current, null)
  assert.equal(e.data.offerTab, null)
  assert.deepEqual(e.data.offerRun, { done: 0, total: 0 })
})

test('closing the offer tab stops the run', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  await e.ctx.chrome.tabs.remove(e.data.current.tabId)
  await e.settle()
  assert.deepEqual(e.data.offerQueue, [])
  assert.equal(e.data.current, null)
  assert.equal(e.data.offerTab, null)
})

test('ticks, rows and the pdp guard', async () => {
  const e = makeEnv()
  await e.send({ type: 'searchRows', rows: [{ item_id: '9', sold_month: 3 }, { item_id: 'bad' }], pageItemIds: ['9'] })
  assert.equal(e.data.researchRows['9'].sold_month, 3)
  assert.equal(e.data.researchRows.bad, undefined)
  await e.send({ type: 'tick', item_id: '9', on: true })
  assert.equal(e.data.researchRows['9'].ticked, true)
  assert.equal(e.data.current ?? null, null) // ticking alone opens nothing
  assert.deepEqual(e.data.offerQueue ?? [], [])
  assert.equal((await e.send({ type: 'readTicked' })).added, 1)
  assert.equal(e.data.current.item_id, '9')
  await e.seed(['4', '6'])
  await e.send({ type: 'tick', item_id: '4', on: true })
  await e.send({ type: 'tick', item_id: '6', on: true })
  assert.equal((await e.send({ type: 'readTicked' })).added, 2) // 9 is open now: not queued twice
  await e.send({ type: 'tick', item_id: '4', on: false })
  assert.deepEqual(e.data.offerQueue, ['6'])
  assert.deepEqual(e.data.offerRun, { done: 0, total: 2 })
  assert.equal(e.data.researchRows['9'].ticked, true)
  await e.send({ type: 'pdp', data: { item_id: '9' } }, e.data.current.tabId)
  assert.equal(e.data.current.item_id, '9') // a pdp message never finishes an offer page
  await e.send({ type: 'offer', item_id: '9', data: answer(3) }, e.data.current.tabId)
  const r = await e.send({ type: 'getAll', pageItemIds: ['9'] }) // read just now: skipped
  assert.equal(r.added, 0)
  await e.send({ type: 'clearRows' })
  assert.deepEqual(outOfTable(e), ['4', '6', '9']) // the table empties; the cards keep their numbers
  assert.equal(e.data.researchRows['9'].creators, 3)
})

const outOfTable = (e) => Object.values(e.data.researchRows).filter((r) => !r.in_table && !r.ticked).map((r) => r.item_id).sort()

test('Pilih puts a row in the table; unticking leaves it there; untable takes it out and unqueues it', async () => {
  const e = makeEnv()
  await e.seed(['1', '2', '3'])
  assert.equal(e.data.researchRows['1'].in_table, undefined) // seen only: not in the table
  await e.send({ type: 'tick', item_id: '1', on: true })
  await e.send({ type: 'tickMany', item_ids: ['2', '3'], on: true })
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].in_table), [true, true, true])
  await e.send({ type: 'tick', item_id: '1', on: false })
  assert.deepEqual([e.data.researchRows['1'].ticked, e.data.researchRows['1'].in_table], [false, true])
  await e.send({ type: 'readTicked' }) // 2 opens, 3 waits
  const r = await e.send({ type: 'untable', item_ids: ['3', '99', 'x'] })
  assert.deepEqual(r, { ok: true, count: 1 })
  assert.deepEqual([e.data.researchRows['3'].ticked, e.data.researchRows['3'].in_table], [false, false])
  assert.deepEqual(e.data.offerQueue, [])
  assert.equal(e.data.researchRows['99'], undefined)
  assert.equal((await e.send({ type: 'untable', item_ids: ['99'] })).ok, false)
  await e.send({ type: 'searchRows', rows: [{ item_id: '1', sold_month: 9 }] }) // a new answer keeps the flag
  assert.equal(e.data.researchRows['1'].in_table, true)
})

test('readTicked queues only ticked rows not read in the last 24 h', async () => {
  const e = makeEnv()
  await e.send({ type: 'searchRows', rows: [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }, { item_id: '4' }] })
  for (const id of ['1', '2', '3']) e.data.researchRows[id].ticked = true
  e.data.researchRows['2'].offer_at = Date.now() // read just now
  e.data.researchRows['3'].offer_at = Date.now() - 2 * 86400000 // read two days ago
  const r = await e.send({ type: 'readTicked' })
  assert.equal(r.added, 2)
  assert.equal(e.data.current.item_id, '1')
  assert.deepEqual(e.data.offerQueue, ['3'])
  assert.equal((await e.send({ type: 'readTicked' })).added, 0) // already open or queued
})

test('tickMany ticks and unticks known rows at once; unticking drops queued offers', async () => {
  const e = makeEnv()
  await e.send({ type: 'searchRows', rows: [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }] })
  const r = await e.send({ type: 'tickMany', item_ids: ['1', '2', '3', '2', '99', 'bad'], on: true })
  assert.equal(r.count, 3)
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].ticked), [true, true, true])
  assert.equal(e.data.researchRows['99'], undefined) // never created
  assert.equal(e.data.current ?? null, null) // ticking opens nothing
  await e.send({ type: 'readTicked' }) // 1 opens, 2 and 3 wait
  assert.deepEqual(e.data.offerQueue, ['2', '3'])
  await e.send({ type: 'tickMany', item_ids: ['1', '2', '3'], on: false })
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].ticked), [false, false, false])
  assert.deepEqual(e.data.offerQueue, [])
  assert.deepEqual(e.data.offerRun, { done: 0, total: 1 }) // the open one finishes
  assert.equal(e.data.current.item_id, '1')
})

test('getAll puts every row of the page in the table, ticked; a row read in the last 24 h is not queued', async () => {
  const e = makeEnv()
  await e.send({ type: 'searchRows', rows: [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }] })
  e.data.researchRows['3'].offer_at = Date.now()
  const r = await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3', '2'] })
  assert.equal(r.added, 2)
  assert.equal(e.data.current.item_id, '1')
  assert.deepEqual(e.data.offerQueue, ['2'])
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].ticked), [true, true, true])
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].in_table), [true, true, true])
  assert.equal(typeof e.data.researchRows['1'].seen_at, 'number') // ticking keeps the row's data
  await e.send({ type: 'getAll', pageItemIds: ['2'] }) // already queued: stays queued and ticked
  assert.deepEqual(e.data.offerQueue, ['2'])
  assert.equal(e.data.researchRows['2'].ticked, true)
})

test('no rows, no queue: getAll and tick never create rows for ids no search answer gave', async () => {
  const e = makeEnv()
  const r = await e.send({ type: 'getAll', pageItemIds: ['1', '2'] }) // no search answer yet
  assert.equal(r.added, 0)
  assert.deepEqual(e.data.researchRows ?? {}, {})
  assert.equal(e.data.current ?? null, null)
  assert.deepEqual(e.data.offerQueue ?? [], [])
  const t = await e.send({ type: 'tick', item_id: '7', on: true }) // unknown id
  assert.equal(t.ok, false)
  assert.deepEqual(e.data.researchRows ?? {}, {})
  assert.deepEqual(e.data.offerQueue ?? [], [])
  assert.equal(e.data.current ?? null, null)
  await e.seed(['3'])
  await e.send({ type: 'getAll', pageItemIds: ['3', '4'] }) // only the known row goes
  assert.equal(e.data.current.item_id, '3')
  assert.deepEqual(e.data.offerQueue, [])
  assert.deepEqual(Object.keys(e.data.researchRows), ['3'])
})

// ---- Task 6: clearRows stops the offer run; no offer-only rows; app messages for the save dialog ----

test('"Hapus semua" also stops the offer run and closes the offer tab; a late answer adds no row', async () => {
  const e = makeEnv()
  await e.seed(['1', '2', '3'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3'] })
  const cur = { ...e.data.current }
  await e.send({ type: 'clearRows' })
  assert.deepEqual(outOfTable(e), ['1', '2', '3'])
  assert.deepEqual(e.data.offerQueue, [])
  assert.deepEqual(e.data.offerRun, { done: 0, total: 0 })
  assert.equal(e.data.current, null)
  assert.equal(e.data.offerTab, null)
  assert.equal(e.tabs.has(cur.tabId), false)
  await e.ctx.finishOffer(cur, answer(5)) // its answer arrives after the stop
  await e.runTimers()
  assert.equal(e.data.researchRows[cur.item_id].offer_at, undefined) // the late answer changed nothing
  assert.equal([...e.tabs.values()].filter((t) => t.url.startsWith(OFFER)).length, 0)
})

test('"Hapus semua" during an offer check pauses and leaves the check tab open', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  await e.nav(tab, 'https://accounts.shopee.co.id/authenticate/login')
  const before = e.log.length
  await e.send({ type: 'clearRows' })
  assert.deepEqual(outOfTable(e), ['1', '2'])
  assert.deepEqual([e.data.state, e.data.paused, e.data.message], ['paused', true, STOP_CHECK])
  assert.deepEqual(e.data.offerQueue, [])
  assert.equal(e.data.offerTab, null)
  for (let i = 0; i < 2; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.log.length, before)
  assert.equal(e.tabs.get(tab).url, 'https://accounts.shopee.co.id/authenticate/login')
})

test('an offer answer for an item with no row makes one (for the product page panel); a timeout makes none', async () => {
  const e = makeEnv()
  e.data.offerQueue = ['11', '12']
  await e.alarm()
  await e.send({ type: 'offer', item_id: '11', data: answer(4) }, e.data.current.tabId)
  assert.deepEqual(Object.keys(e.data.researchRows), ['11'])
  assert.equal(e.data.researchRows['11'].commission, 47464)
  assert.equal(e.data.researchRows['11'].in_table, undefined) // not put in the research table
  assert.equal(e.data.current, null)
  assert.deepEqual(e.data.offerRun, { done: 1, total: 2 })
  await e.runTimers()
  assert.equal(e.data.current.item_id, '12')
  e.expire()
  await e.alarm() // timeout: waits for the user, who finds no check and presses Resume
  assert.equal(e.data.state, 'needs_check')
  await e.send({ type: 'resume' })
  assert.deepEqual(Object.keys(e.data.researchRows), ['11'])
  assert.deepEqual(e.data.offerRun, { done: 2, total: 2 })
})

// The app for the save dialog. `answers` maps a path to a body (or a function of the request).
function appFor(answers, calls) {
  return async (url, init = {}) => {
    const u = new URL(String(url))
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ path: u.pathname, search: u.search, method: init.method || 'GET', body, key: init.headers?.['X-Api-Key'] })
    let a = answers[u.pathname]
    if (typeof a === 'function') a = a(body, u)
    if (a === undefined) return { status: 200, ok: true, json: async () => ({}) }
    const status = a.status || 200
    return { status, ok: status < 400, json: async () => structuredClone(a.body ?? a) }
  }
}

const SAVE = (id, shop = '5') => ({ item_id: id, shop_id: shop, name: `n${id}`, image: '', seller: '', stats: {}, target: 'new' })

test('save sends one request and sets saved_at on rows not failed; queued rows wait for "added"', async () => {
  const calls = []
  let saves = [{ item_id: '1003', state: 'adding', product_id: null }]
  const e = makeEnv({ fetch: appFor({
    '/api/shopee/save': (b) => ({ results: b.items.map((it, i) => ({ item_id: it.item_id,
      state: ['updated', 'linked', 'queued', 'failed'][i], product_id: i < 2 ? 'p1' : null, error: i === 3 ? 'boom' : null })) }),
    '/api/shopee/saves': () => saves,
  }, calls) })
  e.data.key = 'k1'
  await e.seed(['1001', '1002', '1003', '1004'])
  for (const id of ['1001', '1002', '1003', '1004']) e.data.researchRows[id].ticked = true
  const r = await e.send({ type: 'save', items: ['1001', '1002', '1003', '1004'].map((id) => SAVE(id)) })
  assert.equal(r.ok, true)
  assert.deepEqual(r.result.results.map((x) => x.state), ['updated', 'linked', 'queued', 'failed'])
  const sent = calls.filter((c) => c.path === '/api/shopee/save')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].key, 'k1')
  assert.deepEqual(sent[0].body.items.map((x) => x.item_id), ['1001', '1002', '1003', '1004'])
  const rows = e.data.researchRows
  assert.equal(typeof rows['1001'].saved_at, 'number')
  assert.equal(typeof rows['1002'].saved_at, 'number')
  assert.equal(rows['1003'].saved_at, undefined)
  assert.equal(rows['1004'].saved_at, undefined)
  assert.deepEqual(['1001', '1002', '1003', '1004'].map((id) => rows[id].ticked), [false, false, true, true]) // saved ones untick
  const s1 = await e.send({ type: 'saves' })
  assert.equal(s1.ok, true)
  assert.equal(e.data.researchRows['1003'].saved_at, undefined) // still adding
  saves = [{ item_id: '1003', state: 'added', product_id: 'p9' }]
  const s2 = await e.send({ type: 'saves' })
  assert.deepEqual(s2.result, saves)
  assert.equal(typeof e.data.researchRows['1003'].saved_at, 'number')
  assert.equal(e.data.researchRows['1003'].ticked, false) // added: unticked too
  assert.equal(e.data.researchRows['1004'].saved_at, undefined)
  assert.equal(e.data.researchRows['1004'].ticked, true) // failed stays ticked
})

test('save never sends a malformed item: those fail here, the rest go', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/save': (b) => ({ results: b.items.map((it) => ({ item_id: it.item_id, state: 'updated' })) }) }, calls) })
  await e.seed(['2001'])
  const r = await e.send({ type: 'save', items: [null, SAVE('2001'), SAVE('2002', ''), SAVE('12'), 'x'] })
  assert.equal(r.ok, true)
  const sent = calls.filter((c) => c.path === '/api/shopee/save')
  assert.deepEqual(sent[0].body.items.map((x) => x.item_id), ['2001'])
  assert.deepEqual(r.result.results.map((x) => [x.item_id, x.state]), [['2001', 'updated'], ['2002', 'failed'], ['12', 'failed']])
  const none = await e.send({ type: 'save', items: [null] })
  assert.equal(none.ok, true)
  assert.equal(calls.filter((c) => c.path === '/api/shopee/save').length, 1) // nothing valid: no request
})

test('known and searchProducts call the app; offline, no key and 400 reply ok:false', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({
    '/api/shopee/known': { 3001: { product_id: 'p1', product_name: 'Sabun' } },
    '/api/products/search': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ id: `p${i}`, name: `N${i}` })),
  }, calls) })
  const k = await e.send({ type: 'known', item_ids: ['3001', '3002', 'bad', '3001'] })
  assert.deepEqual(k, { ok: true, result: { 3001: { product_id: 'p1', product_name: 'Sabun' } } })
  assert.deepEqual(calls[0].body, { item_ids: ['3001', '3002'] })
  const s = await e.send({ type: 'searchProducts', q: ' sabun cair ' })
  assert.equal(s.ok, true)
  assert.equal(s.result.length, 8)
  assert.equal(calls[1].path, '/api/products/search')
  assert.equal(new URLSearchParams(calls[1].search).get('q'), 'sabun cair')
  const short = await e.send({ type: 'searchProducts', q: 'a' })
  assert.deepEqual(short, { ok: true, result: [] })
  assert.equal(calls.length, 2)

  const off = makeEnv() // fetch throws
  const o = await off.send({ type: 'known', item_ids: ['3001'] })
  assert.deepEqual(o, { ok: false, error: "Can't reach the app at http://localhost:8000" })
  const noKey = makeEnv({ fetch: appFor({ '/api/shopee/save': { status: 401, body: { detail: 'no' } } }, []) })
  await noKey.seed(['3001'])
  const n = await noKey.send({ type: 'save', items: [SAVE('3001')] })
  assert.deepEqual(n, { ok: false, error: "Add your extension key in the helper's settings" })
  assert.equal(noKey.data.researchRows['3001'].saved_at, undefined)
  const bad = makeEnv({ fetch: appFor({ '/api/shopee/saves': { status: 400, body: { detail: 'not a Shopee item or shop id' } } }, []) })
  assert.deepEqual(await bad.send({ type: 'saves' }), { ok: false, error: 'not a Shopee item or shop id' })
})

test('dialog closed early: the alarm follows up queued saves, at most once a minute', async () => {
  const calls = []
  let saves = [{ item_id: '5001', state: 'adding' }, { item_id: '5002', state: 'waiting' }]
  const e = makeEnv({ fetch: appFor({
    '/api/shopee/save': (b) => ({ results: b.items.map((it) => ({ item_id: it.item_id, state: 'queued' })) }),
    '/api/shopee/saves': () => saves,
  }, calls) })
  await e.seed(['5001', '5002'])
  for (const id of ['5001', '5002']) e.data.researchRows[id].ticked = true
  await e.send({ type: 'save', items: [SAVE('5001'), SAVE('5002')] }) // then the dialog closes: no saves poll
  const savesCalls = () => calls.filter((c) => c.path === '/api/shopee/saves').length
  await e.alarm()
  assert.equal(savesCalls(), 1)
  assert.equal(typeof e.data.researchRows['5001'].save_queued, 'number') // still adding
  saves = [{ item_id: '5001', state: 'added', product_id: 'p5' }] // 5002 gone (app restarted)
  await e.alarm()
  assert.equal(savesCalls(), 1) // not again within a minute
  e.ctx.Date = { now: () => Date.now() + 61_000 }
  await e.alarm()
  assert.equal(savesCalls(), 2)
  const [a, b] = [e.data.researchRows['5001'], e.data.researchRows['5002']]
  assert.deepEqual([typeof a.saved_at, a.save_queued, a.ticked], ['number', undefined, false])
  assert.deepEqual([b.saved_at, b.save_queued, b.ticked], [undefined, undefined, true]) // looks unsaved again
  e.ctx.Date = { now: () => Date.now() + 200_000 }
  await e.alarm()
  assert.equal(savesCalls(), 2) // nothing queued any more: no call
})

test('no queued saves: the alarm never asks the app for saves, offline or not', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({}, calls) })
  await e.seed(['6001'])
  e.data.researchRows['6001'].saved_at = 1
  await e.alarm()
  await e.alarm()
  assert.equal(calls.filter((c) => c.path === '/api/shopee/saves').length, 0)
  const off = makeEnv()
  await off.seed(['6002'])
  off.data.researchRows['6002'].save_queued = 1
  await off.alarm() // offline: the error is swallowed, the row keeps waiting
  assert.equal(off.data.researchRows['6002'].save_queued, 1)
  assert.ok(off.fetched.some((u) => u.endsWith('/api/shopee/saves')))
})

// ---- "Baca komisi" on the dashboard: offers the app asks for ----

const askingApp = (calls, first = ['5001', '5002']) => {
  let offers = first
  return appFor({
    '/api/shopee/pending': () => { const o = offers; offers = []; return { item: null, left: 0, offers: o } },
  }, calls)
}

test('offers the app asks for are read, posted back and kept in the browser too', async () => {
  const calls = []
  const e = makeEnv({ fetch: askingApp(calls) })
  await e.alarm()
  assert.deepEqual(e.data.appOffers, ['5001', '5002'])
  assert.equal(e.data.current.item_id, '5001')
  const tab = e.data.current.tabId
  assert.equal(e.tabs.get(tab).url, OFFER + '5001')
  await e.send({ type: 'offer', item_id: '5001', data: answer(9) }, tab)
  const post = calls.find((c) => c.path === '/api/shopee/offer')
  assert.deepEqual(post.body.stats, { creators: 9, commission: 47464, commission_pct: 17, no_offer: false })
  assert.equal(post.body.item_id, '5001')
  assert.equal(post.body.seller, 'S')
  assert.equal(typeof post.body.captured_at, 'number')
  assert.equal(e.data.researchRows['5001'].commission, 47464) // the product page panel shows it
  assert.deepEqual(e.data.appOffers, ['5002'])
  await e.runTimers()
  assert.equal(e.data.current.item_id, '5002')
  e.expire()
  await e.alarm() // 5002 gives nothing: held for a check; Resume skips it, and the app hears that too
  await e.send({ type: 'resume' })
  const fail = calls.filter((c) => c.path === '/api/shopee/offer')[1]
  assert.deepEqual([fail.body.item_id, typeof fail.body.error], ['5002', 'string'])
  assert.deepEqual(e.data.appOffers, [])
})

test('Stop tells the app, so its offers are not handed out again', async () => {
  const calls = []
  const e = makeEnv({ fetch: askingApp(calls) })
  await e.alarm()
  await e.send({ type: 'stopOffers' })
  const stop = calls.find((c) => c.path === '/api/shopee/offers/stop')
  assert.deepEqual(stop.body.item_ids, ['5001', '5002'])
  assert.deepEqual(e.data.appOffers, [])
  assert.deepEqual(e.data.offerQueue, [])
})

test('an id asked twice is queued once; unticking a research row keeps the app item queued', async () => {
  const calls = []
  const e = makeEnv({ fetch: askingApp(calls, ['5001', '5001', 'x', '5002']) })
  await e.seed(['5002'])
  await e.send({ type: 'tick', item_id: '5002', on: true })
  await e.alarm()
  assert.deepEqual(e.data.appOffers, ['5001', '5002'])
  assert.deepEqual(e.data.offerQueue, ['5002'])
  await e.send({ type: 'tick', item_id: '5002', on: false })
  assert.deepEqual(e.data.offerQueue, ['5002'])
})

test('a queued product page waits for the full row and posts its numbers; the page alone posts after a while', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': PENDING, '/api/shopee/product': { id: 'P1', name: 'X' } }, calls) })
  e.data.key = 'k1'
  await e.alarm()
  const tab = e.data.current.tabId
  await e.send({ type: 'pdp', data: { item_id: '77', title: 'X', image: 'img' } }, tab)
  assert.equal(e.data.current.item_id, '77') // still waiting for the row
  assert.ok(!calls.some((c) => c.path === '/api/shopee/product'))
  await e.send({ type: 'pdpRow', complete: false, row: { item_id: '77', shop_id: '1', name: 'X', price: 41000 } }, tab)
  assert.equal(e.data.current.item_id, '77') // not complete: item/get has not answered yet
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X', image: 'img', price: 41000,
    sold_month: 28731, sold_total: 780701, rating: 4.9, stock: 4710 } }, 999) // another tab
  assert.equal(e.data.current.item_id, '77')
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X', image: 'img', price: 41000,
    sold_month: 28731, sold_total: 780701, rating: 4.9, stock: 4710 } }, tab)
  assert.equal(e.data.current, null)
  const posted = calls.filter((c) => c.path === '/api/shopee/product')
  assert.equal(posted.length, 1)
  assert.deepEqual(posted[0].body.stats, { price: 41000, sold_month: 28731, sold_total: 780701, rating: 4.9 }) // stock is not an app field
  assert.equal(posted[0].body.title, 'X')

  const calls2 = []
  const f = makeEnv({ fetch: appFor({ '/api/shopee/pending': PENDING, '/api/shopee/product': { id: 'P1', name: 'X' } }, calls2) })
  f.data.key = 'k1'
  await f.alarm()
  await f.send({ type: 'pdp', data: { item_id: '77', title: 'X', image: 'img' } }, f.data.current.tabId)
  f.data.current.pdpAt = Date.now() - 13_000 // no row came (the panel or item/get failed)
  await f.alarm()
  const p2 = calls2.filter((c) => c.path === '/api/shopee/product')
  assert.equal(p2.length, 1)
  assert.equal(p2[0].body.title, 'X')
  assert.equal(p2[0].body.stats, undefined)
})

test('readOffer queues one item even when read before; a bad id is refused', async () => {
  const e = makeEnv()
  await e.seed(['555'])
  e.data.researchRows['555'].offer_at = Date.now() // read a minute ago: the panel's button reads it again
  const r = await e.send({ type: 'readOffer', item_id: '555' })
  assert.deepEqual(r, { ok: true, added: 1 })
  assert.ok(e.data.offerQueue.includes('555') || e.data.current?.item_id === '555')
  assert.deepEqual(await e.send({ type: 'readOffer', item_id: 'x' }), { ok: false })
})

test('while more product pages wait, the next opens without waiting for the 30 s alarm', async () => {
  const calls = []
  const queue = [
    { item: { item_id: '77', shop_id: '1', page: 'https://shopee.co.id/product/1/77', refresh: true }, left: 2 },
    { item: { item_id: '78', shop_id: '1', page: 'https://shopee.co.id/product/1/78', refresh: true }, left: 1 },
  ]
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': () => queue.shift() || { item: null, left: 0 }, '/api/shopee/product': { id: 'P1', name: 'X' } }, calls) })
  e.data.key = 'k1'
  await e.alarm()
  assert.equal(e.data.current.item_id, '77')
  assert.equal(e.data.current.more, true)
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X', sold_month: 5 } }, e.data.current.tabId)
  assert.equal(e.data.current, null)
  e.settled()
  await e.runTimers() // the PAGE_EVERY timer: no alarm needed
  assert.equal(e.data.current.item_id, '78')
  assert.equal(e.data.current.more, false) // the last one: back to the alarm afterwards
})

test('an offer page opened by hand is kept in the browser and sent to the app; a bad id is refused', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({}, calls) })
  e.data.key = 'k1'
  const tab = e.addTab('https://affiliate.shopee.co.id/offer/product_offer/4242')
  assert.deepEqual(await e.send({ type: 'offer', item_id: '4242', data: answer(3) }, tab), { ok: true })
  assert.equal(e.data.researchRows['4242'].creators, 3)
  assert.equal(e.data.current ?? null, null) // no run started or counted
  const post = calls.find((c) => c.path === '/api/shopee/offer')
  assert.deepEqual([post.body.item_id, post.body.stats.commission], ['4242', 47464]) // the app keeps it if saved there
  assert.deepEqual(await e.send({ type: 'offer', item_id: 'x', data: answer(3) }, tab), { ok: false })
})

test('a message whose handling throws still gets an answer, with the error', async () => {
  const e = makeEnv()
  await e.seed(['1'])
  const set = e.ctx.chrome.storage.local.set
  e.ctx.chrome.storage.local.set = async () => { throw new Error('disk full') }
  const r = await Promise.race([e.send({ type: 'tick', item_id: '1', on: true }), new Promise((res) => setTimeout(() => res('no answer'), 200))])
  e.ctx.chrome.storage.local.set = set
  assert.deepEqual(r, { ok: false, error: 'disk full' })
  assert.equal((await e.send({ type: 'tick', item_id: '1', on: true })).ok, true) // the next one works again
})


// A Shopee check (captcha) drawn on the page itself leaves the address as it was: the page just
// gives no data. The run must never move on by itself then; the tab is the user's until the
// check is done (its data then finishes the item) or Resume skips it.
function pageQueue() {
  const queue = [
    { item: { item_id: '77', shop_id: '1', page: 'https://shopee.co.id/product/1/77' }, left: 2 },
    { item: { item_id: '78', shop_id: '1', page: 'https://shopee.co.id/product/1/78' }, left: 1 },
  ]
  return () => queue.shift() || { item: null, left: 0 }
}

test('a product page with no data in 45 s waits for the user; its data then goes on with the run', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue(), '/api/shopee/product': { id: 'P1', name: 'X' } }, calls) })
  e.data.key = 'k1'
  await e.send({ type: 'watch' })
  const tab = e.data.current.tabId
  e.expire()
  const moves = e.moves()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.moves(), moves) // not refreshed, not sent to the next item
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/product/1/77')
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.data.current.item_id, '77')
  assert.ok(!calls.some((c) => c.path === '/api/shopee/fail'))
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X', sold_month: 5 } }, tab)
  assert.equal(e.data.current, null)
  assert.equal(calls.filter((c) => c.path === '/api/shopee/product').length, 1)
  e.settled()
  await e.runTimers()
  assert.equal(e.data.current.item_id, '78')
  assert.equal(e.data.current.tabId, tab)
})

test('Resume after a product page that gave no data skips it: the app hears it failed', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue() }, calls) })
  e.data.key = 'k1'
  await e.send({ type: 'watch' })
  e.expire()
  await e.alarm()
  assert.equal(e.data.state, 'needs_check')
  await e.send({ type: 'resume' })
  const fail = calls.filter((c) => c.path === '/api/shopee/fail')
  assert.deepEqual(fail.map((c) => c.body.item_id), ['77'])
  assert.equal(e.data.current.item_id, '78')
})

test('a background product page with no data waits too, and is not closed', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue() }, calls) })
  e.data.key = 'k1'
  await e.alarm()
  const tab = e.data.current.tabId
  e.expire()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.tabs.has(tab), true)
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.data.current.item_id, '77')
  assert.ok(!calls.some((c) => c.path === '/api/shopee/fail'))
})

test('an offer page with no data in 45 s waits; the offer read after the check goes on with the queue', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = e.data.current.tabId
  e.expire()
  const moves = e.moves()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.moves(), moves)
  assert.equal(e.tabs.get(tab).url, OFFER + '1')
  assert.equal(e.data.state, 'needs_check')
  await e.send({ type: 'offer', item_id: '1', data: answer(4) }, tab)
  assert.equal(e.data.researchRows['1'].creators, 4)
  await e.runTimers()
  assert.equal(e.data.current.item_id, '2')
  assert.equal(e.data.current.tabId, tab)
})


test('pages open in the background: the run never pulls the user to its tab', async () => {
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue() }, []) })
  await e.send({ type: 'watch' })
  assert.equal(e.tabs.get(e.data.current.tabId).active, false)
  const f = makeEnv()
  await f.seed(['1', '2'])
  await f.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  const tab = f.data.current.tabId
  assert.equal(f.tabs.get(tab).active, false)
  await f.send({ type: 'offer', item_id: '1', data: answer(1) }, tab)
  await f.runTimers() // 2 opens in the same tab, still in the background
  assert.equal(f.data.current.item_id, '2')
  assert.ok(!f.log.some((l) => l.startsWith('focus')))
})

test('a Shopee check shows one notification; clicking it opens that tab; Resume clears it', async () => {
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue() }, []) })
  await e.send({ type: 'watch' })
  const tab = e.data.current.tabId
  await e.nav(tab, 'https://shopee.co.id/verify/captcha?x=1')
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.notes.length, 1) // not once per tick
  assert.match(e.notes[0].message, /Shopee/)
  await e.listeners.noteClicked(e.notes[0].id)
  await e.settle()
  assert.ok(e.log.includes(`focus ${tab}`))
  await e.send({ type: 'resume' })
  assert.deepEqual(e.cleared, [e.notes[0].id])
})

test('watch run: an offer the app hands out between two pages is read, then the run goes on', async () => {
  const answers = [
    { item: { item_id: '77', shop_id: '1', page: 'https://shopee.co.id/product/1/77' }, left: 2, offers: [] },
    { item: null, left: 1, offers: ['77'] }, // page 77 read: now its offer
    { item: { item_id: '78', shop_id: '1', page: 'https://shopee.co.id/product/1/78' }, left: 1, offers: [] },
  ]
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': () => answers.shift() || { item: null, left: 0, offers: [] } }, []) })
  await e.send({ type: 'watch' })
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X' } }, e.data.current.tabId)
  e.settled()
  await e.runTimers()
  assert.equal(e.data.current.kind, 'offer')
  assert.equal(e.data.current.item_id, '77')
  assert.equal(e.data.watch, true)
  await e.send({ type: 'offer', item_id: '77', data: answer(3) }, e.data.current.tabId)
  for (let i = 0; i < 3 && e.data.current?.item_id !== '78'; i++) await e.runTimers()
  assert.equal(e.data.current.item_id, '78')
})


// Shopee can show its check a moment AFTER the page gave its data: the data is fine, but the
// tab must not be closed or sent to the next item while the check waits.
const row77 = { item_id: '77', shop_id: '1', name: 'X', sold_month: 5 }

test('a check that comes after the data holds the watch run; done, the run goes on by itself', async () => {
  const calls = []
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue(), '/api/shopee/product': { id: 'P1', name: 'X' } }, calls) })
  await e.send({ type: 'watch' })
  const tab = e.data.current.tabId
  await e.send({ type: 'pdpRow', complete: true, row: row77 }, tab)
  assert.equal(calls.filter((c) => c.path === '/api/shopee/product').length, 1) // the data is kept
  await e.nav(tab, 'https://shopee.co.id/verify/captcha?anti_bot=1')
  const moves = e.moves()
  e.settled()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.moves(), moves) // not sent to 78
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/verify/captcha?anti_bot=1')
  assert.equal(e.data.state, 'needs_check')
  assert.equal(e.notes.length, 1)
  await e.nav(tab, 'https://shopee.co.id/product/1/77') // the user finished the check
  for (let i = 0; i < 3 && e.data.current?.item_id !== '78'; i++) await e.runTimers()
  assert.equal(e.data.current.item_id, '78')
})

test('a background page is kept a few seconds after its data; a check then keeps it open', async () => {
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue(), '/api/shopee/product': { id: 'P1', name: 'X' } }, []) })
  await e.alarm()
  const tab = e.data.current.tabId
  await e.send({ type: 'pdpRow', complete: true, row: row77 }, tab)
  await e.runTimers()
  assert.equal(e.tabs.has(tab), true) // still settling: not closed yet
  assert.equal(e.data.current, null)
  e.tabs.get(tab).url = 'https://shopee.co.id/verify/traffic' // reached without an update event
  e.settled()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.tabs.has(tab), true)
  assert.equal(e.tabs.get(tab).url, 'https://shopee.co.id/verify/traffic')
  assert.equal(e.data.state, 'needs_check')
  assert.ok(!e.log.some((l) => l.includes('/product/1/78')))
})

test('with no check, the next page opens in the same tab once the last one has settled', async () => {
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': pageQueue(), '/api/shopee/product': { id: 'P1', name: 'X' } }, []) })
  await e.alarm()
  const tab = e.data.current.tabId
  await e.send({ type: 'pdpRow', complete: true, row: row77 }, tab)
  e.settled()
  for (let i = 0; i < 3 && e.data.current?.item_id !== '78'; i++) { await e.alarm(); await e.runTimers() }
  assert.deepEqual([e.data.current.item_id, e.data.current.tabId], ['78', tab])
  assert.equal(e.log.filter((l) => l.startsWith('create')).length, 1)
})

test('the idle watch tab is not closed for an offer page while it shows a check', async () => {
  const e = makeEnv()
  const watchTab = e.addTab('https://shopee.co.id/verify/captcha?x=1')
  Object.assign(e.data, { watch: true, watchTab })
  await e.seed(['5'])
  await e.send({ type: 'tick', item_id: '5', on: true })
  await e.send({ type: 'readTicked' })
  assert.equal(e.tabs.has(watchTab), true)
  assert.equal(e.data.state, 'needs_check')
  assert.ok(!e.log.some((l) => l.includes('product_offer')))
})

test('one working tab: a page, its offer and the next page all run in it; it closes when nothing is left', async () => {
  const answers = [
    { item: { item_id: '77', shop_id: '1', page: 'https://shopee.co.id/product/1/77' }, left: 2, offers: [] },
    { item: null, left: 1, offers: ['77'] },
    { item: { item_id: '78', shop_id: '1', page: 'https://shopee.co.id/product/1/78' }, left: 1, offers: [] },
  ]
  const e = makeEnv({ fetch: appFor({ '/api/shopee/pending': () => answers.shift() || { item: null, left: 0, offers: [] },
    '/api/shopee/product': { id: 'P1', name: 'X' } }, []) })
  await e.alarm() // background mode, not "Open all now"
  const tab = e.data.current.tabId
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '77', shop_id: '1', name: 'X' } }, tab)
  e.settled()
  for (let i = 0; i < 3 && e.data.current?.kind !== 'offer'; i++) await e.runTimers()
  assert.deepEqual([e.data.current.kind, e.data.current.tabId], ['offer', tab])
  assert.equal(e.tabs.get(tab).url, OFFER + '77')
  await e.send({ type: 'offer', item_id: '77', data: answer(2) }, tab)
  for (let i = 0; i < 4 && e.data.current?.item_id !== '78'; i++) { await e.runTimers(); await e.alarm() }
  assert.deepEqual([e.data.current.item_id, e.data.current.tabId], ['78', tab])
  await e.send({ type: 'pdpRow', complete: true, row: { item_id: '78', shop_id: '1', name: 'Y' } }, tab)
  e.settled()
  for (let i = 0; i < 3 && e.tabs.has(tab); i++) { await e.runTimers(); await e.alarm() }
  assert.equal(e.tabs.has(tab), false) // nothing left: closed
  assert.equal(e.log.filter((l) => l.startsWith('create')).length, 1) // one tab for all of it
})


test('between two pages the helper waits a random time in the set range', async () => {
  const e = makeEnv({ wait: { min: 20, max: 40 }, fetch: appFor({ '/api/shopee/pending': pageQueue(), '/api/shopee/product': { id: 'P1', name: 'X' } }, []) })
  await e.alarm()
  const tab = e.data.current.tabId
  const t0 = Date.now()
  await e.send({ type: 'pdpRow', complete: true, row: row77 }, tab)
  const gap = e.data.nextAt - t0
  assert.ok(gap >= 20_000 && gap <= 41_000, `gap ${gap}`)
  e.settled()
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.data.current, null) // still waiting
  assert.ok(!e.log.some((l) => l.includes('/product/1/78')))
  e.data.nextAt = Date.now() - 1 // the wait is over
  await e.alarm()
  assert.equal(e.data.current.item_id, '78')
  assert.equal(e.data.current.tabId, tab)
})

test('the wait applies after an offer page and to "Open all now" too', async () => {
  const e = makeEnv({ wait: { min: 15, max: 15 } })
  await e.seed(['1', '2'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  await e.send({ type: 'offer', item_id: '1', data: answer(1) }, e.data.current.tabId)
  for (let i = 0; i < 3; i++) { await e.alarm(); await e.runTimers() }
  assert.equal(e.data.current, null)
  e.data.nextAt = 0
  await e.alarm()
  assert.equal(e.data.current.item_id, '2')
})

test('setWait keeps a sane range; status reports it', async () => {
  const e = makeEnv()
  await e.send({ type: 'setWait', min: 30, max: 5 })
  assert.deepEqual(e.data.wait, { min: 30, max: 30 }) // max never below min
  await e.send({ type: 'setWait', min: -4, max: 'x' })
  assert.deepEqual(e.data.wait, { min: 2, max: 2 }) // at least 2 s
  await e.send({ type: 'setWait', min: 8, max: 9999 })
  assert.deepEqual(e.data.wait, { min: 8, max: 600 }) // at most 10 min
  assert.deepEqual((await e.send({ type: 'status' })).wait, { min: 8, max: 600 })
  delete e.data.wait
  assert.deepEqual((await e.send({ type: 'status' })).wait, { min: 10, max: 20 }) // the default
})
