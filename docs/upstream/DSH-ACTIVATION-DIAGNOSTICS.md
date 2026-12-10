# Upstream asks: activation failures are invisible in DSH

> **Status after reading the real source (2026-12-10).** The three drafts below were written from the
> published `0.2.2-rc.5` bundles. Reading `deepseek-ai/deepseek-harness` at `da0d9842` corrected two of
> them, and only the third survives as a defect:
>
> - **#1 — partly wrong.** A *required* entry's failure already renders the audit text
>   (`BootPage.fail`), and `.failedItem` uses `white-space: pre-wrap`, so nothing is truncated. The real
>   gap is narrower: an *optional* entry's failure never reaches the page at all (`onEntryState` skips
>   `failed`, and the page is disposed once the app mounts), so it exists only in the console.
> - **#2 — wrong.** `Fiber.await()` rethrows whenever `_error` is set, and a fiber is `failed` only when
>   `_error` is set, so the `return 'failed'` branch in `activationFailure` is unreachable. No fix needed.
> - **#3 — confirmed and fixed.** See the patch section at the end.
>
> Everything below is kept as the original draft, with the corrections marked inline.

## Context

A third-party plugin's browser entry failed on every boot. The console showed nothing useful, the
terminal showed nothing at all, `~/.dsh/logs/startup-*.log` was empty, and the UI said only:

```
HARNESS / Failed to load plugins
web boot: 1 entry did not activate
dsh-claude-compat: failed
```

The actual reason took a real browser plus CDP to recover. Each of the three items below lost it once.

## 1. ~~The boot splash discards the reason it already computed~~ (corrected: only optional entries)

**Symptom.** The splash lists entry names only; the cause never reaches the screen, even though the
audit produced a sentence for it.

**Evidence.** The client audit builds one row per inactive entry:

```js
reason = state === 'failed' ? await describeFailure(fiber)          // "failed: <error>"
       : `pending (waiting for service(s): ${missing.join(', ')})`
...
warn(`web boot: warning: ${n} entries did not activate\n${rows.map((r) => `${r.name}: ${r.reason}`).join('\n')}`)
```

The splash `render()` throws that away:

```js
render() {
  const failed = [...this.states].filter(([, s]) => s === 'failed').map(([id]) => id);
  if (this.failure === undefined && failed.length === 0) { /* spinner */ return; }
  card.append(item(title('Failed to load plugins')));
  for (const id of failed) card.append(item(id));      // name only
  if (this.failure !== undefined) card.append(item(this.failure));
}
```

**Impact.** A warning-level failure — the audit explicitly lets sibling entries keep running — blocks
the entire app with no explanation, so the user cannot tell a third-party plugin bug from a DSH bug.

**Smallest fix.** Render `reason` next to the name (screenshot-friendly), or carry it in `title` /
`aria-description` and let the user copy it. Either way the audit string needs to survive to the DOM.

## 2. ~~`fiber.await()` resolving loses the recorded error~~ (corrected: unreachable)

**Symptom.** The rendered reason is the bare word `failed`, with no message, even though the fiber has
an error.

**Evidence.**

```js
async function describeFailure(fiber) {
  try { await fiber.await(); } catch (error) { return `failed: ${String(error)}`; }
  return 'failed';          // ← reached when the rejection was already observed elsewhere
}
```

A fiber whose rejection was handled by another observer resolves `await()`; this branch then reports
`failed` and drops the object it still holds.

**Smallest fix.** On the resolve path, fall back to the fiber's recorded error (or the loader's last
rejection for that entry) before degrading to the word `failed`.

## 3. Warning-level startup writes no log, and the splash contradicts the audit

**Symptom.** `~/.dsh/logs/startup-*.log` exists only for hard failures, so the documented place to look
is empty for exactly the failures that are hard to reproduce.

**Evidence.** In `dsh-app-boot`:

```js
async function auditStartupEntries(ctx, binName, warn = (line) => void process.stderr.write(line)) {
  const failures = await inactiveEntries(ctx);
  const required = /* bootstrap include + required ids */;
  if (required.size > 0) throw new StartupError(startupDiagnostic(...));   // writes a startup log
  if (failures.length > 0) warn(activationDiagnostic(binName, failures)); // stderr only
}
```

Meanwhile the splash treats *any* failed entry as blocking (`failed.length === 0` is the only healthy
state), so the audit's "warning, keep the siblings running" policy and the UI's "nothing works" policy
are the worst of both.

**Smallest fix.** Write the same `activationDiagnostic` text to the startup log for warning-level boots,
and decide one policy: either the splash degrades to a badge plus an expandable error panel, or these
failures are promoted to required and fail loudly. Today they are neither.

## Why this matters beyond one plugin

Every third-party bundle with a browser half hits these paths. A plugin can now self-report (this one
draws its own banner and publishes `window.__DSH_CLAUDE_COMPAT_BOOT_ERROR__`), but that is a workaround
for a gap DSH owns: the host already computes the reason, and already knows where to write it.

## Delivered

- **Discussion:** <https://github.com/deepseek-ai/deepseek-harness/discussions/15284> (General) — posted
  because `CONTRIBUTING.md` states that external pull requests cannot be accepted and the repository has
  Issues disabled.
- **Patch:** `fix/startup-warning-log` (branch in `biedongbin/deepseek-harness`, commit `9c508219`) implements only
item 3:

- `packages/boot/app-boot/src/index.ts`: `writeStartupWarningLog` writes the audit's warning text to
  `$DSH_HOME/logs/startup-<iso>-<uuid>.log` (0600 file, 0700 directory, `wx`), with the same sharing
  caveat as a `StartupError` report; `boot` gains `BootOptions.warningLogHome` and announces the path.
- `apps/cli/src/profile-boot.ts`: passes `resolveDshHome()`, because the CLI owns `$DSH_HOME`.
- `packages/boot/app-boot/tests/startup-warning-log.spec.ts`: 4 cases — report content and owner-only
  mode, one file per report, an unwritable home reported instead of thrown, and `boot` writing nothing
  without the option while writing exactly one file with it.

Verified on `da0d9842` with `pnpm install` (9m24s) on Node 26.13.0: app-boot suite 5799 passed /
1 skipped, CLI profile specs 33 passed, `tsc -b` clean, and no test writes under the real home.
