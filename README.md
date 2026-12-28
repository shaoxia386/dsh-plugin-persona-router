# dsh-plugin-persona-router

按**模型家族**切换 DeepSeek Harness（DSH）的系统提示词人设：同一个会话里换了模型，人设跟着换——不用手动切 preset，也不用重启。人设是纯 Markdown，改文件即生效。

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

English summary: a DSH host plugin that injects the persona for the *current* model family at prompt-assembly time. Each family has its own Markdown file; matching is by regex on the model id (plus provider for Gemini and DeepSeek). Ten families ship as built-in routing keys, the persona texts are not bundled.

## 它做什么

- 通过 `ctx.systemPrompt.section()` 注册一个 `order: 0` 的**动态段落**（段名 `persona-router`）。
- 每次组装系统提示词时读取 `context.modelSelection`，按 `model`（Gemini / DeepSeek 还包含 `provider`）里的家族词选择人设文件。
- 内置十种家族 + 一个 `fallback`；模型 id 里带家族词的新模型会自动落位，不用改代码。
- 人设文件按 `mtime + size` 缓存，改完文件**下一次组装即生效**，不需要重启。
- 读文件失败只告警一次、返回空文本（或 `emptyText`），**绝不抛错**——不会拖垮整个提示词组装。
- 段落以可撤销 effect 注册，卸载插件后从注册表摘除。
- 纯 ESM，**零运行时依赖**，无构建步骤。

## 安装

```powershell
git clone https://github.com/shaoxia386/dsh-plugin-persona-router.git
dsh plugin --profile desktop add "link:<仓库的绝对路径>"
```

也可以从 DSH 的 **Plugins → Add plugin** 选择仓库目录。

> **使用前**：把 agent preset 里的 `@deepseek-ai/dsh-persona` 行移除（或把它的 `prefix` 置空），否则两套人设会同时进入提示词。`preset-minimal` 这类本来就不要人设的 preset 保持原样。

## 先准备人设文件

**本仓库不包含任何人设正文**——那是每个用户自己的东西。人设就是一份 Markdown，默认放在 `$DSH_HOME/persona/`（未设置 `DSH_HOME` 时是 `~/.dsh/persona/`）。

| 人设键 | 默认文件 | 匹配正则（不区分大小写） | 匹配对象 |
|---|---|---|---|
| `xiaojing` | `xiaojing.md` | `deepseek` | `model` 或 `provider` |
| `hajimi` | `hajimi.md` | `gemini` | `model` 或 `provider` |
| `qingyan` | `qingyan.md` | `glm` | `model` |
| `yuejian` | `yuejian.md` | `kimi\|moonshot` | `model` |
| `conch` | `conch.md` | `minimax\|hailuo` | `model` |
| `xingjie` | `xingjie.md` | `step-\|stepfun` | `model` |
| `yuanbao` | `yuanbao.md` | `hy\d\|hunyuan\|yuanbao` | `model` |
| `mimo` | `mimo.md` | `mimo` | `model` |
| `qianwen` | `qianwen.md` | `qwen` | `model` |
| `longniang` | `longniang.md` | `gpt\|chatgpt\|^o[1-9]` | `model` |
| `fallback` | 默认 `xiaojing`；`none` = 不注入 | — | 上面的都没命中时 |

`longniang` 是 OpenAI GPT 系的社区拟人形象「龙娘」（也叫 GPT 娘 / 白龙娘 / ChatGPT 娘）：`gpt-*`、`chatgpt-*`，以及 `o1`、`o3`、`o4` 这类推理模型 id 都会落到她。只按模型名匹配，不看 provider。

匹配按下表顺序进行，命中即停：

```
gemini → deepseek → gpt → glm → kimi → minimax → mimo → qwen → step → hunyuan → fallback
```

只有 Gemini 与 DeepSeek 会把 `provider` 也拿来匹配；其余八家**只认模型名**（例如 `zai_glm-5.4` 不论挂在哪个上游都归清言，`gpt-6.1-sol` 不论挂在哪个上游都归龙娘）。

文件不存在也没关系：插件不报错，只是该模型不注入人设。十个默认文件名只是约定，路径和正则都能在配置里改。

## 配置

配置写在 `cordis.patch.yml` 的插件行 `config` 里（当前默认只写了 `fallback: xiaojing`）。常用项：

```yaml
- insert:
    - id: persona-router
      name: 'dsh-plugin-persona-router'
      config:
        fallback: none              # 都不匹配时不注入；默认 xiaojing
        xiaojingPath: 'D:/personas/deepseek.md'
        hajimiPath: 'D:/personas/gemini.md'
        geminiPattern: 'gemini'
        deepseekPattern: 'deepseek'
        suffix: ''                  # 追加在人设之后的固定文本
        order: 0
        emptyText: ''
```

完整的十组路径 / 正则字段、取值规则与实测依据见 [docs/DETAIL.md](docs/DETAIL.md)。

## 与 `@deepseek-ai/dsh-persona` 的关系

官方 `dsh-persona` 的 `prefix` 是**静态字符串**，跟当前模型无关；本插件注册的段落名刻意不用 `deployment:persona-prefix`，避免与系统提示词的全局注册相撞。两者不要同时启用。

## 已知限制

- **人设是提示文本，不是强制约束**：provider 的拒答路径等极端情况下，模型可能掉回默认身份。
- **中途切换能否生效取决于路由的 transport 能力**：DSH 0.3.0-rc.5 的 `dsh-llm-pi-ai` 只有模型中带 `compat.supportsMidConvoSystemMessages: true` 时才把后续 system 消息按 system 角色保留；否则会把本插件更新的人设包成 **user 的 `<system-reminder>`**，系统措辞说明它不赋予 system 角色优先级，模型可能仍照初始 system 里的旧人设说话（2026-12-26 在 GPT 上实测：旧人设仍生效）。⚠️ **这是 pi-ai 内置目录模型的字段，用户 profile 里的 `openai-completions` 路由设不了**：0.3.0-rc.5 的 `COMPAT_GATES` 里该字段只在 `anthropic-messages` 协议是 `offer`，`openai-completions` / `openai-responses` 都是 `withhold`；在自建 `openai-completions` 路由加它会被 DSH 拒收并报「no model on the route speaks a protocol that takes it; it exists on anthropic-messages」，模型卡片变红。⇒ 在 DSH 0.3.0-rc.5 上，自建 openai-completions 路由**中途换模型人设不会跟着换**，目前没有已验证的配置级修法；切模型后开新会话（或压缩重建系统头）才按新模型取人设。升级 DSH 前请重新核对其 `COMPAT_GATES`。
- **版本兼容**：`text` 回调能拿到 `modelSelection` 在 `0.2.2-rc.5` 上探针实测；`0.3.0-rc.4` 桌面端日常使用；`0.3.0-rc.5` 已在隔离 web profile 中启动加载通过，所用的 `@deepseek-ai/dsh-system-prompt` 源码与 rc.4 相同。**0.4.0-rc.1 已按官方源码对齐**：`dsh-system-prompt` 的 `section()` / `PromptSection.text(context)` 约定未变，`dsh-agent/src/runtime-types.ts` 仍以 `declare module` 给 `AssembleContext` 增加 `modelSelection`，`dsh-agent-loop/src/agent.ts` 组装时仍传入当步选择；因此继续读 `context.modelSelection`，无需改 API。`engines.dsh` 现为 `>=0.2.2-rc.5 <0.3.0-0 || ^0.3.0-rc.4 || ^0.4.0-rc.1`；**尚未在真实 0.4.0-rc.1 运行时里安装点测**，内核升级时补。
- 非法正则不会抛错，会退回「字面量小写子串匹配」。
- 路径写错不会抛错，只会拿不到人设——检查插件日志里 `persona-router:` 开头的告警。

## 自检

```powershell
node --test        # _test/persona-router.test.mjs：匹配、优先级、容错、缓存、热更新
```

仓库里的 `_test` 只用于开发验证，不会打进 npm 包。

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

本项目采用 **MIT + NO CLAUDE License（MITNC-1.0）**：对除 Anthropic, PBC 及其关联方（含 Claude、Claude Code 等）以外的所有人，按 MIT 风格授予使用、修改、再分发、销售等权利；对 Anthropic 一方不授予任何权利，并保留文本与数据挖掘权。完整条款见 [LICENSE](LICENSE)。

这是 **source-available** 协议，不是 OSI 批准的开源协议，也不是 FSF 的自由软件协议。
