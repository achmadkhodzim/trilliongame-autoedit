// Isolated world on shopee.co.id: keeps the product data page-hook.js saw, falls back to
// the page's title and og:image, and answers the extension.
(() => {
  const ids = () => {
    const p = location.pathname
    let m = p.match(/\/(?:product|opaanlp)\/(\d+)\/(\d+)/)
    if (m) return { shop_id: m[1], item_id: m[2] }
    m = p.match(/-i\.(\d+)\.(\d+)/)
    if (m) return { shop_id: m[1], item_id: m[2] }
    return null
  }
  const checkPage = () => /\/(verify|buyer\/login)\b/.test(location.pathname)
  let data = null

  function report(d) {
    try { chrome.runtime.sendMessage({ type: 'pdp', data: d }) } catch { /* extension reloaded */ }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'autoeditaff-hook' || e.data.kind !== 'pdp') return
    const want = ids()
    const d = e.data
    if (want && d.item_id !== want.item_id) return // another product (recommendations)
    data = { item_id: d.item_id, shop_id: d.shop_id || want?.shop_id || null, title: d.title, image: d.image, from: 'api' }
    report(data)
  })

  function fromDom() {
    const want = ids()
    if (!want) return null
    const meta = (n) => document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content || ''
    let title = meta('og:title') || document.title || ''
    title = title.replace(/\s*\|\s*Shopee Indonesia\s*$/i, '').trim()
    let image = meta('og:image')
    if (!/susercontent\.com\/file\//.test(image)) {
      const imgs = [...document.images].filter((i) => /susercontent\.com\/file\//.test(i.src))
      imgs.sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)
      image = imgs[0]?.src || ''
    }
    if (!title || /^shopee/i.test(title)) return null
    return { ...want, title, image: image || null, from: 'page' }
  }

  // Fallback when the API answer was not seen: report what the page shows after a while.
  window.addEventListener('load', () => {
    setTimeout(() => {
      if (data || checkPage()) return
      const d = fromDom()
      if (d) { data = d; report(d) }
    }, 8000)
  })

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'get') reply({ data: data || fromDom(), ids: ids(), check: checkPage() })
  })
})()
