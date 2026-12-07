// Isolated world on shopee.co.id, after search.js. A button at the bottom left opens the form of
// the page where the research cards and panel work:
// - a shop page in any other form (/<username>, /shop/<id>, /shop/<id>/search) opens
//   https://shopee.co.id/search?shop=<id>. The shop id comes from the address or from the
//   shop-info answer the page loads anyway (page-hook.js, kind 'shop').
// - a plain category page (/<name>-cat.<id>...) opens the same category with ?page=0&sortBy=sales.
// Never throws into Shopee's page and never asks Shopee for anything.
;(() => {
  if (globalThis.__affShop) return
  globalThis.__affShop = true
  const R = globalThis.AffResearch
  const SEARCH_URL = (id) => `https://shopee.co.id/search?shop=${id}`

  let shop = null // { shop_id, username } from the latest shop-info answer
  let shownFor = null // the address the button is showing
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

  function show(href, label, title) {
    if (shownFor === href && host && host.isConnected) return
    hide()
    const ui = R.ui
    if (!ui || !document.body) return
    ui.useFont()
    host = document.createElement('aff-shop')
    const root = host.attachShadow({ mode: 'open' })
    const a = document.createElement('a')
    a.href = href // a plain link: a normal click opens it here, a middle click in a new tab
    a.title = title
    a.append(ui.icon('chart-column'), label)
    const style = document.createElement('style')
    style.textContent = CSS(ui.FONT)
    root.append(style, a)
    for (const t of ['keydown', 'keyup']) host.addEventListener(t, (e) => e.stopPropagation())
    document.body.append(host)
    shownFor = href
  }

  function hide() {
    if (host) host.remove()
    host = null
    shownFor = null
  }

  const sync = safe(() => {
    const id = R.shopForPage(location.pathname, shop)
    if (id) return show(SEARCH_URL(id), 'Riset toko ini', 'Buka semua produk toko ini sebagai halaman pencarian, lengkap dengan data riset')
    const cat = R.categoryResearchUrl(location.pathname, location.search)
    if (cat) return show(cat, 'Riset kategori ini', 'Buka kategori ini urut terlaris, lengkap dengan data riset')
    hide()
  })

  window.postMessage({ source: 'autoeditaff-cs', kind: 'replay-shop' }, location.origin)
  sync()
  setInterval(sync, 1000) // Shopee changes pages without reloading
})()
