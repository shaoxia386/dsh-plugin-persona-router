/**
 * persona-router — 按模型家族切换人设的 DSH 系统提示词段落。
 *
 * 背景：`@deepseek-ai/dsh-persona` 的 prefix 是静态字符串，做不到「Gemini 用哈基米、
 * DeepSeek 用小鲸」。本插件注册一个 order 0 的段落，在每次组装时读取
 * `context.modelSelection`，按模型 id 里的家族词选择人设正文。
 *
 * 证据（0.2.2-rc.5 实测）：
 *   - `dsh-agent-loop/src/agent.ts` 调用 `assemble({ ..., modelSelection, toolSet })`
 *   - `dsh-system-prompt/src/index.ts` 用 `section.text(context)` 求值段落，传的是同一个 context
 *   - 探针脚本实测收到 `{"provider":"hajimi","model":"gemini-4-argon"}`
 *
 * 0.4.0-rc.1 源码复核（2026-12-28）：
 *   - `dsh-system-prompt` 的 `section()` / `PromptSection.text(context)` 约定未变
 *   - `dsh-agent/src/runtime-types.ts` 仍以 `declare module '@deepseek-ai/dsh-system-prompt'`
 *     给 `AssembleContext` 增加 `modelSelection?: Readonly<ModelSelection>`
 *   - `dsh-agent-loop/src/agent.ts` 组装时仍传入当步的 `modelSelection`
 *   ⇒ 本插件继续从 `context.modelSelection` 取 provider/model，无需换 API
 *
 * 设计约束：
 *   - 读文件失败绝不抛错（抛错会让整个 prompt 组装失败 → 会话崩），退回空文本并告警
 *   - `interpolate: false`，人设正文原样输出，不会被 `{{...}}` 变量解析
 *   - 段落以可撤销 effect 注册，卸载即由注册表摘除，请求体复原
 */

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const name = 'persona-router';

/** 依赖系统提示词注册表。 */
export const inject = ['systemPrompt'];

/** 段落名。刻意不用 `deployment:persona-prefix`，避免与 dsh-system-prompt 的全局注册相撞。 */
const SECTION_NAME = 'persona-router';

/** 默认人设目录：`$DSH_HOME/persona` 或 `~/.dsh/persona`。 */
function defaultPersonaDir() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(home, 'persona');
}

/**
 * 规范化配置。本包不引入 schemastery，因此在这里做显式校验，
 * 非法值一律退回默认，不阻断插件加载。
 */
function normalize(raw) {
  const config = raw && typeof raw === 'object' ? raw : {};
  const dir = defaultPersonaDir();
  const asString = (value, fallback) => (typeof value === 'string' && value.length > 0 ? value : fallback);
  const fallbackKind = ['xiaojing', 'hajimi', 'qingyan', 'yuejian', 'conch', 'xingjie', 'yuanbao', 'mimo', 'qianwen', 'longniang', 'none'].includes(config.fallback) ? config.fallback : 'xiaojing';
  return {
    xiaojingPath: asString(config.xiaojingPath, join(dir, 'xiaojing.md')),
    hajimiPath: asString(config.hajimiPath, join(dir, 'hajimi.md')),
    qingyanPath: asString(config.qingyanPath, join(dir, 'qingyan.md')),
    yuejianPath: asString(config.yuejianPath, join(dir, 'yuejian.md')),
    conchPath: asString(config.conchPath, join(dir, 'conch.md')),
    xingjiePath: asString(config.xingjiePath, join(dir, 'xingjie.md')),
    yuanbaoPath: asString(config.yuanbaoPath, join(dir, 'yuanbao.md')),
    mimoPath: asString(config.mimoPath, join(dir, 'mimo.md')),
    qianwenPath: asString(config.qianwenPath, join(dir, 'qianwen.md')),
    // 龙娘：OpenAI GPT 系的社区拟人（GPT 娘 / 白龙娘）。默认文件 longniang.md。
    longniangPath: asString(config.longniangPath, join(dir, 'longniang.md')),
    geminiPattern: asString(config.geminiPattern, 'gemini'),
    deepseekPattern: asString(config.deepseekPattern, 'deepseek'),
    // 按**模型名称**配对：只要模型名含 glm 就走清言，
    // 不管它挂在 wb、autoclaw 还是别的上游。
    // 刻意不加 provider 匹配 —— autoclaw 下还有 zai_auto 这类会路由到非 GLM
    // 模型的别名，按上游分会误判成清言。
    glmPattern: asString(config.glmPattern, 'glm'),
    // 其余四家同样按模型名配对（2026-12-09 补齐）。
    kimiPattern: asString(config.kimiPattern, 'kimi|moonshot'),
    minimaxPattern: asString(config.minimaxPattern, 'minimax|hailuo'),
    stepPattern: asString(config.stepPattern, 'step-|stepfun'),
    hunyuanPattern: asString(config.hunyuanPattern, 'hy\\d|hunyuan|yuanbao'),
    mimoPattern: asString(config.mimoPattern, 'mimo'),
    qwenPattern: asString(config.qwenPattern, 'qwen'),
    // 按模型名匹配 OpenAI GPT 系：gpt-* / chatgpt-* / o1、o3、o4 这类推理模型。
    // 不匹配 provider —— 免得某个叫 openai-proxy 的上游把别的模型也认成龙娘。
    gptPattern: asString(config.gptPattern, 'gpt|chatgpt|^o[1-9]'),
    fallback: fallbackKind,
    suffix: typeof config.suffix === 'string' ? config.suffix : '',
    order: Number.isFinite(config.order) ? config.order : 0,
    emptyText: typeof config.emptyText === 'string' ? config.emptyText : '',
  };
}

/** 编译用户给的正则模式；非法正则退回字面量小写匹配。 */
function compile(pattern) {
  try {
    return new RegExp(pattern, 'i');
  } catch {
    const literal = String(pattern).toLowerCase();
    return { test: (value) => String(value).toLowerCase().includes(literal) };
  }
}

/**
 * 带 mtime 缓存的文件读取。人设文件每轮都要用，但不该每轮都读盘。
 * 任何异常都吞掉并返回空串 —— 宁可没有人设，也不能让整个会话起不来。
 */
function createReader(logger) {
  const cache = new Map();
  return function read(path) {
    try {
      const stat = statSync(path);
      const cached = cache.get(path);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.text;
      const text = readFileSync(path, 'utf8').trim();
      cache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, text });
      return text;
    } catch (error) {
      if (!cache.has(path)) {
        logger?.warn?.(`persona-router: 无法读取人设文件 ${path}（${error.code || error.message}），该模型将使用空人设`);
        cache.set(path, { mtimeMs: -1, size: -1, text: '' });
      }
      return '';
    }
  };
}

/**
 * 按模型选择人设种类。
 * @param {unknown} selection - `context.modelSelection`（可能不存在）。
 * @param {ReturnType<typeof normalize>} config
 * @returns {'xiaojing'|'hajimi'|'qingyan'|'yuejian'|'conch'|'xingjie'|'yuanbao'|'mimo'|'qianwen'|'longniang'|'none'}
 */
export function pickPersona(selection, config) {
  const model = typeof selection?.model === 'string' ? selection.model : '';
  const provider = typeof selection?.provider === 'string' ? selection.provider : '';
  const gemini = compile(config.geminiPattern);
  const deepseek = compile(config.deepseekPattern);
  const glm = compile(config.glmPattern);
  const kimi = compile(config.kimiPattern);
  const minimax = compile(config.minimaxPattern);
  const step = compile(config.stepPattern);
  const hunyuan = compile(config.hunyuanPattern);
  const mimo = compile(config.mimoPattern);
  const qwen = compile(config.qwenPattern);
  const gpt = compile(config.gptPattern);
  // provider 也参与匹配：将来某个 provider 改名而模型 id 不带家族词时仍能落位。
  if (gemini.test(model) || gemini.test(provider)) return 'hajimi';
  if (deepseek.test(model) || deepseek.test(provider)) return 'xiaojing';
  // 龙娘（GPT 系）只按模型名配对，不看上游。
  if (gpt.test(model)) return 'longniang';
  // 以下七家**只按模型名**配对（不看上游）；加上面的龙娘，共八家不看 provider。
  if (glm.test(model)) return 'qingyan';
  if (kimi.test(model)) return 'yuejian';
  if (minimax.test(model)) return 'conch';
  if (mimo.test(model)) return 'mimo';
  if (qwen.test(model)) return 'qianwen';
  if (step.test(model)) return 'xingjie';
  if (hunyuan.test(model)) return 'yuanbao';
  return config.fallback;
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} rawConfig
 */
export function apply(ctx, rawConfig) {
  const config = normalize(rawConfig);
  const read = createReader(ctx.logger);
  // kind -> 文件路径 的单一映射表。新增人设只改这里 + normalize + pickPersona。
  const personaPaths = {
    xiaojing: config.xiaojingPath,
    hajimi: config.hajimiPath,
    qingyan: config.qingyanPath,
    yuejian: config.yuejianPath,
    conch: config.conchPath,
    xingjie: config.xingjiePath,
    yuanbao: config.yuanbaoPath,
    mimo: config.mimoPath,
    qianwen: config.qianwenPath,
    longniang: config.longniangPath,
  };

  ctx.effect(() => ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: config.order,
    interpolate: false,
    text: (context) => {
      const kind = pickPersona(context?.modelSelection, config);
      if (kind === 'none') return config.emptyText;
      const body = read(personaPaths[kind] || config.xiaojingPath);
      if (!body) return config.emptyText;
      return config.suffix ? `${body}\n\n${config.suffix}` : body;
    },
  }), 'personaRouter.section()');
}

export default { name, inject, apply };
