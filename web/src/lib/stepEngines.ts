import type { Dict } from './api.ts'
import { msgs, type Messages } from './i18n.ts'

/** What a pipeline step runs on: Claude (or the local model), a GPU model, the GPU's NVENC
 *  video encoder, or the CPU. Mirrors engine/autoeditaff/pipeline.py; a step using two lists both,
 *  main one first. */
export type Engine = 'ai' | 'gpu' | 'nvenc' | 'cpu'

const ENGINES: Record<string, Engine[]> = {
  probe: ['cpu'],
  transcribe: ['gpu'],
  retakes: ['ai'],
  trim: ['cpu'],
  detect: ['gpu', 'ai'], // Grounding DINO + SigLIP; the AI names the product's category
  hook: ['ai'],
  edl: ['cpu'],
  review: ['gpu', 'ai'], // Whisper listens to the cut again, then the AI judges it
  captions: ['cpu'],
  render: ['nvenc'],
  thumbnails: ['gpu'], // face check
  cover: ['ai', 'cpu'], // AI tagline, Chromium draws the cover
}

export function stepEngines(step: string): Engine[] {
  return ENGINES[step] ?? []
}

/** Who answers the AI questions for a job's template: `main` (cut review, product type, hook,
 *  cover) and `retakes` (its own model, Claude by default). From the template's overlay on the
 *  built-in default, where both are Claude on the user's plan. */
export function aiNames(overlay: Dict | undefined): { main: string; retakes: string } {
  const o = (overlay ?? {}) as { ai?: { provider?: string }; llm?: { provider?: string }; retakes?: { llm?: { provider?: string } | null } }
  const name = (p: string | undefined) => (p === 'claude-cli' ? 'Claude' : p === 'openai' ? 'OpenAI' : 'Ollama')
  const main = o.ai?.provider === 'local' ? name(o.llm?.provider ?? 'ollama') : 'Claude'
  const own = o.retakes && 'llm' in o.retakes ? o.retakes.llm : { provider: 'claude-cli' }
  return { main, retakes: own ? name(own.provider ?? 'claude-cli') : main }
}

/** The tool a step uses, shown under its name: product names as they are, plain words in the
 *  UI language. Empty for a step not on the Status card. */
export function stepTool(step: string, ai: { main: string; retakes: string }, t: Messages = msgs()): string {
  const w = t.jobDetail.stepTool
  const tools: Record<string, string> = {
    probe: 'FFprobe',
    transcribe: 'Whisper',
    retakes: ai.retakes,
    trim: w.audioLevel,
    detect: `DINO + SigLIP · ${ai.main}`,
    hook: ai.main,
    edl: w.cutRules,
    review: `Whisper · ${ai.main}`,
    captions: w.subtitles,
    render: 'FFmpeg NVENC',
    thumbnails: w.faceCheck,
    cover: `${ai.main} · Chromium`,
  }
  return tools[step] ?? ''
}
