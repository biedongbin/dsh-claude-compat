// dsh-claude-compat: Claude Code hooks bridged onto DSH.
//
// Hooks are read from ~/.claude/settings.json and <projectRoot>/.claude/settings.json. The project
// root follows the session directory, and falls back to the directory DSH started in.
// The project file is applied last, so its entry wins when both are identical.
// Handler types: command (/bin/sh -c, or direct with `args`), http, mcp_tool,
// prompt, agent. Hooks get a Claude-style JSON payload. Decisions follow Claude
// Code semantics (see src/hook-output.js). A hook that times out, cannot start,
// or exits with another code counts as failed: it is logged with its reason and
// allows the action, unless `onFailure` is "block".
//
// Layout: hook-events.js (event table), hook-spec.js (parsing), hook-handlers.js
// (runners), hook-output.js (decisions), hook-engine.js (runs one event), and
// the hook-bridge-*.js files (one DSH extension point each).

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_EVENTS, UNSUPPORTED_EVENTS } from './hook-events.js';
import { createHookEngine } from './hook-engine.js';
import { registerConfigHooks } from './hook-bridge-config.js';
import { registerFeedHooks } from './hook-bridge-feed.js';
import { registerFileHooks } from './hook-bridge-files.js';
import { createInstructionsNotifier } from './hook-bridge-instructions.js';
import { registerModelHooks } from './hook-bridge-model.js';
import { registerTeamHooks } from './hook-bridge-team.js';
import { registerAgentHooks } from './hook-bridge-agent.js';
import { registerMessageHooks } from './hook-bridge-messages.js';
import { registerNotificationHooks } from './hook-bridge-notify.js';
import { registerPermissionHooks } from './hook-bridge-permissions.js';
import { registerTaskHooks } from './hook-bridge-tasks.js';
import { registerSessionHooks } from './hook-bridge-session.js';
import { registerToolHooks } from './hook-bridge-tools.js';
import { createModelRunners } from './hook-runners-model.js';
import { createSupport } from './hook-support.js';
import { parseHookHandler } from './hook-spec.js';
import { findProjectRootSync, resolveUserClaudeDir } from './lib.js';

export { compileMatcher } from './hook-engine.js';

/**
 * The settings files that hooks come from, in the order they apply: user, project,
 * then project-local. A later file wins when two entries are identical.
 * @param {object} config plugin config
 * @param {string} [cwd] the directory to resolve the project root from; the directory DSH started
 *   in by default. A session resolves from its own directory instead.
 * @returns {{path: string, source: string}[]}
 */
export function settingsFiles(config, cwd = process.cwd()) {
  const files = [{ path: join(resolveUserClaudeDir(config.userClaudeDir), 'settings.json'), source: 'user_settings' }];
  const root = findProjectRootSync(cwd, config.projectRootMarkers);
  if (root !== undefined) {
    files.push({ path: join(root, '.claude', 'settings.json'), source: 'project_settings' });
    files.push({ path: join(root, '.claude', 'settings.local.json'), source: 'local_settings' });
  }
  return files;
}

// Combined hooks map. A later file wins same (event, matcher, handler) keys. The project is the one
// that DSH started in by default; a session resolves from its own directory instead (see
// createSessionHooks).
export function loadHookSettings(config, cwd = process.cwd()) {
  const combined = {};
  const projectDir = findProjectRootSync(cwd, config.projectRootMarkers) ?? cwd;
  for (const { path } of settingsFiles(config, cwd)) applySettingsFile(combined, path, projectDir);
  return combined;
}

/**
 * Hooks for one agent: the user settings plus the project settings of the agent's own directory.
 * A DSH session carries a cwd, and can sit in a different project from the directory DSH started
 * in, so the project root resolves per session instead of once at startup. Events without an agent
 * keep the startup set. Results are cached per project root, and the cache refreshes when any of
 * the settings files changes.
 * @param {object} config plugin config
 * @param {{cwd(agent: object): string}} support the agent support surface
 * @returns {{hooksFor(spec: object): object[] | undefined}}
 */
export function createSessionHooks(config, support) {
  const cache = new Map();
  const stampOf = (file) => {
    try {
      const stat = statSync(file.path);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return 'missing';
    }
  };
  return {
    hooksFor(spec) {
      if (spec?.agent === undefined) return undefined;
      const cwd = support.cwd(spec.agent);
      const root = findProjectRootSync(cwd, config.projectRootMarkers) ?? cwd;
      const files = settingsFiles(config, cwd);
      const signature = files.map(stampOf).join('|');
      const hit = cache.get(root);
      if (hit !== undefined && hit.signature === signature) return hit.hooks;
      const hooks = Object.values(loadHookSettings(config, cwd));
      cache.set(root, { signature, hooks });
      return hooks;
    },
  };
}

function warnAt(path, message) {
  console.warn(`dsh-claude-compat: ${message} (${path})`);
}

function applySettingsFile(combined, path, projectDir) {
  let raw;
  try { raw = readFileSync(path, 'utf8'); } catch (error) {
    // A missing file is normal. Any other failure drops every hook of the file, so it is logged.
    if (error?.code !== 'ENOENT') warnAt(path, `cannot read the settings file (${error?.code ?? error?.message}); its hooks are not loaded`);
    return;
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch (error) {
    warnAt(path, `unparseable settings.json (${error.message}); its hooks are not loaded`);
    return;
  }
  const hooks = parsed?.hooks;
  if (hooks !== undefined && (typeof hooks !== 'object' || hooks === null || Array.isArray(hooks))) {
    warnAt(path, '"hooks" must be an object keyed by event name, skipped');
    return;
  }
  if (hooks === undefined) return;
  for (const [eventName, entries] of Object.entries(hooks)) {
    // An own key only: `constructor` or `__proto__` must not find a member of Object.prototype.
    const event = Object.hasOwn(CLAUDE_EVENTS, eventName) ? CLAUDE_EVENTS[eventName] : undefined;
    if (event === undefined) {
      warnAt(path, `hook event "${eventName}" is not a Claude Code event, skipped`);
      continue;
    }
    if (UNSUPPORTED_EVENTS.has(event)) {
      warnAt(path, `hook event "${eventName}" cannot run in DSH: ${UNSUPPORTED_EVENTS.get(event)}`);
      continue;
    }
    if (!Array.isArray(entries)) {
      warnAt(path, `hooks.${eventName} must be a list, skipped`);
      continue;
    }
    for (const entry of entries) addEntry(combined, { path, event, projectDir }, entry);
  }
}

function addEntry(combined, scope, entry) {
  if (typeof entry !== 'object' || entry === null || !Array.isArray(entry.hooks)) {
    warnAt(scope.path, 'malformed hook entry skipped');
    return;
  }
  if (entry.matcher !== undefined && typeof entry.matcher !== 'string') {
    warnAt(scope.path, 'hook matcher must be a string; entry skipped');
    return;
  }
  const matcher = entry.matcher ?? '.*';
  for (const raw of entry.hooks) addHandler(combined, { ...scope, matcher }, raw);
}

function addHandler(combined, scope, raw) {
  const result = parseHookHandler(raw, { event: scope.event, projectDir: scope.projectDir });
  if (!result.ok) {
    warnAt(scope.path, `hook skipped: ${result.reason}`);
    return;
  }
  for (const note of result.notes) warnAt(scope.path, `hook note: ${note}`);
  const key = `${scope.event}\u0000${scope.matcher}\u0000${JSON.stringify(result.handler)}`;
  combined[key] = { event: scope.event, matcher: scope.matcher, ...result.handler };
}

/**
 * Load the hook settings and register one DSH listener per event in use.
 * @param {object} ctx DSH plugin context
 * @param {object} config plugin config
 * @param {{runners?: object, intervalMs?: number}} [options] runner overrides and the file
 *   poll interval, for tests
 * @returns {{engine: object, instructionsLoaded: Function}} the engine, and the function
 *   that the rules loader calls
 */
export function registerHooks(ctx, config, { runners, intervalMs } = {}) {
  const hooks = Object.values(loadHookSettings(config));
  const support = createSupport(ctx);
  const sessionHooks = createSessionHooks(config, support);
  const engine = createHookEngine({
    hooks,
    hooksFor: (spec) => sessionHooks.hooksFor(spec),
    config,
    runners: { ...createModelRunners(ctx, support), ...runners },
    isMuted: support.isHookAgent,
    rewake: (agent) => support.rewake(agent),
    track: support.track,
  });
  if (typeof ctx.effect === 'function') {
    // A hook that is still running when the plugin unloads finishes first.
    ctx.effect(() => () => support.drain(), 'dsh-claude-compat: drain hook runs');
  }
  // The file watcher registers first: it installs `support.files`, which the session and
  // feed hooks use.
  ctx.on('agent/disposed', ({ agent }) => support.forget(agent));
  registerFileHooks(ctx, engine, support, { intervalMs });
  registerToolHooks(ctx, engine, support);
  registerSessionHooks(ctx, engine, support);
  registerPermissionHooks(ctx, engine, support);
  registerTaskHooks(ctx, engine, support);
  const messages = registerMessageHooks(ctx, engine, support);
  registerAgentHooks(ctx, engine, support, messages);
  registerNotificationHooks(ctx, engine, support);
  registerFeedHooks(ctx, engine, support);
  registerModelHooks(ctx, engine, support);
  registerTeamHooks(ctx, engine, support);
  registerConfigHooks(ctx, engine, support, { files: settingsFiles(config), intervalMs });
  return { engine, support, instructionsLoaded: createInstructionsNotifier(engine, support) };
}
