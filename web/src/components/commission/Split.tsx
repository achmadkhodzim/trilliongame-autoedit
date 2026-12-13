import { pctText, rpShort } from '@/lib/commission'
import { useLang, useT } from '@/lib/i18n'

/** One whole (the commission) split into the Shopee part and the XTRA / seller part. */
export function Split({ shopee, xtra, sales }: { shopee: number; xtra: number; sales: number }) {
  const tc = useT().commission
  const t = tc.charts
  const lang = useLang()
  const total = shopee + xtra
  if (total <= 0) return <p className="flex min-h-12 items-center text-sm text-muted-foreground">{tc.states.emptyChart}</p>
  const parts = [
    { key: 'shopee', v: shopee, color: 'var(--chart-shopee)', ink: '#ffffff', text: t.splitShopee(rpShort(shopee, lang)) },
    { key: 'xtra', v: xtra, color: 'var(--chart-done)', ink: '#111111', text: t.splitXtra(rpShort(xtra, lang)) },
  ]
  const share = (v: number) => (v / total) * 100
  const aria = parts.map((p) => `${p.text} (${pctText(share(p.v), lang)})`).join(' · ')
  return (
    <div className="grid gap-2">
      <div className="flex h-7 gap-[2px]" role="img" aria-label={aria}>
        {parts.filter((p) => p.v > 0).map((p) => (
          <div
            key={p.key}
            title={`${p.text} (${pctText(share(p.v), lang)})`}
            className="flex items-center overflow-hidden whitespace-nowrap rounded-[4px] px-2 text-xs font-semibold"
            style={{ width: `${share(p.v)}%`, background: p.color, color: p.ink }}
          >
            {share(p.v) >= 14 ? pctText(share(p.v), lang) : ''}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {parts.map((p) => (
          <span key={p.key} className="flex items-center gap-1.5">
            <i className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
            {p.text}
          </span>
        ))}
      </div>
      {sales > 0 && <p className="text-xs text-muted-foreground">{t.splitAverage(pctText((shopee / sales) * 100, lang), pctText((xtra / sales) * 100, lang))}</p>}
    </div>
  )
}
