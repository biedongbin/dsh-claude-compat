// Activation resilience (issue #15).
//
// Two failure shapes have to stay distinguishable and reportable:
//   1. a peer that a migrated profile (autoInstallPeers: false) never installed —
//      must degrade, not stop the entry from loading at all;
//   2. a browser-side API drift — must cost the panel that broke, and only leave
//      the entry failed (with the reason visible) when nothing can render.
// The last test reproduces shape 1 in a child process with no @deepseek-ai peers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { apply, activationStatus, dependencyReport } from '../src/index.js';

const run = promisify(execFile);
const SOURCE = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// ── Harness: the hand-authored bundle, loaded the way the module loader does ──
function loadClient() {
  const h = (tag, props, ...kids) => ({ tag, props: props ?? {}, kids });
  const React = {
    createElement: h,
    Fragment: 'F',
    Component: class {},
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
  };
  const definitions = [];
  const window = { __ModuleLoader__: { load: (definition) => definitions.push(definition) } };
  globalThis.window = window;
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  // eslint-disable-next-line no-new-func
  const evaluate = new Function('window', `${SOURCE}\nreturn window.__ModuleLoader__;`);
  evaluate(window);
  assert.equal(definitions.length, 1, 'the bundle registers exactly one definition');
  const definition = definitions[0];
  assert.equal(definition.id, 'dsh-claude-compat', 'registered under the package name');
  return definition.factory((name) => {
    if (name === 'react') return React;
    throw new Error(`unexpected module request: ${name}`);
  });
}

function fakeDocument() {
  const appended = [];
  return {
    appended,
    createElement(tag) {
      const attributes = {};
      return {
        tag, style: {}, textContent: '', attributes,
        setAttribute: (key, value) => { attributes[key] = value; },
        getAttribute: (key) => attributes[key],
      };
    },
    body: { append: (node) => appended.push(node) },
  };
}

/** A context whose slots service records registrations. */
function context({ register, inject, locale } = {}) {
  const registrations = [];
  return {
    registrations,
    effect: (callback) => { callback(); },
    locale: locale ?? { register: () => {}, bind: () => (key) => key },
    connection: { rpc: { call: async () => ({ ok: true, value: { ok: true, items: [] } }) } },
    slots: {
      register: register ?? ((options) => { registrations.push(options); return () => {}; }),
      ...(inject === undefined ? { inject: (name, callback) => callback() } : { inject }),
    },
    get: () => undefined,
  };
}

function captureConsole() {
  const original = console.error;
  const lines = [];
  console.error = (...args) => { lines.push(args.map((arg) => String(arg?.message ?? arg)).join(' ')); };
  return { lines, restore: () => { console.error = original; } };
}

function clearBootError() {
  delete globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__;
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.localStorage;
}

// ── Client half: degrade, do not disappear ──────────────────────────────────

test('a broken slot inject costs the panels that use it, not the entry', () => {
  const document = fakeDocument();
  globalThis.document = document;
  const module = loadClient();
  const log = captureConsole();
  try {
    const ctx = context({ inject: () => { throw new Error('slot-level injection is not supported'); } });
    assert.equal(module.apply(ctx), undefined, 'the entry still activates');

    const names = ctx.registrations.map((options) => options.name);
    assert.deepEqual(names.sort(), ['main'],
      'only the plain-register surface survives when every injection throws');
    assert.equal(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__, undefined, 'a partial UI is not a boot failure');
    assert.equal(document.appended.length, 0, 'no banner for a degraded panel');
    assert.ok(log.lines.some((line) => line.includes('slot "plugins.tab" is unavailable')),
      'each lost surface is named in the console');
  } finally { log.restore(); clearBootError(); }
});

test('the main surface waits for ui-layout to declare its slot', () => {
  const document = fakeDocument();
  globalThis.document = document;
  const module = loadClient();
  const log = captureConsole();
  try {
    const pending = [];
    const ctx = context({
      inject: (name, callback) => {
        if (name === 'main') {
          pending.push(callback);
          return () => {};
        }
        return callback();
      },
    });

    assert.equal(module.apply(ctx), undefined, 'the entry activates before ui-layout');
    assert.equal(ctx.registrations.filter((options) => options.name === 'main').length, 0,
      'main is not registered before its slot exists');
    assert.equal(pending.length, 1, 'the main surface waits for the declaration');

    pending[0]();
    assert.deepEqual(ctx.registrations.map((options) => options.name).filter((name) => name === 'main'), ['main'],
      'the main panel registers once ui-layout declares the slot');
    assert.equal(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__, undefined, 'the delayed registration is not a boot failure');
    assert.equal(document.appended.length, 0, 'no banner for the delayed main panel');
  } finally { log.restore(); clearBootError(); }
});

test('when no surface can register the entry fails loudly and leaves a banner', () => {
  const document = fakeDocument();
  globalThis.document = document;
  const module = loadClient();
  const log = captureConsole();
  try {
    const ctx = context({ register: () => { throw new Error('the host has no slot service'); } });
    assert.throws(() => module.apply(ctx), /no UI surface could register/,
      'an enabled plugin with no UI must be visibly broken');

    const detail = globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__;
    assert.ok(detail, 'the boot error is published on globalThis');
    assert.equal(detail.plugin, 'dsh-claude-compat');
    assert.equal(detail.version, MANIFEST.version, 'the banner names the bundle that actually loaded');
    assert.match(detail.message, /no UI surface could register/);
    assert.match(detail.stack, /Error: /, 'the stack travels with the message');

    assert.equal(document.appended.length, 1);
    const banner = document.appended[0];
    assert.ok(banner.attributes['data-dsh-claude-compat-boot-error'] !== undefined,
      'the banner is addressable from a bug report or a screenshot');
    for (const expected of [detail.message, `dsh-claude-compat ${MANIFEST.version}`, 'Settings → Plugins']) {
      assert.ok(banner.textContent.includes(expected), `banner shows "${expected}"`);
    }
  } finally { log.restore(); clearBootError(); }
});

test('a missing locale service falls back to dictionary keys instead of failing', () => {
  const module = loadClient();
  const log = captureConsole();
  try {
    const ctx = context({ locale: { register: () => { throw new Error('locale.register is unavailable'); }, bind: () => () => 'bound' } });
    assert.equal(module.apply(ctx), undefined, 'the panels still register');
    const sidebar = ctx.registrations.find((options) => options.name === 'sidebar.panellist');
    assert.equal(sidebar.label(), 'bridge', 'the label falls back to the key, not to a crash');
    assert.ok(log.lines.some((line) => line.includes('locale service unavailable')));
    assert.equal(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__, undefined);
  } finally { log.restore(); clearBootError(); }
});

test('a healthy boot publishes no boot error and no banner', () => {
  const document = fakeDocument();
  globalThis.document = document;
  const module = loadClient();
  try {
    const ctx = context();
    assert.equal(module.apply(ctx), undefined);
    assert.equal(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__, undefined);
    assert.equal(document.appended.length, 0);
    assert.ok(ctx.registrations.length >= 2, 'the slots still register on a healthy boot');
  } finally { clearBootError(); }
});

test('a missing document cannot turn the reporter into a second failure', () => {
  const module = loadClient();
  const log = captureConsole();
  try {
    const ctx = context({ register: () => { throw new Error('boom'); } });
    assert.throws(() => module.apply(ctx), /no UI surface could register/);
    assert.match(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__.message, /no UI surface could register/,
      'the global still carries the report when no DOM is available');
  } finally { log.restore(); clearBootError(); }
});

// ── Host half ────────────────────────────────────────────────────────────────

test('a throwing apply records the activation failure and keeps the stack', () => {
  const log = captureConsole();
  try {
    const ctx = {};
    Object.defineProperty(ctx, 'skills', { get() { throw new Error('skills service exploded'); } });
    assert.throws(() => apply(ctx, {}), /skills service exploded/);

    const status = activationStatus();
    assert.equal(status.ok, false);
    assert.equal(status.error.message, 'skills service exploded');
    assert.match(status.error.stack, /Error: /);
    assert.ok(log.lines.some((line) => line.startsWith('dsh-claude-compat: activation failed:')),
      'the failure is logged with the plugin prefix so it greps');
  } finally { log.restore(); }
});

test('a later successful activate clears the recorded failure', () => {
  apply({}, { enableSkills: false, enableRules: false, enableHooks: false, enableMcp: false,
    enablePluginManager: false, enableStarNudge: false });
  const status = activationStatus();
  assert.equal(status.ok, true);
  assert.equal(status.error, undefined);
});

test('dependencyReport covers exactly the declared peers', () => {
  const report = dependencyReport();
  assert.deepEqual(Object.keys(report).sort(), Object.keys(MANIFEST.peerDependencies).sort(),
    'every declared peer is probed, and no undeclared one is invented');
  for (const [specifier, resolved] of Object.entries(report)) {
    assert.ok(resolved === null || typeof resolved === 'string',
      `${specifier} reports a URL or null, never a throw: ${String(resolved)}`);
  }
  assert.match(report['@deepseek-ai/dsh-llm'], /dsh-llm/, 'the peer that broke issue #15 resolves here');
  // dsh-mcp-client is not a devDependency of this repository, so a checkout
  // reports it missing; the point is that probing it never throws.
  assert.equal(report['@deepseek-ai/dsh-mcp-client'], null);
});

// ── The structural fix for issue #15, layer 1 ───────────────────────────────
// No @deepseek-ai peer is imported statically any more, so a profile that never
// installed them still reaches apply(). This runs the package the way such a
// profile would: a copy of the tree with only the runtime `dependencies`.
test('the entry activates with no DSH peers installed at all', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-nopeer-'));
  cpSync(new URL('../src', import.meta.url), join(root, 'src'), { recursive: true });
  cpSync(new URL('../package.json', import.meta.url), join(root, 'package.json'));
  mkdirSync(join(root, 'node_modules'));
  // `yaml` is a real dependency, not a peer: a broken profile still has it.
  const require = createRequire(new URL('../package.json', import.meta.url));
  symlinkSync(require.resolve('yaml/package.json').replace(/\/package\.json$/, ''), join(root, 'node_modules', 'yaml'), 'dir');

  const script = `
    import { apply, Config, activationStatus, dependencyReport } from './src/index.js';
    import { userMessage } from './src/llm-module.js';
    apply({}, { enableSkills: false, enableRules: false, enableHooks: false, enableMcp: false,
      enablePluginManager: false, enableStarNudge: false });
    const message = userMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'claude-compat' } });
    console.log(JSON.stringify({
      config: Config === undefined ? 'undefined' : 'schema',
      activation: activationStatus(),
      missing: Object.entries(dependencyReport()).filter(([, v]) => v === null).length,
      message: { role: message.role, id: typeof message.id, frozen: Object.isFrozen(message), text: message.content[0].text },
    }));
  `;
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], { cwd: root });

  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  assert.equal(result.config, 'undefined', 'a missing schema degrades to unvalidated config');
  assert.equal(result.activation.ok, true, 'the entry activates instead of dying at import');
  assert.equal(result.missing, Object.keys(MANIFEST.peerDependencies).length, 'every peer is reported missing');
  assert.equal(result.message.role, 'user', 'the local builder keeps the user-message contract');
  assert.equal(result.message.id, 'string', 'and the stable identity the host expects');
  assert.equal(result.message.frozen, true, 'messages are frozen before publication');
});
