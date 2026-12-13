import type { LinkStats, OfferProgress, Product, ProductLink } from './api.ts'
import { fmtNumber, msgs, type Lang, type Messages } from './i18n.ts'

const loc = (lang: Lang) => (lang === 'id' ? 'id-ID' : 'en')
// Rupiah and counts group with dots in both languages; only the percentage follows the language.
const num = (n: number) => fmtNumber(n, undefined, 'id')
const day = (sec: number, lang: Lang, year: boolean) => {
  const d = new Date(sec * 1000)
  const month = d.toLocaleDateString(loc(lang), { month: 'short' })
  return `${d.getDate()} ${month}${year ? ` ${d.getFullYear()}` : ''}`
}
const has = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

/** "17% · Rp47.464/sale · 2.000 sold/mo · 409 creators": commission, sales and competition, parts
 *  without a value left out. No offer: no commission parts, even if old numbers carry them. */
export function statLine(s: LinkStats, t: Messages = msgs(), opts: { pct?: boolean } = {}): string {
  const x = t.products.stats
  const parts: string[] = []
  if (s.no_offer) parts.push(x.noOffer)
  else {
    if (opts.pct !== false && has(s.commission_pct)) parts.push(`${fmtNumber(s.commission_pct, { maximumFractionDigits: 2 }, x.lang)}%`)
    if (has(s.commission)) parts.push(x.perSale(num(s.commission)))
  }
  if (has(s.sold_month)) parts.push(x.soldMonth(num(s.sold_month)))
  if (has(s.creators)) parts.push(x.creators(s.creators, num(s.creators)))
  return parts.join(' · ')
}

/** Total sold, revenue a month, likes and when it was listed. */
export function extraLine(s: LinkStats, t: Messages = msgs()): string {
  const x = t.products.stats
  const parts: string[] = []
  if (has(s.sold_total)) parts.push(x.soldTotal(num(s.sold_total)))
  if (has(s.revenue_month)) parts.push(x.revenueMonth(num(s.revenue_month)))
  if (has(s.likes)) parts.push(x.likes(num(s.likes)))
  if (has(s.listed_at)) parts.push(x.listed(day(s.listed_at, x.lang, true)))
  return parts.join(' · ')
}

/** A Shopee link the helper can read an offer page for (active, with an item id). */
const readable = (l: ProductLink) => l.platform === 'shopee' && l.active && !!l.item_id

/** Never read: no commission, no percentage and not known to have no offer (as the app counts). */
export function needsOffer(l: ProductLink): boolean {
  const s = l.stats || {}
  return readable(l) && s.commission == null && s.commission_pct == null && !s.no_offer
}

/** No sales numbers yet (they come from the product page), as the app counts. */
export function needsSales(l: ProductLink): boolean {
  const s = l.stats || {}
  return l.platform === 'shopee' && l.active && s.sold_month == null && s.sold_total == null
}

/** How many links "Update data" would read: the picked products' links (read again), or every
 *  link still missing its sales numbers or its commission when none are picked. */
export function offerCount(products: Product[], picked: Set<string>): number {
  const links = products.filter((p) => !picked.size || picked.has(p.id)).flatMap((p) => p.links || [])
  return links.filter(picked.size ? readable : (l) => needsOffer(l) || needsSales(l)).length
}

/** Pages still to read in the run (waiting for the helper or handed to it). */
export const offersOpen = (o?: OfferProgress | null) => (o ? o.waiting + o.sent : 0)

/** "data from 12 Dec": how old the numbers are. */
export function dataFrom(at: number, t: Messages = msgs()): string {
  const x = t.products.stats
  return x.dataFrom(day(at, x.lang, false))
}
