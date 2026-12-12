import type { Job } from './api.ts'

export type PickBy = 'text' | 'vision' | 'claude'
export type Guess = { id: string; name: string; by: PickBy[] }

const METHODS: PickBy[] = ['text', 'vision', 'claude']

/** One entry per guessed product id (in `guesses` order) with the methods that named it; unknown ids dropped. */
export function matchGuesses(m: Job['match_info'] | undefined, products: { id: string; name: string }[]): Guess[] {
  if (!m?.guesses?.length) return []
  const out: Guess[] = []
  for (const id of m.guesses) {
    const p = products.find((x) => x.id === id)
    if (!p || out.some((g) => g.id === id)) continue
    out.push({ id, name: p.name, by: METHODS.filter((k) => m[k]?.product === id) })
  }
  return out
}
