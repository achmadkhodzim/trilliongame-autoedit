// Isolated world on affiliate.shopee.co.id (after research/parse.js). On /offer/product_offer/
// <item_id> (opened by the background's queue, or by hand: both are kept), the page asks its API for that offer and page-hook.js passes
// the answer on. We parse it and hand it to the background, only for the item id in this
// tab's URL. If no answer came 8 s after load, read the visible commission and percentage,
// but only when they identify themselves (offerFromTexts); otherwise send nothing and let
// the background's timeout mark the item as failed. Never clicks or requests anything.
(() => {
  const R = globalThis.AffResearch
  if (!R || !R.parseOffer) return
  const wanted = () => {
    const m = location.pathname.match(/\/offer\/product_offer\/(\d+)/)
    return m ? m[1] : null
  }
  let fromApi = null // item id already sent from the API answer
  let fromPage = null // item id already sent from page text

  function send(id, data) {
    try {
      chrome.runtime.sendMessage({ type: 'offer', item_id: id, data }, () => void chrome.runtime.lastError)
    } catch { /* extension reloaded */ }
  }

  function answerId(url, offer) {
    if (offer.item_id) return offer.item_id
    try { return new URL(url, location.href).searchParams.get('item_id') } catch { return null }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'autoeditaff-hook' || e.data.kind !== 'offer') return
    const want = wanted()
    if (!want || fromApi === want) return
    let offer
    try { offer = R.parseOffer(e.data.json) } catch { return }
    if (answerId(String(e.data.url || ''), offer) !== want) return // another product's offer
    fromApi = want
    send(want, offer)
  })

  function visibleTexts() {
    const out = []
    for (const el of document.body ? document.body.querySelectorAll('*') : []) {
      const raw = el.textContent
      if (!raw || raw.length > 40 || el.getClientRects().length === 0) continue
      const t = (el.innerText || '').trim()
      if (t) out.push(t)
    }
    return out
  }

  function fallback() {
    setTimeout(() => {
      try {
        const want = wanted()
        if (!want || fromApi === want || fromPage === want) return
        const d = R.offerFromTexts(visibleTexts())
        if (d) { fromPage = want; send(want, d) }
      } catch { /* unsure: send nothing */ }
    }, 8000)
  }
  if (document.readyState === 'complete') fallback()
  else window.addEventListener('load', fallback)
})()
