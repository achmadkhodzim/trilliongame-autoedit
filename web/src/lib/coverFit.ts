// Does a cover title fit the cover frame in 2 lines? Mirrors engine/autoeditaff/titles.py
// (and the cover-frame template): Arial Black, uppercase, 833px text box, font shrinks from
// 98px to 44px; 2-3 word titles put the first word on its own line.
const BOX_W = 833
const MAX_PX = 98
const MIN_PX = 44
export const COMFORT_PX = 72

let ctx: CanvasRenderingContext2D | null | undefined
let hasFont: boolean | undefined

function measure(text: string, px: number): number {
  if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d')
  if (ctx && hasFont === undefined) {
    // a missing font falls back silently: compare with the fallback's own width
    ctx.font = '900 40px serif'
    const a = ctx.measureText('WMQ ARIAL').width
    ctx.font = '900 40px "Arial Black", serif'
    hasFont = ctx.measureText('WMQ ARIAL').width !== a
  }
  if (!ctx || !hasFont) return text.length * px * 0.8 // Arial Black caps are ~0.8em
  ctx.font = `900 ${px}px "Arial Black"`
  return ctx.measureText(text).width
}

function greedy(words: string[], px: number): string[] | null {
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    if (measure(w, px) > BOX_W) return null
    const nxt = cur ? `${cur} ${w}` : w
    if (measure(nxt, px) <= BOX_W) cur = nxt
    else {
      out.push(cur)
      cur = w
    }
  }
  out.push(cur)
  return out
}

function lines(words: string[], px: number): string[] | null {
  if (words.length >= 2 && words.length <= 3) {
    const rest = greedy(words.slice(1), px)
    return rest && measure(words[0], px) <= BOX_W ? [words[0], ...rest] : null
  }
  return greedy(words, px)
}

/** Largest font size (px) at which the title fits in 2 lines, or null when it never does. */
export function coverFitPx(title: string): number | null {
  const words = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'").toUpperCase().split(/\s+/).filter(Boolean)
  if (!words.length) return MAX_PX
  for (let px = MAX_PX; px >= MIN_PX; px -= 2) {
    const l = lines(words, px)
    if (l && l.length <= 2) return px
  }
  return null
}

// The tagline bar: Arial Bold, ONE line, 42px shrinking to 20px in an 821px box. Mirrors
// engine/autoeditaff/tagline.py (tag_fit_px); below 34px it reads badly on a phone.
const TAG_BOX_W = 821
const TAG_MAX_PX = 42
const TAG_MIN_PX = 20
export const TAG_COMFORT_PX = 34

/** Largest font size (px) at which the tagline fits one line, or null when it never does. */
export function taglineFitPx(text: string): number | null {
  if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d')
  const t = text.trim()
  for (let px = TAG_MAX_PX; px >= TAG_MIN_PX; px -= 2) {
    let w = t.length * px * 0.56
    if (ctx) {
      ctx.font = `700 ${px}px Arial, Helvetica, sans-serif`
      w = ctx.measureText(t).width
    }
    if (w <= TAG_BOX_W) return px
  }
  return null
}
