#!/usr/bin/env node
// dsh-claude-compat doctor: answer "why did this entry not activate?" without a
// manual six-step triage (stdout, startup logs, Web API, DOM, node stub, CDP).
//
// Issue #15 is what this exists for: a migrated profile with
// `autoInstallPeers: false`, a peer missing at import time, and a browser entry
// that fails with its reason visible nowhere. Every check here is local and
// read-only — nothing is imported into a running DSH, nothing is written.
//
//   node scripts/dsh-doctor.mjs [--package <dir>] [--profile web|desktop|headless]
//
// Exit code 0 when every required check passes, 1 otherwise.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value === undefined || value.startsWith('--') ? fallback : value;
}

const PACKAGE_DIR = resolve(argument('package', ROOT));
const PROFILE = argument('profile', 'web');
// Where the host installs its own packages. A checkout of this plugin is not
// inside a profile, so its `dsh.client.inject` rows resolve from DSH's tree, not
// from the plugin's.
const DSH_HOME = resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'));
const RESOLVE_BASES = [PACKAGE_DIR, join(DSH_HOME, 'profiles'), join(DSH_HOME, 'profiles', PROFILE)];

const results = [];
function record(level, title, detail) {
  results.push({ level, title, detail });
  const tag = { pass: 'PASS', warn: 'WARN', fail: 'FAIL' }[level];
  console.log(`${tag}  ${title}${detail === undefined ? '' : `\n      ${detail}`}`);
}

/**
 * Resolve a package root the way Node does for a bare specifier, without
 * applying exports conditions (a doctor must not report "not exported" for a
 * package that is installed). Walks up from `from`, so a hoisted profile and a
 * nested install both resolve.
 */
function packageRoot(specifier, from) {
  let directory = from;
  for (;;) {
    const candidate = join(directory, 'node_modules', ...specifier.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(directory);
    if (parent === directory || parent === '') return undefined;
    directory = parent;
  }
}

/** First install of `specifier`, looking in the plugin tree, then DSH's own. */
function resolvePackage(specifier) {
  for (const base of RESOLVE_BASES) {
    const found = packageRoot(specifier, base);
    if (found !== undefined) return found;
  }
  return undefined;
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { return undefined; }
}

// ── Version window: does this host even claim to support the plugin? ────────
//
// Only the current published release is supported. DSH's own preflight reads
// `engines.dsh` and declares a host outside it "confirmed incompatible", which
// hides the plugin from discovery and blocks updates — so that failure needs a
// sentence, not a mystery.
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(text ?? '').trim());
  if (match === undefined) return undefined;
  return { parts: [+match[1], +match[2], +match[3]], pre: match[4] === undefined ? [] : match[4].split('.') };
}

/** SemVer 2.0 precedence: a version without a prerelease outranks one with it. */
function compareVersions(left, right) {
  for (let index = 0; index < 3; index++) {
    if (left.parts[index] !== right.parts[index]) return left.parts[index] < right.parts[index] ? -1 : 1;
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index++) {
    const a = left.pre[index];
    const b = right.pre[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      if (+a !== +b) return +a < +b ? -1 : 1;
    } else if (aNumeric) return -1;
    else if (bNumeric) return 1;
    else if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

console.log(`dsh-claude-compat doctor\n  package: ${PACKAGE_DIR}\n  profile: ${PROFILE}\n`);

const manifestPath = join(PACKAGE_DIR, 'package.json');
const manifest = readJson(manifestPath);
if (manifest === undefined) {
  record('fail', 'package.json is readable', `no package manifest at ${manifestPath}`);
  console.log('\nNothing else can be checked without the package.');
  process.exit(1);
}
record('pass', 'package.json is readable', `${manifest.name}@${manifest.version}`);

// ── 0. Host release inside the declared window ─────────────────────────────
const rangeMatch = /^>=\s*(\S+)\s+<\s*(\S+)$/.exec(String(manifest.engines?.dsh ?? '').trim());
const hostRoot = resolvePackage('@deepseek-ai/dsh');
const hostVersion = hostRoot === undefined ? undefined : readJson(join(hostRoot, 'package.json'))?.version;
if (rangeMatch === null) {
  record('warn', 'supported DSH window', `engines.dsh is not a floor+ceiling range: ${String(manifest.engines?.dsh)}`);
} else if (hostVersion === undefined) {
  record('warn', 'supported DSH window',
    `cannot read the installed DSH version; the plugin supports >=${rangeMatch[1]} <${rangeMatch[2]}`);
} else {
  const host = parseVersion(hostVersion);
  const floor = parseVersion(rangeMatch[1]);
  const ceiling = parseVersion(rangeMatch[2]);
  if (host === undefined || floor === undefined || ceiling === undefined) {
    record('warn', 'supported DSH window', `cannot compare ${hostVersion} with the declared range`);
  } else {
    const supported = compareVersions(host, floor) >= 0 && compareVersions(host, ceiling) < 0;
    record(supported ? 'pass' : 'fail',
      `DSH ${hostVersion} is in the supported window`,
      supported
        ? `>=${rangeMatch[1]} <${rangeMatch[2]} — the current published release is the one tested`
        : `this host is outside >=${rangeMatch[1]} <${rangeMatch[2]}; DSH will report the plugin as `
          + 'confirmed incompatible, hide it from discovery and block updates. Update DSH to a supported '
          + 'release, or install a plugin release that supports this host.');
  }
}

// ── 1. The entry module imports (the failure of issue #15, layer 1) ─────────
const entry = manifest.main ?? 'src/index.js';
try {
  await import(pathToFileURL(join(PACKAGE_DIR, entry)).href);
  record('pass', 'entry module imports', entry);
} catch (error) {
  record('fail', 'entry module imports', `${entry}: ${error?.code ?? ''} ${error?.message ?? error}`);
}

// ── 2. Every peer resolves from the plugin's own directory ─────────────────
//
// A missing peer is no longer fatal to loading (issue #15: every peer resolves
// through await import()), so severity is about what the user loses:
//   - the two packages that provide this plugin's `inject` services leave the
//     entry PENDING, waiting for a service that never arrives → fail;
//   - every other peer costs one feature → warn.
const ACTIVATION_PEERS = {
  '@deepseek-ai/cordis': 'runs the plugin; without it nothing loads',
  '@deepseek-ai/dsh-skill': 'provides the `skills` service this plugin injects',
};
const peers = Object.keys(manifest.peerDependencies ?? {});
const optional = new Set(Object.entries(manifest.peerDependenciesMeta ?? {})
  .filter(([, meta]) => meta?.optional === true).map(([name]) => name));
const missing = [];
for (const peer of peers) {
  const root = resolvePackage(peer);
  if (root === undefined) {
    missing.push(peer);
    const blocks = ACTIVATION_PEERS[peer] ?? (optional.has(peer) ? undefined : 'declared as a required peer');
    record(blocks === undefined ? 'warn' : 'fail', `peer ${peer}`,
      blocks === undefined ? 'not installed — the feature that needs it is off' : `not installed — ${blocks}`);
  } else {
    const version = readJson(join(root, 'package.json'))?.version ?? 'unknown';
    record('pass', `peer ${peer}`, `${version}  ${root}`);
  }
}
if (missing.length > 0) {
  const hard = missing.filter((peer) => peer in ACTIVATION_PEERS || !optional.has(peer));
  console.log(`\n      ${hard.length > 0 ? 'Fix' : 'Note'}: a profile with \`autoInstallPeers: false\` (pnpm) does not`);
  console.log('      install peers. Either enable it, or link the missing ones:');
  for (const peer of missing) console.log(`        pnpm add ${peer}   # or: "link:<dsh install>/node_modules/${peer}"`);
}

// ── 3. The client half a browser actually receives ─────────────────────────
const clientExport = typeof manifest.exports?.['./client'] === 'string'
  ? manifest.exports['./client']
  : manifest.exports?.['./client']?.default;
if (clientExport === undefined) {
  record('warn', 'exports["./client"]', 'absent — this package has no browser half');
} else {
  const clientPath = join(PACKAGE_DIR, clientExport);
  if (!existsSync(clientPath)) {
    record('fail', 'client bundle exists', `${clientExport} is missing (+ the host would fail composition)`);
  } else {
    const source = readFileSync(clientPath, 'utf8');
    const registered = /__ModuleLoader__\.load\(\s*\{[\s\S]{0,200}?id\s*:\s*['"`]([^'"`]+)['"`]/.exec(source)?.[1];
    const expected = manifest.name;
    if (!source.includes('__ModuleLoader__.load(')) {
      record('fail', 'client bundle shape', `${clientExport} does not register through window.__ModuleLoader__.load`);
    } else if (registered !== expected) {
      record('warn', 'client bundle shape', `registers as "${registered}", package is "${expected}"`);
    } else {
      record('pass', 'client bundle shape', `${clientExport} registers as ${registered}`);
    }
  }
}

// ── 4. The package rows the browser graph must contain ─────────────────────
const client = manifest.dsh?.client;
if (client === undefined) {
  record('warn', 'dsh.client declaration', 'absent');
} else {
  if (client.platform !== PROFILE) {
    record('warn', 'dsh.client.platform', `${client.platform} here, --profile ${PROFILE}`);
  } else {
    record('pass', 'dsh.client.platform', client.platform);
  }
  for (const dependency of client.inject ?? []) {
    if (resolvePackage(dependency) === undefined) {
      record('warn', `dsh.client.inject ${dependency}`,
        `not installed in the plugin tree or under ${DSH_HOME}/profiles — the browser row loses this edge (non-fatal)`);
    } else {
      record('pass', `dsh.client.inject ${dependency}`, 'installed');
    }
  }
}

// ── 5. Where to get the reason the UI drops ────────────────────────────────
console.log(`
The DSH boot splash renders only the entry name when a browser entry fails.
For the actual reason, run this on the failing page (DevTools console):

  copy(document.body.innerText)

or, with a headless/CDP session already attached:

  Runtime.evaluate({ expression: "document.body.innerText" })

After this plugin's fallback banner ships, the same text is also in
document.querySelector('[data-dsh-claude-compat-boot-error]').textContent
and in window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__.`);

const failed = results.filter((item) => item.level === 'fail').length;
console.log(`\n${results.length} checks: ${results.filter((i) => i.level === 'pass').length} pass, `
  + `${results.filter((i) => i.level === 'warn').length} warn, ${failed} fail`);
process.exit(failed === 0 ? 0 : 1);
