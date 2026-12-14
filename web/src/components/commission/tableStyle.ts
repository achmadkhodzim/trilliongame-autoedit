/** One look for the Komisi tables, after Shopee's report: a grey header row with the sorted column tinted,
 *  roomy rows split by hairlines (no stripes), a hover wash, full numbers right-aligned. */
export const T_WRAP = 'overflow-x-auto rounded-lg border'
export const T_HEAD =
  'bg-muted/70 text-xs text-muted-foreground [&_th]:whitespace-nowrap [&_th[aria-sort=ascending]]:bg-primary/12 [&_th[aria-sort=descending]]:bg-primary/12'
export const T_ROW = 'border-t transition-colors hover:bg-foreground/[0.04]'
export const T_NUM = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap align-top'
export const T_CELL = 'px-3 py-2.5 align-top'
/** Pinned header while the body scrolls inside the box ("show all"). */
export const T_STICKY = '[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-[1] [&_thead_th]:bg-muted'
