// dsh-claude-compat: helpers for the DSH runtime this plugin loads into.
//
// Supported window: DSH >= 0.3.0-rc.2 < 0.4.0-0 (see `engines.dsh`). Only the
// current published release is supported — `0.3.0-rc.2` at this release — so no
// branch here reaches back past the 0.3.0 line's batch contracts.
//
// Cordis 4 resolves `ctx.<service>` only for a service the plugin declared in
// its `inject` list. Reading any other service as a property throws `cannot get
// property "<name>" without inject` — and it throws while the property is read,
// so `ctx.foo?.bar?.()` cannot guard it. The inject-free lookup is
// `ctx.get(name)`, which returns undefined when the service is absent and
// therefore keeps this plugin's optional dependencies optional (see src/index.js:
// `inject` is only `skills`).

/**
 * Read a service without requiring it in `inject`.
 *
 * `ctx.get(name)` is the inject-free lookup on every supported host. The property
 * read is not a compatibility branch for old releases: it also serves a plain
 * context object (nested scopes and the test doubles here), where there is no
 * `get`. Both paths are guarded, because a Cordis property read for a service
 * outside `inject` throws while it is evaluated.
 * @param {object} ctx DSH plugin context
 * @param {string} name service name
 * @returns {any} the service, or undefined when it is not provided
 */
export function serviceOf(ctx, name) {
  if (ctx === undefined || ctx === null) return undefined;
  try {
    const viaGet = ctx.get?.(name);
    if (viaGet !== undefined) return viaGet;
  } catch { return undefined; }
  try { return ctx[name]; } catch { return undefined; }
}

/** Same as {@link serviceOf}; the name marks a read that may legitimately be absent. */
export const safeServiceOf = serviceOf;

/**
 * Execute one tool call through the DSH tool executor.
 *
 * 0.3.0 keeps the batch input (`{ calls, signal, agent }`) and pairs each
 * settlement by callId, but drops `setExecutor`: the caller names no executor
 * and the tool service resolves a root registry installed with `setRoot`. A
 * host without that contract is reported instead of being guessed around.
 * @param {object} tools the ctx tool service
 * @param {{type: string, id: string, name: string, arguments: string}} call wire-format call
 * @param {{signal?: AbortSignal, agent?: object}} options runner options
 * @returns {Promise<object|undefined>} one tool execution result
 */
export async function executeToolCall(tools, call, options = {}) {
  if (tools == null || typeof tools.execute !== 'function') {
    throw new Error('the DSH tool service is not available');
  }
  // Probe the capability rather than the version: neither a thrown error nor an
  // isError result is permission to execute the same call again.
  // setRoot is only the capability marker for the 0.3.0 root-registry contract;
  // the plugin never selects a root itself, and a host without a mounted root
  // still reports ToolRegistryUnavailableError from execute.
  if (typeof tools.setRoot !== 'function') {
    throw new Error('unsupported DSH tool executor; this plugin supports DSH >=0.3.0-rc.2 <0.4.0-0');
  }
  const outcome = await tools.execute({ calls: [call], ...options });
  return outcome?.results?.find((entry) => entry.callId === call.id)?.result;
}

/**
 * Resolve BlockAssembler at use time. Both supported releases export it;
 * deferred loading keeps an unavailable model service local to prompt hooks.
 * @returns {Promise<object>} a BlockAssembler instance
 */
export async function createBlockAssembler() {
  const module = await import('@deepseek-ai/dsh-llm');
  const Assembler = module.BlockAssembler;
  if (typeof Assembler !== 'function') {
    throw new Error('this DSH version does not export BlockAssembler; prompt hooks need a newer DSH');
  }
  return new Assembler();
}

/**
 * Resolve the RPC request schema at use time. Both supported releases export
 * it; when the optional module is unavailable the caller retains its method check.
 * @returns {Promise<object|undefined>}
 */
export async function loadClientRequestSchema() {
  try {
    const module = await import('@deepseek-ai/dsh-client-connection');
    return module.clientRequestSchema;
  } catch {
    return undefined;
  }
}
