# Issue #15 分析：2.0.0 在 dsh 0.2.2-rc.1（web profile）激活失败

- Issue: <https://github.com/biedongbin/dsh-claude-compat/issues/15>
- 状态：OPEN，2 条证据（OP + 第二环境补充）
- 分析日期：2026-12-10
- 分析依据：`dsh-claude-compat` 仓库 HEAD（2.0.1）、已发布 2.0.0 包、DSH `0.2.2-rc.5` 运行时源码、`@deepseek-ai/dsh-app-boot@0.2.2-rc.1` npm 包、`@deepseek-ai/dsh-web-frontend` 已构建前端产物

---

## 0. TL;DR

这个 issue 里其实有 **两个独立故障叠加**，报告者只绕过了第一个：

| 层 | 故障 | 证据强度 | 是否已解决 |
| --- | --- | --- | --- |
| L1 宿主侧 | `@deepseek-ai/dsh-llm` 是**静态 import 的 peer**，profile 又是 `autoInstallPeers: false` → `ERR_MODULE_NOT_FOUND` → 条目导入失败 | ✅ 已确认（报告者自己用 `link:` 绕过） | 报告者本地绕过，包本身未修 |
| L2 客户端侧 | 宿主插件**正常激活**（`/api/claude-compat` 返回 `ready: true`），失败的是**浏览器里的 client 条目** | ✅ 已确认（见 §2.2 四条独立证据） | ❌ 未解决，且错误信息被前端吞掉 |

导致 issue 无法推进的不是这两个 bug，而是 **P1：激活失败的诊断黑洞**——宿主侧警告只写 stderr 且这次宿主没失败；客户端侧已经算出了 `reason` 字符串，却在渲染时丢掉，最终用户只看到一行 `dsh-claude-compat: failed`。

**结论：2.0.1 没有修这个问题**（2.0.1 修的是 peer `||` 精确 pin 导致 0.2.2-rc.5 被判为"不兼容"，属于另一类故障）。建议按 §3 的三段式方案处理，其中 §3.1 是可以当天发 2.0.2 的止血项。

---

## 1. 背景

### 1.1 插件是什么、2.0.0 带来了什么

`dsh-claude-compat` 是 DSH 的**双侧插件**：

- **宿主侧**（`src/index.js`，`main`）：把 `<project>/.claude/` 的 skills / commands / agents / rules / hooks / MCP 桥接到 DSH 运行时，并提供 `/api/claude-compat` RPC 与 `claude_compat` 工具。
- **客户端侧**（`src/client.js`，`exports["./client"]`）：在浏览器里注册 `plugins.tab`、`sidebar.panellist`、`plugins.bundle.config`、`conversation.input.dock`、`conversation.chat.commandview` 等 slot，也就是 2.0.0 新加的三栏管理台 / 库存页 UI。

两个半边在 DSH 里是**两条独立的 fiber**：宿主 fiber 由 Node 侧 Cordis Loader 管理，客户端 fiber 由浏览器侧 Cordis Loader 管理。它们**各自跑一套启动审计**，出口也完全不同——这是理解本 issue 的关键（§1.3）。

包内声明（`package.json`）：

```json
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },
  "client": {
    "platform": "web",
    "immediately": true,
    "inject": [
      "@deepseek-ai/dsh-client-ui-plugin-manager",
      "@deepseek-ai/dsh-client-ui-conversation",
      "@deepseek-ai/dsh-client-ui-chat",
      "@deepseek-ai/dsh-client-ui-workspace"
    ]
  }
}
```

### 1.2 报告环境的三处特殊性

1. **DSH 版本 `0.2.2-rc.1`**（npm `@deepseek-ai/dsh`），不是 2.0.0 发布时 CI 验证的 `0.2.1-rc.2` / `0.2.2-rc.1` 组合之外的东西——按理应在支持窗口内（`engines.dsh: >=0.2.1-rc.2 <0.3.0-0`）。
2. **profile 是从另一台机器迁移来的**，`pnpm-workspace.yaml` 里 `autoInstallPeers: false`。
3. **该 profile 的 `node_modules` 不完整**：本地复核发现同类部署里 `@deepseek-ai/dsh-client-ui-plugin-manager`（`dsh-web-app` 的依赖）在 profile 树里没有实体目录。也就是说"迁移 profile"这个前提本身就会让一部分声明依赖落空。

### 1.3 DSH 的两套启动审计（本 issue 的"看不见"就诞生在这里）

**宿主侧**（`@deepseek-ai/dsh-app-boot`，rc.1 与 rc.5 行为一致）：

- `inactiveEntries(ctx)` 遍历 Loader 条目，把 fiber 状态归类为 `failed` / `pending (missing services)`；
- `inactiveDiagnostic()` 已经**完整渲染了 message + stack**；
- 但出口分两种：`requiredStartupEntryIds` 里的条目失败 → 抛 `StartupError`（硬启动失败，会写 `~/.dsh/logs/startup-*.log`）；**其余条目失败 → 只调 `warn(activationDiagnostic(...))`，默认 sink 是 `process.stderr`**。

> 也就是说：宿主侧的第三方插件失败**会**在 stderr 打完整堆栈，但**不会**写启动日志，UI 上只是一行标签。这与报告者"warning-level boots write nothing"的观察一致。

**客户端侧**（`@deepseek-ai/dsh-web-frontend` 构建产物内，函数名已混淆）：

```js
// 遍历浏览器侧条目，算出每条的原因
reason = f === "failed" ? await BJ(c.fiber)                 // BJ: await fiber → "failed: <error>" 或裸 "failed"
       : `pending (waiting for service(s): ${missing.join(", ")})`
...
if (requiredCount > 0) throw new Error(`web boot: ${n} required entries did not activate\n...`)
warn(`web boot: warning: ${n} entries did not activate\n${name}: ${reason} ...`)
```

`required` 集合 `VJ` 是**硬编码的 DSH 核心包名单**（`dsh-client-modules`、`api-session-controller`、`ui-renderer`、`ui-layout`、`ui-session`、`ui-chat`…），第三方插件（如 `dsh-claude-compat`）**永远不在里面**，所以它的失败走 `warn` 分支。

而启动遮罩的渲染逻辑是：

```js
const failed = [...this.states].filter(([, s]) => s === "failed").map(([id]) => id);
if (this.failure === undefined && failed.length === 0) { /* 正常 spinner */ return; }
card.append(title("Failed to load plugins"));
for (const id of failed) card.append(item(id));      // ← 只 append 了条目名
if (this.failure !== undefined) card.append(item(this.failure));
```

**只渲染名字，不渲染 reason。** 于是：一个"warning 级、本应允许兄弟条目继续跑"的失败，最终以**全屏遮罩**的形式阻塞整个应用，且屏幕上看不到任何原因。这正是报告者描述的现象。

---

## 2. 问题拆解

### 2.1 P0-A｜L1：静态 import 的 peer + `autoInstallPeers: false`

**机理**

`src/index.js` 与 `src/hook-support.js` 在**模块顶层**静态 import 了两个 peer：

```
src/index.js:50        import z from '@deepseek-ai/schemastery';
src/index.js:51        import { createUserMessage } from '@deepseek-ai/dsh-llm';
src/hook-support.js:3  import { createUserMessage } from '@deepseek-ai/dsh-llm';
```

而 `package.json` 把它们声明为：

```json
"@deepseek-ai/dsh-llm":  "*"   // + peerDependenciesMeta.optional = true
"@deepseek-ai/schemastery": "*" // + peerDependenciesMeta.optional = true
"@deepseek-ai/cordis":    "*"   // + optional
"@deepseek-ai/dsh-skill": "*"   // + optional
```

`optional: true` 的语义是"允许宿主不提供"，但代码里是**硬 import**。于是在 `autoInstallPeers: false` 的 profile 上，pnpm 不装 peer → `entry.tree.import()` 抛 `ERR_MODULE_NOT_FOUND` → 宿主 fiber 拿不到模块 → 启动审计报 `failed to import: ...`。

**为什么这条值得修而不是写文档**

- 失败形态极差：错误发生在 import 阶段，插件自己的 `apply()` 一行都没跑，**任何插件内的自诊断都无从生效**；
- 触发条件是**迁移/精简过的 profile**，不是异常路径；
- DSH 生态里 `pnpm` 是默认包管理器，`autoInstallPeers: false` 是常见配置（pnpm 10+ 的默认倾向）。

**复现性说明**：报告者已用 `link:` 指向全局 dsh 安装的 `node_modules` 绕过。注意这带来第二个隐患——`link:` 会让 `@deepseek-ai/dsh-llm` 出现**两份模块实例**（profile 一份、全局一份）。对本插件目前只用到纯函数（`createUserMessage`、`BlockAssembler`）尚可，但这是运气而非设计。

### 2.2 P0-B｜L2：真正卡住用户的是**客户端** fiber

报告者把它当成一个故障，其实宿主侧已经好了。四条独立证据构成闭环：

| # | 观察 | 推论 |
| --- | --- | --- |
| 1 | `/api/claude-compat` 仍返回 `ready: true` | 宿主 `apply()` **走过了** `registerCompatibilityService()`（路由注册在 `ctx.inject(['connection'])` 回调里，`src/compat-service.js:457-485`）→ 宿主 entry 是 ACTIVE |
| 2 | 宿主 stdout/stderr 只有 nudge 和 boot 行 | 若宿主条目失败，rc.1 的 `auditStartupEntries` 默认 sink 是 `process.stderr`，**必定**打印 `warning: 1 entry did not activate` + 堆栈。没有 → 宿主审计通过 |
| 3 | 报错串是 `web boot: …` | `web boot` 这个前缀**只存在于客户端审计**（`dsh-web-frontend` 产物）。宿主侧 binName 是各 bin 传进去的字符串：npm CLI 里 `const NAME = "dsh"`（`@deepseek-ai/dsh/lib/profile-boot-*.js:86`），宿主警告会写成 `dsh: warning: …`，永远不会是 `web boot:` |
| 4 | 未刷新的旧 tab 仍可用；禁用 bundle 后立即恢复 | 客户端 bundle 是页面级加载物：旧页面持有旧 graph 不受影响；禁用后 graph 里少一行，遮罩消失 |

**因此：宿主插件活着，浏览器里的 client 条目 failed。**

**排除的假设**（报告者提的两条线索都要打掉，否则会走错路）：

| 假设 | 判定 | 依据 |
| --- | --- | --- |
| "client 入口是 404，因为只发了 `src/client.js`、`dsh.client` 没有 entry 路径" | ❌ 不成立 | `dsh-client-modules` 通过 `exports["./client"]` 解析路径（`clientExportOf()`），本包有该导出；`buildComboScript()` 只是**拼接文件字节**，不校验是否 tsdown 构建产物；`readSourceMap()` 对缺失 `.map` 返回 `undefined` 属正常分支。若 client bundle 真缺失，**宿主 `ClientModuleRegistry` 构造期就会抛 `ClientPackageCompositionError`** → 宿主审计失败 → 与证据 2 矛盾 |
| "`dsh.client.inject` 里某个包不存在导致挂起" | ❌ 不成立 | `orderByModuleGraph()` 对未命中的包名直接跳过（`rowsById.get(name) ?? …; if (dependency !== void 0) visit(dependency)`），不抛错；且这 4 个包在 0.2.2 的 web bundle 里都存在 |
| "fiber 在等注入服务（pending）" | ❌ 不成立 | 客户端审计对 pending 会渲染 `pending (waiting for services: …)`，实际渲染的是 `failed`。**这一点反过来证明 fiber 的 inject 已满足、`apply()` 真的跑了并抛了异常** |
| "7×404 是根因" | ⚠️ 无关噪声 | 报告者自己也说健康启动同样有 |

**未知项（已解决：见 §6.6）**：客户端 `apply()` 具体抛了什么，从现有证据无法确定。原因是 §2.3——错误对象在两条路径上都被丢弃了。候选点（按可疑度）：

1. `src/client.js:292` `ctx.locale.register('claudeCompat', dictionaries)` / `:293 ctx.locale.bind(...)`：rc 之间 locale 服务签名变化；
2. `src/client.js:1497/1512/1514/1518` `ctx.slots.inject(name, cb)`：该方法是否在 rc.1 已存在（本插件的 slot 名在 rc.5 全部存在，但 `slots.inject` 这个 API 本身需要 feature-detect）；
3. `src/client.js:1504-1520` `ctx.slots.register({ …, locale })`：`locale` 选项的支持面；
4. `src/client.js:292` `ctx.effect(...)` 的返回约定。

### 2.3 P1｜诊断黑洞（本 issue 的真正主线）

三处独立的"信息丢失点"，任何一处补上，issue 当天就能定性：

1. **宿主侧**：`inactiveDiagnostic()` 有完整 message + stack，但只走 `warn` → stderr，**不写 `~/.dsh/logs/startup-*.log`**。用户按"看日志"的直觉找不到东西。
2. **客户端审计**：`reason` 字符串已经算好（`failed: Error: ...`），但只进 `warn()` 的 console 文本，**遮罩卡片只渲染条目名**。
3. **`BJ()` 的失血分支**：
   ```js
   async function BJ(fiber) {
     try { await fiber.await(); } catch (error) { return `failed: ${String(error)}`; }
     return 'failed';   // ← await() 已 resolve（rejection 在别处被吞掉）时，错误彻底丢失
   }
   ```
   实际渲染出的正是**裸 `dsh-claude-compat: failed`**，说明命中的就是这条 `return 'failed'`。前端明知 fiber 有错误对象，却在 resolve 分支上把它丢了。

**附带的语义矛盾（值得上游讨论）**：审计策略把第三方条目失败定为 **warning**（"let successful siblings keep running"），但遮罩渲染把**任意一个** failed 条目都当成阻塞条件（`failed.length === 0` 才恢复 spinner）。策略与表现不一致，用户体感是"整个应用挂了"。

### 2.4 P2｜Issue 里两条建议的评估

| 建议 | 评估 |
| --- | --- |
| ① 把激活错误（message + stack）显示到 boot report / 启动日志，即使只是 warning 级 | ✅ 完全同意，但**不能只等上游**：客户端侧插件可以自己兜底（§3.1），宿主侧可以自己 `console.error` + 提供 `status` 诊断字段。同时把 3 条改进提给 DSH |
| ② 在 README 里写 `autoInstallPeers` 要求，或把 peer 声明成版本区间而不是 `*`/省略 | ⚠️ 方向对但不够。文档只能救"读过文档的人"；**正确做法是让代码在 peer 缺失时仍能激活**（去掉静态 import），peer 声明改成诚实区间只是配套 |

---

## 3. 修改方案

分三段：**止血（2.0.2，可当天发）** → **结构性（2.1.0）** → **上游（提给 DSH）**。

> **状态（2026-12-10）**：§3.1、§3.2、§3.3 全部落地并验证，**L2 根因已在真实浏览器中确认并修复**（§6.6）；§3.4（上游 3 条）仍待办。**§6.4 追加决策**：支持窗口收窄到最新两个发布版，报告者的 `0.2.2-rc.1` 已不在支持范围内——这条本身就是 issue #15 的一条结论路径。

### 3.1 止血：让错误自己走出来（2.0.2）

#### 3.1.1 客户端兜底自诊断（最高优先级，一处改动解决 90% 的问题）

`src/client.js` 现在 `apply(ctx)` 没有任何保护，且**整个插件只有这一个入口**。改法（最小 diff，2 行改名 + 1 个新函数）：

```js
window.__ModuleLoader__.load({
  id: 'dsh-claude-compat',
  factory(require) {
    const React = require('react');
    // ... 现有 1500 行不变 ...

    return {
      inject: ['slots', 'connection', 'locale'],
      apply(ctx) {
        try {
          return activate(ctx);            // ← 原来的 apply 体整体改名
        } catch (error) {
          reportActivationFailure(error);  // 先落地证据
          throw error;                     // 仍然让 fiber 失败：不能伪装成功
        }
      },
    };

    function activate(ctx) { /* 原来的 apply 全文 */ }

    // Zero-dependency reporter. It must not touch slots/locale/connection:
    // any of those may be exactly what failed. Plain DOM + console only.
    function reportActivationFailure(error) {
      const detail = {
        plugin: 'dsh-claude-compat', version: __VERSION__,
        message: String(error?.message ?? error),
        stack: String(error?.stack ?? ''),
      };
      try { window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__ = detail; } catch { /* ignore */ }
      try { console.error('[dsh-claude-compat] client activation failed', detail); } catch { /* ignore */ }
      try {
        const box = document.createElement('div');
        box.dataset.dshClaudeCompatBootError = '';
        box.style.cssText = 'position:fixed;z-index:2147483647;left:12px;right:12px;bottom:12px;'
          + 'max-height:45vh;overflow:auto;background:#3a1214;color:#ffd7d7;'
          + 'font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;padding:12px 14px;'
          + 'border:1px solid #f87171;border-radius:8px;white-space:pre-wrap;';
        box.textContent = `dsh-claude-compat ${detail.version} failed to activate in the browser\n`
          + `${detail.message}\n\n${detail.stack}\n\n`
          + 'Copy this text into the issue. To unblock the app now: Settings → Plugins → disable the bundle.';
        document.body.append(box);
      } catch { /* ignore */ }
    }
  },
});
```

要点：

- 兜底**不能**依赖 `ctx.slots` / `ctx.locale`（否则兜底自己也炸）；
- **不要吞掉异常**：fiber 仍应 failed，否则 UI 会显示"已启用"而功能缺失，更难查；
- `__VERSION__` 用构建时字符串替换，或直接在源码里写字面量（当前包是手写 JS，没有构建步骤 → 写字面量并在 `test/self-check.test.js` 里断言它与 `package.json` 一致）。

配套：`test/ui-structure.test.js` 增加一个用例——给 stub ctx 传一个会抛错的 `slots`，断言 `window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__` 被设置且 `apply` 仍然抛出。

#### 3.1.2 宿主侧日志与状态

`src/index.js` 的 `apply()` 同样加一层，并把结果挂到 `status` action 上：

```js
let activation = { ok: true, at: new Date().toISOString() };

export function apply(ctx, config = {}) {
  try {
    return activate(ctx, config);            // 原 apply 体改名
  } catch (error) {
    activation = { ok: false, at: new Date().toISOString(),
      error: { message: String(error?.message ?? error), stack: String(error?.stack ?? '') } };
    // 启动审计的 warning 行很容易被漏读；显式打一行带前缀的错误，便于 grep。
    console.error(`dsh-claude-compat: activation failed: ${activation.error.message}\n${activation.error.stack}`);
    throw error;
  }
}
```

`status` action 返回值里增加：

```js
activation,                                  // { ok, at, error? }
deps: {
  dshLlm:       probeModule('@deepseek-ai/dsh-llm'),
  schemastery:  probeModule('@deepseek-ai/schemastery'),
  clientBundle: '<resolved exports["./client"] path>',
},
```

其中 `probeModule` 用已有的 `src/compat.js` 风格（`await import()` + try/catch）实现。这样即使插件"看起来活着"，用户也能一条 `/cc-plugin status`（或 `claude_compat` 工具 `status`）看出依赖是否齐、客户端版本是否匹配。

#### 3.1.3 `scripts/dsh-doctor.mjs`（三分钟自查，直接降低 issue 噪音）

报告者为了拿信息做了 6 项手工排查（stdout、startup 日志、Web API、UI 属性、node stub、CDP）。把这些固化成一个命令：

```bash
node scripts/dsh-doctor.mjs            # 或 npx dsh-claude-compat-doctor
```

检查项与输出（全部 PASS/FAIL + 修复建议）：

1. `import('dsh-claude-compat')` 是否成功（L1 的直接体检）；
2. `@deepseek-ai/dsh-llm` / `schemastery` / `cordis` / `dsh-skill` 是否可从插件目录解析（打印解析到的绝对路径 —— 顺带暴露 `link:` 造成的双实例）；
3. `exports['./client']` 指向的文件是否存在、是否以 `window.__ModuleLoader__.load({` 开头、`id` 是否等于包名；
4. `dsh.client.inject` 里的包名，在该 profile 的已挂载 bundle 依赖里是否都能找到；
5. `dsh.client.platform` 与当前 profile 是否一致；
6. 若给出 `--url <boot url>`，直接用 CDP 打开页面、取 `window.__DSH_BOOT__`、抓控制台，并把客户端审计文本原样打印（报告者已经证明这条路可行）。

### 3.2 结构性：让 peer 缺失时"降级"而不是"暴死"（2.1.0）

#### 3.2.1 去掉 `@deepseek-ai/dsh-llm` 的静态 import

新增 `src/llm-module.js`：

```js
// @deepseek-ai/dsh-llm is a peer. A profile with autoInstallPeers=false may not
// have it, and a module-level import failure kills the whole entry before apply()
// runs. Resolve it lazily and keep a minimal, documented fallback.
let createUserMessage;

export async function ensureLlm() {
  if (createUserMessage !== undefined) return true;
  try { ({ createUserMessage } = await import('@deepseek-ai/dsh-llm')); return true; }
  catch { return false; }
}

export function userMessage({ content, source }) {
  if (createUserMessage !== undefined) return createUserMessage({ content, source });
  // Fallback: identical wire shape for a text-only user message.
  return { role: 'user', content, source };
}
```

- `apply()` 开头 fire-and-forget 地调一次 `ensureLlm()`（或 `await` 到 rules 首次触发前），失败时 `console.warn` 一次并对 `status` 暴露 `deps.dshLlm = false`；
- `src/index.js:541` 与 `src/hook-support.js:126` 改用 `userMessage({...})`，**签名保持同步**，hook 桥接的 10 个文件完全不用动；
- `createBlockAssembler()` 已经是这个模式（`src/compat.js`），保持一致，不需要新范式。

#### 3.2.2 `@deepseek-ai/schemastery` 用顶层 await 兜底

```js
let z;
try { ({ default: z } = await import('@deepseek-ai/schemastery')); }
catch { console.warn('dsh-claude-compat: @deepseek-ai/schemastery is missing; config validation is disabled.'); }

export const Config = z === undefined ? undefined : z.object({ /* 现有一致 */ });
```

待确认项：Cordis 4 是否接受 `Config === undefined`（等价于"无 schema，不校验"）。**实施前先写一个最小用例验证**，若不接受则退化为"内联默认值 + 运行时校验"。

#### 3.2.3 peer 声明与代码保持一致

原则：**静态 import 的东西不能声明 `optional`**。

```jsonc
"peerDependencies": {
  "@deepseek-ai/cordis":      ">=0.2.1-rc.2 <0.3.0-0",
  "@deepseek-ai/dsh-llm":     ">=0.2.1-rc.2 <0.3.0-0",
  "@deepseek-ai/schemastery": "~3.19.0",
  // 其余保持现状
},
"peerDependenciesMeta": {
  // 只保留"代码确实能缺省运行"的项
}
```

并在 `test/version-compat.test.js`（已经在校验 `||` pin）追加一条**结构性断言**：

> `src/**` 中不出现 `^import .* from '(@deepseek-ai/[^']+)'` 且该包在 `peerDependenciesMeta` 里被标为 `optional: true`。

这条断言能永久锁死 L1 这一类回归。

#### 3.2.4 README

在 "Requirements" 下加：

```markdown
### Peer dependencies

This plugin loads `@deepseek-ai/*` peers from the host. Profiles migrated with
`autoInstallPeers: false` (pnpm) may lack them; `node scripts/dsh-doctor.mjs`
reports exactly which one is missing before you restart DSH.
```

（注意：这句话在 3.2.1/3.2.2 落地后应从"必须配置 pnpm"改成"降级行为说明"。）

### 3.3 客户端未知抛错的定位与修复

拿到 §3.1.1 的堆栈后，按以下顺序处理：

1. 对 `ctx.slots.inject` 做能力检测：
   ```js
   const slotInject = typeof ctx.slots?.inject === 'function'
     ? ctx.slots.inject.bind(ctx.slots)
     : (name, register) => register();     // 老版本没有 slot 级 inject：直接注册
   ```
2. 逐条包 try/catch 注册 slot，单个 slot 失败只丢那个面板，不再拖垮整个插件：
   ```js
   for (const [slot, register] of slotPlan) {
     try { register(); }
     catch (error) { console.error(`dsh-claude-compat: slot "${slot}" unavailable on this DSH release`, error); }
   }
   ```
   注意 `plugins.tab` / `sidebar.panellist` 是关键入口，失败要单独 warn；`conversation.*` 是增强项，可静默降级。
3. `ctx.locale.register/bind` 同理做签名兼容（`register(ns, dict)` 与 `register(dict)` 两种都试）。

**回归防线（本次最重要的长期改动）**：现在 `src/client.js` 有 **100% 的代码只被 stub 测过**——`test/ui-structure.test.js` 手写 `new Function('window', …)` + 假 React + 假 ctx，`devDependencies` 里**一个 `@deepseek-ai/dsh-client-*` 都没有**。所以任何真实客户端 runtime 的 API 漂移，CI 都看不见。

建议加 `scripts/smoke-real-client.mjs` + CI job（报告者已经证明路可行）：

- 用临时 profile 起 `dsh web --port 0`（不要把当前 GUI 的端口占掉）；
- 读取启动 URL 里的 boot token；
- CDP 打开页面，等 boot 遮罩消失；
- 断言：客户端审计 0 failed；`window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__ === undefined`；`plugins.tab` 出现在 slot 表里；
- 失败时把审计文本 + 控制台原样贴进 CI 日志。

### 3.4 提给 DSH 上游的三条（附代码依据，便于对方直接改）

1. **启动遮罩要渲染 `reason`，不只是条目名。**
   依据：`dsh-web-frontend` 的审计已经产出 `name: reason`（`failed: <error>` / `pending (waiting for services: …)`），但遮罩 `render()` 只 `append($r(br.failedItem, id))`。加一行渲染 `reason` 即可；退一步用 `title`/`aria-description` 承载完整文本也行。
2. **`BJ(fiber)` 的 resolve 分支不要丢错误。**
   依据：`try { await fiber.await() } catch(e) { return 'failed: ' + String(e) } return 'failed'`。fiber 已 FAILED 但 `await()` 已 resolve 时，应回退到 `fiber.error` / 最近一次 rejection 记录。**本 issue 恰好命中这条分支，用户只看到裸 `failed`。**
3. **warning 级启动也写 `~/.dsh/logs/startup-*.log`，并让遮罩策略与审计策略一致。**
   依据：`auditStartupEntries()` 的策略是"非 required 失败仅 warn、兄弟条目继续运行"，但遮罩把任意 failed 条目当阻塞条件（`failed.length === 0` 才恢复）。要么遮罩降级为"角标 + 可收起的错误面板"，要么把这类失败升级为 required 并 fail-loud——现状是两边最坏组合。

### 3.5 回复 issue 的模板（可直接贴）

```markdown
Thanks — this is two separate failures, and your `link:` workaround already cleared the first one.

**L1 (fixed on your side):** `@deepseek-ai/dsh-llm` was a *statically imported* peer declared as
`"*"` + `optional: true`. With `autoInstallPeers: false` pnpm never installs it, so the entry failed
at import time. That is a packaging bug here, not a profile misconfiguration — 2.0.2 will resolve
that peer lazily so a missing one degrades a feature instead of killing the entry.

**L2 (still failing):** your host plugin is healthy — `/api/claude-compat` answering `ready: true`
and an empty stderr both prove the host audit passed. `web boot: N entries did not activate` is the
*browser-side* audit string (it lives in `dsh-web-frontend`), so the failure is the client entry.
Two of your leads can be dropped: the missing `dsh.client.entry` is not a thing (`client-modules`
resolves `exports["./client"]`, which exists), and a missing injected package is skipped rather than
fatal in `orderByModuleGraph`.

What we still need is the client-side reason, which the UI drops. Please run one of:

    // DevTools console on the failing page
    copy(document.body.innerText)

    // or with the headless CDP session you already have
    Runtime.evaluate({ expression: "document.body.innerText" })

**2.0.2 will also fix this:** the client half gets a zero-dependency failure banner and
`window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__`, so the next report carries the stack by default.
```

---

## 4. 验收清单

| 项 | 验收方式 |
| --- | --- |
| 2.0.2 客户端兜底 | 故意让 `slots` 抛出 → 页面出现红框 + `window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__` 有 stack；`test/ui-structure.test.js` 覆盖 |
| 2.0.2 宿主日志 | `apply()` 抛错时 stderr 出现 `dsh-claude-compat: activation failed:` + 堆栈；`status` 返回 `activation.ok === false` |
| doctor | 在 `autoInstallPeers: false` 且未 `link:` 的临时 profile 上，doctor 第一项就报出 `dsh-llm` 缺失并给出修复命令 |
| L1 结构性修复 | 删除 `link:`，在 `autoInstallPeers: false` 的 profile 上插件仍能激活（rules 降级 warn）；`test/version-compat.test.js` 的静态 import 断言通过 |
| L2 | 在 0.2.2-rc.1 真机（或 headless 冒烟）上客户端审计 0 failed，`plugins.tab` 可见 |
| 上游 | 3 条建议各带代码依据和最小 diff，提成 DSH issue |

---

## 5. 证据索引

| 结论 | 依据位置 |
| --- | --- |
| 宿主 warning 走 stderr、不写启动日志 | `@deepseek-ai/dsh-app-boot@0.2.2-rc.1` `lib/index.js`：`auditStartupEntries(ctx, binName, warn = line => process.stderr.write(line))`、`if (failures.length > 0) warn(activationDiagnostic(...))` |
| 宿主 `inactiveDiagnostic` 有完整堆栈 | 同上，`inactiveDiagnostic()` / `failureDetail()` |
| 客户端审计串与 required 集合 | `@deepseek-ai/dsh-web-frontend@0.2.2-rc.5` `dist/assets/index-*.js`：`web boot: … did not activate`、`VJ = new Set([核心包…])`、`BJ()` |
| 宿主 binName 是 `dsh`，与 `web boot` 无关 | `@deepseek-ai/dsh` `lib/profile-boot-*.js:86` `const NAME = "dsh"`，且 `boot(NAME, …)` 透传给 `auditStartupEntries` |
| 遮罩只渲染条目名 | 同上：`render(){ … t.append($r(br.failedTitle,"Failed to load plugins")); for (const r of e) t.append($r(br.failedItem, r)); … }` |
| client bundle 由 `exports["./client"]` 解析、不做构建校验 | `@deepseek-ai/dsh-client-modules` `lib/index.js`：`clientExportOf()`、`buildComboScript()`、`readSourceMap()` |
| 缺失的注入包不致命 | 同上：`orderByModuleGraph()` |
| 宿主路由注册位置 | `src/compat-service.js:459`（`ctx.inject?.(['connection'], …)` 内 `connection.fetch.register({ path: '/api/claude-compat' })`） |
| 静态 peer import | `src/index.js:50,51`、`src/hook-support.js:3` |
| peer 声明 | `package.json` `peerDependencies` / `peerDependenciesMeta` |
| 客户端无真实 runtime 测试 | `test/ui-structure.test.js`（手写 React/ctx stub）、`devDependencies` 无 `@deepseek-ai/dsh-client-*` |
| 2.0.1 未覆盖本 issue | `CHANGELOG.md` 2.0.1 段（只修 peer `||` 精确 pin 与引擎上界） |

---

## 6. 实施记录（2026-12-10）

### 6.1 已实现

| 改动 | 文件 | 说明 |
| --- | --- | --- |
| 客户端兜底自诊断 | `src/client.js` | `apply()` 守卫包装：`activate()` 抛错时先上报再原样抛出。三条通道——`console.error`、`globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__`、零依赖固定定位横幅（`[data-dsh-claude-compat-boot-error]`，含 message、stack 与先禁用 bundle 解锁的指引）。只用 `createElement`/`textContent`/`append`，不碰注入服务，整段 try/catch。 |
| 客户端韧性 | `src/client.js` | ① `slots.inject` 先做 `typeof` 特征检测，没有它就直接 `register`；② 每个 slot 一条 surface 记录、**独立 try/catch**，坏一个只丢那个面板并在 console 点名；③ `locale` 服务缺失时 `t` 退化为恒等函数，面板显示字典键而不是整体崩；④ **只有一条 surface 都注册不上**才抛错（进而触发横幅），因为启用却零 UI 比 visibly broken 更糟。 |
| 客户端版本标识 | `src/client.js` | `CLIENT_VERSION` 字面量（bundle 读不到 package.json），测试断言它等于 manifest 版本——旧 bundle 在报错里会自报旧版本号。 |
| 宿主激活状态 | `src/index.js` | `apply()` 守卫 + `activationStatus()`；失败打印 `dsh-claude-compat: activation failed: <message>` + 堆栈（带前缀、可 grep）。位置环境变量被拒的分支同样记为 `ok:false`；后续成功激活会清掉失败。 |
| peer 全面惰性化 | `src/index.js`、`src/hook-support.js`、`src/llm-module.js`（新） | **src 下不再有任何 `@deepseek-ai/*` 静态 import。** `schemastery` 用顶层 `await import()` + try/catch 兜底（Cordis 4 的 `if (!runtime.Config) return config` 使 `Config === undefined` 合法，等价于不校验）；`dsh-llm` 走新的 `src/llm-module.js`：`prepareLlm()` 在激活时预热，`userMessage()` 在未就绪时用**等价本地构造器**（`structuredClone → 补 id/role → 深冻结`；`brandString` 运行时是恒等函数，所以产出与宿主同一份消息）。 |
| 未声明依赖 | `package.json` | `src/mcp.js` 一直在 `await import('@deepseek-ai/dsh-mcp-client')`，但 manifest 从未声明——现为声明的可选 peer，并进入 `status.deps` 与 doctor 的检查面。 |
| peer 声明诚实化 | `package.json`、`package-lock.json` | 8 个 peer 全部 `optional: true`。依据：`dsh-app-boot` 的 `evaluatePluginCompatibility()` 在存在 `engines.dsh` 时**只**看 `engines.dsh`（`unmetRequirements` 仅在 engines 缺失时才读 peers），所以 optional 不会掩盖版本不匹配；它的作用是阻止安装器把宿主包的第二份副本塞进 profile——而那正是报告者 `link:` 绕过方案造成的双实例问题。 |
| peer 体检 | `src/index.js`、`src/compat-service.js` | `dependencyReport()` 用 `import.meta.resolve` 只读探测 8 个 peer；`status` 返回 `activation` + `deps`，把 transport 活着但 entry 已死变成可判定字段。 |
| 诊断脚本 | `scripts/dsh-doctor.mjs` | 新 `bin: dsh-claude-compat-doctor`。五类检查：entry 能否 import、每个 peer 能否从插件树/DSH 树解析、`exports["./client"]` 是否存在且按包名注册、`dsh.client` 的 platform 与 inject 行、以及去哪里拿 UI 吞掉的原因。**严重度按影响分级**：`cordis`/`dsh-skill`（`inject` 服务提供者）缺失 → FAIL（条目会永远 pending）；其余缺失 → WARN（只关一项功能）。 |
| 测试 | `test/client-activation.test.js`、`test/version-compat.test.js` | 9 个用例：局部 slot 失效降级、全量失效才失败并出横幅、locale 降级、健康启动无噪声、无 DOM 时兜底不二次抛错、宿主记录状态、成功激活清除失败、peer 探测契约，以及**在完全没有 `@deepseek-ai` peer 的子进程里仍能激活**。`version-compat` 新增断言：src 下不得出现任何静态 peer import。 |
| 打包与文档 | package.json、README×2、CHANGELOG×2、docs/readme/*/installation.md | doctor 进 `files`/`bin`/`check`；README 两版加启用失败怎么办；installation 两版写清可选 peer 契约；CHANGELOG 补修复与变更条目。 |

### 6.2 验证结果

- `npm run check`：**871 tests，869 pass，0 fail，2 skipped**（跳过项为可选 AgentLoop testkit），`devDependencies` 已解析到 `0.2.2-rc.5`——见 §6.5。
- **L1 结构性修复（最关键）**：把 `package.json` + `src` 复制到只有 `yaml` 的空目录、`DSH_HOME` 指向空目录后运行：

  ```
  dsh-claude-compat: @deepseek-ai/schemastery is not installed, so plugin config is not validated. …
  模块导入成功（修复前会在这里 ERR_MODULE_NOT_FOUND）
  Config = undefined（跳过校验）
  activationStatus = {"ok":true,…}
  deps 缺失项 = 8 个 @deepseek-ai/* 全部
  ```

  同一场景下 doctor：`entry module imports` **PASS**，`cordis`/`dsh-skill` **FAIL**（条目会 pending），其余 6 个 **WARN**，exit 1。
- **L2 可见性**：真实加载 `src/client.js` 并让 slot 服务整体抛错 → `apply()` 抛出、横幅首行 `dsh-claude-compat 2.0.1 failed to activate in the browser`、全局变量带 message 与 stack；只让 `slots.inject` 抛错 → 条目照常激活、`main`/`sidebar.panellist` 仍在、console 点名丢失的 slot、无横幅。
- **宿主**：`apply()` 抛错时 stderr 出现 `dsh-claude-compat: activation failed: …` + 堆栈，`activationStatus().ok === false`，`status` 同时给出 8 个 peer 的解析结果。

### 6.3 仍未做

1. **上游 3 条（§3.4）**：遮罩渲染 `reason`；`BJ()` 的 resolve 分支回退到 `fiber.error`；warning 级启动写 `startup-*.log` 且统一警告与阻塞的语义。三条都属于 DSH，需要提成 issue。
2. **真客户端 CDP 冒烟（§3.3）**：L2 至今没有根因，`src/client.js` 仍只被 stub 测过。补 `scripts/smoke-real-client.mjs`（临时 profile 起 `dsh web`、CDP 打开、断言客户端审计 0 failed）才算闭环。
3. **L2 的根因定位**：韧性改动让局部 slot 失效不再失败（这是对的），但也意味着**如果 L2 就是 `slots.inject` 抛错，它现在会被降级吞掉**。补偿手段已就位（console 点名 + 状态页 + doctor），但没有真实 rc.1 环境就无法确认；拿到 §3.1.1 的堆栈前不应关闭 issue #15。

### 6.4 支持窗口收窄（追加决策，同日）

维护者先要求「只保证最新两个版本」，随后收敛为 **现阶段只保证 `0.2.2-rc.5`**（npm 上的 `latest`）。记录两次调整，因为选择本身有代价。

**怎么表达这个决定，比决定本身更容易埋雷。** 直觉写法是把 `engines.dsh` 钉成 `0.2.2-rc.4 || 0.2.2-rc.5`——但这正是 2.0.1 修掉的故障：预检把精确列表当成作者声明的上界，于是下一个 rc（比如 `0.2.2-rc.6`）一发布，插件立刻被判「确证不兼容」、从发现页隐藏、更新被阻断。所以采用**下界 + 开区间上界**：

```
engines.dsh（及三个带范围的 peer）= >=0.2.2-rc.5 <0.3.0-0
```

下界表达「旧的不支持」，上界留开，next rc 不会被判死。`<0.3.0-0` 而非 `<0.3.0` 仍然必要：后者在含预发布语义下会接受 `0.3.0-rc.1`。

**随之删除的兼容分支**（这才是「不考虑低版本」的实质）：

| 位置 | 删除内容 |
| --- | --- |
| `src/compat.js` `executeToolCall` | 0.2.1-rc.2 的单次调用契约（`prepareExecution`/`createExecution` + 解析 JSON 参数）。现在要求 `setExecutor`，缺失时报 `unsupported DSH tool executor; this plugin supports DSH 0.2.2-rc.5 and later`。 |
| `src/index.js` 规则段 | `agent.session.events?.[seq]`（0.1.2 之前的公开事件数组）回退，只保留 `eventAt(seq)`。 |
| `src/client.js` slot 注册 | 去掉「宿主没有 `slots.inject`」的降级分支（受支持版本都有）；**逐 slot 的 try/catch 保留**——那是抵御 slot 缺失的韧性，不是版本兼容。 |

`serviceOf()` 的属性回退**刻意保留**：它不是旧版本分支，而是「没有 `get` 的普通上下文对象」（嵌套 scope 与测试替身）的读取路径；删掉它会打断 43 个用例。

### 6.5 让「rc.5 没问题」变成可验证的结论

**测试必须跑在 rc.5 上，否则这句话没有任何含金量。** 把 `devDependencies` 从 `0.2.2-rc.1` 整体升到 `0.2.2-rc.5` 时遇到了 DSH 自己的 peer 环（`@deepseek-ai/dsh-tools@rc.5` ↔ `dsh-tool-executor-native@rc.5`），普通 `npm install` 直接 ERESOLVE；补 `dsh-agent`/`dsh-system-prompt`/`dsh-user-approval` 也没解开。最终用 `npm install --legacy-peer-deps` 装上，并显式补齐六个被跳过的 peer：

```
@deepseek-ai/dsh-agent           0.2.2-rc.5
@deepseek-ai/dsh-error           0.2.2-rc.5
@deepseek-ai/dsh-system-prompt   0.2.2-rc.5
@deepseek-ai/dsh-user-approval   0.2.2-rc.5
@deepseek-ai/cordis-plugin-include  ~1.1.0
@deepseek-ai/cordis-plugin-loader   ~1.1.0
```

**这一步暴露了真实问题，也给出了好消息。**

- 换到 rc.5 后第一次跑，**12 个红、12 个跳过**：`Cannot find package '@deepseek-ai/dsh-error'`、`Cannot read properties of undefined (reading 'provider')`。全部是 **dev 树的 peer 闭包缺失**，不是插件源码与 rc.5 的 API 漂移。
- 补齐六个包后：**871 tests，869 pass，0 fail，2 skipped**。**源码零改动。**
- 这条经历本身就是 §2.1 结论的第二个例证：缺 peer 的失败会伪装成毫不相关的错误（模型 provider 字段、事件回调形状），让人误以为是 API 变了。

**两道常设闸门**：

1. `npm run check` —— 单元测试，现在跑在 rc.5 的 devDeps 上。
2. `npm run check:runtimes` —— 从 registry 取受支持版本，逐个 `npm pack` 我们真正绑定的宿主包，断言符号仍在：`setExecutor`、`registerProvider`、`createUserMessage`、`BlockAssembler`、`approveEscalation`、`clientRequestSchema`、MCP 客户端默认导出。实测 `0.2.2-rc.5` 七项全 PASS。本仓库历史上的故障（`BlockAssembler` 缺失、`clientRequestSchema` 缺失、执行器换契约）正是这一类。
3. `dsh-claude-compat-doctor` —— 读已安装宿主版本，与窗口做 SemVer 比较（含预发布优先级），窗口外直接说明后果。实测 `0.2.2-rc.5` PASS；伪造 `0.2.2-rc.1` 宿机 FAIL，并解释「预检会判确证不兼容、从发现页隐藏、阻断更新」。

**对 issue #15 的影响**：报告者的 `0.2.2-rc.1` 落在窗口之外。这不是把问题推走——医生脚本会用一句话说明「为什么你的插件消失了」，而诊断黑洞（§2.3）的三处修复对任何版本都生效。issue 可据此收尾：L1 已结构性修复（缺 peer 只降级）、L2 的错误不再被吞、rc.1 环境本身已不在支持范围。

**已知代价**：贡献者必须用 `npm install --legacy-peer-deps`，否则新克隆装不上；这一点已写进 CHANGELOG 的验证段。真正的解法是等 DSH 的 peer 环收敛，或给测试换一套不依赖宿主内部包的替身。

### 6.6 真浏览器冒烟：L2 根因确认（同日，rc.5）

§2.2 当时只能把 L2 定位到「客户端条目抛错」，无法确定抛的是什么。真浏览器冒烟把这一步补上了。

**方法**（隔离、不动现有环境）：

- 复制现有 web profile 到 `/tmp/dsh-smoke/home/profiles/web`，把 `node_modules/dsh-claude-compat` 换成指向仓库的符号链接（其余保持原样，避免触发 pnpm 重装）；
- `DSH_HOME=/tmp/dsh-smoke/home dsh web --no-open --port 0` → 拿到带 token 的 URL（本沙箱会把 token 脱敏，用占位符原样引用即可）；
- headless Chrome + CDP。两个环境坑：`--headless=new` 在本沙箱下 GPU 进程直接死（`GPU process isn't usable`），必须 `--no-sandbox --in-process-gpu`；CDP 的 HTTP 端点只认 `localhost` 的 Host 头（用 `127.0.0.1` 会 404），WebSocket 还要 `--remote-allow-origins='*'`。

**第一次结果（修复前）——决定性证据：**

```
bootError   : null            ← 入口已激活（§3.3 的逐 slot 兜底生效）
banner      : null
console     : dsh-claude-compat: slot "sidebar.panellist" is unavailable on this DSH release
              Error: slot "sidebar.panellist" is not declared
                     (a parent entry's children table must declare it)
              at AN.register (…/assets/index-*.js)
DOM         : dcc = 0         ← 侧栏没有入口，库存页完全不可达
```

**根因**：`sidebar.panellist` **不是**一个可以随时注册的顶层 slot——它由 `dsh-client-ui-sidebar` 在**自己的 apply 里**通过 `children: {"sidebar.panellist": {kind:'list',scope:'root'}}` 声明，而槽服务对未声明的 slot 直接抛错（`slots.register` 里 `if (!r?.spec) throw new Error('slot "…" is not declared…')`）。本插件带 `dsh.client.immediately: true`，会**先于** sidebar 激活，于是命中这条路径。

这也把报告者的现象彻底解释了：同样的抛错发生在 rc.1 的 `apply()` 里，当时没有逐 slot 兜底 → fiber FAILED → 全屏 `Failed to load plugins`，而错误文本被前端遮罩丢掉（§2.3）。

**修复**：`sidebar.panellist` 改走 `slotInject(...)`，等宿主声明完成再注册——与 `plugins.tab`、`plugins.bundle.config`、`conversation.*` 一致。`main` 仍保留 plain register（宿主在 `main` 上 inject 会抛，源码注释里早有记录）。

**修复后（同一 profile、重启后重跑）：**

```
PASS  client entry activated (no boot error)        nulll
PASS  no failure banner on the page
PASS  every declared slot registered                ← 0 条 slot 错误
PASS  web UI rendered
PASS  sidebar row is present and clickable          ← 「Claude 桥接」出现
PASS  the inventory panel renders                   {"dcc":1,"inventory":true}
```

库存页实测渲染：插件 19 ／ 技能 146 ／ 命令 7 ／ Agents 37 ／ 规则 6 ／ Hooks 19 ／ MCP 7，三栏布局与开关全部就位。

**固化**：`scripts/smoke-real-client.mjs`（`npm run check:smoke -- --url '<boot url>'`），6 项断言、退出码 0/1。它断言的是「每个已声明的 slot 都注册成功」——这一层 stub 测试**永远**看不到，而它正是本次唯一的真实故障点。

**结论**：issue #15 的两层都有明确归属。L1（缺 peer 暴死）结构性修复；L2（客户端条目失败）根因是 slot 声明时序，已修，并且有真浏览器回归闸门。rc.1 环境仍不在支持窗口内，但即使在那上面，失败也不再是黑盒。
