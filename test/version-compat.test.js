// Pin the supported DSH window and the one tool contract that window has.
//
// Policy: only the current published release is supported, so the tool executor
// is the 0.3.0 root-based batch contract and nothing else. `engines.dsh` starts at
// 0.3.0-rc.2; a host below that is reported as unsupported instead of being
// guessed around. `npm run check:runtimes` probes that release for every symbol
// this plugin calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { executeToolCall } from '../src/compat.js';

const CALL = { type: 'tool-call', id: 'call-1', name: 'echo', arguments: '{"text":"hi"}' };
const batch = (execute) => ({ setRoot() {}, execute });

test('batch contract matches callId and preserves wire arguments, scope and signal', async () => {
  const options = { agent: { id: 'agent' }, signal: new AbortController().signal };
  let executions = 0;
  const result = { content: [{ type: 'text', text: 'ok' }] };
  const tools = batch(async (request) => {
    executions++;
    assert.deepEqual(request, { calls: [CALL], ...options });
    return { results: [{ callId: 'other', result: {} }, { callId: CALL.id, result }] };
  });
  assert.equal(await executeToolCall(tools, CALL, options), result);
  assert.equal(executions, 1);
});

test('thrown errors mentioning calls never trigger a retry', async () => {
  let executions = 0;
  const error = new TypeError('the tool failed while processing calls');
  const tools = batch(async () => { executions++; throw error; });
  await assert.rejects(() => executeToolCall(tools, CALL), (caught) => caught === error);
  assert.equal(executions, 1);
});

test('materialized failures never trigger a retry', async () => {
  let executions = 0;
  const result = { isError: true, content: [{ type: 'text', text: 'failed calls' }] };
  const tools = batch(async () => { executions++; return { results: [{ callId: CALL.id, result }] }; });
  assert.equal(await executeToolCall(tools, CALL), result);
  assert.equal(executions, 1);
});

test('cancellation keeps the original signal and never retries', async () => {
  let executions = 0;
  const controller = new AbortController();
  controller.abort(new Error('cancelled calls'));
  const tools = batch(async (request) => {
    executions++;
    assert.equal(request.signal, controller.signal);
    request.signal.throwIfAborted();
  });
  await assert.rejects(() => executeToolCall(tools, CALL, { signal: controller.signal }), /cancelled calls/);
  assert.equal(executions, 1);
});

test('a result without this callId does not dispatch another call', async () => {
  let executions = 0;
  assert.equal(await executeToolCall(batch(async () => {
    executions++;
    return { results: [{ callId: 'other', result: {} }] };
  }), CALL), undefined);
  assert.equal(executions, 1);
});

test('unknown executors are rejected without a probe execution', async () => {
  let executions = 0;
  const tools = { execute: async () => { executions++; } };
  await assert.rejects(() => executeToolCall(tools, CALL), /unsupported DSH tool executor/);
  assert.equal(executions, 0);
});

test('a host below the supported window is named, not guessed around', async () => {
  // The removed pre-0.3 contract: prepareExecution/createExecution instead of
  // setRoot. It must now fail with the supported window in the message.
  let executions = 0;
  const old = { prepareExecution() {}, createExecution() {}, execute: async () => { executions++; } };
  await assert.rejects(() => executeToolCall(old, CALL), /0\.3\.0-rc\.2/);
  assert.equal(executions, 0);
});

test('missing tool services are reported', async () => {
  for (const tools of [undefined, null, {}]) {
    await assert.rejects(() => executeToolCall(tools, CALL), /tool service is not available/);
  }
});

test('manifest and lockfile declare the supported release window', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url)));
  // A floor plus an open ceiling inside 0.3.x:
  //   - the floor says "versions below 0.3.0-rc.2 are not supported", which is
  //     the one-supported-release policy;
  //   - the open ceiling keeps the next release candidate from being judged
  //     "confirmed incompatible" and hiding the plugin, which is what an exact
  //     `||` list used to do (2.0.1).
  // `<0.4.0-0` is deliberate: a plain `<0.4.0` also admits a 0.4.0 prerelease,
  // which no 0.3.x host contract covers.
  const runtime = '>=0.3.0-rc.2 <0.4.0-0';
  assert.equal(manifest.engines.dsh, runtime);
  assert.equal(lock.packages[''].engines.dsh, runtime);
  for (const name of ['dsh-session', 'dsh-sandbox', 'dsh-client-connection']) {
    assert.equal(manifest.peerDependencies[`@deepseek-ai/${name}`], runtime);
    assert.equal(lock.packages[''].peerDependencies[`@deepseek-ai/${name}`], runtime);
    assert.doesNotMatch(manifest.peerDependencies[`@deepseek-ai/${name}`], /\|\|/);
  }
});

// Issue #15, layer 1: `autoInstallPeers: false` (pnpm) leaves every peer out of a
// migrated profile's node_modules. A static `import ... from '@deepseek-ai/x'`
// then fails while the module loads, before apply() runs, so no plugin code can
// report or degrade it. Every peer is resolved lazily instead — this test keeps
// it that way.
test('no source file imports a DSH peer statically', async () => {
  const directory = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const name of await readdir(directory)) {
    if (!/\.(js|mjs)$/.test(name)) continue;
    const source = await readFile(new URL(name, directory), 'utf8');
    // Both `import x from '@deepseek-ai/y'` and side-effect `import '@deepseek-ai/y'`.
    for (const match of source.matchAll(/^\s*import\s+(?:[^;]*?\bfrom\s+)?['"]([^'"]+)['"]/gm)) {
      const specifier = match[1];
      if (specifier.startsWith('@deepseek-ai/')) offenders.push(`${name}: ${specifier}`);
    }
  }
  assert.deepEqual(offenders, [],
    'load these through await import() so a missing peer degrades instead of killing the entry');
});

// The support window is a promise about code, not only about a range: no branch
// may still target the releases it excludes.
test('no branch still targets the pre-0.3 contracts', async () => {
  const directory = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const name of await readdir(directory)) {
    if (!/\.(js|mjs)$/.test(name)) continue;
    const source = await readFile(new URL(name, directory), 'utf8');
    for (const symbol of ['prepareExecution', 'createExecution', 'session.events', 'fromRestore']) {
      if (source.includes(symbol)) offenders.push(`${name}: ${symbol}`);
    }
  }
  assert.deepEqual(offenders, [],
    'the supported window starts at 0.3.0-rc.2; delete the branch instead of carrying it');
});
