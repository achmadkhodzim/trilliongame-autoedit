// Isolated world on shopee.co.id, after search.js. On a shop page in any other form
// (/<username>, /shop/<id>, /shop/<id>/search) a button at the bottom left opens the same shop
// as a search page, https://shopee.co.id/search?shop=<id>, where the research cards and panel
// work. The shop id comes from the address or from the shop-info answer the page loads anyway
// (page-hook.js, kind 'shop'). Never throws into Shopee's page and never asks Shopee for anything.
;(() => {
  if (globalThis.__affShop) return
  globalThis.__affShop = true
  const R = globalThis.AffResearch
  const SEARCH_URL = (id) => `https://shopee.co.id/search?shop=${id}`

  let shop = null // { shop_id, username } from the latest shop-info answer
  let shownFor = null // the shop id the button is showing for
  let host = null

  const safe = (fn) => (...a) => { try { return fn(...a) } catch (e) { console.debug('autoeditaff', e) } }

  window.addEventListener('message', safe((e) => {
    const d = e.data
    if (e.source !== window || !d || d.source !== 'autoeditaff-hook' || d.kind !== 'shop') return
    const found = R.shopFromAnswer(d.json, d.url)
    if (found) {
      shop = R.mergeShop(shop, found)
      sync()
    }
  }))

  const CSS = (font) => `
:host { all: initial; }
a { position: fixed; left: 16px; bottom: 24px; z-index: 2147483000; display: inline-flex; align-items: center; gap: 6px;
  font: 600 12px/1 ${font}; color: #fff; background: #ff7700; border-radius: 999px; padding: 9px 14px;
  text-decoration: none; box-shadow: 0 2px 10px rgba(0,0,0,.2); cursor: pointer; }
a:hover { background: #ff5500; }
a:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
.i { width: 14px; height: 14px; flex: none; }
`

  function show(id) {
    if (shownFor === id && host && host.isConnected) return
    hide()
    const ui = R.ui
    if (!ui || !document.body) return
    ui.useFont()
    host = document.createElement('aff-shop')
    const root = host.attachShadow({ mode: 'open' })
    const a = document.createElement('a')
    a.href = SEARCH_URL(id) // a plain link: a normal click opens it here, a middle click in a new tab
    a.title = 'Buka semua produk toko ini sebagai halaman pencarian, lengkap dengan data riset'
    a.append(ui.icon('chart-column'), 'Riset toko ini')
    const style = document.createElement('style')
    style.textContent = CSS(ui.FONT)
    root.append(style, a)
    for (const t of ['keydown', 'keyup']) host.addEventListener(t, (e) => e.stopPropagation())
    document.body.append(host)
    shownFor = id
  }

  function hide() {
    if (host) host.remove()
    host = null
    shownFor = null
  }

  const sync = safe(() => {
    const id = R.shopForPage(location.pathname, shop)
    if (id) show(id)
    else hide()
  })

  window.postMessage({ source: 'autoeditaff-cs', kind: 'replay-shop' }, location.origin)
  sync()
  setInterval(sync, 1000) // Shopee changes pages without reloading
})()
