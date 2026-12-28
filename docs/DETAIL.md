# Persona router · 细节

按**模型家族**切换系统提示词人设。

同一个会话、同一套工具、同一份工作区记忆，切到 Gemini 系模型时用一份人设，切到 DeepSeek 系模型时用另一份——不需要手动选 preset，也不需要重启。

## 为什么需要它

`@deepseek-ai/dsh-persona` 的 `prefix` 是**静态字符串**：挂在一个 agent preset 里，写什么就是什么，跟当前用的是哪个模型无关。想做到「Gemini 用哈基米、DeepSeek 用小鲸」这类按模型切换的人设，只有两条路：

1. 两个 preset 手动切 —— 切模型时未必记得切 preset；
2. 在提示词里塞条件句，让模型自己判断 —— 两套人设都占 token，且容易串味。

本插件走第三条：注册一个动态段落，**在组装时读当前模型**，只把该用的那份人设放进提示词。

## 它怎么工作

通过提示词注册表 `ctx.systemPrompt.section()` 注册一个 `order: 0`、`interpolate: false` 的段落，段名 `persona-router`。组装时框架把当前步骤的 `modelSelection` 传进 `text` 回调，插件据此选文件：

```
context.modelSelection = { provider: 'hajimi', model: 'gemini-4-argon' }
  → 命中 gemini → 读 hajimiPath（默认 $DSH_HOME/persona/hajimi.md）

context.modelSelection = { provider: 'wb-local', model: 'deepseek-v4.1-flash' }
  → 命中 deepseek → 读 xiaojingPath（默认 $DSH_HOME/persona/xiaojing.md）

context.modelSelection = { provider: 'some-gateway', model: 'glm-5.2' }
  → 命中 glm → 读 qingyanPath（默认 $DSH_HOME/persona/qingyan.md）
```

匹配的是**模型 id 里的家族词**，不是完整模型名，所以 `gemini-5-xxx`、`gemini-4-hydrogen`、`deepseek-v5` 这类将来新增的模型会自动落位，不需要改配置。

`interpolate: false` 表示人设正文原样输出，不会被当作 `{{...}}` 模板变量解析。若配置了 `suffix`，最终文本是 `人设正文 + "\n\n" + suffix`；人设正文读取后会 `trim()` 掉首尾空白。

## 匹配规则与优先级

所有正则用 `new RegExp(pattern, 'i')` 编译（不区分大小写）；`model` 取 `String`，非字符串按空串处理，`provider` 同理。

| 顺序 | 人设键 | 默认文件 | 默认正则 | 检查 `provider`？ |
|---|---|---|---|---|
| 1 | `hajimi` | `hajimi.md` | `gemini` | 是 |
| 2 | `xiaojing` | `xiaojing.md` | `deepseek` | 是 |
| 3 | `longniang` | `longniang.md` | `gpt\|chatgpt\|^o[1-9]` | 否 |
| 4 | `qingyan` | `qingyan.md` | `glm` | 否 |
| 5 | `yuejian` | `yuejian.md` | `kimi\|moonshot` | 否 |
| 6 | `conch` | `conch.md` | `minimax\|hailuo` | 否 |
| 7 | `mimo` | `mimo.md` | `mimo` | 否 |
| 8 | `qianwen` | `qianwen.md` | `qwen` | 否 |
| 9 | `xingjie` | `xingjie.md` | `step-\|stepfun` | 否 |
| 10 | `yuanbao` | `yuanbao.md` | `hy\d\|hunyuan\|yuanbao` | 否 |
| — | `fallback` | 由 `fallback` 配置决定，默认 `xiaojing` | — | — |

要点：

- **顺序即优先级**，命中即停；要调整优先级就调整家族词，或把图案改得更具体。
- **只有 Gemini 与 DeepSeek 看 `provider`**：方便将来某个 provider 改名而模型 id 不带家族词时仍能落位。其余八家只看模型名——例如 `zai_glm-5.4` 挂在 `zai_auto` 上游也归清言，不会被上游名误判；`gpt-6.1-sol` 挂在 `qwenwork-local` 上也照样归龙娘（`^o[1-9]` 是行首锚定，`o1`、`o3-mini`、`o4-mini-high` 这类 OpenAI 推理模型 id 会命中，`ola3` 不会）。
- `longniang` 是 OpenAI GPT 系的社区拟人形象「龙娘」（GPT 娘 / 白龙娘 / ChatGPT 娘）；默认读 `longniang.md`，可用 `longniangPath` 与 `gptPattern` 覆盖。默认正则为 `gpt|chatgpt|^o[1-9]`（不区分大小写）：`gpt-6.1-sol`、`gpt-4o`、`ChatGPT-4o-latest`、`o1-preview`、`o3-mini`、`o4-mini-high` 都落到她。
- `fallback` 接受 `xiaojing` / `hajimi` / `qingyan` / `yuejian` / `conch` / `xingjie` / `yuanbao` / `mimo` / `qianwen` / `longniang` / `none`；其它值退回 `xiaojing`。
- 正则编译失败（例如非法括号）**不抛错**，该图案退回「小写字面量子串包含」匹配。

## 配置

在 `cordis.patch.yml` 的插件行写 `config`。所有字段都可省略；本包不引入 schemastery，非法值在 `normalize()` 里退回默认，不阻断插件加载。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `xiaojingPath` | `$DSH_HOME/persona/xiaojing.md` | DeepSeek 系人设文件 |
| `hajimiPath` | `$DSH_HOME/persona/hajimi.md` | Gemini 系人设文件 |
| `qingyanPath` | `$DSH_HOME/persona/qingyan.md` | GLM 系人设文件 |
| `yuejianPath` | `$DSH_HOME/persona/yuejian.md` | Kimi / Moonshot 人设文件 |
| `conchPath` | `$DSH_HOME/persona/conch.md` | MiniMax / Hailuo 人设文件 |
| `xingjiePath` | `$DSH_HOME/persona/xingjie.md` | Step 系人设文件 |
| `yuanbaoPath` | `$DSH_HOME/persona/yuanbao.md` | 混元 / 元宝人设文件 |
| `mimoPath` | `$DSH_HOME/persona/mimo.md` | MiMo 人设文件 |
| `qianwenPath` | `$DSH_HOME/persona/qianwen.md` | 千问 / Qwen 人设文件 |
| `longniangPath` | `$DSH_HOME/persona/longniang.md` | 龙娘 / GPT 系人设文件 |
| `geminiPattern` | `gemini` | 判定 Gemini 系的正则 |
| `deepseekPattern` | `deepseek` | 判定 DeepSeek 系的正则 |
| `glmPattern` | `glm` | 判定 GLM 系的正则 |
| `kimiPattern` | `kimi\|moonshot` | 判定 Kimi 系的正则 |
| `minimaxPattern` | `minimax\|hailuo` | 判定 MiniMax 系的正则 |
| `stepPattern` | `step-\|stepfun` | 判定 Step 系的正则 |
| `hunyuanPattern` | `hy\d\|hunyuan\|yuanbao` | 判定混元 / 元宝系的正则 |
| `mimoPattern` | `mimo` | 判定 MiMo 系的正则 |
| `qwenPattern` | `qwen` | 判定 Qwen 系的正则 |
| `gptPattern` | `gpt\|chatgpt\|^o[1-9]` | 判定 GPT / OpenAI 系（龙娘）的正则 |
| `fallback` | `xiaojing` | 都没命中时用哪个键；`none` = 不注入人设，直接输出 `emptyText` |
| `suffix` | 空串 | 追加在人设之后的固定文本（两段之间空一行） |
| `order` | `0` | 段落顺序值（有限数字才接受） |
| `emptyText` | 空串 | 人设为空（文件缺失 / 空文件 / `fallback: none`）时输出的占位文本 |

`$DSH_HOME` 未设置时退回 `~/.dsh`。路径字段必须是非空字符串，否则退回默认路径。

示例——完全自定义文件名：

```yaml
- insert:
    - id: persona-router
      name: 'dsh-plugin-persona-router'
      config:
        fallback: none
        xiaojingPath: 'D:/personas/deepseek.md'
        hajimiPath: 'D:/personas/gemini.md'
```

## 读取、缓存与容错

- 每次 `text` 求值时按选中的人设键找路径，经 `createReader(logger)` 读取。
- 读取用 `statSync` 取 `mtimeMs` 与 `size`，两者都没变就直接用缓存文本；变了就重读。⇒ **改人设文件后，下一次提示词组装即生效，不用重启客户端。**
- 文件缺失、不可读、为空：**任何异常都被吞掉**，返回空串。同一路径只告警一次，日志形如  
  `persona-router: 无法读取人设文件 <path>（ENOENT），该模型将使用空人设`  
  之后如果文件补上，下一次 `statSync` 成功会重新读取并恢复——不需要重载插件。
- 为什么这么设计：`text` 回调抛错会让**整个提示词组装失败 → 会话直接起不来**。宁可这一轮没有人设，也不能阻断会话。

## 与 agent preset 的关系（重要）

本插件注册的段落名是 `persona-router`，**刻意不用** `deployment:persona-prefix`——后者由 `@deepseek-ai/dsh-system-prompt` 无条件注册，同名会直接抛错。

但这也意味着：**如果 preset 里还挂着 `@deepseek-ai/dsh-persona`，两套人设会同时进入提示词。** 使用本插件时应把 preset 里的 `persona` 行移除（或把它的 `prefix` 置空）。

`preset-minimal` 这类依赖 `complete: true` 的精简 preset 建议保持原样——它本来就不需要人设。

## 已知限制

- **人设是提示文本，不是强制约束。** 模型在极端情况下（例如 provider 的拒答路径）可能掉回默认身份。
- **版本敏感**：`text` 回调能拿到 `modelSelection` 这一点是在 DSH `0.2.2-rc.5` 上用探针实测确认的（探针收到 `{"provider":"hajimi","model":"gemini-4-argon"}`）；插件随后在 `0.3.0-rc.4` 桌面端日常使用。`0.3.0-rc.5` 已装进隔离 web profile 并启动加载通过；所用的 `@deepseek-ai/dsh-system-prompt` 0.3.0-rc.5 与 rc.4 的源码逐字节一致（只有 package.json 的版本字段变了）。**`0.4.0-rc.1` 已按官方源码对齐**：`systemPrompt.section()` 的 `PromptSection.text(context)` 约定未变，`@deepseek-ai/dsh-agent` 的 `runtime-types.ts` 仍以模块扩充给 `AssembleContext` 加上 `modelSelection?: Readonly<ModelSelection>`，`dsh-agent-loop/src/agent.ts` 组装时仍传入当步的 `modelSelection`。`engines.dsh` 现为 `>=0.2.2-rc.5 <0.3.0-0 || ^0.3.0-rc.4 || ^0.4.0-rc.1`；尚未在真实 0.4.0-rc.1 运行时点测。
- **段落以可撤销 effect 注册**：卸载插件时由注册表摘除，不使用静态 prefix。
- **不打包任何人设正文**：仓库只含路由代码；默认路径下没有文件时插件静默地不注入人设。
- 缓存键是 `mtimeMs + size`：如果在同一毫秒内把文件改成**同样字节数**的不同内容，可能命中旧缓存（现实编辑几乎不会遇到）。

## 最小探针

不安装、不改 profile，只验证 `section.text(context)` 能收到 `modelSelection`：

```js
const ctx = new Context()
ctx.plugin(SystemPrompt, { includeHarnessIdentity: true })
ctx.systemPrompt.section({
  name: 'probe-router',
  order: 0,
  text: (c) => 'PROBE:' + JSON.stringify({ keys: Object.keys(c ?? {}), modelSelection: c?.modelSelection ?? null }),
})
await ctx.systemPrompt.assemble({ modelSelection: { provider: 'hajimi', model: 'gemini-4-argon' }, toolSet: [] })
```

预期输出里 `modelSelection` 为传入对象、`keys` 含 `modelSelection` 与 `toolSet`。

## 开发自检（无外部依赖）

```powershell
node --check index.js
node -e "import('./index.js').then(m => console.log(typeof m.apply, typeof m.pickPersona))"
```

`pickPersona` 是导出的纯函数，可以直接传入伪造的 `selection` 对象与配置做单元测试（见仓库根目录的 `_test`）。
