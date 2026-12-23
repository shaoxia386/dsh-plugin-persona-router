// Run with: node --test
// Covers the pure matcher and the section callback registered by apply().
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, pickPersona } from '../index.js'

const PATTERNS = {
  geminiPattern: 'gemini',
  deepseekPattern: 'deepseek',
  glmPattern: 'glm',
  kimiPattern: 'kimi|moonshot',
  minimaxPattern: 'minimax|hailuo',
  stepPattern: 'step-|stepfun',
  hunyuanPattern: 'hy\\d|hunyuan|yuanbao',
  mimoPattern: 'mimo',
  qwenPattern: 'qwen',
  fallback: 'xiaojing',
}

test('pickPersona maps every built-in family from the model id', () => {
  const cases = [
    ['gemini-4-argon', 'hajimi'],
    ['deepseek-v4.1-flash', 'xiaojing'],
    ['glm-5.2', 'qingyan'],
    ['kimi-k3', 'yuejian'],
    ['moonshot-v2', 'yuejian'],
    ['minimax-m2', 'conch'],
    ['hailuo-02', 'conch'],
    ['step-3', 'xingjie'],
    ['stepfun-pro', 'xingjie'],
    ['hy4-preview', 'yuanbao'],
    ['hunyuan-turbo', 'yuanbao'],
    ['Yuanbao-1', 'yuanbao'],
    ['MiMo-VL-7B', 'mimo'],
    ['qwen3-max', 'qianwen'],
  ]
  for (const [model, expected] of cases) {
    assert.equal(pickPersona({ provider: 'any', model }, PATTERNS), expected, model)
  }
})

test('provider only participates for Gemini and DeepSeek', () => {
  const p = (provider) => pickPersona({ provider, model: 'unknown-model' }, PATTERNS)
  assert.equal(p('gemini-gateway'), 'hajimi')
  assert.equal(p('deepseek-account'), 'xiaojing')
  // The other seven families are matched by model name only.
  assert.equal(p('qwen-token-plan-cn'), 'xiaojing') // falls back, not qwen
  assert.equal(p('minimax-proxy'), 'xiaojing')
})

test('first match wins in documented order', () => {
  assert.equal(pickPersona({ model: 'gemini-deepseek' }, PATTERNS), 'hajimi')
  assert.equal(pickPersona({ model: 'deepseek-glm' }, PATTERNS), 'xiaojing')
  assert.equal(pickPersona({ model: 'glm-kimi' }, PATTERNS), 'qingyan')
  assert.equal(pickPersona({ model: 'mimo-qwen-step' }, PATTERNS), 'mimo')
  assert.equal(pickPersona({ model: 'qwen-step' }, PATTERNS), 'qianwen')
})

test('fallback, none, missing selection and invalid regex', () => {
  assert.equal(pickPersona({ model: 'mystery' }, PATTERNS), 'xiaojing')
  assert.equal(pickPersona({ model: 'mystery' }, { ...PATTERNS, fallback: 'none' }), 'none')
  assert.equal(pickPersona(undefined, PATTERNS), 'xiaojing')
  assert.equal(pickPersona({ model: 42 }, PATTERNS), 'xiaojing')
  // Invalid regex degrades to a lower-cased literal substring match.
  const broken = { ...PATTERNS, glmPattern: '(GLM' }
  assert.equal(pickPersona({ model: 'x(glm-5' }, broken), 'qingyan')
})

test('apply registers a live section that reads by model and caches by mtime/size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'persona-router-test-'))
  try {
    const ds = join(dir, 'deepseek.md')
    const gm = join(dir, 'gemini.md')
    writeFileSync(ds, '  DEEPSEEK PERSONA  \n', 'utf8')
    writeFileSync(gm, 'GEMINI PERSONA', 'utf8')

    let section
    let cleanupDone = false
    const warnings = []
    const ctx = {
      logger: { warn: (msg) => warnings.push(msg) },
      effect(fn) {
        const cleanup = fn()
        return () => { cleanupDone = true; cleanup?.() }
      },
      systemPrompt: {
        section(def) { section = def; return () => {} },
      },
    }
    apply(ctx, { xiaojingPath: ds, hajimiPath: gm, fallback: 'none', suffix: 'SUFFIX', emptyText: 'EMPTY' })

    assert.equal(section.name, 'persona-router')
    assert.equal(section.order, 0)
    assert.equal(section.interpolate, false)

    // Trim + suffix + suffix separator.
    assert.equal(section.text({ modelSelection: { provider: 'wb-local', model: 'deepseek-chat' } }), 'DEEPSEEK PERSONA\n\nSUFFIX')
    // Cached read returns the same value.
    assert.equal(section.text({ modelSelection: { model: 'gemini-4-argon' } }), 'GEMINI PERSONA\n\nSUFFIX')

    // Editing the file is picked up on the next call (size changed).
    writeFileSync(ds, 'DEEPSEEK PERSONA v2 edited', 'utf8')
    assert.equal(section.text({ modelSelection: { model: 'deepseek-chat' } }), 'DEEPSEEK PERSONA v2 edited\n\nSUFFIX')

    // Unmatched model -> fallback none -> emptyText.
    assert.equal(section.text({ modelSelection: { model: 'mystery-model' } }), 'EMPTY')

    // Missing file: warns once, returns emptyText, then recovers when the file appears.
    const missing = join(dir, 'later.md')
    const ctx2 = { ...ctx, effect(fn) { fn() } }
    let section2
    ctx2.systemPrompt = { section(def) { section2 = def; return () => {} } }
    apply(ctx2, { xiaojingPath: missing, fallback: 'none', emptyText: '' })
    assert.equal(section2.text({ modelSelection: { model: 'deepseek-chat' } }), '')
    assert.equal(section2.text({ modelSelection: { model: 'deepseek-chat' } }), '')
    assert.equal(warnings.length, 1)
    writeFileSync(missing, 'LATE PERSONA', 'utf8')
    assert.equal(section2.text({ modelSelection: { model: 'deepseek-chat' } }), 'LATE PERSONA')
    assert.equal(warnings.length, 1)
    assert.equal(cleanupDone, false) // cleanup only on dispose; not invoked here
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
