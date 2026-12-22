// Hooks resolve the project root per session: a session in another project runs that
// project's hooks, not the hooks of the directory DSH started in. The hooks run as direct
// `args` commands (no shell), so the tests also run on Windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeAgent, harness, tempDir, textOf } from './hook-kit.js';

const stopping = (agent) => ({ agent, turn: 1, signal: new AbortController().signal });

function newProject(prefix) {
  const dir = tempDir(prefix);
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, '.claude'));
  return dir;
}

function writeProjectSettings(dir, handlers) {
  writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: handlers }] } }));
}

// A hook that blocks the stop with `reason`, run with the node executable directly.
function blocker(dir, reason) {
  const script = join(dir, 'hook.cjs');
  writeFileSync(script, `console.log(JSON.stringify({ decision: 'block', reason: ${JSON.stringify(reason)} }));`);
  return { command: process.execPath, args: [script] };
}

// A hook that allows the stop (no output, exit 0).
function allow(dir) {
  const script = join(dir, 'allow.cjs');
  writeFileSync(script, 'process.exit(0);');
  return { command: process.execPath, args: [script] };
}

test('a session runs the Stop hook of its own project root', async () => {
  const dir = newProject('dcc-sess-a-');
  writeProjectSettings(dir, [blocker(dir, 'from A')]);
  const h = harness({});
  const agent = fakeAgent('s-a', dir);
  await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
  assert.equal(textOf(agent.steered[0]), 'from A');
  await h.dispose();
});

test('each session runs the hooks of its own project', async () => {
  const aDir = newProject('dcc-two-a-');
  const bDir = newProject('dcc-two-b-');
  writeProjectSettings(aDir, [blocker(aDir, 'from A')]);
  writeProjectSettings(bDir, [blocker(bDir, 'from B')]);
  const h = harness({});
  const a = fakeAgent('s-two-a', aDir);
  const b = fakeAgent('s-two-b', bDir);
  await h.dispatch('agent/turn-stopping', [stopping(a)], () => {});
  await h.dispatch('agent/turn-stopping', [stopping(b)], () => {});
  assert.equal(textOf(a.steered[0]), 'from A');
  assert.equal(textOf(b.steered[0]), 'from B');
  await h.dispose();
});

test('user settings hooks run for a session in any project', async () => {
  const userDir = tempDir('dcc-user-script-');
  const dir = newProject('dcc-user-');
  writeProjectSettings(dir, [allow(dir)]);
  const h = harness({ Stop: [{ hooks: [blocker(userDir, 'user')] }] });
  const agent = fakeAgent('s-user', dir);
  await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
  assert.equal(textOf(agent.steered[0]), 'user');
  await h.dispose();
});

test('CLAUDE_PROJECT_DIR expands to the session project root', async () => {
  const dir = newProject('dcc-env-');
  const file = join(dir, 'dir.txt');
  const script = join(dir, 'env.cjs');
  writeFileSync(script, `require('node:fs').writeFileSync(${JSON.stringify(file)}, process.env.CLAUDE_PROJECT_DIR || 'unset');`);
  writeProjectSettings(dir, [{ command: process.execPath, args: [script] }]);
  const h = harness({});
  const agent = fakeAgent('s-env', dir);
  await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
  assert.equal(readFileSync(file, 'utf8'), dir);
  await h.dispose();
});

test('a project settings change is picked up on the next event', async () => {
  const dir = newProject('dcc-edit-');
  writeProjectSettings(dir, [blocker(dir, 'old reason text')]);
  const h = harness({});
  const agent = fakeAgent('s-edit', dir);
  await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
  assert.equal(textOf(agent.steered[0]), 'old reason text');
  writeProjectSettings(dir, [blocker(dir, 'new reason text, longer')]);
  await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
  assert.equal(textOf(agent.steered[1]), 'new reason text, longer');
  await h.dispose();
});

test('an agent without a directory falls back to the directory DSH started in', async () => {
  const dir = newProject('dcc-fallback-');
  writeProjectSettings(dir, [blocker(dir, 'startup')]);
  const before = process.cwd();
  let h;
  process.chdir(dir);
  try {
    h = harness({});
    const agent = {
      session: { id: 's-fb', header: {} },
      injected: [],
      steered: [],
      inject: (message) => agent.injected.push(message),
      steer: (message) => agent.steered.push(message),
    };
    await h.dispatch('agent/turn-stopping', [stopping(agent)], () => {});
    assert.equal(textOf(agent.steered[0]), 'startup');
  } finally {
    process.chdir(before);
    await h?.dispose();
  }
});
