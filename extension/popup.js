const $ = (id) => document.getElementById(id)
const send = (msg) => chrome.runtime.sendMessage(msg)
const LABEL = {
  idle: 'Waiting for products that need a name or photo.',
  working: 'Reading a product page…',
  paused: 'Paused.',
  needs_check: 'Shopee wants a login or a check.',
  needs_key: 'Extension key needed.',
  app_offline: "Can't reach the app.",
}
let pageData = null

/** Every http(s) link in pasted text, in order, without duplicates (same as the app). */
function parseLinks(text) {
  const found = text.match(/https?:\/\/[^\s<>"']+/g) || []
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, '')))]
}

async function refresh() {
  const s = await send({ type: 'status' })
  const el = $('state')
  el.className = 'state' + (s.state === 'needs_check' || s.state === 'needs_key' ? ' warn' : s.state === 'app_offline' ? ' bad' : '')
  el.textContent = (LABEL[s.state] || s.state) + (s.message ? ' ' + s.message : '')
  $('app').value ||= s.app
  $('key').value ||= s.key
  $('resume').disabled = !(s.paused || s.state === 'needs_check' || s.state === 'app_offline')
  $('pause').disabled = s.paused
  $('show').style.display = s.current ? '' : 'none'
  const im = s.imports
  $('importing').textContent = im && im.total
    ? (im.busy ? `Adding links ${im.done} of ${im.total}…` : `Added ${im.added} of ${im.total} link(s)` + (im.failed ? `, ${im.failed} failed (see the app's Products page)` : ''))
      + (s.openAfterImport && im.busy ? ' Opening them after.' : '')
    : ''
  const a = s.appStatus
  $('watch').style.display = s.watch ? 'none' : ''
  $('stopwatch').style.display = s.watch ? '' : 'none'
  $('watch').disabled = !a || !a.left
  $('watch').textContent = a?.left ? `Open all now (${a.left})` : 'Open all now'
  $('counts').textContent = a
    ? `${a.left} product(s) to fill` + (a.gave_up ? `, ${a.gave_up} gave up after 3 tries` : '') +
      (a.missing_shop ? `, ${a.missing_shop} need re-adding in the app` : '')
    : ''
  $('recent').innerHTML = ''
  for (const r of (a?.recent || []).slice(0, 4)) {
    const li = document.createElement('li')
    li.textContent = r.ok ? `✓ ${r.name || r.item_id}` : `✗ ${r.item_id}: ${r.error || 'still missing a name or photo'}`
    $('recent').append(li)
  }
}

async function checkThisPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.url?.startsWith('https://shopee.co.id/')) return
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'get' })
    if (r?.data?.item_id && r.data.title) {
      pageData = r.data
      $('here').textContent = pageData.title
      $('add').disabled = false
    } else if (r?.ids) {
      $('here').textContent = 'This product page has not shown its name yet. Wait a moment and reopen.'
    }
  } catch {
    $('here').textContent = 'Reload this Shopee tab once so the extension can read it.'
  }
}

$('watch').onclick = async () => { await send({ type: 'watch' }); refresh() }
$('stopwatch').onclick = async () => { await send({ type: 'stopWatch' }); refresh() }
const linkCount = () => {
  const n = parseLinks($('links').value).length
  $('addLinks').disabled = !n
  $('addLinks').textContent = n ? `Add ${n} link(s)` : 'Add links'
}
$('links').oninput = linkCount
$('addLinks').onclick = async () => {
  const urls = parseLinks($('links').value)
  if (!urls.length) return
  $('addLinks').disabled = true
  const r = await send({ type: 'addLinks', urls, open: $('openAfter').checked })
  if (r.ok) $('links').value = ''
  else $('importing').textContent = `Failed: ${r.error}`
  linkCount()
  refresh()
}
$('resume').onclick = async () => { await send({ type: 'resume' }); refresh() }
$('pause').onclick = async () => { await send({ type: 'pause' }); refresh() }
$('show').onclick = () => send({ type: 'showTab' })
$('add').onclick = async () => {
  $('add').disabled = true
  $('here').textContent = 'Adding…'
  const r = await send({ type: 'add', data: pageData })
  $('here').textContent = r.ok
    ? (r.result.incomplete ? `Added ${r.result.name || r.result.id}, but it still needs a photo.` : `Added ${r.result.name}.`)
    : `Failed: ${r.error}`
  refresh()
}
$('save').onclick = async () => {
  let url = $('app').value.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//.test(url)) url = 'http://' + url
  const origin = new URL(url).origin
  if (!/^http:\/\/(localhost|127\.0\.0\.1):8000$/.test(origin)) {
    const ok = await chrome.permissions.request({ origins: [origin + '/*'] })
    if (!ok) return
  }
  await send({ type: 'setApp', app: url, key: $('key').value })
  refresh()
}
$('open').onclick = async () => {
  const s = await send({ type: 'status' })
  chrome.tabs.create({ url: s.app + '/products' })
}

refresh()
checkThisPage()
setInterval(refresh, 3000)
