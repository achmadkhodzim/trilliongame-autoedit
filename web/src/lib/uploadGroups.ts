/** Grouping the Upload list by product, and remembering which view (list or by product) the user chose. */
import { countStates, type UploadState } from './uploadState.ts'

export type ProductGroup<T> = {
  id: string | null
  name: string
  rows: T[]
  counts: { notPosted: number; shopee: number; tiktok: number }
}

export type UploadView = 'list' | 'product'

const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const VIEW_KEY = 'upload-view'

/** Groups `rows` (the videos shown) by product. `all` is the filtered list before the tab filter:
 * names and header counts come from it, so the counts don't change with the tab. */
export function groupByProduct<T extends { product_id: string | null; product_name: string | null; state: UploadState }>(
  rows: T[],
  all: T[],
): ProductGroup<T>[] {
  const names = new Map<string, string>()
  for (const row of all) {
    if (row.product_id && row.product_name && !names.has(row.product_id)) names.set(row.product_id, row.product_name)
  }

  const groups = new Map<string | null, T[]>()
  for (const row of rows) {
    const id = row.product_id || null
    const list = groups.get(id)
    if (list) list.push(row)
    else groups.set(id, [row])
  }

  const result: ProductGroup<T>[] = []
  for (const [id, groupRows] of groups) {
    const inProduct = all.filter((row) => (row.product_id || null) === id)
    const counts = countStates(inProduct)
    result.push({
      id,
      name: id == null ? '' : names.get(id) ?? id,
      rows: groupRows,
      counts: { notPosted: counts.ready, shopee: counts.shopee + counts.both, tiktok: counts.tiktok + counts.both },
    })
  }

  return result.sort((a, b) => {
    if (a.id == null || b.id == null) return a.id == null ? (b.id == null ? 0 : 1) : -1
    return text.compare(a.name, b.name)
  })
}

/** The view the user last chose; 'list' when nothing is saved or storage can't be read. */
export function savedView(): UploadView {
  try {
    if (typeof localStorage === 'undefined') return 'list'
    return localStorage.getItem(VIEW_KEY) === 'product' ? 'product' : 'list'
  } catch {
    return 'list'
  }
}

/** Remember the chosen view; silently does nothing when storage is unavailable. */
export function saveView(v: UploadView): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(VIEW_KEY, v)
  } catch {
    // storage full or blocked: the view just isn't remembered
  }
}
