# 更新日志

[English](CHANGELOG.md) | 简体中文

本项目所有重要变更记录于此。版本遵循 [SemVer](https://semver.org/)。

## [2.1.0] — 2026-12-17

### 修复
- **在 DSH 0.3 上点击侧栏「Claude 桥接」入口现在可以打开面板。** `main` 由 `ui-layout` 在注册 `root` 时作为子 slot 声明，可能晚于本插件激活；面板现在通过 `slots.inject` 等待该声明，仅在宿主的 `inject` 不适用于 `main` 时回退到直接注册（[#18](https://github.com/biedongbin/dsh-claude-compat/pull/18)）。

### 变更
- **受支持版本改为 DSH 0.3.0-rc.2（[#19](https://github.com/biedongbin/dsh-claude-compat/pull/19)）。** `engines.dsh` 与三个带范围的 peer 改为 `>=0.3.0-rc.2 <0.4.0-0`，`devDependencies` 同步到该版本。
- **工具执行器探测跟随 0.3.0 的契约。** 0.3.0 从 `dsh-tools` 删除了 `setExecutor`，改用 `setRoot` 安装的根注册表；插件现在要求该契约，仍通过 `execute({ calls, signal, agent })` 发送单次批量调用。
- **会话导入在 0.3.0 上保留准入校验。** `dsh-session` 移除了 `Session.fromRestore`；导入路径现在直接用 `checkSessionLog` 校验。
- **测试与运行时检查跟随新契约。** hook-runtime 夹具改为挂载 `@deepseek-ai/dsh-tool-registry-native` 取代已移除的 `dsh-tool-executor-native`，使真实注册表的工具测试在 0.3.0 上恢复运行；SystemPrompt 夹具提供 session-projection 注册表，HTTP 传输夹具改为注册 `connection.authentication` 提供者而非已删除的构造函数回调，`check:runtimes` 改探测 `setRoot` 与 MCP 客户端的 `apply` 导出。
- **开发依赖可通过普通 `npm ci` 安装。** `@deepseek-ai/cordis-plugin-include` 与 `@deepseek-ai/cordis-plugin-loader` 固定为 `1.2.0`，与 Cordis `4.2.0` 及 DSH `0.3.0-rc.2` 匹配，lockfile 统一从公共 npm registry 解析。

### 验证
- 干净检出执行 `npm ci` 通过。
- `npm run check` 在 Node 22.22.1 上通过：**872 个测试，870 通过，0 失败，2 跳过**（跳过项需要可选 AgentLoop testkit）。
- `npm run check:runtimes -- 0.3.0-rc.2` 通过：插件调用的八项契约均存在。
- `npm run check:smoke` 在隔离的 DSH 0.3.0-rc.2 `dsh web` 上通过：6/6 项检查，包括客户端激活、slot 注册以及侧栏入口打开库存面板。

## [2.0.2] — 2026-12-13

### 修复
- **Windows 上的 hook 不再闪出终端窗口，超时的 hook 现在会连同子进程一起结束（[#17](https://github.com/biedongbin/dsh-claude-compat/pull/17)，感谢 @YuMo-233）。** `src/hook-handlers.js` 原先用 `detached: true` 启动每个命令 hook；在 Windows 上这对应 `DETACHED_PROCESS`，子进程会获得自己的控制台窗口，而 `windowsHide` 压不住它——`CREATE_NO_WINDOW` 与 `DETACHED_PROCESS` 同时使用时会被忽略。现在 hook 以 `detached: process.platform !== 'win32'` 加 `windowsHide: true` 启动，控制台子系统的 hook 不再创建窗口。POSIX 路径——新进程组、超时按组终止——保持不变。
- **超时的 Windows hook 不再留下后代进程。** 原先超时路径发送 `process.kill(-pid, 'SIGKILL')`，这是 POSIX 专有语义：Windows 上会抛错，兜底只杀直接子进程，包装脚本或 agent 二进制会带着分到的控制台活下来。Windows 现在改用 `taskkill /pid <pid> /T /F`，与 `src/plugin-manager.js` 已有的进程树终止方式一致。
- **超时回归测试现在能在 Windows 上运行。** `test/hook-handlers.test.js` 原先用 `sleep 30 &`，Windows 根本跑不了，所以这个平台缺口一直没暴露。测试保留 POSIX 的 shell 形态，在 Windows 上用 Node 搭出同样的父子进程树。

### 验证
- `npm run check` 在 Node 22.22.1 / DSH 0.2.2-rc.5 上通过：**871 个测试，869 通过，0 失败，2 跳过**。
- Windows（Node 24.21.0）：超时用例通过；其余 7 个失败是既有的、依赖 POSIX 工具的用例，shell form 的 hook 仍需要 `/bin/sh`。本仓库没有 Windows CI，该路径仍为手工验证。

## [2.0.1] — 2026-12-10

### 修复
- **DSH 升级一个 rc 不再让本包看起来「用不了」。** `@deepseek-ai/dsh-session`、`dsh-sandbox`、`dsh-client-connection` 三个 `peerDependencies` 原先钉死为两项列表 `0.2.1-rc.2 || 0.2.2-rc.1`，宿主升到 `0.2.2-rc.5` 就落在所有候选之外。宿主机兼容性预检会把「精确钉版」当作作者声明的上界，因此判定为**确证不兼容**——从发现页隐藏并阻止更新——尽管 `engines.dsh` 与代码本身都没问题。三个 peer 现在与 engine 使用同一段前向兼容范围，本次为 `>=0.2.2-rc.4 <0.3.0-0`（见下方支持窗口说明）。
- **engine 上界不再放进 0.3 的预发布版。** `>=0.2.1-rc.2 <0.3.0` 在含预发布语义下会接受 `0.3.0-rc.1`；真正属于 0.2.x 系列的上界是 `<0.3.0-0`。`engines.dsh` 现与 peer 使用同一范围。
- **激活失败现在会自己说话（issue #15）。** 浏览器条目失败时，DSH 启动遮罩只渲染条目名，审计算出的原因永远到不了用户眼前。客户端半边现在接住自己的 `apply()` 异常，把 message 与 stack 写进一个零依赖横幅、`window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__` 与控制台，**然后照旧让 fiber 失败**。宿主半边打印带堆栈的 `dsh-claude-compat: activation failed:`，`status` 额外返回 `activation` 与逐个解析 peer 的 `deps`——正是 issue #15 无法区分的两种状态。
- **`dsh-claude-compat-doctor` 在重启前就点出缺失的 peer。** `autoInstallPeers: false` 迁移来的 profile 会在 import 阶段失败，那里跑不到任何插件代码；新诊断脚本从插件树与 DSH 自身树逐个解析 peer，校验 `exports["./client"]` 存在且按包名注册，并直接给出修复命令。
- **缺 peer 不再阻断条目加载（issue #15）。** 八个 `@deepseek-ai/*` peer 全部改为 `await import()`，从没装过它们的 profile 也能走到 `apply()`。缺 `schemastery` 降级为不校验配置（Cordis 把缺失的 `Config` 视为「无 schema」）；缺 `dsh-llm` 降级到本地消息构造器，产出同样的冻结用户消息；`src/mcp.js` 一直在 import 却从未声明过的 `dsh-mcp-client` 现在是声明的可选 peer，并出现在 `status` 与诊断脚本里。`test/version-compat.test.js` 会拒绝任何新出现的静态 peer import。
- **Claude 桥接侧栏入口恢复（issue #15 的真浏览器根因）。** `sidebar.panellist` 不是可随意注册的顶层 slot：它由 `dsh-client-ui-sidebar` 在**自己的 apply 里**声明，槽服务对未声明的名字直接抛 `slot "…" is not declared (a parent entry's children table must declare it)`。本条目带 `immediately`，会先激活、先抛错，于是每次启动都丢掉进入库存页的唯一入口。现在它与其余条件面板一样，等声明完成再注册。这个问题是靠真正启动 `0.2.2-rc.5` 的 `dsh web` 并用 CDP 驱动才发现的——当时所有单元测试都是绿的，而面板根本打不开。
- **`npm run check:smoke` 用真浏览器验证。** `scripts/smoke-real-client.mjs` 通过 CDP 打开已启动的界面，断言六件 stub 看不见的事：入口激活、无失败横幅、每个已声明的 slot 都注册成功、界面能渲染、侧栏入口可点击、库存面板能挂载。它是上面那类故障的回归闸门。
- **一个不支持的 slot 不再连带整个面板集（issue #15）。** 每个 slot 独立注册，`slots.inject` 先做特征检测，locale 服务缺失时降级为显示字典键。只有当宿主的 slot 服务一个都注册不了时才让条目失败——那一种仍然会拉起横幅，因为「显示已启用却毫无 UI」比 visibly broken 更糟。

### 变更
- **所有 peer 都声明为 optional，因为代码已证明没有它们也能运行。** 宿主兼容性只由 `engines.dsh` 决定——`dsh-app-boot` 仅在 `engines.dsh` 缺失时才读 `peerDependencies`——所以 optional 标记不再会掩盖版本不匹配；它的作用是阻止安装器把宿主包的**第二份副本**（例如 `dsh-llm`）塞进 profile，而那正是 `link:` 绕过方案造成的双实例问题。
- **支持窗口收窄到单个发布版：`0.2.2-rc.5`。** `engines.dsh` 与三个带范围的 peer 下界改为 `0.2.2-rc.5`、上界仍是 `<0.3.0-0`，即只支持当前发布版，更早的 `0.2.x` 不在范围内。0.2.2 之前的兼容分支一并删除：工具执行器不再保留单次调用契约（必须有 `setExecutor`，缺了会明确报出而不是靠猜绕过），规则段不再读 0.1.2 之前的公开事件数组。`devDependencies` 同步升到 `0.2.2-rc.5`，`npm run check` 因此跑在受支持的运行时上，而不是包已不再声明的版本。`npm run check:runtimes` 会拉取该版本，逐项确认本插件调用的符号仍然存在；`dsh-claude-compat-doctor` 会报告当前宿机是否落在窗口内——低于下界正是预检会判成「确证不兼容」的情形。
- **「只验证两个精确 DSH 版本」现在只约束测试，不再约束清单声明。** 只声明两个已验证版本，会让桥接每次随 rc 升级而失效——这正是本插件 engine 范围早已修过的同一类故障。对外声明改为 `0.2.x` 整条系列；验证记录中列出的两个版本仍然是实际跑过的版本。

### 验证
- `npm run check` 在受支持的运行时上通过：**871 个测试，869 通过，0 失败，2 跳过**（跳过项需要可选 AgentLoop testkit），`devDependencies` 解析到 `0.2.2-rc.5`。`test/client-activation.test.js` 端到端锁住两种形态——面板集降级，以及在完全没有 `@deepseek-ai` peer 的子进程里仍能激活；`test/version-compat.test.js` 守住 peer 的动态加载、下界加开区间上界，并在 0.2.2 之前的分支重新出现时失败。
- `npm run check:runtimes` 通过：`0.2.2-rc.5` 提供本插件调用的全部七项契约（`setExecutor`、`registerProvider`、`createUserMessage`、`BlockAssembler`、`approveEscalation`、`clientRequestSchema`、MCP 客户端默认导出）。从 rc.1 到 rc.5 **不需要任何源码改动**。
- `npm run check:smoke` 在 `0.2.2-rc.5` 的真实 `dsh web` 上通过：6/6，侧栏入口能打开库存面板（插件 19、技能 146、Agents 37）。抓出该 slot 缺陷的那次运行输出的是 `slot "sidebar.panellist" is not declared` 与 `dcc = 0`，也就是本次修掉的故障。
- 贡献者需用 `npm install --legacy-peer-deps` 安装：DSH `0.2.2-rc.5` 自身的 peer 构成 npm 解不开的环，因此仓库显式钉住 `dsh-agent`、`dsh-error`、`dsh-system-prompt`、`dsh-user-approval` 与两个 cordis 插件。缺了它们会有 11 个测试因 import 失败而红——与 issue #15 同一类故障。

## [2.0.0] — 2026-11-17

### 升级须知与 1.3.0 说明更正
- **清单表示发现结果，不表示运行时已挂载。** MCP 条目展示选中的声明；检查不会执行 `headersHelper`，也不能证明启动策略放行或挂载成功。插件 Hooks 与规则仅展示声明，本桥接不会注入；Claude 侧已禁用的插件仍可查看。
- **DSH 开关仅控制技能、命令和 Agents。** 单项开关及插件分组开关从桥接技能目录中过滤这三类条目，状态按项目保存在 `.dsh/claude-compat-state.json`。规则、Hooks 与 MCP 条目仅供查看；插件开关不会卸载集成，也不改变 Claude Code 侧启用状态。本说明取代 1.3.0 中「每项都有可用开关」的表述。
- **翻译仅供查看，可能消耗模型 token。** 目标为当前 DSH 界面语言，原文件不变；围栏代码块原样保留，不发送给翻译提供方。磁盘缓存以原文内容与目标语言为键，避免重复调用；**重新翻译**会请求新译文。未挂载翻译服务时，使用配置的默认模型逐段翻译；大文件可能调用多次并产生费用。1.3.0 的「一次性调用」应理解为每段一次，而非整份文件仅一次。
- 安装更新包后重启 DSH，加载清单与运行时依赖；之后技能可在当前会话刷新，MCP 与 Hook 配置仍在启动时生效。

### 修复
- 插件能力计数与下钻条目同源，保留 manifest 路径的发现类型、显示安装记录更新时间，检查声明时不执行 MCP helper。
- 同名胜者仅从启用候选中选择，分别显示父插件与 Claude 侧禁用状态；区分全局可见计数和当前筛选下的重复计数，下钻可跨页定位。
- 同项目状态变更串行化并原子写入；拒绝损坏的回收站清单，元数据写失败时回滚，恢复不覆盖已有文件。
- 翻译任务按项目、条目与语言去重，重开查看器恢复进度，结果绑定原文哈希；保留段落分隔，空输出、截断、超时及取消均不作为成功译文保存。
- 迟到文件响应不覆盖新选择，切目录清理旧状态，失败保持可见，批量更新遍历全部页并遵守宿主队列容量。
- 清单返回值符合严格工具传输的 lossless JSON 要求；重载脚本只报告已发送信号，不把脚本完成等同于运行时生效。

### 验证
- 最终源码审计记录 `npm run check`：**863 项测试，861 通过、0 失败、2 跳过**；跳过项依赖匹配的可选 AgentLoop testkit。详见[审计证据与边界](docs/AUDIT-2026-11-17.md)。
- 该审计未验证浏览器视觉验收或真实付费翻译；本地行为由 mock provider 与 React 交互测试覆盖。下方 1.3.0 测试数量及热重载表述保留为历史，不作为完整 2.0.0 包的验证证据。

## [1.3.0] — 2026-11-17

### 新增
- **总览页（三栏管理台）。** 侧边栏新增入口与独立页面，列出 Claude 桥接进 DSH 的全部技能、命令、Agents、规则、Hooks、MCP 与插件。每项都有「在 DSH 内启用」开关，**默认开启**，按项目持久化在 `.dsh/claude-compat-state.json`；关闭只影响 DSH 注入，不影响 Claude Code 侧。
- **插件提供了什么。** 插件行按类型给出计数（技能 / 命令 / Agents / MCP / Hooks / 规则）与 MCP 服务器名，点击任一计数只显示该插件的条目。插件声明但未挂载的 MCP 会被列出并标注，不再静默缺失。
- **页面内文件查看。** 任意文件型条目可在覆盖整个工作区的面板中查看内容，含大小、修改时间与重新读取；复制路径在主路径失败时回退到 `execCommand`，并明确显示成功或失败。
- **一键翻译（仅用于查看）。** Markdown 正文通过 `ctx.translator` 翻译为当前 DSH 语言；该服务未挂载时回退到一次性模型调用。代码块永不翻译、也不发送给翻译提供方。结果按「内容哈希 + 目标语言」缓存到磁盘，并提供**重新翻译**强制刷新。原文件永不修改，原文与译文左右分屏对照。
- **返回键**：记录最多 10 步视图历史，覆盖分类切换、筛选、钻取、翻页与条目选择。
- **`scripts/dsh-reload.sh`**：部署并热重载插件，不重启 App、不中断会话。

### 修复
- **`readTextSafeSync` 从未生效。** 该函数调用了未导入的 `readFileSync`，每次调用都抛错，空 `catch` 返回 `undefined`，调用方永远认为「文件不存在」——插件的 MCP 与 Hooks 检测一直静默返回零。现在区分「路径不存在」与「编程错误」，后者直接抛出。
- **URL 模式与服务器 URL 归一化不一致。** Node 的 `URL` 在「被弹出的段以点开头」时不解析 `..`（如 `/a/.x/..`），导致同一路径的两种写法判定相反。现按 RFC 3986 自行实现点段消除，并对两侧对称应用。这也让 Node 22 升级后一直失败的属性测试转绿。
- **多处计数互相矛盾。** 左栏计数、列表总数与重复项徽标现在来自同一过滤集合；重复项默认隐藏，徽标只统计单一类型。
- **布局与样式。** 三栏网格严格保持 5 个直接子项；长文本换行而非横向滚动；选中态使用淡色而非实心品牌色填充；加宽右栏不再挤压列表。

### 验证
- `npm run check`：815 通过，0 失败。
- 新增测试：总览聚合与回收站往返、翻译分块与缓存复用、文件读取回归、UI 结构断言（网格子项顺序、无空标签按钮、中英词典键集一致）。
- 以上变更均通过热重载验证，App 进程未重启。

## [1.2.1] — 2026-11-08

### 修复
- **Cordis 服务读取**（[#14](https://github.com/biedongbin/dsh-claude-compat/issues/14)、[#13](https://github.com/biedongbin/dsh-claude-compat/pull/13)）。通过 `ctx.get()` 读取可选的工作目录、会话持久化、工具、模型及子代理服务。构造 Hook 输入不再因 `cannot get property "workingDirectory" without inject` 中断；工作目录服务缺失时仍回退到会话目录。
- **两个受支持 DSH 版本的工具执行。** 执行前选择接口：`0.2.2-rc.1` 使用 wire-call 批次，`0.2.1-rc.2` 使用单次调用并接收解码后的 JSON 参数。保留调用 ID、Agent scope 和取消信号，异常或错误结果均不会触发工具重试。
- **预发布版本声明。** Engine 与 peer 范围明确包含 `0.2.1-rc.2`、`0.2.2-rc.1`，修正原范围意外排除较新候选版本的问题。

### 兼容维护策略
- 每次仅维护两个明确验证的 DSH 版本。本次支持 `0.2.1-rc.2` 和 `0.2.2-rc.1`；后续升级滚动更新支持列表，不无限保留旧版兼容。
- 更新后重启 DSH，使修正后的 Hook 监听器生效。

### 验证
- 扩充 JSON 参数解码、结果 ID 匹配、scope 与信号保留、非法参数、未知执行器以及失败和取消不重试的回归测试。
- Node 24.22.2 全量检查：787 通过、0 失败、2 项可选 testkit 跳过。Node 22 仍保留此前已知的 URL 归一化属性测试差异。
- 两个独立安装且依赖版本一致的 DSH 工具运行时共通过 18 项集成验证，覆盖真实 Cordis Hook 的允许／拒绝／失败路径及取消。这些验证覆盖工具与 Hook 集成，不等同于完整 GUI 或真实模型／网络部署验证。

## [1.2.0] — 2026-11-06

### 升级须知
- **要求 DSH `>=0.2.2-rc.1 <0.3.0`。** 更新后重启 DSH；包管理器报告包路径变化时，需要完整退出再打开。
- **一键恢复改为发送文件引用。** DSH 只收到源 Claude JSONL 路径和简短指令，按需读取后概述背景、当前任务状态和下一步计划，不再把历史正文粘贴进提示。
- **插件写操作依赖 Claude CLI，范围为用户级。** CLI 失败会明确返回失败，不再通过直接修改注册表或 Git 目录兜底。种子与内联来源会显示实际支持的只读能力。

### 新增
- **原生 Claude Code 管理界面。** Claude Code 标签页与交互命令卡片覆盖已安装插件、发现插件、市场、历史会话和桥接状态，提供中英文文案及主题适配控件。
- **逐项异步操作。** 可连续提交多个条目更新，分别查看排队、执行和结果并独立取消；共用配置与缓存的写操作保留规范路径锁，活动任务和结果历史均有上限。
- **可选分页与新增入口。** 默认每页 10 条，可选 10/20/50/100；更新其他条目时仍可添加插件市场或安装新插件。
- **行内会话预览与两种恢复目标。** 管理页在源项目工作区新建普通 DSH 会话；从某个 DSH 对话内的 `/cc-resume` 卡片点击时，直接向当前会话发送阅读请求，保留已有消息、目录和模型。最近若干轮选项用于提示 DSH 的阅读重点。
- **结构化 `claude_compat` 工具。** 原生界面、命令与模型工具共用操作结果和错误，支持历史定位、文件引用交接、插件管理和目录刷新。

### 修复
- **空白会话首条命令不可见。** 即使 DSH 尚未显示普通聊天视图，输入框上方也会显示管理命令结果；五个命令的加载、成功与错误均可见，正常聊天激活后移除备用区域，避免重复显示。
- **桌面版传输路由。** 精确的认证 Fetch 路由与原生 Gateway 共存，保留所有者、Origin 和生命周期检查。
- **大历史与源目录变化。** 恢复准备仅安全定位源文件并有界采样元数据，不再扫描或组装全文。Claude 会话中途切换 cwd 不再阻止预览或文件引用交接。
- **恢复目标与提交回执。** 分开处理 Claude 来源身份和 DSH 目标会话；稳定请求 ID 避免重复创建或提交，部分失败保留已知目标，已确认接收不误报为取消，较早完成的任务不会抢走后续导航。
- **导出进程与参数。** 桌面版解析真正的 Node 解释器，使用会话实际 cwd，一致处理相对目标；末尾 `--overwrite` 正常生效，非法参数与写入失败返回错误。
- **刷新与 Hook 接口。** 两个 reload 命令及 inline 技能等待实际失效刷新并报告失败；MCP Hook 使用当前原生批量工具接口；旧式归档重试保留已有 DSH 接续内容。

### 验证
- 新增原生空会话门控、纯命令生命周期更新、逐项队列、有界文件引用、当前／新建会话目标、认证 HTTP 传输、真实临时项目导出和刷新失败回归。

## [1.1.0] — 2026-11-05

### 升级须知
- **HTTP MCP 条目必须写 `"type": "http"`**（或 `"streamable-http"`）。只有 URL 而没有类型，以及不支持的 `sse`/`ws` 传输，均会告警并跳过；升级前请调整远程服务器配置。
- **项目 MCP 凭据与 helper 需要显式信任。** `mcpTrustProjectConfig` 默认为 `false`：不运行项目 `headersHelper`，凭据类 `${VAR}` 保持字面文本。仅对可信项目开启；开启后项目 helper 的继承环境仍会清理凭据。
- **更新后重启 DSH。** MCP 与项目 hooks 在启动时从启动工作区加载；本版本不包含按会话发现 MCP 或 native-realm 集成。
- **旧导入在 DSH 中找不到时，请重新导入原 Claude 会话。** 新导入使用修正后的 DSH 目录 key；不会自动移动或删除旧目录中的日志。

### 新增
- **Claude Code 位置配置**（[#6](https://github.com/biedongbin/dsh-claude-compat/pull/6)）：支持 `CLAUDE_CONFIG_DIR`、插件缓存／种子／内联目录与 `CLAUDE_CODE_PROJECT_DIR_NAME`，显式配置优先；支持种子搬移和内联插件整体覆盖。
- **Hook 处理器字段与生命周期覆盖**（[#7](https://github.com/biedongbin/dsh-claude-compat/pull/7)、[#8](https://github.com/biedongbin/dsh-claude-compat/pull/8)）：桥接 33 个事件中的 26 个，支持 `command`、`http`、`mcp_tool`、`prompt`、`agent` 五类处理器、条件执行、单 hook 超时、异步运行、失败拦截与 `asyncRewake`。各事件限制及不支持项见 README。
- **更多 MCP 来源与策略**（[#9](https://github.com/biedongbin/dsh-claude-compat/pull/9)）：读取 managed、本地、项目、用户及显式启用的插件定义；处理来源优先级、禁用名单、允许／拒绝策略、环境变量、调用超时和挂载时的 `headersHelper`。managed 策略无效时关闭服务器。

### 修复
- **标点、空格、非 ASCII 与长路径下的 Claude 会话发现**（[#11](https://github.com/biedongbin/dsh-claude-compat/issues/11)）。复用现有 Claude 目录编码及完整路径哈希，显式 list/import 命令保留自定义 Claude 配置根目录。
- **DSH 会话导入目录**（[#12](https://github.com/biedongbin/dsh-claude-compat/issues/12)）。导入与已导入状态检测共用 DSH 原生 key：折叠分隔符、按 UTF-16 码元作 `~XXXX` 转义、处理根目录并将 slug 限制为 251 字符。真实 CLI 回归同时检查源会话发现与生成的压缩日志位置。
- **Hook 运行时接口。** 使用原生工具名、单次 MCP 执行协议及调用 Agent 的 scope；在 `agent/request` 观察模型切换；未配置 CwdChanged hook 时也更新文件监视目录；保留 PermissionRequest 的失败拦截结果。
- **Hook 输出与生命周期。** 正确解码跨块 UTF-8、限制输出与验证子代理清理时间、保留验证子代理后代的守卫，并报告被忽略或无效的输出。SessionStart 改用 `agent/created`，负载传递会话 id，注入上下文不再触发用户提示 hook。
- **MCP 来源隔离与诊断。** 逐条跳过畸形条目，在策略豁免前校验 managed 定义，限制插件文件引用，避免插件根目录二次展开，并清理项目 helper 凭据。插件管理器的畸形 JSON 与过大超时也有明确处理。

### 验证与剩余限制
- 发布验证使用 DSH 0.2.1-rc.5 与 Desktop 自带 Node 24.21.0。Node 22 的 URL 归一化属性测试存在已知差异，不能视为该运行时已完整验证。
- 自定义 `userClaudeDir` 时，请使用显式 `/cc-resume list` 与 `/cc-resume import <id>`。默认交互选择器后续的 skill 交接尚未携带该目录。
- 完整 AgentLoop 契约测试需要匹配的可选 testkit；1.1.0 的隔离验证为 628 通过、0 失败、2 项能力跳过。

## [1.0.1] — 2026-11-04

### 修复
- **项目不是 git 仓库时，项目级 `.claude/skills` 与 `.claude/rules` 被静默跳过**（[#10](https://github.com/biedongbin/dsh-claude-compat/issues/10)）。`findProjectRoot`/`findProjectRootSync` 逐级走到文件系统根，未找到 `.git` 便返回 `undefined`；两处调用点（skills 的 `list()`、rules 的 `buildRulesText()`）都以 `undefined` 为条件直接跳过，且无任何日志。现改为：祖先链上没有任何 `projectRootMarkers` 标记时，回退到会话 cwd 作为项目根——与 DSH `dsh-skill-filesystem` 的根规则一致（"nearest ancestor containing `.git`; without one, the current cwd is used"），也与 Claude Code 在任何目录都读取 `.claude/` 的行为对齐。同一回退同时覆盖项目 hooks（`loadHookSettings`）与项目 `.mcp.json`。由 `test/v100.test.js` 覆盖。

## [1.0.0] — 2026-10-30

### 新增
- **发布至 DSH 插件市场。** 仓库现托管市场索引 `site/index.json`，由 `.github/workflows/market.yml` 部署到 GitHub Pages。在 DSH 插件市场的「发现」标签页添加索引源 `https://biedongbin.github.io/dsh-claude-compat/index.json`，即可浏览并安装全部版本。`scripts/update-market-index.mjs` 从 npm registry 再生索引（规则与官方生成器一致：未弃用且声明 `dsh.bundle` 的版本）；已列出的版本跨重跑保留，`npm publish` 后重跑并提交即可收录新版。

## [0.9.2] — 2026-10-28

### 新增
- **管理面升级为 DSH 原生 slash 命令**（`/cc-resume`、`/cc-plugin`、`/cc-export`、`/reload-cc-plugins`、`/reload-skills`）。DSH 的 `@deepseek-ai/dsh-commands` 服务（随官方 Web 宿主内置）允许插件注册**宿主直接执行**的人类命令：用户提交 slash 行后 handler 在 DSH 进程内运行，结果文本由 UI 直接渲染——命令的发现、执行与输出**不消耗任何模型 token**、绝不进入模型历史（每次运行以 log-only 的 `command/run`+`command/done` 事件对记入会话日志）。handler 直接 spawn 本包 CLI（`scripts/cc-resume.mjs`、`scripts/cc-export.mjs`），并以 `--cwd` 钉死**会话**工作目录（宿主进程 cwd 不是工作区）；`/cc-plugin` 复用 `runPluginCommand`；reload 命令直接调 skill registry 的 `control.invalidate()`。注册走运行时守卫 `ctx.inject(['commands'], …)`——与官方内置 `dsh-plan-mode` 完全同款——无该服务的宿主（UI-less spine、ACP 自动化、旧版本）静默回落到 skill 路径。回归由 `test/v092.test.js` 覆盖。

### 变更
- **五个管理技能退出用户 slash 菜单**（`userInvocable: false`，保持 `modelInvocable: true`）：人类入口收敛为原生命令，菜单里每个功能只剩一条（不再命令 + 模型中介技能并列）；模型仍保留可加载的说明书作为回落面。

## [0.9.1] — 2026-10-28

### 修复
- **管理技能目录可见但永远加载失败（`skill "cc-plugin" is unknown or no longer available`）** —— 波及全部五个 inline 技能（`/cc-plugin`、`/reload-cc-plugins`、`/reload-skills`、`/cc-resume`、`/cc-export`）。DSH registry 加载定义的唯一通道是 `provider.get(candidate)`，candidate 自带的 `get()` 闭包永远不会被调用；这五个技能的 body 恰恰埋在这种闭包里，locator 又存着 `import.meta.url`（`file://` URL），`provider.get()` 照着它读盘 —— `readTextSafe(file://…)` 返回 `undefined`，registry 于是报技能不存在。闭包还带着两处连带缺陷：返回 `{ body }` 而 `validateDefinition` 要求 `{ content }`；`/reload-cc-plugins` 的缓存刷新（`control.invalidate()`）也埋在闭包里，reload 从未真正刷新过。现在 body 与 invalidate 标志随 locator 传递（`{ kind: 'inline', body, invalidate }`），`provider.get()` 对 inline 候选直接返回定义、在加载时触发 `invalidate()` —— 加载 reload 技能即完成刷新。同时了结 0.7.0 的「已知问题」：根因是本插件的死闭包，并非 DSH 运行时分层。回归由 `test/v060.test.js` 与 `test/self-check.test.js`（真 `SkillRegistry` 加载断言）覆盖。
- **`/cc-plugin` HELP 文案通篇写 `/plugin`**，与实际技能名 `/cc-plugin` 不一致；已统一，且 Execution 段明确指示模型经 bash 运行 `claude plugin <args>`（`runPluginCommand` 没有 DSH tool 挂载，skill body 是唯一执行通路）。

### 工具
- **npm 包只发布运行时脚本**。`files` 此前整目录收录 `scripts/`，把开发工具（`deploy-local.sh` —— checkout→profile 部署，错误提示硬编码 macOS app 路径，别处无意义；`gen-downloads-chart.mjs`）一并带了出去。现改为逐个列举安装后真正需要的四个：`cc-resume.mjs`、`cc-export.mjs`、`zstd-compat.mjs`、`dsh-restart.sh`（`bin` 用）。两个开发脚本仍留在仓库，仅瘦身发布包。

## [0.9.0] — 2026-10-28

### 新增
- **`skillAliases`：让中文（及任何非 ASCII）技能名可用**。DSH 的技能名文法固定为 kebab-case（`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`，定义在 `@deepseek-ai/dsh-skill`，registry 在 `get()` 取用前先校验），中文名在插件层放行也没用 —— 下一层必然 `return void 0`，所以此前只能整条丢弃。现在可以显式映射成合法 slug：`skillAliases: { "三脑": "san-nao" }`，原名保留在描述最前（`三脑 — …`，可用 `aliasDescriptionPrefix: false` 关掉）。映射同时作用于 skills / commands / agents / 插件技能。合法名永远压过映射，别名沿用原 provider 的 rank，与 DSH 原生或 `~/.agents` 同名时按原有优先级去重。回归由 `test/v090.test.js` 覆盖。

### 修复
- **非 kebab 名技能被静默丢弃**：`skills`、`commands`、`agents`、插件命令四处都是裸 `continue`，用户只能靠翻源码才知道哪个技能没进来。现在每个文件每进程告警一次，并直接给出可粘贴的 `skillAliases` 示例。

### 工具
- **`scripts/deploy-local.sh`**：把本仓库 `src/` 同步进已安装的 DSH profile（`~/.dsh/profiles/<profile>/node_modules/dsh-claude-compat`），并留一份带时间戳的备份。DSH 在进程启动时 import 的是安装副本，直接改 checkout 不生效。（`bash scripts/deploy-local.sh --help`。）由 PR #3 贡献。

_贡献者 @liujunctz123-jpg（PR #3）。_

## [0.8.4] — 2026-10-18

### 修复
- **dsh 0.2.0 下新会话无法加载（`format v4 message requires a producer-owned source kind`）**：会话格式 v4 准入（`session-format-v3-to-v4/src/message-sources.ts`）拒绝退役的 V3 包装 `source.kind: 'plugin'` —— 第三方生产者须声明自有 kind。三处注入点（`index.js` 的 rules、`hooks.js` 的两处 hook-context）仍在发旧包装，故凡含 `.claude/rules/*.md` 的项目，新会话在加载阶段即被拒。现改发 `source.kind: 'plugin:dsh-claude-compat'` 并删去 `plugin` 字段 —— 此值正是 dsh 自身 `producerKind()` 为我们推导的结果（不在 `RENAMED_PRODUCERS`/`RELEASED_SAME_NAME_PRODUCERS` 中 → `plugin:${plugin}`），故 0.8.3 写下的、经 dsh 迁移的旧日志与今日新写的消息收敛于同一值。判重逻辑改为比对共享常量 `CLAUDE_COMPAT_SOURCE_KIND`。回归由 `test/v080.test.js` 覆盖，并对真实准入谓词验证于 `test-evidence/verify-084-v4-admission.mjs`。对应 Issue #2。

## [0.8.3] — 2026-09-30

### 修复
- **rules 判重扫描用错了事件查询 API**：pre-step 钩子取一次 `snapshotEvents()` 快照后按 surface 的 seq 索引（`events[seq]`）。快照数组下标与会话 seq 并不保证对齐（dsh 有 `firstLiveSeq`/偏移语义），防重复注入检查可能静默落空。现改用 `session.eventAt(seq)` — dsh 核心自身做 surface 扫描所用的精确查询 API — 并保留 `session.events?.[seq]` 回退以兼容 0.1.2 之前宿主。基于 @SvenKunkka 的 PR #1。

## [0.8.2] — 2026-09-30

### 修复
- **dsh 升级后会话档案无法加载（`cannot safely transform unclassified message source`）**：插件注入的消息携带自定义 `source.kind: 'claude-compat'`，不在 dsh 迁移器白名单（`SOURCE_KINDS`）内，凡含此类消息的会话日志在 v0→v3 迁移时 fail-closed 拒载。注入来源（`index.js` 的 rules、`hooks.js` 的 hook-context）改为白名单内的 `kind: 'plugin'` + `plugin: 'dsh-claude-compat'` — 与 dsh 核心插件（`@deepseek-ai/dsh-system-prompt`、`user-approval`）已写入的形态一致。防重复注入的回读检测同步改为匹配新标识。

## [0.8.1] — 2026-09-08

### 修复
- **resume 崩溃（`Cannot read properties of undefined (reading '7')`）**：rules 的 `agent/pre-step` 钩子索引 `agent.session.events[seq]`，但 dsh 0.1.2-rc.1 的 `Session` 没有 `events` 属性 — 公开 API 是 `snapshotEvents()`。resume 时 surface 非空，`.some()` 回调首次执行即抛，本轮以 `code UNKNOWN` 失败。钩子改为循环外取一次 `snapshotEvents()` 快照再索引。新会话不受影响（空 surface 短路）。

## [0.8.0] — 2026-08-19

### 新增
- **会话生命周期 hooks**：`SessionStart` → `agent/session-start`，`SessionEnd` → `agent/disposed`。fire-and-forget（尽力而为，非零退出仅告警，不阻塞循环）。载荷含 `session_id` + `cwd`。
- **`/cc-export`**：把 DSH 原生 skill（`.dsh/skills`）导出为 Claude Code `.claude/skills/<name>/SKILL.md`，frontmatter 保留；多行值输出为 YAML literal block。`list` / `export [--overwrite] [--target]`。

### 修复
- **session hook agent 提取**：DSH agent 事件 dispatch `(carrier, name, payload)`，agent 在**第一个参数**（`carrier.agent`）而非 payload — 已在隔离沙箱实测。监听器改为 `carrier?.agent ?? payload?.agent`（防御 agent-loop 的 fused-payload 路径）。此前 `session_id` 恒为 `'unknown'`。

## [0.7.0] — 2026-08-18

### 新增
- **`/cc-resume` — Claude Code 会话恢复**：列出 `~/.claude/projects/<munged-cwd>/*.jsonl` 中的会话（id、日期、消息数、首条用户消息预览、已导入标记），可将任意会话导入 DSH，生成原生事件日志（`~/.dsh/sessions/<munged>/session-cc-<id>/session.jsonl.zstd`）。导入会话完整保留 user/assistant/工具调用历史，以 `cc: <预览>` 标题出现在 DSH 会话列表，可像原生会话一样打开续聊。
- 翻译规则：仅主线程（跳过 Claude sidechain 子代理消息）；丢弃 thinking 块（DSH reasoning 基于流式 chunk）；tool_use/tool_result 配对为 DSH `tool/call`/`tool/result` 事件；`--limit-turns N` 只导超大会话的最近 N 轮；重复导入幂等。
- **zstd frame 布局修复**：会话 header 行独立压缩为第一个 zstd 帧（DSH 的 `assertZstdHeaderFrame` 要求），事件体随后为第二帧 — 此前整包单帧压缩导致 DSH 解析导入日志失败。
- `scripts/cc-resume.mjs` 亦可独立作为 CLI 使用（`list` / `import <sessionId>`）；需要 PATH 上有 `zstd` 二进制。

### 已知问题
- `skill` 工具在 agent scoped 运行层可能无法解析插件提供的 skill（报 `unknown or no longer available`），即使 catalog 列表里存在 — 属 DSH 运行时分层行为。`/cc-resume` 可优雅降级：直接运行 `scripts/cc-resume.mjs`（skill 本体只是 CLI 的包装说明）。**0.9.1 已解决 —— 根因是本插件永不被调用的 inline 闭包，并非 DSH。**

## [0.6.2] — 2026-08-18

### 变更
- **内置命令重命名**：`/plugin` → `/cc-plugin`，`/reload-plugins` → `/reload-cc-plugins`。通用名 `plugin` 易与 DSH 原生或第三方 skill 冲突；`cc-` 前缀明确标识 Claude Code 桥接命令。`/reload-skills` 保留为别名。

### 新增
- **`scripts/dsh-restart.sh`** — 可移植、安全的 DSH Web 重启脚本，含幂等 terminal-bash 提示词补丁：
  - 零硬编码用户路径：经 PATH、nvm 或 npx 缓存（`~/.npm/_npx/*/node_modules/.bin/dsh`）自动发现 `dsh`。
  - 补丁机器上**所有**已安装的 `dsh-terminal-bash` 副本。
  - 跨平台 `sed`（GNU/BSD）、SIGKILL 兜底、启动崩溃检测、`--no-patch` 模式、`DSH_RESTART_PORT` 覆盖。
  - 随 npm tarball（`files`）发布，bin 别名 `dsh-claude-compat-restart`。
- README：内置命令章节、`enablePluginManager`/`pluginManagerRank` 配置项、故障排查章节（中英双语）。

## [0.6.1] — 2026-08-18

### 新增
- **`/reload-cc-plugins`（原 `/reload-plugins`）与 `/reload-skills`** — catalog 热重载。加载 reload skill 定义即触发重载：`get()` 调用 provider control 的 `invalidate()`，递增 registry revision、清空 collect 缓存、广播 `skills/change`，Web GUI 技能选择器**在当前会话**内刷新 — 无需重启、无需新会话。插件自带的 MCP server 仍需进程重启。

## [0.6.0] — 2026-08-18

### 新增
- **`/cc-plugin`（原 `/plugin`）— 完整的 Claude Code 插件与 marketplace 管理**，作为用户可调用的 DSH skill：
  - 子命令对齐 `claude plugin`：`list`、`install <name>[@marketplace]`（支持一步式 `/cc-plugin name@market`）、`uninstall`、`enable`、`disable`、`update [name]`、`search <term>`、`marketplace list|add|remove|update`。
  - 执行引擎：**claude CLI 优先**（PATH 有 `claude` 时走 `claude plugin ...`），不可用时**自实现兜底**（直接操作 JSON + git）— 每个被修改的文件均生成带时间戳的备份。
  - 所有状态保存在 Claude 原生位置（`~/.claude/plugins/installed_plugins.json`、`known_marketplaces.json`、`~/.claude/settings.json` 的 `enabledPlugins`），Claude Code 与 DSH 读同一份真相；新装插件内容经现有发现桥接呈现。
  - 管理器封闭测试套件（`test/v060.test.js`）；对 `claude` 2.1.220 完成 install → disable → enable → uninstall 全生命周期实测。

## [0.5.1] — 2026-08-17

### 修复
- **插件返回非 Promise 对象导致 MCP 挂载崩溃**：真实 cordis 中 `ctx.plugin()` 返回 Fiber（PromiseLike），但测试/嵌入环境可能返回普通对象。`.catch` 调用改为 `typeof fiber.catch === 'function'` 守卫而非默认假定。同时升版本号以击穿 pnpm tarball 缓存（同名 `.tgz` 更新会保留过期完整性校验）。

## [0.5.0] — 2026-08-17

### 新增
- **插件 marketplace 支持**：读取 `~/.claude/plugins/installed_plugins.json`（v2 注册表），呈现每个已装插件的 skills、commands、agents — 以 manifest（`.claude-plugin/plugin.json`）驱动，无 manifest 插件回退目录扫描。内容落在 rank `750`（长尾层：项目 `.claude`、DSH 原生、`~/.claude` 在同名冲突时均优先）。
- **插件 MCP 挂载（可选）**：`enablePluginMcp: true` 时插件 manifest 中的 `mcpServers` 翻译为 `dsh-mcp-client` 实例；`${CLAUDE_PLUGIN_ROOT}` 替换为安装路径。

## [0.4.0] — 2026-08-16

### 新增
- **`.mcp.json` 挂载**：项目根的 MCP server 定义在 DSH 启动时翻译为 `dsh-mcp-client` 插件实例 — `command` → stdio，`url` → streamable-http。畸形条目或缺客户端包降级为警告，不崩溃。进程启动时从启动工作区读取一次；修改后需重启生效。
- **Claude Code hooks 子集**：`PreToolUse` → `tools/pre-execute`（exit 2 = 拒绝），`PostToolUse` → `tools/post-execute`（exit 2 = 阻断），`UserPromptSubmit` → `agent/pre-step`。匹配器支持精确名、`*` 通配、`|` 分隔多选；命令经 `/bin/sh -c` 执行，stdin 收 Claude 风格 JSON 载荷；支持 `hookSpecificOutput.permissionDecision` 覆盖；超时放行并告警。
- **`.claude/agents/*.md` 垫片**：DSH 无 markdown 子代理格式，每个 agent 文件转为 delegation 垫片 **skill**（模型与用户均可调用，`/agent-name` 可用）。frontmatter `name` 须为 kebab-case，否则用文件名；`description` 映射 `whenToUse`。同名 agent 与 skill 一样按 rank 去重。

## [0.3.0] — 2026-08-15

### 新增
- **用户级 `~/.claude/` 支持**：除项目外，同时拾取家目录下的 skills、commands、rules 及 `settings.json` hooks。去重优先级修正：**项目 `.claude`（rank 50）> DSH 原生（100–600）> `~/.claude`（700）**。与项目 rule 同名的用户 rule 跳过。

## [0.2.0] — 2026-08-14

### 新增
- **`dsh.bundle` 声明**一键激活：`dsh plugin --profile web add dsh-claude-compat` 自动激活插件 — 无需手编 `cordis.patch.yml`。

## [0.1.0] — 2026-08-13

### 新增
- 首个版本：将 Claude Code 的项目 `.claude/` 桥接进 DeepSeek Harness。
  - `skills/**/SKILL.md` → DSH skill provider（catalog 名称/描述，正文按需加载）。
  - `commands/*.md` → 用户可调用 skill（斜杠菜单里 `/command-name`）。
  - `rules/*.md` → 消息流注入：拼接后包 `<system-reminder>` 信封，每会话前置一次 — 与 Claude Code 同一通道（`prependUserContext`），模型遵循可靠。

[0.8.1]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.5.1...v0.6.2
[0.6.1]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/biedongbin/dsh-claude-compat/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/biedongbin/dsh-claude-compat/releases/tag/v0.1.0
