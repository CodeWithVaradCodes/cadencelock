# CadenceLock (Lite) — Keystroke Rhythm Authenticator

Pure Vanilla HTML · CSS · JavaScript. No frameworks, no libraries, no build step, no CDN.
Deployable to Vercel as-is (static files: `index.html`, `style.css`, `core.js`, `storage.js`, `app.js`).

CadenceLock enrolls your typing rhythm for a passphrase (default: `script wars 2026`, or your own
4+ character passphrase) and later unlocks only if you type it with a similar rhythm. Timing is
captured with `performance.now()` (high-resolution, monotonic), not `Date.now()`.

## Screenshots

<!-- TODO (author): replace these placeholders with real screenshots or a short screen recording
     of the deployed site before submitting. Suggested shots: -->
- Enrollment (3 clean repetitions): ![Enrollment](screenshots/enroll.png)
- Unlock attempt with cadence bars: ![Unlock with cadence bars](screenshots/unlock-bars.png)
- Denied attempt + attempt history: ![Denied attempt and history](screenshots/denied-history.png)
- Mobile layout: ![Mobile layout](screenshots/mobile.png)

## How it works

### Capture — `createCapture({ now })` in `core.js`
`core.js` is DOM-free: the clock is injected (`performance.now` in the browser), so the same file
runs in Node for `test.mjs`. `createCapture` returns `onKeyDown(event, caretAtEnd)`, `onInput(value)`,
`reset()`, and getters `timestamps`, `tainted` (a `Set`), `valueLength`.

- A timestamp is recorded **only** when `key.length === 1` and there is no Ctrl/Meta/Alt.
  Shift, arrows and Tab record nothing (but Shift+`A` records the `A`).
- `event.repeat` (held key) or caret-not-at-end returns `{ preventDefault: true }` and records nothing.
- Invariant: `timestamps.length === input.value.length`. `onInput(value)` resets the attempt if violated.
- Backspace pops one timestamp and taints the gap *into* the next retyped character; tainted gaps are
  excluded from scoring, and enrollment restarts a repetition that used Backspace.
- Every inter-key gap is capped at 1500 ms (`getIntervals`).

### Enrollment — `buildProfile(reps, phraseHash)` / `createProfile(reps, phrase)`
Three clean repetitions are averaged per gap into `{ v: 1, phraseHash, gaps: [...], reps: 3 }`
and persisted to `localStorage` (`cadencelock.profile.v1`, validated by `storage.js`).
`phraseHash` is SHA-256 via `crypto.subtle.digest` when available, with a plain-string fallback
(`hashPhrase`). A repetition whose `similarity` to the mean of the other two is < 0.5 is rejected
as inconsistent. The phrase itself is never stored — on unlock, the typed phrase is hashed and compared.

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
  visually-hidden accessible table with the same numbers. Bars update live when the slider/mode changes.
- Strict input hygiene on the passphrase field: `paste`, `drop`, `cut`, `copy` and `contextmenu`
  are blocked, so every timestamp comes from a real keystroke.
- Last 5 unlock attempts are kept in `localStorage` (`cadencelock.history.v1`); all storage
  reads/writes are `try/catch`-wrapped and validated in `storage.js`.
- Zero console errors/warnings by design: `<link rel="icon" href="data:,">`, guarded `JSON.parse`
  and `localStorage` access everywhere.

## Tests

```
node test.mjs
```

`node:assert` only (no test framework). Prints PASS/FAIL per test and exits non-zero on failure.
Includes a seeded simulation: 500 genuine attempts (18% per-gap jitter, 12% tempo drift) and
500 random impostors — Normalized mode at tol 0.5 / passAt 0.6 accepted 500/500 genuine and 2/500 impostors in the reference run.

## README questions

### Question 01 — Type 5 letters, Backspace twice, hold Shift for a capital: how do timestamps stay synced?

The browser-facing handler is `onPhraseKeyDown` in `app.js`; it forwards each event to
`capture.onKeyDown(...)` in `core.js` (`createCapture`), passing `{ key, ctrlKey, metaKey, altKey, repeat }`
and `caretAtEnd` (computed from `selectionStart === value.length`). It calls `event.preventDefault()`
only when the core returns `{ preventDefault: true }`. In `core.js`:

```js
if (event.repeat) return { preventDefault: true };      // held keys record nothing
if (atEnd === false) return { preventDefault: true };    // mid-text typing records nothing
if (event.key === 'Backspace') {
  if (timestamps.length > 1) tainted.add(timestamps.length - 2); // gap into the retyped char
  timestamps.pop();
  return { preventDefault: false };
}
const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
if (!isPrintable) return { preventDefault: false };      // Shift/Tab/arrows: no timestamp
timestamps.push(Number(now()));                          // 'A' from Shift+A lands here
```

Walk-through: 5 letters → 5 timestamps. Backspace pops to 4 and taints gap 3; second Backspace pops
to 3 and taints gap 2 (the gaps *into* the characters about to be retyped). The `Shift` keydown itself
(`key === 'Shift'`, length ≠ 1) records nothing; the following `A` keydown (length 1, no Ctrl/Meta/Alt,
`shiftKey` is irrelevant) records exactly one timestamp. Result: `timestamps.length === 4`, matching
the 4 characters in the input. As a safety net, `onPhraseInput` in `app.js` calls `capture.onInput(value)`,
which resets the attempt if the lengths ever disagree. This exact scenario is asserted in `test.mjs` test 2.

### Question 02 — Saved gap 200 ms, typed 300 ms: exact score, and what does the slider change?

Open `gapScore(exp, act, tol)` in `core.js`:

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

The tolerance slider in `index.html` (`#tolerance-slider`, 10–100%) is read by `tolerance()` in
`app.js` and passed straight into `verify(...)` as `tol`. Dragging it right increases every gap's
denominator (`tol × expected`, with the 30 ms floor), so the same 100 ms miss costs less — scores
rise and `verify`'s pass/fail flips at the 0.60 threshold for borderline attempts. The `<output>`
next to the slider updates live (`#tolerance-output`), and the cadence bars/table re-score instantly.
Switching to **Strict ms** resets the slider to 65% and disables tempo rescaling, so the raw
200 vs 300 ms comparison above is exactly what you get; in **Normalized** mode (slider resets to 50%)
the attempt is rescaled to the enrolled mean first, so a uniformly slower attempt is not punished.

## Honest limitations

CadenceLock (Lite) is a **weak second factor**, suitable for a hackathon demo — not real security.
A similar-rhythm impostor can pass: anyone who observes your typing rhythm (or replays measured
timings) can reproduce scores above threshold, and the seeded simulation shows random impostors
occasionally pass too (2/500 — those are *random* timings, not imitations). Keystroke timing also
varies with fatigue, keyboard and injury, so genuine users will sometimes be denied. Treat it as a
fun, educational demonstration of `performance.now()`, event hygiene and similarity scoring in
vanilla JavaScript — never as the only lock on anything sensitive.
