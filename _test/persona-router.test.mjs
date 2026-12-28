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
  gptPattern: 'gpt|chatgpt|^o[1-9]',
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
    // 龙娘（OpenAI GPT 系）：gpt-* / chatgpt-* / o1、o3、o4 等推理模型。
    ['gpt-6.1-sol', 'longniang'],
    ['gpt-4o', 'longniang'],
    ['ChatGPT-4o-latest', 'longniang'],
    ['o1-preview', 'longniang'],
    ['o3-mini', 'longniang'],
    ['o4-mini-high', 'longniang'],
  ]
  for (const [model, expected] of cases) {
    assert.equal(pickPersona({ provider: 'any', model }, PATTERNS), expected, model)
  }
})

test('adding longniang does not steal any existing non-GPT model', () => {
  const cases = [
    ['deepseek-v4.1-flash', 'xiaojing'],
    ['zai_glm-5.4', 'qingyan'],
    ['autoclawglobal:zai_auto', 'xiaojing'], // zai alias falls back as before
    ['sn-sensenova-6-9-flash', 'xiaojing'],
    ['step-5', 'xingjie'],
    ['minimax-m4', 'conch'],
    ['kimi-k3.1-pro', 'yuejian'],
    ['mimo-v2.6-pro', 'mimo'],
    ['hy4std', 'yuanbao'],
    ['qwen4-max', 'qianwen'],
    ['gemini-3.8-flash', 'hajimi'],
    ['gpt-6.1-sol', 'longniang'],
  ]
  for (const [model, expected] of cases) {
    assert.equal(pickPersona({ provider: 'any', model }, PATTERNS), expected, model)
  }
})

test('provider only participates for Gemini and DeepSeek', () => {
  const p = (provider) => pickPersona({ provider, model: 'unknown-model' }, PATTERNS)
  assert.equal(p('gemini-gateway'), 'hajimi')
  assert.equal(p('deepseek-account'), 'xiaojing')
  // The other eight families are matched by model name only (GPT / 龙娘 included).
  assert.equal(p('qwen-token-plan-cn'), 'xiaojing') // falls back, not qwen
  assert.equal(p('minimax-proxy'), 'xiaojing')
  assert.equal(p('openai-proxy'), 'xiaojing')
  // 龙娘 can still be picked through the model id regardless of which gateway serves it.
  assert.equal(pickPersona({ provider: 'qwenwork-local', model: 'gpt-6.1-sol' }, PATTERNS), 'longniang')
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
  // A non-GPT model whose id starts with o + digits should not be mistaken for an o-series model.
  assert.equal(pickPersona({ model: 'ola3' }, PATTERNS), 'xiaojing')
  assert.equal(pickPersona({ model: 'mystery' }, { ...PATTERNS, fallback: 'longniang' }), 'longniang')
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
    const ln = join(dir, 'longniang.md')
    writeFileSync(ds, '  DEEPSEEK PERSONA  \n', 'utf8')
    writeFileSync(gm, 'GEMINI PERSONA', 'utf8')
    writeFileSync(ln, 'DRAGON PERSONA', 'utf8')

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
    apply(ctx, { xiaojingPath: ds, hajimiPath: gm, longniangPath: ln, fallback: 'none', suffix: 'SUFFIX', emptyText: 'EMPTY' })

    assert.equal(section.name, 'persona-router')
    assert.equal(section.order, 0)
    assert.equal(section.interpolate, false)

    // Trim + suffix + suffix separator.
    assert.equal(section.text({ modelSelection: { provider: 'wb-local', model: 'deepseek-chat' } }), 'DEEPSEEK PERSONA\n\nSUFFIX')
    // Cached read returns the same value.
    assert.equal(section.text({ modelSelection: { model: 'gemini-4-argon' } }), 'GEMINI PERSONA\n\nSUFFIX')
    // GPT family -> longniangPath (dragon-girl persona); served by any provider.
    assert.equal(section.text({ modelSelection: { provider: 'qwenwork-local', model: 'gpt-6.1-sol' } }), 'DRAGON PERSONA\n\nSUFFIX')
    assert.equal(section.text({ modelSelection: { provider: 'any', model: 'o3-mini' } }), 'DRAGON PERSONA\n\nSUFFIX')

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
