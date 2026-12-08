import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STEPS } from './api.ts'
import { msgs } from './i18n.ts'
import { aiNames, stepEngines, stepTool } from './stepEngines.ts'

test('every pipeline step shown on the Status card says what it runs on', () => {
  for (const s of STEPS) assert.ok(stepEngines(s).length > 0, s)
  assert.deepEqual(stepEngines('transcribe'), ['gpu'])
  assert.deepEqual(stepEngines('retakes'), ['ai'])
  assert.deepEqual(stepEngines('detect'), ['gpu', 'ai'])
  assert.deepEqual(stepEngines('review'), ['gpu', 'ai'])
  assert.deepEqual(stepEngines('render'), ['nvenc'])
  assert.deepEqual(stepEngines('cover'), ['ai', 'cpu'])
  assert.deepEqual(stepEngines('unknown'), [])
})

test('stepTool names the tool, in the UI language for the plain words', () => {
  const ai = { main: 'Claude', retakes: 'Claude' }
  assert.equal(stepTool('transcribe', ai, msgs('en')), 'Whisper')
  assert.equal(stepTool('detect', ai, msgs('en')), 'DINO + SigLIP · Claude')
  assert.equal(stepTool('render', ai, msgs('en')), 'FFmpeg NVENC')
  assert.equal(stepTool('trim', ai, msgs('en')), 'audio level')
  assert.equal(stepTool('trim', ai, msgs('id')), 'level suara')
  assert.equal(stepTool('unknown', ai, msgs('en')), '')
})

test('aiNames: Claude by default, Ollama when the template answers locally', () => {
  assert.deepEqual(aiNames(undefined), { main: 'Claude', retakes: 'Claude' })
  assert.deepEqual(aiNames({ ai: { provider: 'local' } }), { main: 'Ollama', retakes: 'Claude' })
  assert.deepEqual(aiNames({ ai: { provider: 'local' }, retakes: { llm: null } }), { main: 'Ollama', retakes: 'Ollama' })
  assert.deepEqual(aiNames({ retakes: { llm: { provider: 'ollama' } } }), { main: 'Claude', retakes: 'Ollama' })
})
