[← 项目首页](../../../README.zh-CN.md) · [English](../en/installation.md)

# 环境要求

- DSH 及其 profile（如 `web`）
- 使用 Claude Code 约定的项目：`.claude/skills/`、`.claude/commands/`、`.claude/rules/`、`.claude/agents/`、`.claude/settings.json` 与项目根 `.mcp.json`（均可选；`~/.claude/` 对应目录同样生效）
- `PATH` 上有 `pnpm` —— `dsh plugin` 是 pnpm 的薄转发层
- 可选 peer：本插件用到的每个 `@deepseek-ai/*` 包都按需惰性加载并声明为可选，因此从没装过它们的 profile 仍能激活，只是缺哪个包就关掉哪项功能。`npx dsh-claude-compat-doctor` 会列出缺什么

## 安装 / 更新

### 桌面端 / Web 界面安装

打开 **插件 → 添加插件**，输入 `dsh-claude-compat`，点击 **安装**。下图在 Web 端重新截取，展示界面安装入口。

![通过 DSH 添加插件界面填写 dsh-claude-compat](../assets/install-plugin-zh-cn.png)

截图仅填写包名，没有实际点击安装。若已安装，界面可能提示先卸载再重新安装。

### 命令行

一条命令 —— 包声明了 `dsh.bundle`，DSH 自动激活（无需手改 `cordis.patch.yml`）。安装或更新到最新版：

```bash
dsh plugin --profile web add dsh-claude-compat@latest
```

或从 GitHub：

```bash
dsh plugin --profile web add github:biedongbin/dsh-claude-compat
```

重启 DSH（`dsh web`）。完成 —— skills 出现在 `/` 菜单，rules 注入每个新会话。

**也可以让 DSH 安装：**

> 请阅读 https://github.com/biedongbin/dsh-claude-compat/blob/main/.claude/skills/install-dsh-compat/SKILL.md 并按步骤安装 dsh-claude-compat 插件。
