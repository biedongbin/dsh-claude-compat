// dsh-claude-compat — bridge Claude Code's .claude/ into DSH.
//
// Contributions to the live runtime:
//   1. Skill provider on ctx.skills — scans <projectRoot>/.claude/skills/**/SKILL.md,
//      <projectRoot>/.claude/commands/*.md and <projectRoot>/.claude/agents/*.md
//      (plus the user-level ~/.claude equivalents), surfaces them as DSH skills
//      so the `/skill-name` slash trigger, the `skill` tool, and the
//      model-visible catalog pick them up natively. Only name+description load
//      at discovery; the body loads on demand — same contract as the shipped
//      filesystem provider. Agents are a delegation shim: DSH has no markdown
//      subagent format, so each agent file becomes a skill whose body leads
//      with an explicit "delegate with this persona" instruction.
//   2. Rules message-stream injection — injects <projectRoot>/.claude/rules/*.md
//      and ~/.claude/rules/*.md as ONE user-role <system-reminder> message
//      prepended at the front of the message array, once per session
//      (agent/pre-step). This mirrors Claude Code's prependUserContext channel,
//      which models follow reliably. Same-name rule files are deduped,
//      project .claude winning over ~/.claude.
//      CLAUDE.md / AGENTS.md are already handled by dsh-agent-instructions,
//      so we do NOT re-inject them here.
//   3. Hooks (Claude Code subset PreToolUse/PostToolUse/UserPromptSubmit) from
//      .claude/settings.json — bridged onto tools/pre-execute,
//      tools/post-execute and agent/pre-step (see src/hooks.js).
//   4. MCP servers from managed-mcp.json, .claude.json and <projectRoot>/.mcp.json
//      — mounted as dsh-mcp-client plugin instances at startup from the launch
//      workspace (see src/mcp.js and src/mcp-sources.js).
//
// Skill name flattening: .claude/skills/gitnexus/gitnexus-guide/SKILL.md →
// "gitnexus-gitnexus-guide" (DSH skill names must be kebab-case; the shipped
// provider is one-level only, we recurse up to 3 and join segments with '-').
//
// Commands: .claude/commands/commit-changes.md → skill "commit-changes",
// user-invocable forced true so `/commit-changes` works in the slash menu.
//
// Precedence (DSH registry semantics: candidates sort by rank ascending and
// duplicate skill names are first-wins — LOWER rank wins). The native ladder
// is project-dsh 100, project-agents 200, custom 300, user-dsh 400,
// user-agents 500, DSH bundled 600 (fixed BUNDLED_SKILL_RANK). This plugin
// emits project .claude at rank 50 and ~/.claude at rank 700, so conflicts
// resolve as: project .claude > DSH native (600) > ~/.claude.
//
// Rules are read once per session (cached per session cwd, from
// agent.session.header.cwd — NOT process.cwd(), the DSH process may be
// launched from anywhere). Editing a rule mid-session takes effect in the
// next session.

import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { prepareLlm, userMessage } from './llm-module.js';
import { discoverAgents, renderAgentContent } from './agents.js';
import {
  normalizeAliases,
  resolveCandidateName,
  warnUnmapped,
  withOriginalName,
} from './aliases.js';
import { registerHooks } from './hooks.js';
import { extraServers, loadMcpServers, mountMcpConfigs } from './mcp.js';
import { registerManagerCommands } from './commands.js';
import { filterCandidatesByState } from './inventory.js';
import { registerCompatibilityService } from './compat-service.js';
import { discoverPluginContent, readInstalledClaudePlugins, translatePluginMcp } from './plugins.js';
import {
  CLAUDE_COMPAT_SOURCE_KIND,
  findProjectRoot,
  findProjectRootSync,
  listMdFilesSync,
  parseFrontmatter,
  readTextSafe,
  resolveUserClaudeDir,
  validateClaudeLocationEnv,
  stringField,
} from './lib.js';

export const name = 'claude-compat';
export const inject = ['skills'];

// @deepseek-ai/schemastery is a peer. Importing it statically means a profile
// migrated with `autoInstallPeers: false` never reaches apply() (issue #15), and
// no plugin code can report that. Cordis treats a missing `Config` as "no schema"
// (`if (!runtime.Config) return config`), so this degrades to unvalidated config.
const z = await (async () => {
  try { return (await import('@deepseek-ai/schemastery')).default; }
  catch {
    console.warn('dsh-claude-compat: @deepseek-ai/schemastery is not installed, so plugin config is not validated. '
      + 'Run `npx dsh-claude-compat-doctor` to fix the profile.');
    return undefined;
  }
})();

export const Config = z === undefined ? undefined : z.object({
  projectRootMarkers: z.array(z.string()).default(['.git']),
  // DSH dedupes by rank ascending (lower wins). 50 beats the DSH-native
  // project roots (100/200) and the bundled root (600) — project .claude wins
  // every collision. 700 loses to bundled 600 — DSH native wins over
  // ~/.claude. Final priority: project .claude > DSH native > ~/.claude.
  skillRank: z.number().default(50),
  skillSource: z.string().default('project-claude'),
  userSkillRank: z.number().default(700),
  userSkillSource: z.string().default('user-claude'),
  // Unset by default so CLAUDE_CONFIG_DIR can apply (see resolveUserClaudeDir).
  userClaudeDir: z.string(),
  rulesMaxBytes: z.number().default(65536),
  userRulesMaxBytes: z.number().default(65536),
  enableRules: z.boolean().default(true),
  enableSkills: z.boolean().default(true),
  enableMcp: z.boolean().default(true),
  mcpFailOnStartupError: z.boolean().default(false),
  // A project .mcp.json is not the user's own file: its headersHelper runs, and its ${VAR}
  // reads credential variables, only when this is true.
  mcpTrustProjectConfig: z.boolean().default(false),
  enableHooks: z.boolean().default(true),
  // Node delays above 2147483647 ms fire after 1 ms, so a larger value kills hooks at once.
  hooksTimeoutMs: z.number().step(1).min(1).max(2147483647).default(60000),
  enableAgents: z.boolean().default(true),
  // Non-ASCII (e.g. Chinese) skill/command/agent names can never satisfy DSH's
  // kebab-case grammar, so they are dropped by the registry. `skillAliases`
  // maps the original name to an ASCII slug the registry accepts —
  // { "三脑": "san-nao" } — and the original name is kept at the front of the
  // description so the catalog still reads "san-nao: 三脑 — …". Aliased entries
  // keep their provider rank, so dedupe against DSH-native and ~/.agents names
  // behaves exactly like any other collision.
  skillAliases: z.dict(z.string()).default({}),
  aliasDescriptionPrefix: z.boolean().default(true),
  // Claude Code plugin-marketplace installs (~/.claude/plugins). Skills,
  // commands and agents surface at pluginSkillRank (750: the long tail —
  // everything else wins collisions). Plugin MCP servers are opt-in via
  // enablePluginMcp (mounting third-party MCP is a bigger trust step).
  enablePlugins: z.boolean().default(true),
  pluginSkillRank: z.number().default(750),
  pluginSkillSource: z.string().default('claude-plugin'),
  // Unset by default so CLAUDE_CODE_PLUGIN_CACHE_DIR can apply.
  pluginsRoot: z.string(),
  enablePluginMcp: z.boolean().default(false),
  // Print a one-shot "star it" nudge on the first activation (default true).
  enableStarNudge: z.boolean().default(true),
});

const STAR_URL = 'https://github.com/biedongbin/dsh-claude-compat';
// Module-level once-flag: nudge exactly once per process, on the first profile
// that activates the plugin, so it never repeats across restarts of the same
// session. Deliberately NOT persistent — a fresh process nudges again, which
// is the intended "did this help? star it" cadence without spamming.
let starNudged = false;

// Body of the reload-cc-plugins / reload-skills skills. Inline skill bodies
// travel in the locator (`{ kind: 'inline', body }`) — the DSH registry loads
// definitions exclusively through `provider.get(candidate)`, so the body must
// be reachable from the candidate itself, never from a closure or disk.
const RELOAD_BODY = `# Catalog reloaded ✅

The DSH skill catalog cache was just dropped and observers notified.
Freshly installed/removed skills are now visible in this session (the skill
picker refreshes automatically on the next catalog read).

Notes:
- New skills from \`/plugin install\` or edits under \`.claude\` are live now.
- MCP servers shipped by plugins still require a DSH restart (process-lifetime mount).
- \`/reload-cc-plugins\` and \`/reload-skills\` are aliases.`;

export function apply(ctx, config = {}) {
  try {
    return activate(ctx, config);
  } catch (error) {
    activation = {
      ok: false,
      at: new Date().toISOString(),
      error: { message: String(error?.message ?? error), stack: String(error?.stack ?? '') },
    };
    // The boot audit reports an inactive optional entry as one warning line at the
    // end of a long startup log, where nobody looks. This line carries the plugin's
    // own prefix, so it greps — and `status` returns the same object.
    console.error(`dsh-claude-compat: activation failed: ${activation.error.message}\n${activation.error.stack}`);
    throw error;
  }
}

// Last activation outcome. A failed apply() may have registered part of its
// surface before throwing (the compatibility service registers before the hook
// bridges), so `/api/claude-compat` can answer while the entry is dead. `status`
// reads this to tell those two states apart (issue #15).
let activation = { ok: true, at: new Date().toISOString(), error: undefined };

/** The last activation attempt; `ok: false` carries the message and stack. */
export function activationStatus() {
  return { ...activation };
}

// Every peer this plugin loads. All of them resolve lazily now, so a profile
// migrated with `autoInstallPeers: false` degrades a feature instead of killing
// the entry — but the user still needs to know which one is absent, so `status`
// reports resolvability.
// test/client-activation.test.js keeps this list equal to package.json's peers.
const PEERS = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-connection',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-mcp-client',
  '@deepseek-ai/dsh-sandbox',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-skill',
  '@deepseek-ai/schemastery',
];

/**
 * Resolve each peer to its URL, or to why it cannot be found. Resolution only —
 * nothing is imported, so this is safe to call from a status read.
 * @returns {Record<string, string|null>} absolute URL, or null when missing
 */
export function dependencyReport() {
  const report = {};
  for (const specifier of PEERS) {
    try { report[specifier] = import.meta.resolve(specifier); }
    catch (error) {
      report[specifier] = error?.code === 'ERR_MODULE_NOT_FOUND' ? null : String(error?.code ?? error?.message ?? error);
    }
  }
  return report;
}

function activate(ctx, config = {}) {
  activation = { ok: true, at: new Date().toISOString(), error: undefined };
  // A bad location variable disables the plugin with one clear message, not a
  // stack trace at the first catalog read.
  try {
    validateClaudeLocationEnv(config);
  } catch (error) {
    console.error(`dsh-claude-compat: not activated. ${error.message}`);
    activation = { ok: false, at: new Date().toISOString(), error: { message: error.message, stack: '' } };
    return;
  }
  // One-shot "found this useful? star it" nudge, surfaced exactly where the
  // value lands: the first profile activation of this process.
  try {
    if (config.enableStarNudge !== false && !starNudged) {
      starNudged = true;
      console.log(
        `\n⭐ dsh-claude-compat works for you?\n   Show some love: ${STAR_URL}\n`);
    }
  } catch { /* the nudge must never break plugin activation */ }

  // Warm the optional peer now: hooks fire long after activation, so the one
  // asynchronous import is settled by the time a message is built.
  void prepareLlm();

  let provider;
  if (config.enableSkills !== false) {
    ctx.skills.registerProvider((control) => {
      provider = new ClaudeCompatSkillProvider(ctx, control, config);
      return provider;
    });
  }
  // Management remains available when only the skill bridge is switched off.
  if (config.enablePluginManager !== false) {
    const invalidate = () => provider?.control?.invalidate();
    const manager = registerCompatibilityService(ctx, config, invalidate,
      { diagnostics: () => ({ activation: activationStatus(), deps: dependencyReport() }) });
    registerManagerCommands(ctx, config, () => provider, manager);
  }
  // The rules section registers first, and the hooks after it, so the order of their
  // pre-step listeners stays as it was. The rules section reports its files to the hooks.
  let hooks;
  if (config.enableRules !== false) {
    registerRulesSection(ctx, config, (agent, files) => hooks?.instructionsLoaded(agent, files));
  }
  if (config.enableHooks !== false) {
    hooks = registerHooks(ctx, config);
  }
  if (config.enableMcp !== false) {
    // Process-lifetime mount — deliberately NOT session-scoped (see src/mcp.js).
    mountMcp(ctx, config).catch((error) => {
      console.warn('dsh-claude-compat: MCP setup failed, so no MCP server from this step is mounted:', error?.message ?? error);
    });
  }
}

// Load the project, user and managed servers, then the opt-in plugin servers,
// and mount them together. A plugin server whose URL a higher source already
// uses is dropped, and managed-mcp.json turns plugin servers off.
async function mountMcp(ctx, config) {
  const loaded = await loadMcpServers(config);
  let extra = [];
  try {
    const pluginOn = config.enablePlugins !== false && config.enablePluginMcp === true && !loaded.exclusive;
    const plugin = pluginOn ? await pluginMcpServers(config, loaded.warns) : { servers: [], names: [] };
    extra = extraServers(loaded, plugin);
  } catch (error) {
    // The servers of the user still mount. Only the plugin servers are lost.
    loaded.warns.push(`plugin MCP servers are not mounted: ${error?.message ?? error}`);
  }
  loaded.warns.forEach((w) => console.warn(`dsh-claude-compat: MCP: ${w}`));
  await mountMcpConfigs(ctx, [...loaded.servers, ...extra]);
}

// Opt-in: translate every installed plugin's MCP config (see src/mcp.js). A
// manifest that is missing is skipped. One that cannot be read, or is not valid
// JSON, is reported with the reason. Returns { servers, names }, where names[i]
// is the name the user wrote for servers[i].
export async function pluginMcpServers(config, warns) {
  const servers = [];
  const names = [];
  for (const plugin of readInstalledClaudePlugins(config.pluginsRoot, config.userClaudeDir)) {
    const manifestPath = join(plugin.installPath, '.claude-plugin', 'plugin.json');
    let manifest = {};
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch (error) {
      // A plugin with no manifest can still have a .mcp.json at its root.
      if (error?.code !== 'ENOENT') {
        const why = error instanceof SyntaxError ? `is not valid JSON (${error.message})` : `cannot be read (${error?.code ?? error?.message})`;
        warns.push(`plugin ${plugin.key}: plugin.json ${why}, its MCP servers are skipped`);
        continue;
      }
    }
    const translated = translatePluginMcp(manifest, plugin.installPath, {
      failOnStartupError: config.mcpFailOnStartupError ?? false,
    });
    warns.push(...translated.warns.map((w) => `plugin ${plugin.key}: ${w}`));
    servers.push(...translated.servers);
    names.push(...(translated.names ?? []));
  }
  return { servers, names };
}

// ─── skill provider ──────────────────────────────────────────────────────────

class ClaudeCompatSkillProvider {
  constructor(ctx, control, config) {
    this.ctx = ctx;
    this.name = 'claude-compat';
    this.config = config;
    this.skillRank = config.skillRank ?? 50;
    this.source = config.skillSource ?? 'project-claude';
    this.userSkillRank = config.userSkillRank ?? 700;
    this.userSkillSource = config.userSkillSource ?? 'user-claude';
    this.userClaudeDir = resolveUserClaudeDir(config.userClaudeDir);
    this.aliases = normalizeAliases(config.skillAliases);
    this.aliasOptions = {
      aliases: this.aliases,
      tagOriginal: config.aliasDescriptionPrefix !== false,
    };
    this.control = control;
    control.signal.addEventListener('abort', () => {}, { once: true });
  }

  async list(options) {
    const cwd = options?.cwd;
    const candidates = [];
    // Project .claude needs a cwd to locate the project root; user ~/.claude
    // is cwd-independent (mirrors DSH's own user-dsh/user-agents roots, which
    // are scanned unconditionally).
    if (cwd !== undefined && cwd !== null) {
      const projectRoot = await findProjectRoot(cwd, this.config.projectRootMarkers);
      if (projectRoot !== undefined) {
        await this.addRootCandidates(candidates, join(projectRoot, '.claude'), this.source, this.skillRank);
      }
    }
    await this.addRootCandidates(candidates, this.userClaudeDir, this.userSkillSource, this.userSkillRank);
    if (this.config.enablePluginManager !== false) {
      candidates.push(this.managerSkillCandidate('cc-plugin',
        'Manage Claude Code plugins and marketplaces: list, install, uninstall, enable, disable, update, search.',
        'User wants to install, list, enable/disable, update, or uninstall Claude Code plugins, or manage plugin marketplaces. Usage: /cc-plugin, /cc-plugin <name>[@marketplace], /cc-plugin install|uninstall|enable|disable|update|search ..., /cc-plugin marketplace list|add|remove|update.',
        (await import('./plugin-manager.js')).PLUGIN_SKILL_BODY));
      candidates.push(this.reloadSkillDef('reload-cc-plugins',
        'Hot-reload the skill catalog: pick up newly installed/removed Claude Code plugin skills without a new session.'));
      candidates.push(this.reloadSkillDef('reload-skills',
        'Hot-reload the skill catalog (alias of /reload-cc-plugins).'));
      candidates.push(this.managerSkillCandidate('cc-resume',
        'Browse Claude Code sessions and ask DSH to read the selected source file, then summarize its background, task state and next steps.',
        'User wants to browse or read a Claude Code conversation in DSH. Usage: /cc-resume, /cc-resume list, /cc-resume resume <sessionId>.',
        (await import('./cc-resume-skill.mjs')).CC_RESUME_SKILL_BODY));
      candidates.push(this.managerSkillCandidate('cc-export',
        'Export DSH-native skills (.dsh/skills) into Claude Code .claude/skills format, closing the DSH → Claude loop.',
        'User wants to export DSH skills to Claude Code, or bridge DSH-native skills into .claude/skills. Usage: /cc-export list, /cc-export export [--overwrite].',
        (await import('./cc-export-skill.mjs')).CC_EXPORT_SKILL_BODY));
    }
    if (this.config.enablePlugins !== false) {
      const pluginCandidates = await discoverPluginContent(
        this.config.pluginsRoot, this.name, this.config.pluginSkillSource ?? 'claude-plugin',
        this.config.pluginSkillRank ?? 750,
        { enableAgents: this.config.enableAgents, userClaudeDir: this.config.userClaudeDir, ...this.aliasOptions });
      candidates.push(...pluginCandidates);
    }
    // Per-project DSH-side switches (.dsh/claude-compat-state.json): items the
    // user toggled off on the inventory page stay out of the catalog. Hot —
    // the inventory toggle invalidates the catalog, the next list() lands here.
    return filterCandidatesByState(candidates, options?.cwd, this.config);
  }

  // Invalidate fires when the definition is actually loaded (get()), not at
  // list() time — loading the reload skill IS the reload.
  reloadSkillDef(name, description) {
    return this.managerSkillCandidate(name, description, undefined, RELOAD_BODY, { invalidate: true });
  }

  managerSkillCandidate(name, description, whenToUse, body, { invalidate = false } = {}) {
    return {
      name,
      description,
      ...(whenToUse !== undefined ? { whenToUse } : {}),
      // Human entry is the native command (src/commands.js); keep the skill
      // model-invocable so the model can still load these instructions, but
      // out of the user's slash menu to avoid a double entry.
      invocation: { modelInvocable: true, userInvocable: false },
      provider: this.name,
      source: 'claude-compat-manager',
      rank: this.config.pluginManagerRank ?? 40,
      // kind: 'inline' makes provider.get() serve `body` directly instead of
      // reading a path from disk. No `path` — import.meta.url is a file:// URL
      // and the module source is not the skill body.
      locator: { kind: 'inline', body, invalidate },
    };
  }

  async addRootCandidates(candidates, claudeDir, source, rank) {
    const provider = this.name;
    const tasks = [discoverSkills(join(claudeDir, 'skills'), provider, source, rank, this.aliasOptions)];
    for (const [dir, fn] of [
      ['commands', discoverCommands],
      ['agents', discoverAgents],
    ]) {
      if (dir === 'agents' && this.config.enableAgents === false) continue;
      tasks.push(fn(join(claudeDir, dir), provider, source, rank, this.aliasOptions));
    }
    const batches = await Promise.all(tasks);
    for (const batch of batches) candidates.push(...batch);
  }

  async get(candidate) {
    const locator = candidate.locator;
    if (locator?.kind === 'inline') {
      // Inline manager skills (cc-plugin, reload-*, cc-resume, cc-export):
      // the body ships in the locator. Loading a reload skill IS the reload —
      // drop the catalog cache so the next list() recollects fresh state.
      // (Not in list(): that would fire on every catalog collection and
      // defeat the cache entirely.)
      if (locator.invalidate) {
        if (typeof this.control?.invalidate !== 'function') throw new Error('The skill catalog refresh control is unavailable.');
        await this.control.invalidate();
      }
      return {
        name: candidate.name,
        description: candidate.description,
        ...(candidate.whenToUse !== undefined ? { whenToUse: candidate.whenToUse } : {}),
        invocation: candidate.invocation,
        source: candidate.source,
        provider: this.name,
        content: locator.body,
      };
    }
    const raw = await readTextSafe(locator.path);
    if (raw === undefined) return undefined;
    const parsed = parseFrontmatter(raw);
    let content;
    if (candidate.agentTools !== undefined) {
      // Agent-backed candidate: lead the body with the delegation instruction.
      content = renderAgentContent(candidate, (parsed?.body ?? raw).trim());
    } else {
      content = parsed === undefined ? raw.trim() : parsed.body.trim();
    }
    return {
      name: candidate.name,
      description: candidate.description,
      ...(candidate.whenToUse !== undefined ? { whenToUse: candidate.whenToUse } : {}),
      invocation: candidate.invocation,
      source: candidate.source,
      provider: this.name,
      resourceBase: { kind: 'directory', path: locator.directory },
      path: locator.path,
      content,
    };
  }
}

// ─── discovery: <root>/.claude/skills (recursive, ≤3 levels) ─────────────────

export async function discoverSkills(rootDir, providerName, source, rank, aliasOptions) {
  const { readdir } = await import('node:fs/promises');
  const out = [];
  if (!(await pathExistsSafe(rootDir))) return out;
  await walk(rootDir, '', 0);
  return out;

  async function walk(dir, prefix, depth) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true, encoding: 'utf8' });
    } catch { return; }
    if (entries.some(e => e.isFile() && e.name === 'SKILL.md')) {
      const skillPath = join(dir, 'SKILL.md');
      const c = await parseSkillCandidateFile(
        skillPath, providerName, source, rank, prefix || undefined, aliasOptions);
      if (c !== undefined) out.push(c);
      return; // bundle — don't descend
    }
    if (depth >= 3) return;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue;
      const childPrefix = prefix ? `${prefix}-${entry.name}` : entry.name;
      await walk(join(dir, entry.name), childPrefix, depth + 1);
    }
  }
}

// ─── discovery: <root>/.claude/commands (flat) ───────────────────────────────

export async function discoverCommands(rootDir, providerName, source, rank, aliasOptions) {
  const { readdir } = await import('node:fs/promises');
  const out = [];
  if (!(await pathExistsSafe(rootDir))) return out;
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true, encoding: 'utf8' });
  } catch { return out; }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const path = join(rootDir, entry.name);
    const stem = entry.name.slice(0, -3);
    const resolved = resolveCandidateName([stem], aliasOptions?.aliases);
    if (resolved === undefined) {
      warnUnmapped('command', stem, path);
      continue;
    }
    const raw = await readTextSafe(path);
    if (raw === undefined) continue;
    const parsed = parseFrontmatter(raw);
    const baseDescription = parsed === undefined ? stem : (stringField(parsed.data, 'description') ?? stem);
    out.push({
      name: resolved.name,
      description: aliasOptions?.tagOriginal === false
        ? baseDescription
        : withOriginalName(baseDescription, resolved.original),
      invocation: { modelInvocable: true, userInvocable: true },
      provider: providerName,
      source,
      rank,
      locator: { path, directory: rootDir },
      resourceBase: { kind: 'directory', path: rootDir },
      path,
    });
  }
  return out;
}

async function parseSkillCandidateFile(path, providerName, source, rank, flatName, aliasOptions) {
  const raw = await readTextSafe(path);
  if (raw === undefined) return undefined;
  const parsed = parseFrontmatter(raw);
  if (parsed === undefined) return undefined;
  const fmName = stringField(parsed.data, 'name');
  const description = stringField(parsed.data, 'description');
  if (description === undefined) return undefined;
  // Prefer frontmatter name when it is a valid kebab-case skill name. Some Claude
  // skills use names with ':' or other chars DSH rejects (e.g.
  // "salus:ai-robot-coding-env-check"); for those, fall back to the flattened
  // directory name, which is virtually always kebab-case. Names that are not
  // kebab-case at all (e.g. Chinese) can still be surfaced through an explicit
  // `skillAliases` mapping — see src/aliases.js.
  const resolved = resolveCandidateName([fmName, flatName], aliasOptions?.aliases);
  if (resolved === undefined) {
    warnUnmapped('skill', fmName ?? flatName ?? path, path);
    return undefined;
  }
  let invocation;
  try { invocation = parseInvocationPolicy(parsed.data); }
  catch { invocation = { modelInvocable: true, userInvocable: true }; }
  const whenToUse = stringField(parsed.data, 'whenToUse');
  return {
    name: resolved.name,
    description: aliasOptions?.tagOriginal === false
      ? description
      : withOriginalName(description, resolved.original),
    ...(whenToUse !== undefined ? { whenToUse } : {}),
    invocation,
    provider: providerName,
    source,
    rank,
    locator: { path, directory: dirname(path) },
    resourceBase: { kind: 'directory', path: dirname(path) },
    path,
  };
}

// ─── rules section ───────────────────────────────────────────────────────────

function registerRulesSection(ctx, config, onLoaded) {
  const maxBytes = config.rulesMaxBytes ?? 65536;
  // Cache built messages per session cwd — building reads ~13 files, and
  // pre-step fires every step.
  const cache = new Map();
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const decision = await next();
    if (decision.kind !== 'enter') return decision;
    const present = (list) => list.some((m) => m?.source?.kind === CLAUDE_COMPAT_SOURCE_KIND);
    // The event log is private: exact lookup is eventAt(seq), the same API dsh
    // core uses for its own surface scans.
    const alreadyInjected = present(messages)
      || present(decision.messages)
      || agent.session.surface.nodes.some((seq) => {
        const event = agent.session.eventAt?.(seq);
        return event?.type === 'user/message'
          && event.data?.source?.kind === CLAUDE_COMPAT_SOURCE_KIND;
      });
    if (alreadyInjected) return decision;
    // Session cwd, NOT process.cwd() — the DSH process may be launched from
    // anywhere (e.g. the profile dir); the workspace is per-session. Same
    // source of truth as dsh-agent-instructions.
    const cwd = agent.session.header?.cwd ?? process.cwd();
    if (!cache.has(cwd)) {
      const { text, files } = buildRulesText(cwd, config, maxBytes);
      // Rules are read once per directory for the life of the process, also when there are none.
      // Claude Code's mechanism (leaked source, api.ts prependUserContext):
      // rules as ONE user-role <system-reminder> message at the very front
      // of the message array. Not in system prompt.
      const message = text === ''
        ? undefined
        : userMessage({
          content: [{ type: 'text', text }],
          source: { kind: CLAUDE_COMPAT_SOURCE_KIND, form: 'rules' },
        });
      cache.set(cwd, { files, message });
    }
    const { files, message } = cache.get(cwd);
    if (message === undefined) return decision;
    onLoaded?.(agent, files);
    return {
      kind: 'enter',
      messages: decision.messages.toSpliced(0, 0, message),
    };
  });
}

function buildRulesText(cwd, config, maxBytes) {
  const parts = [];
  const loaded = [];
  const seen = new Set();
  const pushRoot = (rootDir, cap, scope) => {
    let remaining = cap;
    const files = listMdFilesSync(rootDir);
    for (const f of files) {
      const basename = f.split('/').pop();
      if (seen.has(basename)) continue; // higher-priority root already included
      let raw;
      try { raw = readFileSync(f, 'utf8'); } catch (error) {
        console.warn(`dsh-claude-compat: cannot read rules file ${f} (${error?.code ?? error?.message}); skipped`);
        continue;
      }
      const chunk = `## ${basename}\n\n${raw.trim()}\n`;
      if (chunk.length > remaining) {
        console.warn(`dsh-claude-compat: rules file ${f} does not fit the rules size cap; it and the later ${scope.toLowerCase()} rules are skipped`);
        break;
      }
      remaining -= chunk.length;
      seen.add(basename);
      parts.push(chunk);
      loaded.push({ path: f, scope });
    }
  };
  // Project .claude/rules first: wins same-name collisions against ~/.claude.
  const projectRoot = findProjectRootSync(cwd, config.projectRootMarkers);
  if (projectRoot !== undefined) {
    pushRoot(join(projectRoot, '.claude', 'rules'), maxBytes, 'Project');
  }
  pushRoot(join(resolveUserClaudeDir(config.userClaudeDir), 'rules'), config.userRulesMaxBytes ?? maxBytes, 'User');
  if (parts.length === 0) return { text: '', files: loaded };
  // Exact envelope Claude Code uses in prependUserContext (api.ts):
  // user-role <system-reminder> with "# claudeMd" framing.
  const text = `<system-reminder>
As you answer the user's questions, you can use the following context:
# claudeMd
${parts.join('\n')}
      </system-reminder>`;
  return { text, files: loaded };
}

// ─── helpers ─────────────────────────────────────────────────────────────────

async function pathExistsSafe(path) {
  try { await stat(path); return true; } catch { return false; }
}

function parseInvocationPolicy(data) {
  const miv = data['disable-model-invocation'];
  const uiv = data['user-invocable'];
  return {
    modelInvocable: !truthy(miv),
    userInvocable: uiv === undefined ? true : truthy(uiv),
  };
}

function truthy(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.toLowerCase();
    return s === 'true' || s === 'yes' || s === 'on' || s === '1';
  }
  if (typeof v === 'number') return v !== 0;
  return false;
}