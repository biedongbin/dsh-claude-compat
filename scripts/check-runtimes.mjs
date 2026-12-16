#!/usr/bin/env node
// Verify the supported DSH release still exposes the APIs this plugin calls.
//
// Policy: only the current published release is supported (`engines.dsh` starts
// at 0.3.0-rc.2). The historical failures in this repository were exactly "a
// release stopped exporting something we call" —
// `BlockAssembler` missing, `clientRequestSchema` missing, the tool executor
// losing `setExecutor` — so the cheapest honest check is to fetch those
// packages and look for the symbols, without installing DSH's whole peer graph
// into this repository.
//
//   npm run check:runtimes                 # the current published release
//   npm run check:runtimes -- 0.3.0-rc.2   # or name releases explicitly
//
// Exit code 0 when every symbol exists in every requested release.

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CACHE = process.env.npm_config_cache ?? join(tmpdir(), 'dsh-npm-cache');

/** One package capability this plugin depends on, and where to find it. */
const CONTRACTS = [
  { package: '@deepseek-ai/dsh-tools', symbol: 'setRoot', why: 'native tool root contract' },
  { package: '@deepseek-ai/dsh-session', symbol: 'checkSessionLog', why: 'session admission check on import' },
  { package: '@deepseek-ai/dsh-skill', symbol: 'registerProvider', why: 'skill provider registration' },
  { package: '@deepseek-ai/dsh-llm', symbol: 'createUserMessage', why: 'rules and hook context messages' },
  { package: '@deepseek-ai/dsh-llm', symbol: 'BlockAssembler', why: 'prompt hook payloads' },
  { package: '@deepseek-ai/dsh-sandbox', symbol: 'approveEscalation', why: 'tool escalation approval' },
  { package: '@deepseek-ai/dsh-client-connection', symbol: 'clientRequestSchema', why: 'RPC envelope validation' },
  { package: '@deepseek-ai/dsh-mcp-client', symbol: 'apply', why: 'MCP server mounting' },
];

async function npm(args) {
  const { stdout } = await run('npm', args, { maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

/**
 * The current published release of the 0.3 line. Alphas of the next line
 * (`0.4.0-alpha.N`) are excluded: they are outside the `engines.dsh` window,
 * so probing them would test the wrong thing.
 */
async function currentReleases() {
  const versions = JSON.parse(await npm(['view', '@deepseek-ai/dsh', 'versions', '--json', '--cache', CACHE]));
  const line = versions.filter((version) => version.startsWith('0.3.') && !version.includes('-alpha'));
  return line.slice(-1);
}

/** Extract one package tarball and return its concatenated lib sources. */
async function packageSource(workdir, name, version) {
  const specifier = `${name}@${version}`;
  const { stdout } = await run('npm', ['pack', specifier, '--pack-destination', workdir, '--cache', CACHE, '--silent'],
    { maxBuffer: 32 * 1024 * 1024 });
  const tarball = stdout.trim().split('\n').at(-1);
  const extract = join(workdir, 'x');
  await run('mkdir', ['-p', extract]);
  await run('tar', ['xzf', join(workdir, tarball), '-C', extract]);
  const lib = join(extract, 'package', 'lib');
  return readdirSync(lib).filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(lib, file), 'utf8')).join('\n');
}

const requested = process.argv.slice(2).filter((argument) => !argument.startsWith('-'));
const releases = requested.length > 0 ? requested : await currentReleases();
const workdir = mkdtempSync(join(tmpdir(), 'dsh-runtimes-'));

console.log(`dsh-claude-compat runtime check\n  releases: ${releases.join(', ')}\n`);

let failures = 0;
const sources = new Map();
try {
  for (const version of releases) {
    console.log(`── DSH ${version}`);
    for (const { package: name, symbol, why } of CONTRACTS) {
      const key = `${name}@${version}`;
      if (!sources.has(key)) {
        try { sources.set(key, await packageSource(workdir, name, version)); }
        catch (error) { sources.set(key, undefined); sources.set(`${key}:why`, String(error?.message ?? error)); }
      }
      const source = sources.get(key);
      if (source === undefined) {
        failures += 1;
        console.log(`   FAIL  ${name} ${symbol}  (${why}) — package unavailable: ${sources.get(`${key}:why`)}`);
        continue;
      }
      // The symbol must appear as an exported/member name in the shipped lib.
      const found = new RegExp(`\\b${symbol}\\b`).test(source);
      if (!found) failures += 1;
      console.log(`   ${found ? 'PASS' : 'FAIL'}  ${name} ${symbol}  (${why})`);
    }
  }
} finally {
  rmSync(workdir, { recursive: true, force: true });
}

console.log(failures === 0
  ? `\nAll ${releases.length} release${releases.length === 1 ? ' exposes' : 's expose'} every contract this plugin uses.`
  : `\n${failures} contract check(s) failed — narrow the support window or fix the call site.`);
process.exit(failures === 0 ? 0 : 1);
