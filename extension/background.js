// Every 30 s: ask the app for one product that still needs a name or photo, open its normal
// Shopee page (never the affiliate link) in a background tab, take the data the page loads,
// post it to the app, close the tab. At most one page at a time, about 2 a minute.
// A login or check page pauses everything until the user deals with it and presses Resume.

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
  if (watch) setTimeout(tick, WATCH_GAP)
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
    if (cur.tabId !== s.watchTab) closeTab(cur.tabId)
    await api('/api/shopee/fail', { item_id: cur.item_id, reason: 'the page gave no product data in 45 s' }).catch(() => {})
    await setState('idle', `No product data on the page of ${cur.item_id}`)
    if (s.watch) return after()
  }
  if (s.paused) return setState('paused', 'Paused from the extension')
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
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('tick', { periodInMinutes: TICK_MIN }))
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'tick') { tick(); watchImports() } })

// A login or check page in our tab: stop and let the user handle it in that tab.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url) return
  const { current } = await store.get()
  if (!current || current.tabId !== tabId) return
  if (/shopee\.co\.id\/(verify|buyer\/login)/.test(info.url)) {
    await setState('needs_check', 'Shopee wants a login or a check. Open the waiting tab, finish it, then press Resume.')
  }
})

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { current, state, watchTab } = await store.get()
  if (watchTab === tabId) await store.set({ watch: false, watchTab: null }) // closing it stops the run
  if (current && current.tabId === tabId) {
    await store.set({ current: null })
    if (state === 'needs_check') await setState('paused', 'The check tab was closed. Press Resume when ready.')
    else if (state === 'working') await setState('idle')
  }
})

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === 'pdp') {
      const { current } = await store.get()
      if (current && sender.tab && sender.tab.id === current.tabId && msg.data.item_id === current.item_id) {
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
      if (current) await store.set({ current: null })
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
    reply({ ok: false })
  })()
  return true
})
