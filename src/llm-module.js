// dsh-claude-compat: the one place that touches @deepseek-ai/dsh-llm.
//
// dsh-llm is a PEER. A profile migrated with `autoInstallPeers: false` (pnpm)
// does not install peers, and a module-level import failure kills the whole
// entry before apply() ever runs — no plugin code can report it (issue #15,
// layer 1). Resolving it lazily turns "the plugin is dead" into "one feature
// logs a warning and uses an equivalent local builder".
//
// The fallback is faithful, not invented: createUserMessage() in dsh-llm is
// `deepFreeze(structuredClone({ ...input, id: randomUUID(), role: 'user' }))`,
// and dsh-brand's brandString() is the identity function at runtime, so this
// produces the same message a host with the peer would.

import { randomUUID } from 'node:crypto';

let builder;
let warned = false;

/**
 * Resolve the peer once. Called from activation (fire and forget) and awaited by
 * the rules section before it builds a message, so the normal path always uses
 * the host's builder.
 * @returns {Promise<boolean>} whether the real builder is available
 */
export async function prepareLlm() {
  if (builder !== undefined) return true;
  try {
    const module = await import('@deepseek-ai/dsh-llm');
    if (typeof module.createUserMessage === 'function') builder = module.createUserMessage;
  } catch { /* a missing peer is the case this module exists for */ }
  return builder !== undefined;
}

/** Whether the host's createUserMessage is in use; surfaced by the status action. */
export function llmReady() {
  return builder !== undefined;
}

/**
 * Build one user-role message, through the host's builder when it is available.
 * @param {{content: unknown[], source?: object}} input message content and producer source
 * @returns {object} a frozen user message
 */
export function userMessage(input) {
  if (builder !== undefined) return builder(input);
  if (!warned) {
    warned = true;
    console.warn('dsh-claude-compat: @deepseek-ai/dsh-llm is not installed, so messages are built locally. '
      + 'Rules and hook context still work; run `npx dsh-claude-compat-doctor` to fix the profile.');
  }
  return freeze(structuredClone({ ...input, id: randomUUID(), role: 'user' }));
}

function freeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) freeze(value[key]);
  return Object.freeze(value);
}
