# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to this project are documented here. Versions follow [SemVer](https://semver.org/).

## [2.1.0] — 2026-12-17

### Fixed
- **Clicking the Claude Bridge sidebar entry now opens its panel on DSH 0.3.** `main` is declared by `ui-layout` as a child of its `root` registration and can land after this plugin activates; the panel now waits for that declaration through `slots.inject`, falling back to a plain register only on hosts whose inject cannot be used for `main` ([#18](https://github.com/biedongbin/dsh-claude-compat/pull/18)).

### Changed
- **DSH 0.3.0-rc.2 is now the supported release ([#19](https://github.com/biedongbin/dsh-claude-compat/pull/19)).** `engines.dsh` and the three ranged peers moved to `>=0.3.0-rc.2 <0.4.0-0`, and `devDependencies` follow that release.
- **The tool executor probe follows the 0.3.0 contract.** 0.3.0 dropped `setExecutor` from `dsh-tools` in favour of a root registry installed with `setRoot`; the plugin now requires that contract and still sends one batch through `execute({ calls, signal, agent })`.
- **Session import keeps its admission check on 0.3.0.** `Session.fromRestore` was removed from `dsh-session`; the import path now validates with `checkSessionLog` directly.
- **Tests and the runtime check follow the new contracts.** The hook-runtime fixture mounts `@deepseek-ai/dsh-tool-registry-native` in place of the removed `dsh-tool-executor-native`, so the real-registry tool tests run on 0.3.0; the SystemPrompt fixture provides a session-projection registry, the HTTP transport fixture registers a `connection.authentication` provider instead of the removed constructor callbacks, and `check:runtimes` probes `setRoot` and the MCP client's `apply` export.
- **Development dependencies install cleanly with npm.** `@deepseek-ai/cordis-plugin-include` and `@deepseek-ai/cordis-plugin-loader` are pinned to `1.2.0`, matching Cordis `4.2.0` and DSH `0.3.0-rc.2`, and the lockfile resolves from the public npm registry.

### Verification
- `npm ci` passes from a clean checkout.
- `npm run check` passes on Node 22.22.1: **872 tests, 870 passed, 0 failed, 2 skipped** (the skips need the optional AgentLoop testkit).
- `npm run check:runtimes -- 0.3.0-rc.2` passes: all eight contracts this plugin calls are exported.
- `npm run check:smoke` passes against an isolated `dsh web` on DSH `0.3.0-rc.2`: 6/6 checks, including client activation, slot registration, and the sidebar entry opening the inventory panel.

## [2.0.2] — 2026-12-13

### Fixed
- **Windows hooks no longer flash a terminal window, and a timed-out hook now dies with its children ([#17](https://github.com/biedongbin/dsh-claude-compat/pull/17), thanks @YuMo-233).** `src/hook-handlers.js` spawned every command hook with `detached: true`; on Windows that is `DETACHED_PROCESS`, which gives the child its own console window, and `windowsHide` cannot suppress it because `CREATE_NO_WINDOW` is ignored when combined with `DETACHED_PROCESS`. Hooks now spawn with `detached: process.platform !== 'win32'` and `windowsHide: true`, so a console-subsystem hook runs without a console window. The POSIX path — a new process group, killed as a group on timeout — is unchanged.
- **A timed-out Windows hook no longer leaves descendants behind.** The timeout path signalled `process.kill(-pid, 'SIGKILL')`, which is POSIX-only: on Windows it throws, the fallback stopped at the direct child, and a wrapper script or agent binary survived the timeout holding the console it was given. Windows now uses `taskkill /pid <pid> /T /F`, the same process-tree termination `src/plugin-manager.js` already uses.
- **The timeout regression test runs on Windows.** `test/hook-handlers.test.js` used `sleep 30 &`, which cannot run there, so the platform gap never showed up. The test keeps the POSIX shell shape and builds the same parent/child tree with Node on Windows.

### Verification
- `npm run check` passes on Node 22.22.1 against DSH 0.2.2-rc.5: **871 tests, 869 passed, 0 failed, 2 skipped**.
- Windows (Node 24.21.0): the timeout case passes; the seven remaining failures are the pre-existing tests that need POSIX tools, and shell-form hooks still require `/bin/sh`. The repository has no Windows CI, so this path stays manually verified.

## [2.0.1] — 2026-12-10

### Fixed
- **A DSH release-candidate bump no longer makes the package look unusable.** `peerDependencies` on `@deepseek-ai/dsh-session`, `dsh-sandbox` and `dsh-client-connection` were pinned to the two-element list `0.2.1-rc.2 || 0.2.2-rc.1`, so a host on `0.2.2-rc.5` fell outside every alternative. Host-compatibility preflights read an exact pin as an authored ceiling and therefore reported the plugin as *confirmed incompatible* — hiding it from discovery and stopping updates — even though `engines.dsh` and the code were fine. All three peers now carry the same forward-compatible range as the engine, which this release sets to `>=0.2.2-rc.4 <0.3.0-0` (see the support-window note below).
- **The engine ceiling no longer admits a 0.3 prerelease.** `>=0.2.1-rc.2 <0.3.0` evaluated with prereleases included accepts `0.3.0-rc.1`; `<0.3.0-0` is the actual 0.2.x line. `engines.dsh` uses the same range as the peers.
- **A failed activation now reports itself (issue #15).** DSH's boot splash renders only the entry name when a browser entry fails, and the boot audit's reason never reaches the user. The client half now catches its own `apply()` failure and publishes the message and stack to a dependency-free banner, to `window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__`, and to the console, then still fails the fiber. The host half logs `dsh-claude-compat: activation failed:` with the stack, and `status` returns `activation` plus a `deps` map that resolves every peer — the two states issue #15 could not tell apart.
- **`dsh-claude-compat-doctor` names a missing peer before a restart.** A profile migrated with `autoInstallPeers: false` fails at import time, where no plugin code runs, so the new doctor resolves every peer from the plugin tree and from DSH's own, checks that `exports["./client"]` exists and registers under the package name, and prints the command that fixes it.
- **A missing peer no longer stops the entry from loading (issue #15).** All eight `@deepseek-ai/*` peers now resolve through `await import()`, so a profile that never installed them still reaches `apply()`. A missing `schemastery` degrades to unvalidated config (Cordis treats an absent `Config` as "no schema"); a missing `dsh-llm` falls back to a local builder that produces the same frozen user message; `dsh-mcp-client`, which `src/mcp.js` imported but the manifest never declared, is now a declared optional peer and shows up in `status` and the doctor. `test/version-compat.test.js` rejects any future static peer import.
- **The Claude bridge sidebar row appears again (issue #15, real-browser root cause).** `sidebar.panellist` is not a top-level slot: `dsh-client-ui-sidebar` declares it from inside its own `apply()`, and the slot service throws `slot "…" is not declared (a parent entry's children table must declare it)` for an undeclared name. Because this entry is marked `immediately`, it activated first, threw, and lost the only way into the inventory page on every boot. The row now waits for the declaration the way the other conditional panels do. Found by booting a real `dsh web` on `0.2.2-rc.5` and driving it over CDP — every unit test was green while the panel was unreachable.
- **`npm run check:smoke` drives a real browser.** `scripts/smoke-real-client.mjs` opens a booted UI over CDP and asserts six things a stub cannot see: the entry activates, no banner appears, every declared slot registers, the UI renders, the sidebar row is clickable, and the inventory panel mounts. It is the regression gate for the class of failure above.
- **One unsupported slot no longer takes the whole panel set down (issue #15).** Each slot registers on its own, `slots.inject` is feature-detected, and a missing locale service falls back to dictionary keys. Only a host whose slot service cannot register anything leaves the entry failed — and that one still raises the banner, because an "enabled" plugin with no UI is worse than a visibly broken one.

### Changed
- **Every peer is declared optional, because the code now proves it can run without them.** `engines.dsh` alone decides host compatibility — `dsh-app-boot` reads `peerDependencies` only when `engines.dsh` is absent — so the optional flags no longer hide a version mismatch. They stop the installer from planting a second copy of a host package (for example `dsh-llm`) inside a profile, which is how a `link:` workaround created two module instances.
- **The support window is one release: `0.2.2-rc.5`.** `engines.dsh` and the three ranged peers start at `0.2.2-rc.5` and still end with `<0.3.0-0`, so the current published release is supported and older `0.2.x` builds are not. Every pre-0.2.2 branch went with it: the tool executor no longer carries the single-call contract (`setExecutor` is required, and a host without it is named instead of guessed around), and the rules section no longer reads the pre-0.1.2 public event array. The `devDependencies` now track `0.2.2-rc.5` as well, so `npm run check` exercises the supported runtime instead of a release the package no longer claims. `npm run check:runtimes` fetches that release and asserts every symbol this plugin calls still exists, and `dsh-claude-compat-doctor` reports whether the installed host sits inside the window — a host below the floor is exactly what the preflight turns into "confirmed incompatible".
- **The "test two exact DSH versions" policy now applies to testing, not to what the manifest claims.** Declaring only the two verified releases kept disabling the bridge on every rc bump, which is the failure this plugin's own engine range was already fixed for. The supported window is the `0.2.x` line; the two releases named in the verification notes remain the ones exercised.

### Verification
- `npm run check` passes against the supported runtime: **871 tests, 869 passed, 0 failed, 2 skipped** (the skips need the optional AgentLoop testkit), with `devDependencies` resolved to `0.2.2-rc.5`. `test/client-activation.test.js` pins both shapes end to end — a degraded panel set, and an entry that activates in a child process with no `@deepseek-ai` peer installed at all — and `test/version-compat.test.js` keeps peers dynamic, keeps the floor plus open ceiling, and fails if a pre-0.2.2 branch reappears.
- `npm run check:runtimes` passes: `0.2.2-rc.5` exposes all seven contracts this plugin calls (`setExecutor`, `registerProvider`, `createUserMessage`, `BlockAssembler`, `approveEscalation`, `clientRequestSchema`, the MCP client default export). No source change was needed to move from rc.1 to rc.5.
- `npm run check:smoke` passes against a real `dsh web` on `0.2.2-rc.5`: 6/6 checks, with the sidebar row opening the inventory panel (19 plugins, 146 skills, 37 agents). The run that found the slot bug produced `slot "sidebar.panellist" is not declared` and `dcc = 0`, which is the failure this release fixes.
- Contributors must install with `npm install --legacy-peer-deps`: DSH `0.2.2-rc.5`'s own peers form a cycle npm cannot satisfy, so the tree also pins `dsh-agent`, `dsh-error`, `dsh-system-prompt`, `dsh-user-approval` and the two cordis plugins explicitly. Without them eleven suites fail on a missing import, which is the same class of breakage as issue #15.

## [2.0.0] — 2026-11-17

### Upgrade notes and corrections to 1.3.0
- **Inventory means discovery, not runtime mounting.** MCP rows show selected declarations; inspection does not execute `headersHelper` or prove startup policy approval or a successful mount. Plugin hooks and rules are declaration-only and are not injected by this bridge. Disabled Claude plugins remain inspectable.
- **DSH switches cover skills, commands and agents only.** Per-item switches and the grouping plugin switch filter those entries from the bridge's skill catalog, with per-project state in `.dsh/claude-compat-state.json`. Rules, hooks and MCP rows are view-only. A plugin switch does not unmount integrations or change Claude Code's enablement. This supersedes 1.3.0's claim that every item has a working switch.
- **Translation is view-only and may cost model tokens.** The target is the current DSH interface locale. Original files remain unchanged; fenced code stays intact and is excluded from provider requests. A disk cache keyed by source content and target language avoids repeat calls; **Translate again** requests fresh translation. When the translator service is absent, the configured default model translates prose chunks; large files can require multiple calls and incur charges. This clarifies 1.3.0's “one-shot” wording: it is per chunk, not necessarily per file.
- Install the updated package and restart DSH to load its manifest and runtime dependencies. Skills can subsequently refresh in the current session; MCP and hook configuration retain their startup lifecycle.

### Fixed
- Align plugin capability totals and drill-down rows, preserve discovery kind for manifest paths, include installed-record timestamps, and inspect declarations without executing MCP helpers.
- Select same-name winners from enabled candidates; show parent-plugin and Claude-side disablement separately. Keep global visible counts separate from duplicate counts under the current filters, and navigate drill-down results across pages.
- Serialize same-project state changes, write state atomically, reject corrupt trash manifests, roll back failed trash metadata writes and refuse restore overwrites.
- Deduplicate translation jobs by project, item and language; restore progress when reopening the viewer and bind results to the source hash. Preserve paragraph separators and reject empty, truncated, timed-out or cancelled output as successful translations.
- Prevent late file responses from replacing newer selections, clear stale state when changing directories, keep failures visible and apply bulk updates across all pages within the host queue limit.
- Return inventory data as lossless JSON for the strict tool transport. Reload tooling now reports the reload signal without claiming that script completion proves runtime activation.

### Verification
- The final source audit recorded `npm run check`: **863 tests, 861 passed, 0 failed, 2 skipped**. The skipped cases require the optional matching AgentLoop testkit. See [audit evidence and limits](docs/AUDIT-2026-11-17.md).
- Browser visual acceptance and real paid translation were not verified in that audit; mocked providers and React interaction tests cover local behavior. The earlier 1.3.0 verification counts and hot-reload statement below are historical, not evidence for the complete 2.0.0 package.

## [1.3.0] — 2026-11-17

### Added
- **Inventory page (三栏管理台).** A sidebar entry and a dedicated page list every skill, command, agent, rule, hook, MCP server and plugin the bridge loads from Claude. Each item has an "enabled inside DSH" switch, **on by default**, persisted per project in `.dsh/claude-compat-state.json`; turning something off affects DSH injection only, never the Claude Code side.
- **What a plugin provides.** Plugin rows report per-kind counts (skill / command / agent / MCP / hook / rule) plus MCP server names; each counter drills into that plugin's items only. Declared-but-unmounted plugin MCP servers are listed and labelled rather than silently missing.
- **In-page file viewer.** Any file-backed item opens its content in a full-area pane with size, modification time and reload, plus a copy-path action that falls back to `execCommand` and reports success or failure.
- **One-click translation (view only).** Markdown prose is translated to the current DSH locale through `ctx.translator`, falling back to a one-shot model call when that service is not mounted. Fenced code blocks are never translated and never sent to a provider. Results are cached on disk by content hash + target language, and a **Translate again** action force-refreshes a stale entry. The original file is never modified; original and translation are shown side by side.
- **Back button** with a ten-entry view history covering tabs, filters, drill-downs, paging and row selection.
- **`scripts/dsh-reload.sh`** deploys and hot-reloads the plugin without restarting the app or interrupting a session.

### Fixed
- **`readTextSafeSync` never worked.** It called `readFileSync` without importing it, so every call threw, the empty `catch` returned `undefined`, and callers always saw "file does not exist" — plugin MCP and hook detection had been silently returning zero. The helper now distinguishes a missing path from a programming error and rethrows the latter.
- **URL patterns and server URLs normalized differently.** Node's `URL` leaves `/a/.x/..` untouched when the popped segment starts with a dot, so two spellings of one path disagreed. Dot-segment removal now follows RFC 3986 and applies to both sides. This also clears the property test that had been failing since the Node 22 upgrade.
- **Counts disagreed across surfaces.** The sidebar, the list total and the duplicate badge are now derived from the same filtered set, and duplicates are hidden behind an explicit toggle whose badge counts one kind only.
- **Layout and styling.** The three-column grid keeps exactly five direct children, long text wraps instead of scrolling horizontally, selected rows use a tint rather than a solid brand fill, and a widened detail column can no longer starve the list.

### Verification
- `npm run check`: 815 passed, 0 failed.
- New suites: inventory aggregation and trash round-trips, translation chunking and cache reuse, reader regressions, and UI structure assertions (grid child order, no unlabeled buttons, en/zh key parity).
- Hot reload verified with an unchanged app process; no restart was required for any of the above.

## [1.2.1] — 2026-11-08

### Fixed
- **Cordis service access** ([#14](https://github.com/biedongbin/dsh-claude-compat/issues/14), [#13](https://github.com/biedongbin/dsh-claude-compat/pull/13)). Read optional working-directory, session-persistence, tool, model and subagent services through `ctx.get()`. Hook payload creation no longer fails with `cannot get property "workingDirectory" without inject`; missing working-directory services retain the session-directory fallback.
- **Tool execution on both supported DSH releases.** Select the contract before execution: `0.2.2-rc.1` uses wire-call batches, while `0.2.1-rc.2` receives a single call with decoded JSON arguments. Preserve call IDs, agent scope and cancellation; never retry a tool because of an exception or an error result.
- **Prerelease version declarations.** The engine and peer ranges explicitly include `0.2.1-rc.2` and `0.2.2-rc.1`, avoiding a range that inadvertently excluded the newer release candidate.

### Compatibility policy
- Maintain two explicitly tested DSH versions at a time. This release targets `0.2.1-rc.2` and `0.2.2-rc.1`; future upgrades advance that support list instead of retaining unbounded backward compatibility.
- Restart DSH after updating to load the corrected hook listeners.

### Verification
- Expanded regressions cover decoded JSON values, result correlation, scope and signal preservation, malformed arguments, unknown executors and no retries after failure or cancellation.
- Node 24.22.2 full check: 787 passed, 0 failed, 2 optional testkit skips. Node 22 retains the previously known URL-normalization property-test difference.
- Independently installed, version-consistent DSH tool runtimes passed 18 integration checks across both supported versions, including real Cordis hook allow/deny/failure paths and cancellation. This validates the tool/hook integration, not a full GUI or live model/network deployment.

## [1.2.0] — 2026-11-06

### Upgrade notes
- **Requires DSH `>=0.2.2-rc.1 <0.3.0`.** Restart DSH after upgrading, especially when the package manager reports a package-path change.
- **One-click resume now submits a file reference.** DSH receives a short request to read the selected Claude JSONL and describe the background, current task state and next-step plan. Transcript bodies are not pasted into the prompt.
- **Plugin mutations require the Claude CLI and use user scope.** CLI failures remain failures; the bridge no longer substitutes direct registry or Git writes. Seed and inline sources expose their supported read-only capabilities.

### Added
- **Native Claude Code management.** A Claude Code tab and interactive command cards cover installed plugins, discovery, marketplaces, conversation history and bridge status, with bilingual labels and theme-aware controls.
- **Independent asynchronous operations.** Submit updates for several items, inspect their queued/running/results states, and cancel one task independently. Shared configuration/cache writes retain canonical locks, with bounded active tasks and result history.
- **Configurable pagination and new-item forms.** Lists default to 10 entries and support 10/20/50/100; add marketplaces or install named plugins while other items are updating.
- **Inline conversation previews and two resume destinations.** A management-page click creates a normal DSH conversation in the source project's Workspace; a `/cc-resume` card inside a conversation submits the reading request to that current session, preserving its messages, directory and model. Recent-turn selection guides DSH's reading.
- **A structured `claude_compat` tool.** Native controls, commands and the model-facing tool share operation results and errors, including history lookup, file-reference handoff, plugin management and catalog refresh.

### Fixed
- **First-command visibility in blank sessions.** Management command results now have a resident area above the composer even when DSH omits the normal Chat view. Running, success and error states remain visible for all five commands; normal Chat activation removes the fallback without duplicate rows.
- **Desktop transport routing.** The exact authenticated Fetch route coexists with the native Gateway and preserves owner, Origin and lifecycle checks.
- **Large histories and changing source directories.** Resume preparation resolves a safe source path with bounded metadata sampling instead of scanning or assembling the full transcript. A Claude session changing cwd no longer prevents preview or file-reference handoff.
- **Resume targeting and delivery receipts.** Source Claude identity is separate from the target DSH session. Stable request IDs prevent duplicate creation/admission; partial failures retain known targets, and confirmed admission is not misreported as cancellation. Older completions cannot take navigation from newer user intent.
- **Export execution and options.** Desktop export resolves a real Node interpreter, uses the effective session cwd, and resolves relative targets consistently. A final `--overwrite` works; invalid flags and failed writes return errors.
- **Catalog refresh and hook execution.** Both reload aliases and inline skills await invalidation and surface failures. MCP hook runners use the current native batch-tool contract. Legacy archive retries preserve existing DSH continuations.

### Verification
- Added regressions for the native blank-session gate, command-only lifecycle updates, per-item queues, bounded file references, current/new session targeting, authenticated HTTP transport, real temporary-project exports and refresh failures.

## [1.1.0] — 2026-11-05

### Upgrade notes
- **HTTP MCP entries require `"type": "http"`** (or `"streamable-http"`). A URL without a type, and unsupported `sse`/`ws` transports, are skipped with a warning. Migrate remote entries before upgrading.
- **Project MCP credentials and helpers require explicit trust.** `mcpTrustProjectConfig` defaults to `false`: project `headersHelper` commands do not run and credential-shaped `${VAR}` references stay literal. Set it to `true` only for a project you trust; project helpers still receive a scrubbed environment.
- **Restart DSH after updating.** MCP and project hooks are loaded from the launch workspace at startup. This release does not add per-session MCP discovery or native-realm integration.
- **Re-import a Claude session if an earlier import is missing from DSH.** The corrected DSH directory key is used for new imports; existing logs in old directories are not moved or deleted automatically.

### Added
- **Claude Code location configuration** ([#6](https://github.com/biedongbin/dsh-claude-compat/pull/6)): honor `CLAUDE_CONFIG_DIR`, plugin cache/seed/inline directories and `CLAUDE_CODE_PROJECT_DIR_NAME`, with explicit config taking priority. Relocated seeds and whole-plugin inline overrides are supported.
- **Hook handler fields and lifecycle coverage** ([#7](https://github.com/biedongbin/dsh-claude-compat/pull/7), [#8](https://github.com/biedongbin/dsh-claude-compat/pull/8)): bridge 26 of 33 events with `command`, `http`, `mcp_tool`, `prompt` and `agent` handlers; support conditional execution, per-hook timeouts, asynchronous hooks, failure blocking and `asyncRewake`. The README lists event-specific limits and unsupported events.
- **Additional MCP sources and policy** ([#9](https://github.com/biedongbin/dsh-claude-compat/pull/9)): read managed, local, project, user and opt-in plugin definitions; apply source precedence, disabled lists, allow/deny policy, environment references, per-call timeouts and mount-time `headersHelper` output. Invalid managed policy fails closed.

### Fixed
- **Claude session discovery for punctuation, spaces, non-ASCII and long paths** ([#11](https://github.com/biedongbin/dsh-claude-compat/issues/11)). Reuse the existing Claude directory encoder, including its full-path hash, and preserve custom Claude configuration roots for explicit list/import commands.
- **DSH session import directories** ([#12](https://github.com/biedongbin/dsh-claude-compat/issues/12)). Import and imported-status detection share DSH's native key: collapsed separators, UTF-16 `~XXXX` escaping, root handling and a 251-character slug. Real CLI regressions cover both discovery and the resulting compressed session file.
- **Hook runtime contracts.** Use native tool names and single-call MCP execution with the viewing Agent scope; observe model switches on `agent/request`; update FileChanged watchers on cwd changes even without a CwdChanged hook; preserve failure-blocking PermissionRequest decisions.
- **Hook output and lifecycle handling.** Decode split UTF-8 characters correctly, bound output and verifier cleanup, retain guards in verifier descendants, and report ignored or malformed results. SessionStart uses `agent/created`, payloads carry the session id, and injected context does not trigger user-prompt hooks.
- **MCP source isolation and diagnostics.** Skip malformed entries individually, validate managed definitions before policy exemptions, constrain plugin file references, expand plugin roots once, and protect project helper credentials. Plugin-manager malformed JSON and large timeout values now have explicit handling.

### Verification and remaining limits
- Release verification targets DSH 0.2.1-rc.5 with Desktop Node 24.21.0. Node 22 has a known URL-normalization property-test difference; do not treat that runtime as fully verified.
- With a custom `userClaudeDir`, use explicit `/cc-resume list` and `/cc-resume import <id>` commands. The default interactive picker's later skill handoff does not yet carry that directory.
- Complete AgentLoop contract tests require the optional matching testkit. The isolated 1.1.0 suite completed with 628 passed, 0 failed and 2 capability skips.

## [1.0.1] — 2026-11-04

### Fixed
- **Project `.claude/skills` and `.claude/rules` were silently skipped when the project was not a git repo** ([#10](https://github.com/biedongbin/dsh-claude-compat/issues/10)). `findProjectRoot`/`findProjectRootSync` walked to the filesystem root, found no `.git`, and returned `undefined`; both call sites (`list()` for skills, `buildRulesText()` for rules) guard on `undefined` and skip without a word. Root discovery now falls back to the session cwd when no `projectRootMarkers` entry is found, which is DSH's own skill-filesystem rule ("nearest ancestor containing `.git`; without one, the current cwd is used") and matches Claude Code, which reads `.claude/` from any directory. The same fallback applies to project hooks (`loadHookSettings`) and project `.mcp.json`. Covered by `test/v100.test.js`.

## [1.0.0] — 2026-10-30

### Added
- **Published to the DSH plugin market.** The repo now hosts a market index — `site/index.json`, deployed to GitHub Pages by `.github/workflows/market.yml`. Add `https://biedongbin.github.io/dsh-claude-compat/index.json` as an index source in the 插件市场「发现」 tab to browse and install every release. `scripts/update-market-index.mjs` regenerates the index from the npm registry (non-deprecated versions declaring `dsh.bundle`, matching the official generator's rule); versions already listed are preserved across reruns, so run it after `npm publish` and commit to pick up the new release.

## [0.9.2] — 2026-10-28

### Added
- **Native DSH slash commands for the manager surface** (`/cc-resume`, `/cc-plugin`, `/cc-export`, `/reload-cc-plugins`, `/reload-skills`). DSH's `@deepseek-ai/dsh-commands` service (mounted in the shipped Web host) lets a plugin register host-executed human commands: the handler runs in the DSH process when the user submits the slash line, and the result text is rendered by the UI directly — command discovery, execution, and output add **no model tokens** and never enter model history (each run is logged as a log-only `command/run`+`command/done` pair). Handlers spawn this package's own CLIs (`scripts/cc-resume.mjs`, `scripts/cc-export.mjs`) with the **session** cwd pinned via `--cwd` (the host process cwd is not the workspace), `/cc-plugin` reuses `runPluginCommand`, and the reload commands call the skill registry's `control.invalidate()` directly. Registration goes through the runtime guard `ctx.inject(['commands'], …)` — the exact pattern of the built-in `dsh-plan-mode` — so hosts without the service (UI-less spines, ACP automation, older builds) silently keep the skill path. Covered by `test/v092.test.js`.

### Changed
- **The five manager skills left the user's slash menu** (`userInvocable: false`, still `modelInvocable: true`): the human entry point is now the native command, so the menu shows one entry per surface instead of a command + a model-mediated skill; the model keeps the loadable-instructions fallback.

## [0.9.1] — 2026-10-28

### Fixed
- **Manager skills were listed but could never load (`skill "cc-plugin" is unknown or no longer available`)** — affected all five inline skills (`/cc-plugin`, `/reload-cc-plugins`, `/reload-skills`, `/cc-resume`, `/cc-export`). The DSH registry loads every definition exclusively through `provider.get(candidate)`; a candidate-carried `get()` closure is never called. These skills carried their bodies in exactly such a closure, and their locator held `import.meta.url` (a `file://` URL) that `provider.get()` then tried to read from disk — `readTextSafe(file://…)` returns `undefined`, so the registry reported the skill as unknown. Two latent defects died with the closure: it returned `{ body }` where `validateDefinition` requires `{ content }`, and `/reload-cc-plugins`' cache drop (`control.invalidate()`) lived inside it, so reload never actually reloaded. Bodies and the invalidate flag now travel in the locator (`{ kind: 'inline', body, invalidate }`); `provider.get()` serves inline candidates directly and fires `invalidate()` at load time — loading the reload skill IS the reload. Resolves the 0.7.0 "known issue": the root cause was this plugin's dead closure, not DSH runtime layering. Covered by `test/v060.test.js` and a real-`SkillRegistry` load assertion in `test/self-check.test.js`.
- **`/cc-plugin` HELP copy said `/plugin` throughout** while the skill is invoked as `/cc-plugin`; now consistent, and the Execution section explicitly tells the model to run `claude plugin <args>` via bash (`runPluginCommand` has no DSH tool mount, so the body is the only execution path).

### Tooling
- **npm tarball ships only the runtime scripts.** `files` previously globbed the whole `scripts/` directory, publishing development tooling (`deploy-local.sh` — checkout→profile deploy with a macOS app-path hint, meaningless elsewhere; `gen-downloads-chart.mjs`) alongside the four scripts the installed plugin actually needs (`cc-resume.mjs`, `cc-export.mjs`, `zstd-compat.mjs`, `dsh-restart.sh` for the `bin`). Both dev scripts stay in the repo; only the published package slims down.

## [0.9.0] — 2026-10-28

### Added
- **`skillAliases`: make Chinese (and any non-ASCII) skill names usable.** DSH fixes the skill-name grammar to kebab-case (`/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, defined in `@deepseek-ai/dsh-skill` and checked by the registry before `get()`), so a Chinese name emitted by the plugin still fails one layer down with `return void 0` — until now the only option was to drop it. Map it to a legal slug instead: `skillAliases: { "三脑": "san-nao" }`; the original name stays at the front of the description (`三脑 — …`, disable with `aliasDescriptionPrefix: false`). The map applies to skills, commands, agents and plugin skills alike. A legal name always beats an alias, and aliased entries keep their provider rank, so collisions with DSH-native or `~/.agents` skills dedupe exactly as before. Covered by `test/v090.test.js`.

### Fixed
- **Non-kebab skills were dropped silently.** `skills`, `commands`, `agents` and plugin commands all did a bare `continue`; the only way to learn what was missing was to read the source. Each file now warns once per process with a paste-ready `skillAliases` example.

### Tooling
- **`scripts/deploy-local.sh`**: copy this checkout's `src/` into an installed DSH profile (`~/.dsh/profiles/<profile>/node_modules/dsh-claude-compat`) with a timestamped backup. DSH imports the installed copy at process start, so editing a checkout otherwise changes nothing. (`bash scripts/deploy-local.sh --help`.) Contributed in PR #3.

_Contributed by @liujunctz123-jpg (PR #3)._

## [0.8.4] — 2026-10-18

### Fixed
- **New sessions failed to load on dsh 0.2.0 (`format v4 message requires a producer-owned source kind`)**: session format v4 admission (`session-format-v3-to-v4/src/message-sources.ts`) rejects the retired V3 wrapper `source.kind: 'plugin'` — a third-party producer must declare its own kind. All three injection sites (rules in `index.js`, hook-context in `hooks.js` ×2) still emitted the wrapper, so every session in a project with `.claude/rules/*.md` failed admission at load. Injection now emits `source.kind: 'plugin:dsh-claude-compat'` with the `plugin` field dropped — the exact kind dsh's own `producerKind()` derives for us (not in `RENAMED_PRODUCERS`/`RELEASED_SAME_NAME_PRODUCERS` → `plugin:${plugin}`), so 0.8.3 logs migrated by dsh and messages written today converge on one value. Duplicate-injection detection compares the shared `CLAUDE_COMPAT_SOURCE_KIND` constant. Regression covered by `test/v080.test.js` and verified against the real admission predicate in `test-evidence/verify-084-v4-admission.mjs`. Issue #2.

## [0.8.3] — 2026-09-30

### Fixed
- **Rules dedup scan used the wrong event lookup**: the pre-step hook took one `snapshotEvents()` snapshot and indexed it by surface seq (`events[seq]`). Snapshot indices and session seqs are not guaranteed to align (dsh has `firstLiveSeq`/offset semantics), so the duplicate-injection check could silently miss. Now uses `session.eventAt(seq)` — the exact-lookup API dsh core itself uses for surface scans — with an optional `session.events?.[seq]` fallback for pre-0.1.2 hosts. Based on PR #1 by @SvenKunkka.

## [0.8.2] — 2026-09-30

### Fixed
- **Session archives unreadable after dsh upgrade (`cannot safely transform unclassified message source`)**: injected messages carried a custom `source.kind: 'claude-compat'`, which is not in dsh's migration whitelist (`SOURCE_KINDS`), so any session log containing one failed v0→v3 migration fail-closed and could not load. Injection sources (rules in `index.js`, hook-context in `hooks.js`) now use the whitelisted `kind: 'plugin'` with `plugin: 'dsh-claude-compat'` — the same shape dsh core plugins (`@deepseek-ai/dsh-system-prompt`, `user-approval`) already write. Duplicate-injection detection updated to match the new identity.

## [0.8.1] — 2026-09-08

### Fixed
- **Resume crash (`Cannot read properties of undefined (reading '7')`)**: the rules `agent/pre-step` hook indexed `agent.session.events[seq]`, but dsh 0.1.2-rc.1's `Session` has no `events` property — the public API is `snapshotEvents()`. On a resumed session the surface is non-empty, so the first `.some()` callback threw and the turn failed with `code UNKNOWN`. The hook now takes one `snapshotEvents()` snapshot outside the loop and indexes that. New sessions were unaffected (empty surface short-circuits).

## [0.8.0] — 2026-08-19

### Added
- **Session lifecycle hooks**: `SessionStart` → `agent/session-start`, `SessionEnd` → `agent/disposed`. Fire-and-forget (best-effort, non-zero exit logged, never blocks the loop). Payload carries `session_id` + `cwd`.
- **`/cc-export`**: export DSH-native skills (`.dsh/skills`) into Claude Code `.claude/skills/<name>/SKILL.md` with frontmatter preserved; multiline values emit as YAML literal blocks. `list` / `export [--overwrite] [--target]`.

### Fixed
- **Session hook agent extraction**: DSH agent events dispatch `(carrier, name, payload)` and pass the agent on the **first argument** (`carrier.agent`), not the payload — verified in an isolated sandbox. Listeners now read `carrier?.agent ?? payload?.agent` (defensive against agent-loop's fused-payload path). Previously `session_id` was always `'unknown'`.

## [0.7.0] — 2026-08-18

### Added
- **`/cc-resume` — Claude Code session resume**: list conversations stored under `~/.claude/projects/<munged-cwd>/*.jsonl` (id, date, message count, first-user-text preview, imported marker) and import any session into DSH as a native event-sourced log (`~/.dsh/sessions/<munged>/session-cc-<id>/session.jsonl.zstd`). Imported sessions carry full user/assistant/tool history, a `cc: <preview>` title, and open/resume like any DSH session.
- Translation rules: main thread only (Claude sidechains skipped); thinking blocks dropped (DSH reasoning is stream-chunk based); tool_use/tool_result paired into DSH `tool/call`/`tool/result` events; `--limit-turns N` imports just the tail of huge sessions; idempotent re-import.
- **zstd frame layout fix**: the session header line is compressed as its own first zstd frame (DSH's `assertZstdHeaderFrame` requires it), events follow in a second frame — single-frame compression made DSH fail to parse imported logs.

- `scripts/cc-resume.mjs` is also a standalone CLI (`list` / `import <sessionId>`); requires the `zstd` binary on PATH.

### Known issues
- The `skill` tool may fail to resolve plugin-provided skills (`unknown or no longer available`) in agent-scoped runtime layers even though the catalog lists them — a DSH runtime layering behavior. `/cc-resume` degrades gracefully: run `scripts/cc-resume.mjs` directly (the skill body only wraps the CLI). **Resolved in 0.9.1 — root cause was this plugin's never-called inline closure, not DSH.**

## [0.6.2] — 2026-08-18

### Changed
- **Renamed built-in commands**: `/plugin` → `/cc-plugin`, `/reload-plugins` → `/reload-cc-plugins`. The generic `plugin` name was likely to collide with DSH-native or third-party skills; the `cc-` prefix marks Claude Code bridge commands unambiguously. `/reload-skills` kept as an alias.

### Added
- **`scripts/dsh-restart.sh`** — portable, safe DSH Web restart with idempotent terminal-bash prompt patch:
  - Zero hardcoded user paths: discovers `dsh` via PATH, nvm, or npx cache (`~/.npm/_npx/*/node_modules/.bin/dsh`).
  - Patches **every** installed copy of `dsh-terminal-bash` found on the machine.
  - Cross-platform `sed` (GNU/BSD), SIGKILL fallback, startup-crash detection, `--no-patch` mode, `DSH_RESTART_PORT` override.
  - Shipped in the npm tarball (`files`) and exposed as bin alias `dsh-claude-compat-restart`.
- README: built-in commands section, `enablePluginManager`/`pluginManagerRank` config entries, troubleshooting section (both languages).

## [0.6.1] — 2026-08-18

### Added
- **`/reload-plugins` (now `/reload-cc-plugins`) and `/reload-skills`** — hot catalog reload. Loading the reload skill definition IS the reload: `get()` calls the provider control's `invalidate()`, bumping the registry revision, dropping the collect cache, and broadcasting `skills/change` so the Web GUI skill picker refreshes **in the current session** — no restart, no new session needed. Plugin-shipped MCP servers still require a process restart.

## [0.6.0] — 2026-08-18

### Added
- **`/plugin` (now `/cc-plugin`) — full Claude Code plugin & marketplace management** as a user-invocable DSH skill:
  - Subcommands mirroring `claude plugin`: `list`, `install <name>[@marketplace]` (incl. one-shot `/cc-plugin name@market`), `uninstall`, `enable`, `disable`, `update [name]`, `search <term>`, `marketplace list|add|remove|update`.
  - Execution engine: **claude CLI first** (`claude plugin ...` when on PATH), **self-implemented fallback** (direct JSON + git manipulation) when unavailable — every mutated file gets a timestamped backup.
  - All state stays in Claude-native locations (`~/.claude/plugins/installed_plugins.json`, `known_marketplaces.json`, `~/.claude/settings.json` `enabledPlugins`) so Claude Code and DSH read the same truth; newly installed plugin content surfaces via the existing discovery bridge.
  - Hermetic test suite for the manager (`test/v060.test.js`); real-CLI lifecycle (install → disable → enable → uninstall) verified end-to-end against `claude` 2.1.220.

## [0.5.1] — 2026-08-17

### Fixed
- **MCP mount crash with non-promise plugin returns**: `ctx.plugin()` returns a Fiber (PromiseLike) in real cordis, but test/embedding environments may return plain objects. The `.catch` call is now guarded with a `typeof fiber.catch === 'function'` check instead of assumed. Also bumped the version to bust the pnpm tarball cache (same-name `.tgz` updates keep stale integrity checksums).

## [0.5.0] — 2026-08-17

### Added
- **Plugin marketplace support**: reads `~/.claude/plugins/installed_plugins.json` (v2 registry) and surfaces every installed plugin's skills, commands, and agents — manifest-driven (`.claude-plugin/plugin.json`) with a directory-scan fallback for manifest-less plugins. Content lands at rank `750` (the long tail: project `.claude`, DSH-native, and `~/.claude` all win same-name collisions).
- **Plugin MCP mounting (opt-in)**: `mcpServers` paths in plugin manifests translate to `dsh-mcp-client` instances when `enablePluginMcp: true`; `${CLAUDE_PLUGIN_ROOT}` is substituted with the install path.

## [0.4.0] — 2026-08-16

### Added
- **`.mcp.json` mounting**: project-root MCP server definitions translate to `dsh-mcp-client` plugin instances at DSH startup — `command` → stdio, `url` → streamable-http. Malformed entries or a missing client package degrade to a warning, never a crash. Read once per process from the launch workspace; restart to pick up edits.
- **Claude Code hooks subset**: `PreToolUse` → `tools/pre-execute` (exit 2 = deny), `PostToolUse` → `tools/post-execute` (exit 2 = block), `UserPromptSubmit` → `agent/pre-step`. Matchers support exact names, `*` wildcards, `|` alternation; commands run via `/bin/sh -c` with a Claude-style JSON payload on stdin; `hookSpecificOutput.permissionDecision` overrides honored; timeouts allow through with a warning.
- **`.claude/agents/*.md` shim**: DSH has no markdown subagent format, so each agent file becomes a delegation-shim **skill** (model- and user-invocable, `/agent-name` works). Frontmatter `name` must be kebab-case, otherwise the file stem is used; `description` maps to `whenToUse`. Same-name agents dedupe by rank like skills.

## [0.3.0] — 2026-08-15

### Added
- **User-level `~/.claude/` support**: skills, commands, rules, and `settings.json` hooks are picked up from the home directory in addition to the project. Fixed dedup priority: **project `.claude` (rank 50) > DSH native (100–600) > `~/.claude` (700)**. User rules with the same basename as a project rule are skipped.

## [0.2.0] — 2026-08-14

### Added
- **`dsh.bundle` declaration** for one-command activation: `dsh plugin --profile web add dsh-claude-compat` activates the plugin automatically — no manual `cordis.patch.yml` editing.

## [0.1.0] — 2026-08-13

### Added
- Initial release: bridges Claude Code's project `.claude/` into DeepSeek Harness.
  - `skills/**/SKILL.md` → DSH skill provider (catalog name/description, on-demand body load).
  - `commands/*.md` → user-invocable skills (`/command-name` in the slash menu).
  - `rules/*.md` → message-stream injection: concatenated, wrapped in a `<system-reminder>` envelope, prepended once per session — the same channel Claude Code uses (`prependUserContext`), which models follow reliably.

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
