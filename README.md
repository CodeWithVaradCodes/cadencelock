# CadenceLock (Lite) — Keystroke Rhythm Authenticator

**Live site: https://codewithvaradcodes.github.io/cadencelock/**

Pure Vanilla HTML · CSS · JavaScript. No frameworks, no libraries, no build step, no CDN.
Deployable to Vercel as-is (static files: `index.html`, `style.css`, `core.js`, `storage.js`, `app.js`).

CadenceLock enrolls your typing rhythm for a passphrase (default: `script wars 2026`, or your own
4+ character passphrase) and later unlocks only if you type it with a similar rhythm. Timing is
captured with `performance.now()` (high-resolution, monotonic), not `Date.now()`.

## Run locally

ES modules do **not** load from `file://` — serve the folder over HTTP instead of double-clicking
`index.html` (which shows a blank page and a console error):

```
npx serve .
# or: python -m http.server 8000   →   open http://localhost:8000
```

Tests need Node (developed on Node 26; `package.json` sets `"type": "module"` for older Node):

```
node test.mjs        # or: npm test
```

## Screenshots

- Enrollment (3 clean repetitions): ![Enrollment](screenshots/enroll.png)
- Unlock attempt with cadence bars: ![Unlock with cadence bars](screenshots/unlock-bars.png)
- Denied attempt + attempt history: ![Denied attempt and history](screenshots/denied-history.png)

## How it works

### Capture — `createCapture({ now })` in `core.js`
`core.js` is DOM-free: the clock is injected (`performance.now` in the browser), so the same file
runs in Node for `test.mjs`. `createCapture` returns `onKeyDown(event, caretAtEnd)`, `onInput(value)`,
`reset()`, and getters `timestamps`, `tainted` (a `Set`), `valueLength`.

- A timestamp is recorded **only** when `key.length === 1` and there is no Ctrl/Meta/Alt.
  Shift, arrows and Tab record nothing (but Shift+`A` records the `A`).
- Only keys that actually edit text are ever blocked. Navigation keys (Tab, arrows, Home, End, Shift…)
  always pass through — blocking them mid-text would keyboard-trap the user. For editing keys,
  `event.repeat` (held key) or caret-not-at-end returns `{ preventDefault: true }` and records nothing;
  `Delete` and modified Backspace (Ctrl/Alt/Meta+Backspace) are also blocked so they can't desync.
- Invariant: `timestamps.length === input.value.length`. `onInput(value)` resets the attempt if violated
  (e.g. undo, paste or autocorrect changed the text without a keystroke).
- Backspace pops one timestamp and taints the gap *into* the next retyped character, dropping stale
  taints for gaps that no longer exist; tainted gaps are excluded from scoring, and enrollment
  restarts a repetition that used Backspace. The UI also collapses the caret to the end on
  focus/click/select, and a visible **Clear** button wipes the field.
- Every inter-key gap is capped at 1500 ms (`getIntervals`).

### Enrollment — `buildProfile(reps, phraseHash)` / `createProfile(reps, phrase)`
Clean repetitions are collected (up to 6 — extra reps only if the first ones are inconsistent;
steady typists still finish in 3) and a consistent set of 3 is averaged per gap into
`{ v: 1, phraseHash, gaps: [...], reps: 3 }`, persisted to `localStorage`
(`cadencelock.profile.v1`, validated by `storage.js`). `selectConsistentProfile` in `core.js`
returns the first triple (in collection order) of up to 6 reps that passes `buildProfile`'s strict
consistency check — each rep's `similarity` to the mean of the other two ≥ 0.5. Trying triples out
of 6 instead of demanding the *first* 3 pass enrolls ~98% of σ=25%-jitter typists in simulation
(test 10) without lowering the bar; if no triple passes after 6 reps, enrollment asks for slower,
steadier typing rather than saving an unusable profile.
`phraseHash` is SHA-256 via `crypto.subtle.digest` when available (`hashPhrase`). Where
`crypto.subtle` is unavailable (non-HTTPS, non-localhost origins) it falls back to a cheap
non-cryptographic FNV-1a hash — the phrase itself is still never stored in the clear, but that
fallback is local-only/obfuscation-grade, **not** security. A repetition whose `similarity` to the
mean of the other two is < 0.5 is rejected as inconsistent. On unlock, the typed phrase is hashed
and compared against `phraseHash`.

### Verification — `verify(profile, attempt, { tol, mode, passAt })`
Returns `{ pass, score, perGap[] }`.

- **Per-gap score** (`gapScore`): `max(0, 1 − |act − exp| / max(tol × exp, 30))`.
- **Normalized mode** (default): the attempt's gaps are rescaled so their mean equals the enrolled
  mean (your overall tempo doesn't matter, your *relative* rhythm does). **Strict ms** mode skips rescaling.
- Defaults: tol 0.50 (norm) / 0.65 (ms), pass threshold 0.60. The tolerance slider (10–100%) overrides tol live.
- `similarity` is the mean gap score over non-tainted gaps; a length mismatch scores 0 and more than
  40% tainted gaps fails outright.

### UI — `app.js` (wiring only)
- Semantic `<main>`, `<section>`, `<form>`, `<output aria-live="polite">`; fully keyboard-operable
  (native radios, slider, buttons, visible `:focus-visible` outlines), responsive layout.
- Paired expected-vs-actual cadence bars per gap, coloured by `gapScore` (red → green), plus a
  visually-hidden accessible table with the same numbers. Bars appear **live while you type**
  (`renderLiveBars`, raw-ms colours) and are re-scored on completion; they also update when the
  slider/mode changes.
- Strict input hygiene on the passphrase field: `paste`, `drop`, `cut`, `copy` and `contextmenu`
  are blocked, so every timestamp comes from a real keystroke. The field is `type="text"` by default
  (a password field invites save-password prompts/autofill, which bypass keystroke capture, and hides
  typos) with an optional **Mask passphrase** checkbox that switches it to `type="password"`.
  Hashing fails closed: enrollment refuses to save a profile without a phrase hash, and unlock treats
  an unverifiable hash as a mismatch.
- Last 5 unlock attempts are kept in `localStorage` (`cadencelock.history.v1`); all storage
  reads/writes are `try/catch`-wrapped and validated in `storage.js`.
- Zero console errors/warnings by design: `<link rel="icon" href="data:,">`, guarded `JSON.parse`
  and `localStorage` access everywhere.

## Tests

```
node test.mjs
```

`node:assert` only (no test framework). Prints PASS/FAIL per test and exits non-zero on failure.
Includes a seeded simulation (test 5) with the enrollment noise included — the profile is built by
`buildProfile` from **3 noisy reps** of a true rhythm, and every attempt is a fresh noisy typing
(Gaussian jitter σ=18% per gap, tempo drift σ=12%). Normalized mode at tol 0.5 / passAt 0.6, for
that one seed: genuine 453/500 (90.6%) accepted, random impostors 2/500 (0.4%), close impostors
311/500 (62.2%).

### Accuracy across many enrollments

A single seeded enrollment is one draw and can be favorable, so `scripts/multi-enrollment-sim.mjs`
repeats the same model over **300 seeded enrollments** (300 attempts each, no thresholds changed):

```
node scripts/multi-enrollment-sim.mjs 300
genuine         mean 88.2%  p10 80.0%  p50 89.3%  p90 94.3%  min 57.0%  max 97.3%
close impostor  mean 56.3%  p10 47.0%  p50 56.3%  p90 65.3%  min 28.0%  max 71.3%
random impostor mean 0.2%   p10 0.0%   p50 0.0%   p90 0.7%   min 0.0%   max 1.7%
```

So on average ~88% of genuine attempts unlock and ~56% of close impostors (rhythm aimed at yours,
σ=15% per gap) get through, but a single enrollment can land anywhere in those ranges — as low as
57% genuine acceptance or as high as 71% impostor acceptance for an unlucky one. The numbers in
`test.mjs` (test 5) remain the fixed single-seed regression check.

## README questions

### Question 01 — Type 5 letters, Backspace twice, hold Shift for a capital: how do timestamps stay synced?

The browser-facing handler is `onPhraseKeyDown` in `app.js`; it forwards each event to
`capture.onKeyDown(...)` in `core.js` (`createCapture`), passing `{ key, ctrlKey, metaKey, altKey, repeat }`
and `caretAtEnd` (computed from `selectionStart === value.length`). It calls `event.preventDefault()`
only when the core returns `{ preventDefault: true }`. In `core.js` ([permalink](https://github.com/CodeWithVaradCodes/cadencelock/blob/00cda78c95b84b40ba5788cfa11599cce4479339/core.js#L157-L183)):

```js
const printable =
  event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
const edits = printable || event.key === 'Backspace' || event.key === 'Delete';
if (!edits) return { preventDefault: false };              // Tab, arrows, Home, End, Shift: always pass through
if (event.repeat || atEnd === false) return { preventDefault: true };
if (event.key === 'Delete') return { preventDefault: true };           // at end it's a no-op anyway
if (event.key === 'Backspace') {
  if (event.ctrlKey || event.altKey || event.metaKey) return { preventDefault: true }; // word-delete would desync
  const L = timestamps.length - 1;                          // length after the pop
  for (const g of [...tainted]) if (g >= L) tainted.delete(g);   // drop stale taints
  if (L >= 1) tainted.add(L - 1);
  timestamps.pop();
  return { preventDefault: false };
}
timestamps.push(Number(now()));                          // 'A' from Shift+A lands here
```

Walk-through: 5 letters → 5 timestamps. First Backspace pops to 4 and taints gap 3; second Backspace
pops to 3, **drops the now-stale gap-3 taint** (that gap no longer exists) and taints only gap 2 —
the gap from the surviving 3rd letter into the retyped 4th, which is the only one containing the
correction pause. The `Shift` keydown itself (`key === 'Shift'`) is a non-editing key and passes
through recording nothing; the following `A` keydown (length 1, no Ctrl/Meta/Alt, `shiftKey` is
irrelevant) records exactly one timestamp. Result: `timestamps.length === 4`, matching the 4 characters
in the input, and `tainted === {2}` even after retyping a clean 5th character (gap 3 is clean).
As a safety net, `onPhraseInput` in `app.js` calls `capture.onInput(value)`, which resets the attempt
if the lengths ever disagree (undo/paste/autocorrect). This exact scenario is asserted in `test.mjs` test 2.

### Question 02 — Saved gap 200 ms, typed 300 ms: exact score, and what does the slider change?

Open `gapScore(exp, act, tol)` in `core.js` ([permalink](https://github.com/CodeWithVaradCodes/cadencelock/blob/00cda78c95b84b40ba5788cfa11599cce4479339/core.js#L67-L73)):

```js
export function gapScore(exp, act, tol) {
  const denom = Math.max(tol * exp, 30);
  return Math.max(0, 1 - Math.abs(act - exp) / denom);
}
```

With `exp = 200`, `act = 300` (a 100 ms miss):

| tol | denominator `max(tol×200, 30)` | exact score |
|---|---|---|
| 0.35 | 70 | `max(0, 1 − 100/70) = 0` |
| 0.50 | 100 | `max(0, 1 − 100/100) = 0` |
| 0.60 | 120 | `1 − 100/120 ≈ 0.167` |
| 0.65 | 130 | `1 − 100/130 ≈ 0.231` |
| 0.75 | 150 | `1 − 100/150 ≈ 0.333` |

(These values are asserted verbatim in `test.mjs` test 1.)

That table is the **single-gap** score. The UI shows the whole-attempt percentage — the mean over
all 15 gaps — so one 100 ms miss among 15 otherwise-perfect gaps gives `(14 + score) / 15`:
**93.3% at tol 0.50** (score 0) and **94.9% at tol 0.65** (score ≈0.231) — still a pass at the 0.60 threshold.

The tolerance slider in `index.html` (`#tolerance-slider`, 10–100%) is read by `tolerance()` in
`app.js` and passed straight into `verify(...)` as `tol`. Dragging it right increases every gap's
denominator (`tol × expected`, with the 30 ms floor), so the same 100 ms miss costs less — scores
rise and `verify`'s pass/fail flips at the 0.60 threshold for borderline attempts. The `<output>`
next to the slider updates live (`#tolerance-output`), and the cadence bars/table re-score instantly.
Switching to **Strict ms** resets the slider to 65% and disables tempo rescaling, so the raw
200 vs 300 ms comparison above is exactly what you get; in **Normalized** mode (slider resets to 50%)
the attempt is rescaled to the enrolled mean first, so a uniformly slower attempt is not punished.

## User-story coverage

| # | Story | Implemented in |
|---|---|---|
| 1 | Enroll a custom passphrase over 3 successful repetitions, persist profile in `localStorage` | `app.js` `completeEnrollAttempt`/`tryEnroll`; `core.js` `selectConsistentProfile`/`buildProfile`/`createProfile` (first consistent triple of up to 6 clean reps, strict 0.5 gate); `storage.js` `saveProfile` (`cadencelock.profile.v1`) |
| 2 | Capture inter-keystroke latencies with `performance.now()`, ignoring `event.repeat` | `app.js` injected clock (`performance.now`); `core.js` `createCapture().onKeyDown` repeat guard |
| 3 | Block pasting in enrollment and verification inputs | `app.js` `paste`/`drop`/`cut`/`copy`/`contextmenu` blockers on the single shared input |
| 4 | Handle Backspace and clearing without corrupting timestamps / off-by-one | `core.js` Backspace pop + stale-taint cleanup; `onInput` invariant reset; **Clear** button (`#clear-attempt-btn`) in `index.html`/`app.js` |
| 5 | Configurable tolerance/threshold slider | `#tolerance-slider` + `#tolerance-output` in `index.html`; `tolerance()` in `app.js` → `verify(..., { tol })` |
| 6 | Visual cadence comparison (expected vs actual beat bars) | `renderLiveBars` (during typing) + `renderBars` (final) in `app.js`, `#cadence-bars` in `index.html`, `.cadence-fill` in `style.css` |
| 7 | Clear accessible unlocked/denied feedback with numeric similarity % | `<output id="result-output" aria-live="polite">` in `index.html`; `setStatus` in `app.js` |
| 8 | Responsive and keyboard-accessible | Native radios/slider/buttons, `:focus-visible` outlines, navigation keys never blocked (`core.js`), media queries in `style.css` |
| 9 | (Optional) Normalized vs Strict ms toggle | `#scoring-norm`/`#scoring-ms` radios; `scoringMode()` in `app.js`; `mode` in `core.js` `similarity`/`verify` |
| 10 | (Optional) Attempt History, last 5 unlock attempts | `recordHistory`/`renderHistory` in `app.js`; `addHistoryEntry` in `storage.js` (`cadencelock.history.v1`) |
| 11 | Zero console errors | `<link rel="icon" href="data:,">`; guarded `JSON.parse`/`localStorage` in `storage.js`; verified in-browser with clean console |
| 12 | Document algorithm, screenshots, deploy live site | This README; `screenshots/*.png`; GitHub Pages (see Live site link at top) |

## Honest limitations

CadenceLock (Lite) is a **weak second factor**, suitable for a hackathon demo — not real security.
Quantified by the seeded simulations (Normalized, tol 0.5 / passAt 0.6): random impostors almost
never pass (0.2% on average over 300 enrollments, max 1.7%), **but a close impostor who aims at your
rhythm perturbed by σ=15% per gap passes ~56% of attempts on average (up to 71% for an unlucky
enrollment)** — anyone who observes your typing rhythm (or replays measured timings) can reproduce
scores above threshold. Conversely ~12% of genuine attempts were denied on average (as low as 57%
acceptance for one enrollment), and real timing also varies with fatigue, keyboard and injury.
Treat it as a fun, educational demonstration of `performance.now()`, event hygiene and similarity
scoring in vanilla JavaScript — never as the only lock on anything sensitive.

Desktop keyboards only. Mobile soft keyboards report `key` as `'Unidentified'`, so CadenceLock
can’t time individual keystrokes there.
