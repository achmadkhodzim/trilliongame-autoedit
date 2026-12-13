// Text that comes from the server, in the reader's language. Events and errors carry a stable
// kind/code plus params; the English `title`/`body`/`detail` they also carry is the fallback
// (rows written before kinds existed, or a code this build does not know yet).
import { msgs, type Lang } from './i18n.ts'
import { count, rp } from './productTable.ts'

type Params = Record<string, unknown> | null | undefined

export interface ServerEvent {
  kind?: string | null
  params?: Params
  title: string
  body: string
}

const str = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0)
const join = (...parts: string[]) => parts.filter(Boolean).join(' — ')

/** "Rp41.000 · 28.731 terjual/bln · 780.701 terjual · ★ 4.9": the numbers a product page gave. */
function readFacts(v: unknown, lang?: Lang): string {
  const st = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const n = (k: string) => (typeof st[k] === 'number' && Number.isFinite(st[k]) ? (st[k] as number) : null)
  const x = msgs(lang).products.stats
  const [price, month, total, rating] = [n('price'), n('sold_month'), n('sold_total'), n('rating')]
  return [price != null ? rp(price) : '', month != null ? x.soldMonth(count(month)) : '',
    total != null ? x.soldTotal(count(total)) : '', rating != null ? `★ ${rating.toFixed(1)}` : ''].filter(Boolean).join(' · ')
}

/** An event's title and body in `lang` (the current language by default). */
export function eventText(e: ServerEvent, lang?: Lang): { title: string; body: string } {
  const t = msgs(lang).events
  const p = e.params || {}
  const label = str(p.label)
  const name = str(p.name)
  const error = str(p.error)
  switch (e.kind) {
    case 'edit_done':
      return { title: t.editDone, body: label }
    case 'edit_failed':
      return { title: t.editFailed, body: join(label, error) }
    case 'needs_product':
      return { title: t.needsProduct, body: join(label, t.pasteShopeeLink) }
    case 'note_failed':
      return { title: t.noteFailed, body: join(label, error) }
    case 'note_read': {
      const n = num(p.fixes)
      return { title: t.noteRead, body: join(label, n === 0 ? t.noFixes : n < 0 ? t.fixesReady : t.nFixesReady(n)) }
    }
    case 'product_added':
      return { title: t.productAdded, body: join(name, p.incomplete ? t.nameOrPhotoMissing : '') }
    case 'product_add_failed':
      return { title: t.productAddFailed, body: join(str(p.url), error) }
    case 'product_read': // the link's own listing title and what its page gave (one product has many links)
      return { title: t.productRead, body: join(str(p.title) || name, readFacts(p.stats, lang), p.incomplete ? t.nameOrPhotoMissing : '') }
    case 'title_ready':
      return { title: t.titleReady, body: join(name, t.pickOne) }
    case 'title_failed':
      return { title: t.titleFailed, body: join(name, error) }
    case 'test':
      return { title: t.test, body: t.testBody }
    case 'new_takes':
      return { title: t.newTakes(num(p.n), str(p.account) || 'input/'), body: str(p.names) }
    case 'research_saved':
      return { title: t.researchSaved, body: str(p.warning) || name }
    case 'research_failed':
      return { title: t.researchFailed, body: join(str(p.item_id), error) }
    default:
      return { title: e.title, body: e.body }
  }
}

type ErrorKey = keyof ReturnType<typeof msgs>['errors']

/** For each error code that takes params: the param names, in the order its string takes them. */
const ERROR_ARGS: Partial<Record<ErrorKey, { name: string; num?: boolean }[]>> = {
  unknown_role: [{ name: 'role' }],
  password_short: [{ name: 'min', num: true }],
  unknown_template: [{ name: 'name' }],
  unsupported_file: [{ name: 'name' }],
  commission_csv_bad: [{ name: 'missing' }],
  source_name_taken: [{ name: 'name' }],
  video_not_found: [{ name: 'name' }],
  download_failed: [{ name: 'error' }],
  video_link_platform: [{ name: 'platform' }],
  too_many_seller_links: [{ name: 'n', num: true }, { name: 'platform' }],
  link_not_active: [{ name: 'platform' }],
  reason_too_long: [{ name: 'n', num: true }],
  task_target: [{ name: 'n', num: true }],
  task_note: [{ name: 'n', num: true }],
  product_add_failed: [{ name: 'error' }],
  link_read_failed: [{ name: 'error' }],
  title_suggest_failed: [{ name: 'error' }],
  product_links_reported: [{ name: 'n', num: true }],
  link_reported: [{ name: 'n', num: true }],
}

/** An API error's message in `lang`: the code's string, else the server's `detail`. */
export function errorText(code: string | null | undefined, params: Params, detail: string, lang?: Lang): string {
  const all = msgs(lang).errors as Record<string, unknown>
  if (!code || !Object.hasOwn(all, code)) return detail
  const v = all[code]
  if (typeof v === 'string') return v
  if (typeof v !== 'function') return detail
  const p = params || {}
  const args = (ERROR_ARGS[code as ErrorKey] || []).map((a) => (a.num ? num(p[a.name]) : str(p[a.name])))
  return (v as (...a: unknown[]) => string)(...args)
}
