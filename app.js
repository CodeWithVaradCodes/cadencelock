// CadenceLock (Lite) — UI wiring only.
// All timing/scoring logic lives in the DOM-free core.js; this file only
// translates DOM events into core calls and renders core results.

import {
  createCapture,
  getIntervals,
  verify,
  gapScore,
  selectConsistentProfile,
  hashPhrase,
  DEFAULT_PHRASE,
  DEFAULT_PASS_AT,
} from './core.js';
import {
  loadProfile,
  saveProfile,
  removeProfile,
  loadHistory,
  saveHistory,
  addHistoryEntry,
  clearHistory,
} from './storage.js';

const MIN_PHRASE_LENGTH = 4;
// Enrollment collects up to this many clean repetitions and picks the most
// consistent 3 at the strict 0.5 gate (core selectConsistentProfile). Real
// typists vary a lot gap-to-gap, so demanding the first 3 pass rejects many
// honest users; trying triples out of 6 fixes enrollment without
// lowering the consistency bar.
const MAX_ENROLL_REPS = 6;

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const storage = getStorage();

// performance.now() (high-resolution, monotonic) instead of Date.now().
const capture = createCapture({
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
});

const form = document.getElementById('cadence-form');
const phraseInput = document.getElementById('phrase-input');
const resultOutput = document.getElementById('result-output');
const enrollmentStatus = document.getElementById('enrollment-status');
const lengthHint = document.getElementById('length-hint');
const toleranceSlider = document.getElementById('tolerance-slider');
const toleranceOutput = document.getElementById('tolerance-output');
const modeEnroll = document.getElementById('mode-enroll');
const modeUnlock = document.getElementById('mode-unlock');
const scoringNorm = document.getElementById('scoring-norm');
const scoringMs = document.getElementById('scoring-ms');
const submitBtn = document.getElementById('submit-rep-btn');
const barsBox = document.getElementById('cadence-bars');
const tableBody = document.getElementById('cadence-table-body');
const historyList = document.getElementById('attempt-history');
const maskToggle = document.getElementById('mask-toggle');

let profile = loadProfile(storage);
let history = loadHistory(storage);
let enrolledPhrase = null; // set by the first clean enrollment repetition
let reps = []; // clean enrollment repetitions (gap arrays)
let lastAttempt = null; // { phrase, gaps, tainted } of the last unlock attempt

function appMode() {
  return modeUnlock.checked && profile ? 'unlock' : 'enroll';
}

function scoringMode() {
  return scoringMs.checked ? 'ms' : 'norm';
}

function tolerance() {
  return Number(toleranceSlider.value) / 100;
}

function setStatus(message, kind = '') {
  resultOutput.textContent = message;
  resultOutput.className = kind ? `result-output is-${kind}` : 'result-output';
}

function updateLengthHint() {
  const expected =
    appMode() === 'unlock' && profile ? profile.gaps.length + 1 : null;
  lengthHint.textContent =
    `${phraseInput.value.length} character${phraseInput.value.length === 1 ? '' : 's'}` +
    (expected ? ` / ${expected}` : '');
}

function updateEnrollmentStatus() {
  if (appMode() === 'unlock') {
    enrollmentStatus.textContent = profile
      ? 'Profile loaded. Type your passphrase in your enrolled rhythm to unlock.'
      : 'No profile saved yet — switch to Enroll.';
    submitBtn.textContent = 'Submit attempt';
    modeUnlock.disabled = !profile;
  } else {
    enrollmentStatus.textContent = profile
      ? `Re-enrolling replaces the saved profile. Clean repetitions collected: ${reps.length} (up to ${MAX_ENROLL_REPS}; a consistent set of 3 from your attempts enrolls). Any backspace restarts the current repetition.`
      : `Type a passphrase and save each clean repetition (${reps.length} collected, up to ${MAX_ENROLL_REPS}; a consistent set of 3 from your attempts enrolls). Any backspace restarts the current repetition.`;
    submitBtn.textContent = 'Save repetition';
    modeUnlock.disabled = !profile;
  }
}

function resetAttempt(message) {
  capture.reset();
  phraseInput.value = '';
  updateLengthHint();
  if (message) setStatus(message, 'warn');
  try {
    phraseInput.focus({ preventScroll: true });
  } catch {
    phraseInput.focus();
  }
}

function displayChar(ch) {
  return ch === ' ' ? '␣' : ch;
}

function renderBars(phrase, expectedGaps, actualGaps, perGap, tainted) {
  barsBox.replaceChildren();
  tableBody.replaceChildren();
  if (!expectedGaps.length) {
    const p = document.createElement('p');
    p.className = 'empty-state';
    p.textContent = 'No attempt yet — complete an unlock attempt to see your cadence bars.';
    barsBox.append(p);
    return;
  }

  const scale = Math.max(300, ...expectedGaps, ...actualGaps);
  expectedGaps.forEach((expected, i) => {
    const actual = actualGaps[i] ?? 0;
    const score = perGap[i] ?? 0;
    const from = displayChar(phrase[i] ?? '?');
    const to = displayChar(phrase[i + 1] ?? '?');

    // Visual paired bars (decorative; the table below carries the numbers).
    const row = document.createElement('div');
    row.className = 'cadence-row';
    row.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'cadence-label';
    label.textContent = `${i + 1}. ${from}→${to}`;
    row.append(label);

    const pair = document.createElement('div');
    pair.className = 'bar-pair';
    const expTrack = document.createElement('div');
    expTrack.className = 'cadence-track';
    const expFill = document.createElement('div');
    expFill.className = 'cadence-fill is-expected';
    expFill.style.width = `${Math.round((expected / scale) * 100)}%`;
    expTrack.append(expFill);

    const actTrack = document.createElement('div');
    actTrack.className = 'cadence-track';
    const actFill = document.createElement('div');
    actFill.className = `cadence-fill is-actual${tainted.has(i) ? ' is-tainted' : ''}`;
    actFill.style.width = `${Math.round((actual / scale) * 100)}%`;
    // Colour by gap score: 0 = red, 1 = green (from the --score custom property concept).
    actFill.style.backgroundColor = `hsl(${Math.round(score * 130)} 68% 42%)`;
    actFill.style.setProperty('--score', String(score));
    actTrack.append(actFill);
    pair.append(expTrack, actTrack);
    row.append(pair);

    const scoreEl = document.createElement('span');
    scoreEl.className = 'cadence-score';
    scoreEl.textContent = `${Math.round(score * 100)}%`;
    row.append(scoreEl);
    barsBox.append(row);

    // Accessible numbers (visually hidden table, readable by screen readers).
    const tr = document.createElement('tr');
    for (const text of [
      String(i + 1),
      `${from} → ${to}`,
      String(Math.round(expected)),
      String(Math.round(actual)),
      `${Math.round(score * 100)}%`,
    ]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    tableBody.append(tr);
  });
}

function renderHistory() {
  historyList.replaceChildren();
  if (!history.length) {
    const li = document.createElement('li');
    li.className = 'empty-state';
    li.textContent = 'No attempts recorded yet.';
    historyList.append(li);
    return;
  }
  for (const entry of history) {
    const li = document.createElement('li');
    li.className = entry.pass ? 'is-pass' : 'is-fail';
    let when = entry.at;
    try {
      when = new Date(entry.at).toLocaleTimeString();
    } catch {
      when = entry.at;
    }
    li.textContent =
      `${entry.pass ? 'Unlocked' : 'Denied'} · ${when} · score ${Math.round(entry.score * 100)}% · ` +
      `${entry.mode === 'ms' ? 'Strict ms' : 'Normalized'} · tol ${Math.round(entry.tol * 100)}%`;
    historyList.append(li);
  }
}

function recordHistory(pass, score) {
  history = addHistoryEntry(history, {
    at: new Date().toISOString(),
    pass,
    score,
    mode: scoringMode(),
    tol: tolerance(),
  });
  saveHistory(storage, history);
  renderHistory();
}

function rerenderLastAttempt() {
  if (!profile || !lastAttempt) return;
  const result = verify(profile, lastAttempt, {
    tol: tolerance(),
    mode: scoringMode(),
    passAt: DEFAULT_PASS_AT,
  });
  renderBars(lastAttempt.phrase, profile.gaps, lastAttempt.gaps, result.perGap, lastAttempt.tainted);
}

async function completeEnrollAttempt(value, gaps, tainted) {
  if (tainted.size > 0) {
    resetAttempt('That repetition used Backspace, so it was restarted — type it cleanly from scratch.');
    updateEnrollmentStatus();
    return;
  }
  if (enrolledPhrase !== null && value !== enrolledPhrase) {
    resetAttempt('That repetition didn’t match the first one — repetitions must be identical. Restarting enrollment.');
    enrolledPhrase = null;
    reps = [];
    updateEnrollmentStatus();
    return;
  }
  enrolledPhrase = value;
  reps = [...reps, gaps];
  if (reps.length < 3) {
    resetAttempt(`Repetition ${reps.length} saved. Type it again, same rhythm.`);
    updateEnrollmentStatus();
    return;
  }
  const enrolled = await tryEnroll();
  if (!enrolled) {
    if (reps.length >= MAX_ENROLL_REPS) {
      const collected = reps.length;
      enrolledPhrase = null;
      reps = [];
      resetAttempt(
        `No consistent set of 3 among ${collected} clean repetitions was close enough to enroll. ` +
        'Try typing slower and steadier — aim for the same speed on every repetition, and don’t rush the short gaps.',
      );
    } else {
      resetAttempt(
        `${reps.length} clean repetitions saved, but no consistent set of 3 yet — keep typing (up to ${MAX_ENROLL_REPS}). ` +
        'Slower and steadier helps: same pace every time.',
      );
    }
    updateEnrollmentStatus();
    return;
  }
  profile = enrolled.profile;
  reps = [];
  enrolledPhrase = null;
  // Never claim the profile was saved when storage rejected it (quota,
  // private mode, storage disabled): saveProfile returns false on failure.
  // The profile stays usable for this session only, and we say so.
  const saved = saveProfile(storage, profile);
  modeUnlock.checked = true;
  lastAttempt = null;
  renderBars('', [], [], [], new Set());
  renderHistory();
  resetAttempt(
    saved
      ? 'Profile enrolled and saved. Now try to unlock by typing with the same rhythm.'
      : 'Profile built but NOT saved — this browser rejected storage (private mode, storage full, or storage disabled). It will only work until reload; free up space or allow site storage, then re-enroll.',
  );
  updateEnrollmentStatus();
}

// Build a profile from the first triple of collected reps that passes the
// strict 0.5 consistency gate (core selectConsistentProfile). Keeping earlier reps
// (instead of discarding everything) stops honest but variable typists from
// being rejected forever; if no triple passes after 6 reps the caller shows
// the steadier-typing message.
async function tryEnroll() {
  let phraseHash = '';
  try {
    phraseHash = await hashPhrase(enrolledPhrase ?? '');
  } catch {
    phraseHash = '';
  }
  // Fail closed: without a phrase hash there is no passphrase check at
  // unlock time, so refuse to enroll instead of saving a hash-less profile.
  if (!phraseHash) return null;
  const selected = selectConsistentProfile(reps, phraseHash);
  return selected ? { profile: selected } : null;
}

async function completeUnlockAttempt(value, gaps, tainted) {
  if (!profile) {
    resetAttempt('No profile saved yet — enroll first.');
    return;
  }
  lastAttempt = { phrase: value, gaps, tainted };
  const result = verify(profile, lastAttempt, {
    tol: tolerance(),
    mode: scoringMode(),
    passAt: DEFAULT_PASS_AT,
  });
  renderBars(value, profile.gaps, gaps, result.perGap, tainted);

  // Fail closed: a missing/unverifiable phrase hash never counts as a match.
  let phraseOk = false;
  if (profile.phraseHash) {
    try {
      phraseOk = (await hashPhrase(value)) === profile.phraseHash;
    } catch {
      phraseOk = false;
    }
  }
  const unlocked = result.pass && phraseOk;
  const pct = Math.round(result.score * 100);
  if (unlocked) {
    setStatus(`Unlocked — rhythm match ${pct}%.`, 'pass');
  } else if (!phraseOk) {
    setStatus(`Denied — that wasn’t the enrolled passphrase (rhythm match ${pct}%).`, 'fail');
  } else {
    setStatus(`Denied — rhythm match ${pct}% (needed ${Math.round(DEFAULT_PASS_AT * 100)}% or more).`, 'fail');
  }
  recordHistory(unlocked, result.score);
  resetAttempt();
}

async function completeAttempt() {
  const value = phraseInput.value;
  const gaps = getIntervals(capture.timestamps);
  const tainted = new Set(capture.tainted);
  if (appMode() === 'enroll') {
    if (value.length < MIN_PHRASE_LENGTH) {
      setStatus(`Passphrase needs at least ${MIN_PHRASE_LENGTH} characters (currently ${value.length}).`, 'warn');
      return;
    }
    await completeEnrollAttempt(value, gaps, tainted);
  } else {
    await completeUnlockAttempt(value, gaps, tainted);
  }
}

// Keep the caret pinned to the end so mid-text editing (which the core
// blocks to protect the timestamp invariant) rarely arises. Navigation
// keys still pass through, and the Clear button wipes the field.
function collapseCaretToEnd() {
  try {
    const len = phraseInput.value.length;
    phraseInput.setSelectionRange(len, len);
  } catch {
    // Selection API unavailable (e.g. some input types) — nothing to do.
  }
}

// --- Keydown handler: delegates every timing decision to core.createCapture ---
function onPhraseKeyDown(event) {
  // Undo/redo change the text without a timestamped keystroke: block them.
  // (Any other text change without a keystroke still hits the onInput
  // invariant in core, which resets the attempt cleanly.)
  const mod = event.ctrlKey || event.metaKey;
  const k = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  if (mod && (k === 'z' || k === 'y')) {
    event.preventDefault();
    return;
  }
  const caretAtEnd =
    phraseInput.selectionStart === phraseInput.value.length &&
    phraseInput.selectionEnd === phraseInput.value.length;
  const decision = capture.onKeyDown(
    {
      key: event.key,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      repeat: event.repeat,
    },
    caretAtEnd,
  );
  if (decision.preventDefault) event.preventDefault();
}

// Live cadence bars while typing (unlock mode): draw the gaps captured so
// far against the enrolled profile, coloured by raw-ms gapScore. The
// finished attempt is re-rendered by verify() in the chosen scoring mode.
function renderLiveBars() {
  if (appMode() !== 'unlock' || !profile) return;
  const actual = getIntervals(capture.timestamps);
  if (!actual.length) return;
  const expected = profile.gaps.slice(0, actual.length);
  const perGap = actual.map((act, i) => gapScore(expected[i], act, tolerance()));
  renderBars(phraseInput.value, expected, actual, perGap, new Set(capture.tainted));
}

// completeAttempt is async; never let a throw become an unhandled rejection
// (a console error). Surface failures in the UI instead. The in-flight flag
// also blocks duplicate submissions: rapid Enter presses or an auto-submit
// racing the form submit must not process the same input twice (e.g. pushing
// a duplicate enrollment rep or recording the same unlock attempt twice).
let attemptInFlight = false;
function runCompleteAttempt() {
  if (attemptInFlight) return;
  attemptInFlight = true;
  completeAttempt()
    .catch(() => {
      setStatus('Something went wrong evaluating that attempt. Your profile was not changed — please try again.', 'fail');
    })
    .finally(() => {
      attemptInFlight = false;
    });
}

function onPhraseInput() {
  capture.onInput(phraseInput.value);
  if (capture.timestamps.length !== phraseInput.value.length) {
    // Invariant violated (should not happen with hygiene on): reset cleanly.
    capture.reset();
    phraseInput.value = '';
    updateLengthHint();
    setStatus('Attempt was reset because the input changed without keystrokes.', 'warn');
    return;
  }
  updateLengthHint();
  renderLiveBars();
  const value = phraseInput.value;
  const knownLength =
    appMode() === 'unlock' && profile
      ? profile.gaps.length + 1
      : enrolledPhrase
        ? enrolledPhrase.length
        : value === DEFAULT_PHRASE
          ? DEFAULT_PHRASE.length
          : null;
  if (knownLength !== null && value.length === knownLength) {
    runCompleteAttempt();
  }
}

function blockClipboard(event) {
  event.preventDefault();
}

phraseInput.addEventListener('keydown', onPhraseKeyDown);
phraseInput.addEventListener('input', onPhraseInput);
phraseInput.addEventListener('focus', collapseCaretToEnd);
phraseInput.addEventListener('click', collapseCaretToEnd);
phraseInput.addEventListener('select', collapseCaretToEnd);
phraseInput.addEventListener('paste', blockClipboard);
phraseInput.addEventListener('drop', blockClipboard);
phraseInput.addEventListener('cut', blockClipboard);
phraseInput.addEventListener('copy', blockClipboard);
phraseInput.addEventListener('contextmenu', blockClipboard);

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!phraseInput.value) {
    setStatus(appMode() === 'enroll' ? 'Type your passphrase first, then save the repetition.' : 'Type the passphrase to attempt unlock.', 'warn');
    return;
  }
  runCompleteAttempt();
});

document.getElementById('clear-attempt-btn').addEventListener('click', () => {
  resetAttempt('Attempt cleared.');
  updateEnrollmentStatus();
});

document.getElementById('clear-profile-btn').addEventListener('click', () => {
  removeProfile(storage);
  clearHistory(storage);
  profile = null;
  history = [];
  reps = [];
  enrolledPhrase = null;
  lastAttempt = null;
  modeEnroll.checked = true;
  renderBars('', [], [], [], new Set());
  renderHistory();
  resetAttempt('Saved profile and attempt history cleared. Enroll again to start fresh.');
  updateEnrollmentStatus();
});

for (const radio of [modeEnroll, modeUnlock]) {
  radio.addEventListener('change', () => {
    if (radio === modeUnlock && radio.checked && !profile) {
      modeEnroll.checked = true;
      setStatus('No profile saved yet — enroll first.', 'warn');
      return;
    }
    resetAttempt();
    updateEnrollmentStatus();
  });
}

// Mode toggle also resets the slider to that mode's default tolerance.
function onScoringModeChange() {
  toleranceSlider.value = scoringMs.checked ? '65' : '50';
  toleranceOutput.textContent = `${toleranceSlider.value}%`;
  rerenderLastAttempt();
}
scoringNorm.addEventListener('change', onScoringModeChange);
scoringMs.addEventListener('change', onScoringModeChange);

// Optional masking: the field is type="text" by default (password fields
// invite save-password prompts and autofill, bypassing keystroke capture;
// masking also hid typos). Checking this switches it to type="password".
if (maskToggle) {
  maskToggle.addEventListener('change', () => {
    phraseInput.type = maskToggle.checked ? 'password' : 'text';
    collapseCaretToEnd();
    phraseInput.focus();
  });
}

// Live tolerance read-out (and live re-scoring of the last attempt).
toleranceSlider.addEventListener('input', () => {
  toleranceOutput.textContent = `${toleranceSlider.value}%`;
  rerenderLastAttempt();
});

// --- Init ---
if (profile) modeUnlock.checked = true;
modeUnlock.disabled = !profile;
renderHistory();
updateEnrollmentStatus();
updateLengthHint();
setStatus(profile ? 'Profile loaded. Ready to unlock.' : 'Ready. Enroll your rhythm to begin.');
