// dsh-claude-compat: runs the hooks configured for one event and folds their
// results into one outcome. The DSH bridges (src/hook-bridge-*.js) call
// `engine.fire(...)` at a DSH extension point and map the outcome onto a DSH
// decision.

import { NO_ONFAILURE_EVENTS } from './hook-events.js';
import { runHandler } from './hook-handlers.js';
import { interpretRun, mergeOutcomes } from './hook-output.js';
import { denyRun } from './hook-verdict.js';
import { claudeToolName, matchIfRule } from './hook-spec.js';

// A matcher with only these characters is an exact name, or a list of exact names.
// StopFailure and FileChanged use the narrower set: no hyphen, space or comma.
const EXACT_LIST = /^[A-Za-z0-9_\- ,|]*$/;
const EXACT_LIST_NARROW = /^[A-Za-z0-9_|]*$/;
const NARROW_EVENTS = new Set(['stop-failure', 'file-changed']);

// A `*` that follows no regular-expression atom of its own (`.`, `]`, `)`) is the glob wildcard.
const GLOB_STAR = /(?<![.\])])\*/;

// The glob form of a matcher: `*` is any run of characters, `|` alternates, and the whole name
// must match. Earlier versions read every matcher this way, so a guard such as `mcp__*__delete`
// keeps matching.
function globPredicate(matcher) {
  try {
    const parts = matcher.split('|').map((part) => part.trim().split('*').join('.*'));
    const glob = new RegExp(`^(?:${parts.join('|')})$`);
    return (name) => glob.test(name);
  } catch {
    return undefined;
  }
}

/**
 * Compile a Claude Code hook matcher into a predicate on the event subject.
 * "*", an empty string, and a blank string match everything. A matcher of letters,
 * digits, `_`, `-`, space, `,` and `|` is a list of exact names. Any other matcher
 * is an unanchored JavaScript regular expression. A regular expression that does not
 * parse never matches, and its predicate has an `invalid` message. A matcher that is
 * not a string never matches.
 * @param {unknown} matcher
 * @param {{narrow?: boolean}} [options] `narrow` for the events that accept only `|`
 * @returns {((name: string) => boolean) & {invalid?: string}}
 */
export function compileMatcher(matcher, { narrow = false } = {}) {
  if (typeof matcher !== 'string') return () => false;
  if (matcher.trim() === '' || matcher === '*') return () => true;
  if ((narrow ? EXACT_LIST_NARROW : EXACT_LIST).test(matcher)) {
    const names = matcher.split(narrow ? '|' : /[|,]/).map((name) => name.trim());
    return (name) => names.includes(name);
  }
  const glob = GLOB_STAR.test(matcher) ? globPredicate(matcher) : undefined;
  try {
    const pattern = new RegExp(matcher);
    return glob === undefined ? (name) => pattern.test(name) : (name) => pattern.test(name) || glob(name);
  } catch (error) {
    if (glob !== undefined) return glob;
    const never = () => false;
    never.invalid = error.message;
    return never;
  }
}

const DEFAULT_TIMEOUT_MS = 60_000;
const TYPE_TIMEOUT_MS = { prompt: 30_000, agent: 60_000 };

// Log text for a failed run: the reason, the hook, and the end of its output.
function failureText(run, hook) {
  const tail = (run.stderr ?? '').trim() || run.stdout.trim();
  const label = hook.command ?? hook.url ?? hook.tool ?? hook.prompt?.slice(0, 40) ?? hook.type;
  return `${run.reason}: ${label}${tail === '' ? '' : ` (output: ${tail.slice(-500)})`}`;
}

// `onFailure: "block"` makes a failed hook block the event. Exit code 2 does that on
// most events. PermissionRequest ignores exit code 2, so it gets a deny decision.
function applyOnFailure(run, hook, event) {
  if (!run.failed || hook.onFailure !== 'block' || NO_ONFAILURE_EVENTS.has(event)) return run;
  const label = hook.command ?? hook.url ?? hook.tool ?? hook.type;
  const message = `hook failed (${run.reason}): ${label}`;
  if (event === 'permission-request') return denyRun(message);
  return { exitCode: 2, stdout: message, failed: false };
}

/**
 * Build the engine for one set of configured hooks.
 * @param {{hooks: object[], config: object, runners?: object, isMuted?: (agent: object) => boolean,
 *   rewake?: (agent: object) => Function | undefined}} options
 *   `hooks` are the records from loadHookSettings. `runners` overrides the runner of a handler
 *   type (the types that need DSH, and tests). An `agent` hook does not run for an agent that
 *   `isMuted` names, so an agent hook cannot start itself again. Every other hook still runs there,
 *   so a deny guard also applies to the tools of a verifier subagent. `hooksFor(spec)` optionally
 *   resolves the hook set per event, because a session can sit in another project; undefined falls
 *   back to `hooks`.
 */
export function createHookEngine({ hooks: initial, hooksFor, config, runners, isMuted, rewake, track = (promise) => promise }) {
  const hooks = initial;

  // The hook set for one fire: a deployment resolves hooks per session (per-session project root),
  // and the resolver returns the records for this fire or undefined to use the startup set.
  function setFor(spec) {
    if (hooksFor === undefined) return hooks;
    const resolved = hooksFor(spec);
    return Array.isArray(resolved) ? resolved : hooks;
  }

  const matchers = new Map();

  // One predicate per (event, matcher), built once. A pattern that does not parse is reported once.
  function matcherFor(hook) {
    const key = `${hook.event}\u0000${hook.matcher}`;
    if (!matchers.has(key)) {
      const predicate = compileMatcher(hook.matcher, { narrow: NARROW_EVENTS.has(hook.event) });
      if (predicate.invalid !== undefined) {
        console.warn(`dsh-claude-compat: ${hook.event} matcher /${hook.matcher}/ is not a valid regular expression (${predicate.invalid}); its hooks never run`);
      }
      matchers.set(key, predicate);
    }
    return matchers.get(key);
  }

  // DSH names its built-in tools in lower case (`bash`) and Claude Code hooks use `Bash`, so the
  // matcher of a tool event may match either name.
  function subjectMatches(hook, spec) {
    const subject = spec.subject ?? '';
    const matches = matcherFor(hook);
    return matches(subject) || (spec.tool !== undefined && matches(claudeToolName(subject)));
  }

  // An event with no subject (Stop, UserPromptSubmit, ...) takes no matcher. Claude Code ignores
  // a matcher there, so the hook always runs.
  function eligible(event, spec, muted) {
    return setFor(spec).filter((hook) => {
      if (hook.event !== event) return false;
      if (spec.subject !== undefined && !subjectMatches(hook, spec)) return false;
      if (muted && hook.type === 'agent') return false;
      if (hook.ifRule === undefined) return true;
      return spec.tool !== undefined && matchIfRule(hook.ifRule, spec.tool.name, spec.tool.input);
    });
  }

  // A hook's own timeout always wins. Claude Code lowers the default for some
  // events (`spec.defaultMs`). The model-backed types keep their own defaults.
  function timeoutFor(hook, spec) {
    if (hook.timeoutMs !== undefined) return hook.timeoutMs;
    if (hook.type in TYPE_TIMEOUT_MS) return TYPE_TIMEOUT_MS[hook.type];
    return spec.defaultMs ?? config.hooksTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  // A runner never rejects, but a bug in one must not take the DSH event down with it.
  async function runOne(hook, spec) {
    try {
      const run = await runHandler(hook, JSON.stringify(spec.payload), {
        timeoutMs: timeoutFor(hook, spec),
        runners,
        event: hook.event,
        agent: spec.agent,
      });
      // A runner may leave out the streams. The output rules read both as text.
      return { stdout: '', stderr: '', ...run };
    } catch (error) {
      return { exitCode: 1, stdout: '', stderr: '', failed: true, reason: `hook runner error: ${error?.message ?? error}` };
    }
  }

  // `async` hooks run in the background. They cannot change the decision, so
  // their failures are logged here. `asyncRewake` also reports exit 2.
  function runInBackground(hook, spec, claudeName) {
    track(runOne(hook, spec).then((run) => {
      if (run.failed) {
        console.warn(`dsh-claude-compat: async ${claudeName} hook failed, ${failureText(run, hook)}`);
      } else if (run.exitCode === 2 && hook.asyncRewake && spec.rewake !== undefined) {
        spec.rewake((run.stderr ?? '').trim() || run.stdout.trim());
      } else if (run.exitCode === 2) {
        console.warn(`dsh-claude-compat: async ${claudeName} hook exit 2 cannot block, ignored`);
      }
    }).catch((error) => {
      console.warn(`dsh-claude-compat: async ${claudeName} hook failed: ${error?.message ?? error}`);
    }));
  }

  // An invalid pattern is reported now, not at the first event: until then its guard looks active.
  for (const hook of hooks) matcherFor(hook);

  return {
    has(event) {
      // With a per-session resolver any session can carry a hook for any event, so the bridges
      // register their listeners without consulting the startup set.
      return hooksFor !== undefined || hooks.some((hook) => hook.event === event);
    },

    /** The events that at least one hook uses. */
    events() {
      return new Set(hooks.map((hook) => hook.event));
    },

    /** The distinct matchers that the hooks of `event` use. */
    matchers(event) {
      return [...new Set(hooks.filter((hook) => hook.event === event).map((hook) => hook.matcher))];
    },

    /**
     * Run every hook for `event` that matches. Hooks run one after another in
     * config order.
     * @param {string} event internal event name
     * @param {string} claudeName Claude event name, for the logs and the output check
     * @param {{subject?: string, tool?: {name: string, input: unknown}, payload: object,
     *   agent?: object, defaultMs?: number}} spec what to match and what to
     *   send. `agent` is the agent that the event is about.
     * @returns {Promise<object>} merged outcome (see src/hook-output.js)
     */
    async fire(event, claudeName, request) {
      // `asyncRewake` steers the agent of the event, so the engine reads it from there.
      const spec = { ...request, rewake: rewake?.(request.agent) };
      // An agent hook does not run in an agent that an agent hook started, so it cannot start
      // itself again. The other types cannot recurse, and a deny guard must still see the tool
      // calls of that subagent: DSH cannot limit it to read-only tools.
      const muted = spec.agent !== undefined && isMuted?.(spec.agent) === true;
      const outcomes = [];
      for (const hook of eligible(event, spec, muted)) {
        if (hook.async) {
          runInBackground(hook, spec, claudeName);
          continue;
        }
        const run = await runOne(hook, spec);
        if (run.failed) console.warn(`dsh-claude-compat: ${claudeName} hook failed, ${failureText(run, hook)}`);
        let outcome = interpretRun(event, claudeName, applyOnFailure(run, hook, event));
        // `onFailure: "block"` also covers output that the event cannot use, so a guard that
        // prints a malformed decision does not fail open.
        if (outcome.invalid !== undefined && !outcome.blocked && !outcome.stopped && hook.onFailure === 'block') {
          outcome = interpretRun(event, claudeName, applyOnFailure({ ...run, failed: true, reason: outcome.invalid }, hook, event));
        }
        for (const problem of [outcome.invalid, ...outcome.problems]) {
          if (problem !== undefined) console.warn(`dsh-claude-compat: ${claudeName} hook output: ${problem}`);
        }
        outcomes.push(outcome);
      }
      return mergeOutcomes(outcomes);
    },
  };
}
