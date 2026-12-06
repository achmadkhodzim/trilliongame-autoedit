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
  const data = {}
  const listeners = {}
  const tabs = new Map()
  const log = []
  const fetched = []
  const timers = []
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
      create: async ({ url }) => { const t = { id: nextTab++, url }; tabs.set(t.id, t); log.push(`create ${url}`); return { ...t } },
      update: async (id, props) => {
        const t = tabs.get(id)
        if (!t) throw new Error('no tab')
        if (props.url) { t.url = props.url; log.push(`update ${id} ${props.url}`) }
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
    ctx, data, tabs, log, fetched, listeners, settle,
    send: async (msg, tabId) => {
      const r = await new Promise((res) => listeners.message(msg, tabId ? { tab: { id: tabId } } : {}, res))
      await settle()
      return r
    },
    alarm: async () => { listeners.alarm({ name: 'tick' }); await settle() },
    runTimers: async () => { for (const f of timers.splice(0)) f(); await settle() },
    nav: async (tabId, url) => { tabs.get(tabId).url = url; await listeners.updated(tabId, { url }); await settle() },
    addTab: (url) => { const t = { id: nextTab++, url }; tabs.set(t.id, t); return t.id },
    moves: () => log.filter((l) => l.startsWith('create') || l.startsWith('update')).length,
    expire: () => { data.current.started = Date.now() - 46_000 },
    seed: (ids) => env.send({ type: 'searchRows', rows: ids.map((item_id) => ({ item_id })) }), // rows from a search answer
  }
  return env
}

const answer = (n) => ({ creators: n, commission: 47464, commission_pct: 17, seller: 'S', no_offer: false })

test('queue set directly runs offline: opens, reads, closes; the app path waits', async () => {
  const e = makeEnv()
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
  await e.runTimers() // the gap: queue empty, so the tab closes and the app path still waits
  assert.equal(e.tabs.has(tab), false)
  assert.equal(e.data.offerTab, null)
  assert.ok(!e.fetched.some((u) => u.includes('/pending')))
  await e.alarm()
  assert.ok(e.fetched.some((u) => u.includes('/pending')))
  assert.equal(e.data.state, 'app_offline')
})

test('a late answer never touches the next page, and a timeout never counts twice', async () => {
  const e = makeEnv()
  await e.seed(['1', '2', '3'])
  await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3'] })
  const cur1 = { ...e.data.current }
  assert.equal(cur1.item_id, '1')
  e.expire()
  await e.alarm() // timeout of 1: failed, 2 opens in the same tab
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

test('the idle "Open all now" tab is closed before an offer page opens; the watch run goes on', async () => {
  const e = makeEnv()
  const watchTab = e.addTab('https://shopee.co.id/product/1/2')
  Object.assign(e.data, { watch: true, watchTab })
  await e.seed(['5'])
  await e.send({ type: 'tick', item_id: '5', on: true })
  assert.equal(e.tabs.has(watchTab), false)
  assert.equal(e.data.watchTab, null)
  assert.equal(e.data.watch, true) // onRemoved did not read it as the user stopping
  assert.equal(e.data.current.item_id, '5')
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
  assert.equal(e.data.current.item_id, '9')
  await e.seed(['4', '6'])
  await e.send({ type: 'tick', item_id: '4', on: true })
  await e.send({ type: 'tick', item_id: '6', on: true })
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
  assert.deepEqual(e.data.researchRows, {})
})

test('getAll ticks the rows it queues; a row read in the last 24 h is neither queued nor ticked', async () => {
  const e = makeEnv()
  await e.send({ type: 'searchRows', rows: [{ item_id: '1' }, { item_id: '2' }, { item_id: '3' }] })
  e.data.researchRows['3'].offer_at = Date.now()
  const r = await e.send({ type: 'getAll', pageItemIds: ['1', '2', '3', '2'] })
  assert.equal(r.added, 2)
  assert.equal(e.data.current.item_id, '1')
  assert.deepEqual(e.data.offerQueue, ['2'])
  assert.deepEqual(['1', '2', '3'].map((id) => e.data.researchRows[id].ticked), [true, true, undefined])
  assert.equal(typeof e.data.researchRows['1'].seen_at, 'number') // ticking keeps the row's data
  await e.send({ type: 'getAll', pageItemIds: ['2'] }) // already queued: stays queued and ticked
  assert.deepEqual(e.data.offerQueue, ['2'])
  assert.equal(e.data.researchRows['2'].ticked, true)
})

test('no rows, no queue: getAll and tick never create rows for ids no search answer gave', async () => {
  const e = makeEnv()
  await e.seed(['1', '2'])
  await e.send({ type: 'clearRows' }) // "Hapus semua", then "Ambil semua"
  const r = await e.send({ type: 'getAll', pageItemIds: ['1', '2'] })
  assert.equal(r.added, 0)
  assert.deepEqual(e.data.researchRows, {})
  assert.equal(e.data.current ?? null, null)
  assert.deepEqual(e.data.offerQueue ?? [], [])
  const t = await e.send({ type: 'tick', item_id: '7', on: true }) // unknown id
  assert.equal(t.ok, false)
  assert.deepEqual(e.data.researchRows, {})
  assert.deepEqual(e.data.offerQueue ?? [], [])
  assert.equal(e.data.current ?? null, null)
  await e.seed(['3'])
  await e.send({ type: 'getAll', pageItemIds: ['3', '4'] }) // only the known row goes
  assert.equal(e.data.current.item_id, '3')
  assert.deepEqual(e.data.offerQueue, [])
  assert.deepEqual(Object.keys(e.data.researchRows), ['3'])
})
