#!/usr/bin/env node
// Real-browser smoke for the client half: open a booted DSH web UI in headless
// Chrome, then assert what a user would actually see.
//
// Why this exists: `npm run check` loads src/client.js with stubs, and a stub
// cannot know when the host declares a slot. The rc.5 run of this script found
// exactly that — `sidebar.panellist` registered before dsh-client-ui-sidebar
// declared it, threw "slot ... is not declared", and the sidebar row (the only
// way into the inventory page) never appeared, while every unit test stayed
// green. Run it against a real boot before releasing.
//
// Prerequisites: a booted profile and a Chrome with CDP. Example:
//   DSH_HOME=/tmp/smoke dsh web --no-open --port 0        # prints the URL+token
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
//     --headless=new --no-sandbox --remote-debugging-port=9222 \
//     --remote-allow-origins='*' --user-data-dir=/tmp/smoke-chrome about:blank
//   node scripts/smoke-real-client.mjs --url 'http://127.0.0.1:PORT/?token=...'
//
// Exit 0 when the client entry activates, the plugin logs no slot failure, and
// the sidebar row opens the panel.

import { writeFileSync } from 'node:fs';

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value === undefined || value.startsWith('--') ? fallback : value;
}

const APP_URL = argument('url', '');
const CDP = argument('cdp', 'http://localhost:9222');
const WAIT_MS = Number(argument('wait', '12000'));
const SHOT = argument('screenshot', '');
if (APP_URL === '') {
  console.error('usage: node scripts/smoke-real-client.mjs --url <boot url with token> [--cdp http://localhost:9222] [--wait 12000] [--screenshot out.png]');
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const created = await fetch(`${CDP}/json/new?${encodeURIComponent(APP_URL)}`, { method: 'PUT' });
if (!created.ok) {
  console.error(`cannot create a browser target via ${CDP} (${created.status}); is Chrome running with --remote-debugging-port?`);
  process.exit(2);
}
const target = await created.json();
const ws = new WebSocket(target.webSocketDebuggerUrl);

const pending = new Map();
const consoleLines = [];
const exceptions = [];
let nextId = 1;

ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id !== undefined) {
    pending.get(message.id)?.(message);
    pending.delete(message.id);
    return;
  }
  if (message.method === 'Runtime.consoleAPICalled') {
    consoleLines.push(`${message.params.type}: ${message.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
  }
  if (message.method === 'Runtime.exceptionThrown') {
    exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
  }
});

await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', () => reject(new Error(`cannot open ${target.webSocketDebuggerUrl}`)), { once: true });
});

const send = (method, params = {}) => new Promise((resolve) => {
  const id = nextId++;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (reply.result?.exceptionDetails) throw new Error(`evaluate failed: ${reply.result.exceptionDetails.text}`);
  return reply.result?.result?.value;
};

const checks = [];
const record = (ok, title, detail) => {
  checks.push({ ok, title });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${title}${detail === undefined ? '' : `\n      ${detail}`}`);
};

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(WAIT_MS);

  // 1. The plugin's own activation guard did not fire.
  const bootError = await evaluate('JSON.stringify(globalThis.__DSH_CLAUDE_COMPAT_BOOT_ERROR__ ?? null)');
  record(bootError === 'null', 'client entry activated (no boot error)', bootError);

  // 2. The fallback banner is absent.
  const banner = await evaluate("document.querySelector('[data-dsh-claude-compat-boot-error]')?.textContent ?? null");
  record(banner === null, 'no failure banner on the page');

  // 3. No surface lost its slot. This is the assertion stubs cannot make.
  const slotErrors = consoleLines.filter((line) => line.includes('claude-compat') && /slot ".*" is unavailable/.test(line));
  record(slotErrors.length === 0, 'every declared slot registered',
    slotErrors.join('\n      ').slice(0, 900) || undefined);

  // 4. The app itself booted (not the "Failed to load plugins" splash).
  const body = await evaluate('document.body.innerText.slice(0, 400)');
  record(!/Failed to load plugins/.test(body ?? '') && (body ?? '').length > 0, 'web UI rendered');

  // 5. The sidebar row exists and opens the panel.
  await evaluate(`(() => { const close=[...document.querySelectorAll('button')].find((b)=>/关闭|close/i.test(b.getAttribute('aria-label')||'')); close?.click(); })()`);
  await sleep(600);
  const opened = await evaluate(`(() => {
    const row=[...document.querySelectorAll('button')].find((b)=>/Claude (桥接|bridge)/.test(b.textContent||''));
    if (!row) return 'row missing';
    row.click();
    return 'clicked';
  })()`);
  record(opened === 'clicked', 'sidebar row is present and clickable', opened === 'clicked' ? undefined : opened);
  if (opened === 'clicked') {
    await sleep(3000);
    const panel = await evaluate("JSON.stringify({ dcc: document.querySelectorAll('.dcc').length, inventory: Boolean(document.querySelector('.dcc-inv')) })");
    const parsed = JSON.parse(panel ?? '{}');
    record(parsed.dcc > 0 && parsed.inventory === true, 'the inventory panel renders', panel);
  }

  if (exceptions.length > 0) record(false, 'no uncaught page exceptions', exceptions.join('\n      ').slice(0, 900));

  if (SHOT !== '') {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot.result?.data) {
      writeFileSync(SHOT, Buffer.from(shot.result.data, 'base64'));
      console.log(`\nscreenshot: ${SHOT}`);
    }
  }
} finally {
  ws.close();
}

const failed = checks.filter((check) => !check.ok).length;
console.log(`\n${checks.length} checks: ${checks.length - failed} pass, ${failed} fail`);
process.exit(failed === 0 ? 0 : 1);
