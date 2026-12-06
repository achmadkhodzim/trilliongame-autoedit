// Display text for research rows (cards and panel): id-ID numbers, rupiah, WIB dates, and
// the offer cells' states. Pure; no DOM.
;(function (root) {
  const DASH = '–'
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
  const WIB_MS = 7 * 3600000 // Asia/Jakarta, no daylight saving
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

  function num(n) {
    if (!isNum(n)) return DASH
    const r = Math.round(n)
    const s = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
    return r < 0 ? '-' + s : s
  }

  const rp = (n) => (isNum(n) ? 'Rp ' + num(n) : DASH)

  function pct(n) {
    if (!isNum(n)) return DASH
    return String(Math.round(n * 100) / 100).replace('.', ',') + '%'
  }

  // y, m (0-11), d of a ms time as a calendar date in WIB.
  function wib(ms) {
    const d = new Date(ms + WIB_MS)
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }
  }

  function dateText(ms) {
    if (!isNum(ms)) return DASH
    const t = wib(ms)
    return `${t.d} ${MONTHS[t.m]} ${t.y}`
  }

  // "3 tahun · 28 Jan 2023" from a listing time (unix seconds): whole years since the listing
  // date, then whole months ("11 bulan"), then "< 1 bulan".
  function listedText(listedAt, now) {
    if (!isNum(listedAt) || listedAt <= 0) return DASH
    const ms = listedAt * 1000
    const a = wib(ms)
    const b = wib(now)
    const before = b.m < a.m || (b.m === a.m && b.d < a.d)
    const years = b.y - a.y - (before ? 1 : 0)
    const months = (b.y - a.y) * 12 + (b.m - a.m) - (b.d < a.d ? 1 : 0)
    const age = years >= 1 ? `${years} tahun` : months >= 1 ? `${months} bulan` : '< 1 bulan'
    return `${age} · ${dateText(ms)}`
  }

  // The offer cells of a row. state: unread (all "–"), none (no affiliate offer), failed (the
  // last try timed out after the last good read), read (values, "–" for a missing one).
  function offerCells(row) {
    const r = row || {}
    const readAt = isNum(r.offer_at) ? r.offer_at : 0
    if (isNum(r.offer_failed_at) && r.offer_failed_at > readAt) {
      return { state: 'failed', creators: 'Gagal dibaca', commission: '', pct: '' }
    }
    if (!readAt) return { state: 'unread', creators: DASH, commission: DASH, pct: DASH }
    if (r.no_offer) return { state: 'none', creators: 'Tidak ada offer', commission: '', pct: '' }
    return { state: 'read', creators: num(r.creators), commission: rp(r.commission), pct: pct(r.commission_pct) }
  }

  const api = { num, rp, pct, dateText, listedText, offerCells }
  if (typeof module !== 'undefined') module.exports = api
  else root.AffResearch = Object.assign(root.AffResearch || {}, { format: api })
})(globalThis)
