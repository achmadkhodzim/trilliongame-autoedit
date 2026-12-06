import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messages } from '../i18n/index.ts'
import { detectLang, fmtDate, fmtNumber, isLang, locale, msgs, stepLabel, timeAgo } from './i18n.ts'

type Tree = Record<string, unknown>

/** Every leaf of a dictionary as "path: kind", where kind is string or fn/<arity>. */
function shape(o: Tree, pre = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => {
    const p = pre ? `${pre}.${k}` : k
    if (typeof v === 'function') return [`${p}: fn/${v.length}`]
    if (v && typeof v === 'object') return shape(v as Tree, p)
    return [`${p}: ${typeof v}`]
  })
}

function leaves(o: Tree, pre = ''): [string, unknown][] {
  return Object.entries(o).flatMap(([k, v]) => {
    const p = pre ? `${pre}.${k}` : k
    return v && typeof v === 'object' && typeof v !== 'function' ? leaves(v as Tree, p) : [[p, v] as [string, unknown]]
  })
}

test('every key is in both languages, with the same kind', () => {
  const en = shape(messages.en as unknown as Tree).sort()
  const id = shape(messages.id as unknown as Tree).sort()
  assert.deepEqual(id.filter((k) => !en.includes(k)), [], 'only in Indonesian')
  assert.deepEqual(en.filter((k) => !id.includes(k)), [], 'missing in Indonesian')
})

test('no empty strings, and functions return text in both languages', () => {
  for (const lang of ['en', 'id'] as const) {
    for (const [path, v] of leaves(messages[lang] as unknown as Tree)) {
      if (typeof v === 'string') assert.ok(v.trim(), `${lang}.${path} is empty`)
      else if (typeof v === 'function') {
        const out = v(...Array.from({ length: v.length }, () => 2))
        assert.ok(out != null && out !== '', `${lang}.${path}(…) is empty`)
      } else assert.fail(`${lang}.${path} is a ${typeof v}`)
    }
  }
})

test('Indonesian is translated, not copied', () => {
  const en = new Map(leaves(messages.en as unknown as Tree))
  const strings = leaves(messages.id as unknown as Tree).filter(([, v]) => typeof v === 'string')
  const same = strings.filter(([p, v]) => en.get(p) === v)
  // names, brands and loanwords the team uses as-is stay the same; most text must differ
  assert.ok(same.length / strings.length < 0.25, `${same.length} of ${strings.length} Indonesian strings equal the English`)
})

test('detectLang: a saved pick, else the browser, else English', () => {
  assert.equal(detectLang('id', ['en-US']), 'id')
  assert.equal(detectLang('en', ['id-ID']), 'en')
  assert.equal(detectLang(null, ['id-ID', 'en']), 'id')
  assert.equal(detectLang(null, ['in']), 'id')
  assert.equal(detectLang('fr', ['en-GB', 'id']), 'en')
  assert.equal(detectLang(null, ['fr', 'id']), 'id')
  assert.equal(detectLang(undefined, []), 'en')
  assert.equal(isLang('id'), true)
  assert.equal(isLang('id-ID'), false)
})

test('Intl locale follows the language', () => {
  assert.equal(locale('en'), 'en')
  assert.equal(locale('id'), 'id-ID')
  const d = new Date(2026, 11, 7, 15, 30)
  assert.equal(fmtDate(d, { day: 'numeric', month: 'long' }, 'id'), '7 Desember')
  assert.equal(fmtDate(d, { day: 'numeric', month: 'long' }, 'en'), 'December 7')
  assert.equal(fmtNumber(1234.5, undefined, 'id'), '1.234,5')
  assert.equal(fmtNumber(1234.5, undefined, 'en'), '1,234.5')
})

test('timeAgo in both languages', () => {
  const now = 1_800_000_000
  assert.equal(timeAgo(now - 10, 'en', now), 'just now')
  assert.equal(timeAgo(now - 10, 'id', now), 'barusan')
  assert.equal(timeAgo(now - 300, 'en', now), '5m ago')
  assert.equal(timeAgo(now - 300, 'id', now), '5 mnt lalu')
  assert.equal(timeAgo(now - 7200, 'id', now), '2 jam lalu')
  assert.match(timeAgo(now - 3 * 86400, 'id', now), /\d+ \w+ 2027/)
})

test('stepLabel names known steps and falls back for others', () => {
  assert.equal(stepLabel('transcribe', '', 'en'), 'Transcribing')
  assert.equal(stepLabel('transcribe', '', 'id'), 'Transkripsi')
  assert.equal(stepLabel('nope', 'Running', 'en'), 'Running')
  assert.equal(stepLabel(null, msgs('id').common.running, 'id'), 'Diproses')
})
