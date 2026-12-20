# CadenceLock (Lite) — REVIEW PACKET for a web AI agent (no code execution)

INSTRUCTIONS FOR THE REVIEWING AI:
- You CANNOT run code, tests, or a browser. Review STATICALLY by reading the code below.
- Do not trust the README's claims — check each claim against the code files in this packet.
- Where a claim can only be verified by running (browser behavior, console, test output),
  mark it UNVERIFIABLE-BY-EXECUTION and instead trace the code path that should produce it.
- Recompute arithmetic by hand where relevant (gapScore table, canonical taint scenario).
- Deliver: PASS/FAIL/UNVERIFIABLE per numbered spec item in the brief at the end, with file+function evidence, bugs ranked by severity with concrete traces.

CONTEXT: Script Wars 2026 hackathon, pure Vanilla HTML/CSS/JS, no frameworks/CDN/build.
Repo: https://github.com/CodeWithVaradCodes/cadencelock
Live: https://codewithvaradcodes.github.io/cadencelock/
Binary screenshots are NOT in this packet; they are at screenshots/*.png in the repo (enroll.png, unlock-bars.png, denied-history.png) — you cannot view them; note that as unverifiable.

===== BEGIN FILE: README.md =====

===== BEGIN FILE: core.js =====
// CadenceLock (Lite) â€” DOM-free core.
// All time, storage and hashing dependencies are injected or feature-detected,
// so this module runs unchanged in the browser and in Node (for tests).

export const DEFAULT_PHRASE = 'script wars 2026';
export const MAX_GAP_MS = 1500;
export const DEFAULT_TOL = { norm: 0.5, ms: 0.65 };
export const DEFAULT_PASS_AT = 0.6;
export const TAINT_LIMIT = 0.4;
export const OUTLIER_MIN_SIMILARITY = 0.5;
export const REQUIRED_REPS = 3;

function capGap(gap) {
  const n = Number(gap);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, MAX_GAP_MS);
}

function resolveClock(now) {
  if (typeof now === 'function') return now;
  if (now && typeof now.now === 'function') return () => now.now();
  return () => Date.now();
}

// Accepts: a gaps/intervals array, a timestamps array wrapped in an object,
// or { gaps | intervals | timestamps, tainted }.
function toGaps(input) {
  if (input == null) return [];
  if (Array.isArray(input)) return input.map(capGap);
  if (typeof input === 'object') {
    if (Array.isArray(input.gaps)) return input.gaps.map(capGap);
    if (Array.isArray(input.intervals)) return input.intervals.map(capGap);
    if (Array.isArray(input.timestamps)) return getIntervals(input.timestamps);
  }
  return [];
}

function toTaintedSet(input, length) {
  let raw = [];
  if (input instanceof Set) raw = [...input];
  else if (Array.isArray(input)) raw = input;
  else if (input && typeof input === 'object' && input.tainted != null) {
    return toTaintedSet(input.tainted, length);
  }
  const set = new Set();
  for (const i of raw) {
    const n = Number(i);
    if (Number.isInteger(n) && n >= 0 && n < length) set.add(n);
  }
  return set;
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function getIntervals(timestamps) {
  if (!Array.isArray(timestamps)) return [];
  const gaps = [];
  for (let i = 1; i < timestamps.length; i++) {
    gaps.push(capGap(Number(timestamps[i]) - Number(timestamps[i - 1])));
  }
  return gaps;
}

export function gapScore(exp, act, tol) {
  const expected = Number(exp);
  const actual = Number(act);
  const tolerance = Number(tol);
  if (!Number.isFinite(expected) || !Number.isFinite(actual) || !Number.isFinite(tolerance)) return 0;
  const denom = Math.max(tolerance * expected, 30);
  return Math.max(0, 1 - Math.abs(actual - expected) / denom);
}

export function similarity(expected, actual, options = {}) {
  const mode = options.mode === 'ms' ? 'ms' : 'norm';
  const tol = options.tol != null ? Number(options.tol) : DEFAULT_TOL[mode];
  const expGaps = toGaps(expected);
  let actGaps = toGaps(actual);
  if (expGaps.length === 0 || expGaps.length !== actGaps.length) return 0;

  const tainted = toTaintedSet(
    options.tainted != null ? options.tainted : actual,
    expGaps.length,
  );
  if (tainted.size / expGaps.length > TAINT_LIMIT) return 0;

  if (mode === 'norm') {
    const live = (arr) => arr.filter((_, i) => !tainted.has(i));
    const expMean = mean(live(expGaps).length ? live(expGaps) : expGaps);
    const actMean = mean(live(actGaps).length ? live(actGaps) : actGaps);
    if (actMean > 0 && expMean > 0) {
      const scale = expMean / actMean;
      actGaps = actGaps.map((g) => capGap(g * scale));
    }
  }

  const scores = [];
  for (let i = 0; i < expGaps.length; i++) {
    if (tainted.has(i)) continue;
    scores.push(gapScore(expGaps[i], actGaps[i], tol));
  }
  if (!scores.length) return 0;
  return mean(scores);
}

export function verify(profile, attempt, options = {}) {
  const mode = options.mode === 'ms' ? 'ms' : 'norm';
  const tol = options.tol != null ? Number(options.tol) : DEFAULT_TOL[mode];
  const passAt = options.passAt != null ? Number(options.passAt) : DEFAULT_PASS_AT;
  const expGaps = toGaps(profile);
  const actRaw = toGaps(attempt);

  if (!expGaps.length || expGaps.length !== actRaw.length) {
    return { pass: false, score: 0, perGap: expGaps.map(() => 0) };
  }

  const tainted = toTaintedSet(
    options.tainted != null ? options.tainted : attempt,
    expGaps.length,
  );
  if (tainted.size / expGaps.length > TAINT_LIMIT) {
    return { pass: false, score: 0, perGap: expGaps.map(() => 0) };
  }

  let actGaps = actRaw;
  if (mode === 'norm') {
    const live = (arr) => arr.filter((_, i) => !tainted.has(i));
    const expMean = mean(live(expGaps).length ? live(expGaps) : expGaps);
    const actMean = mean(live(actGaps).length ? live(actGaps) : actGaps);
    if (actMean > 0 && expMean > 0) {
      const scale = expMean / actMean;
      actGaps = actGaps.map((g) => capGap(g * scale));
    }
  }

  const perGap = expGaps.map((exp, i) => gapScore(exp, actGaps[i], tol));
  // Score itself excludes tainted gaps (same rule as similarity()).
  const liveScores = perGap.filter((_, i) => !tainted.has(i));
  const score = liveScores.length ? mean(liveScores) : 0;
  return { pass: score >= passAt, score, perGap };
}

export function createCapture(deps = {}) {
  const now = resolveClock(deps.now);
  let timestamps = [];
  let tainted = new Set();
  let valueLength = 0;

  function reset() {
    timestamps = [];
    tainted = new Set();
    valueLength = 0;
  }

  function onKeyDown(event, caretAtEnd) {
    if (!event || typeof event.key !== 'string') return { preventDefault: false };
    const atEnd =
      caretAtEnd && typeof caretAtEnd === 'object' ? caretAtEnd.caretAtEnd : caretAtEnd;
    // Only keys that actually edit text are ever blocked. Navigation keys
    // (Tab, arrows, Home, End, Shift, â€¦) always pass through â€” blocking them
    // when the caret is mid-text would keyboard-trap the user.
    const printable =
      event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    const edits = printable || event.key === 'Backspace' || event.key === 'Delete';
    if (!edits) return { preventDefault: false };
    if (event.repeat || atEnd === false) return { preventDefault: true };
    if (event.key === 'Delete') return { preventDefault: true }; // at end it's a no-op anyway
    if (event.key === 'Backspace') {
      if (event.ctrlKey || event.altKey || event.metaKey) return { preventDefault: true }; // word-delete would desync
      const L = timestamps.length - 1; // length after the pop
      for (const g of [...tainted]) if (g >= L) tainted.delete(g); // drop stale taints
      if (L >= 1) tainted.add(L - 1); // gap INTO the next retyped char
      if (timestamps.length > 0) timestamps.pop();
      valueLength = timestamps.length;
      return { preventDefault: false };
    }

    timestamps.push(Number(now()));
    valueLength = timestamps.length;
    return { preventDefault: false };
  }

  function onInput(value) {
    if (typeof value !== 'string' || value.length !== timestamps.length) {
      reset();
      return;
    }
    valueLength = value.length;
  }

  return {
    onKeyDown,
    onInput,
    reset,
    get timestamps() {
      return [...timestamps];
    },
    get tainted() {
      return new Set(tainted);
    },
    get valueLength() {
      return valueLength;
    },
  };
}

export async function hashPhrase(phrase) {
  const text = String(phrase ?? '');
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
      return `sha256:${hex}`;
    }
  } catch {
    // Fall through to the non-cryptographic fallback.
  }
  // Fallback (non-secure contexts without crypto.subtle): FNV-1a hash.
  // The phrase itself is still never stored; this hash is local-only and
  // is NOT cryptographic security.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `fnv1a:${h.toString(16).padStart(8, '0')}:${text.length}`;
}

function repTainted(input, length) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return toTaintedSet(input.tainted, length);
  }
  return new Set();
}

export function buildProfile(reps, phraseHashOrOptions = '', options = {}) {
  // Default minSimilarity is the spec's 0.5. The option exists for callers
  // that need a different gate; enrollment uses the strict default.
  const minSimilarity =
    options.minSimilarity ??
    (phraseHashOrOptions && typeof phraseHashOrOptions === 'object'
      ? phraseHashOrOptions.minSimilarity
      : undefined) ??
    OUTLIER_MIN_SIMILARITY;
  if (!Array.isArray(reps) || reps.length !== REQUIRED_REPS) {
    throw new Error(`buildProfile requires exactly ${REQUIRED_REPS} repetitions`);
  }
  const repGaps = reps.map(toGaps);
  const len = repGaps[0].length;
  if (!len) throw new Error('buildProfile: repetitions have no gaps');
  for (const gaps of repGaps) {
    if (gaps.length !== len) throw new Error('buildProfile: repetition length mismatch');
  }
  reps.forEach((rep, i) => {
    if (repTainted(rep, len).size > 0) {
      throw new Error('buildProfile: tainted repetition must be re-enrolled');
    }
  });

  // Reject a rep too dissimilar to the mean of the others (default norm tol).
  for (let i = 0; i < repGaps.length; i++) {
    const others = repGaps.filter((_, j) => j !== i);
    const meanOfOthers = others[0].map((_, k) => mean(others.map((g) => g[k])));
    const sim = similarity(meanOfOthers, repGaps[i], { mode: 'norm' });
    if (sim < minSimilarity) {
      throw new Error(`buildProfile: inconsistent repetition ${i} (similarity ${sim.toFixed(3)} < ${minSimilarity})`);
    }
  }

  const gaps = repGaps[0].map((_, k) => mean(repGaps.map((g) => g[k])));
  let phraseHash = '';
  if (typeof phraseHashOrOptions === 'string') phraseHash = phraseHashOrOptions;
  else if (phraseHashOrOptions && typeof phraseHashOrOptions === 'object') {
    phraseHash = phraseHashOrOptions.phraseHash ?? '';
  }
  return { v: 1, phraseHash, gaps, reps: REQUIRED_REPS };
}

export async function createProfile(reps, phrase) {
  const phraseHash = await hashPhrase(phrase);
  return buildProfile(reps, phraseHash);
}

// Enrollment selection: given >= 3 collected clean repetitions, return a
// profile built from the first triple (in order) that passes buildProfile's
// strict consistency check, or null if no triple passes. The UI collects
// up to 6 reps and uses this so variable typists aren't rejected forever;
// typists too erratic for any triple get null ("no consistent set").
export function selectConsistentProfile(reps, phraseHash = '') {
  if (!Array.isArray(reps) || reps.length < REQUIRED_REPS) return null;
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      for (let k = j + 1; k < reps.length; k++) {
        try {
          return buildProfile([reps[i], reps[j], reps[k]], phraseHash);
        } catch {
          // This triple is inconsistent â€” try the next combination.
        }
      }
    }
  }
  return null;
}

===== END FILE: core.js =====

===== BEGIN FILE: storage.js =====
// DOM-free storage helpers for CadenceLock (Lite).
// Storage is injected ({ getItem, setItem, removeItem }) so this module
// runs in Node tests with a fake store and in the browser with localStorage.
// Every read/write is wrapped in try/catch: storage may be unavailable
// (private mode, quota, disabled cookies) and must never break the app.

export const PROFILE_KEY = 'cadencelock.profile.v1';
export const HISTORY_KEY = 'cadencelock.history.v1';
export const HISTORY_LIMIT = 5;
// Custom passphrases are allowed, so the gap count is the phrase length
// minus one (default phrase: 16 chars -> 15 gaps). Keep sane bounds.
export const MIN_PROFILE_GAPS = 3;
export const MAX_PROFILE_GAPS = 64;

function safeGet(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage, key, value) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(storage, key) {
  try {
    if (storage && typeof storage.removeItem === 'function') storage.removeItem(key);
  } catch {
    // Removal is best-effort.
  }
}

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

export function isValidProfile(p) {
  return (
    p !== null &&
    typeof p === 'object' &&
    !Array.isArray(p) &&
    p.v === 1 &&
    typeof p.phraseHash === 'string' &&
    p.reps === 3 &&
    Array.isArray(p.gaps) &&
    p.gaps.length >= MIN_PROFILE_GAPS &&
    p.gaps.length <= MAX_PROFILE_GAPS &&
    p.gaps.every((g) => isFiniteNumber(g) && g >= 0 && g <= 1500)
  );
}

export function parseProfile(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const p = JSON.parse(raw);
    return isValidProfile(p) ? p : null;
  } catch {
    return null;
  }
}

export function loadProfile(storage) {
  return parseProfile(safeGet(storage, PROFILE_KEY));
}

export function saveProfile(storage, profile) {
  if (!isValidProfile(profile)) return false;
  try {
    return safeSet(storage, PROFILE_KEY, JSON.stringify(profile));
  } catch {
    return false;
  }
}

export function removeProfile(storage) {
  safeRemove(storage, PROFILE_KEY);
}

export function isValidHistoryEntry(e) {
  return (
    e !== null &&
    typeof e === 'object' &&
    !Array.isArray(e) &&
    typeof e.at === 'string' &&
    typeof e.pass === 'boolean' &&
    isFiniteNumber(e.score) &&
    e.score >= 0 &&
    e.score <= 1 &&
    (e.mode === 'norm' || e.mode === 'ms') &&
    isFiniteNumber(e.tol)
  );
}

export function parseHistory(raw) {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidHistoryEntry).slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function loadHistory(storage) {
  return parseHistory(safeGet(storage, HISTORY_KEY));
}

export function saveHistory(storage, history) {
  const clean = (Array.isArray(history) ? history.filter(isValidHistoryEntry) : []).slice(
    0,
    HISTORY_LIMIT,
  );
  try {
    return safeSet(storage, HISTORY_KEY, JSON.stringify(clean));
  } catch {
    return false;
  }
}

// Newest first, capped at HISTORY_LIMIT.
export function addHistoryEntry(history, entry) {
  const clean = (Array.isArray(history) ? history.filter(isValidHistoryEntry) : []).slice(
    0,
    HISTORY_LIMIT - 1,
  );
  return isValidHistoryEntry(entry) ? [entry, ...clean] : clean;
}

export function clearHistory(storage) {
  safeRemove(storage, HISTORY_KEY);
}

===== END FILE: storage.js =====

===== BEGIN FILE: app.js =====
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
// honest users; picking the best triple out of 6 fixes enrollment without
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
      ? `Re-enrolling replaces the saved profile. Clean repetitions collected: ${reps.length} (up to ${MAX_ENROLL_REPS}; the most consistent 3 enroll). Any backspace restarts the current repetition.`
      : `Type a passphrase and save each clean repetition (${reps.length} collected, up to ${MAX_ENROLL_REPS}; the most consistent 3 enroll). Any backspace restarts the current repetition.`;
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
        `Even the most consistent 3 of ${collected} clean repetitions were too different to enroll. ` +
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

// Build a profile from the most consistent 3 collected reps at the strict
// 0.5 consistency gate (core selectConsistentProfile). Keeping earlier reps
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

===== END FILE: app.js =====

===== BEGIN FILE: index.html =====
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="CadenceLock (Lite) â€” a vanilla-JS keystroke rhythm authenticator. Enroll your typing cadence for a passphrase, then unlock by typing it the same way.">
  <link rel="icon" href="data:,">
  <title>CadenceLock (Lite) â€” Keystroke Rhythm Authenticator</title>
  <link rel="stylesheet" href="style.css">
  <script type="module" src="app.js"></script>
</head>
<body>
  <header class="site-header">
    <p class="eyebrow">Script Wars 2026 Â· Pure Vanilla HTML Â· CSS Â· JS</p>
    <h1>CadenceLock <span>(Lite)</span></h1>
    <p class="tagline">It doesnâ€™t just check <em>what</em> you type â€” it checks the rhythm between your keystrokes.</p>
  </header>

  <main class="layout">
    <section class="panel" aria-labelledby="controls-heading">
      <h2 id="controls-heading">Enroll &amp; unlock</h2>

      <form id="cadence-form" novalidate>
        <fieldset class="mode-fieldset">
          <legend>Mode</legend>
          <label class="radio-card">
            <input type="radio" name="app-mode" id="mode-enroll" value="enroll" checked>
            <span>Enroll</span>
          </label>
          <label class="radio-card">
            <input type="radio" name="app-mode" id="mode-unlock" value="unlock">
            <span>Unlock</span>
          </label>
        </fieldset>

        <p id="enrollment-status" class="status-line">No profile yet. Type a passphrase three clean times.</p>

        <div class="field">
          <label for="phrase-input">
            Passphrase
            <span class="field-hint">(default suggestion: <code>script wars 2026</code> â€” or type your own, 4+ characters)</span>
          </label>
          <input
            id="phrase-input"
            class="phrase-input"
            name="phrase"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Type the passphrase in your natural rhythmâ€¦"
            aria-describedby="length-hint hygiene-hint">
          <label class="checkbox-row" for="mask-toggle">
            <input type="checkbox" id="mask-toggle">
            <span>Mask passphrase (hide characters while typing)</span>
          </label>
          <p id="length-hint" class="hint">0 characters</p>
          <p id="hygiene-hint" class="hint">
            Typing only: paste, drop, cut, copy and the context menu are blocked here so every
            timestamp comes from a real keystroke. The first clean enrollment repetition sets
            your passphrase; finish a repetition with the button below or by pressing Enter
            (typing the exact default phrase submits automatically).
          </p>
        </div>

        <fieldset class="mode-fieldset">
          <legend>Scoring mode</legend>
          <label class="radio-card">
            <input type="radio" name="scoring-mode" id="scoring-norm" value="norm" checked>
            <span>Normalized</span>
          </label>
          <label class="radio-card">
            <input type="radio" name="scoring-mode" id="scoring-ms" value="ms">
            <span>Strict ms</span>
          </label>
        </fieldset>

        <div class="field slider-field">
          <label for="tolerance-slider">Tolerance</label>
          <div class="slider-row">
            <input type="range" id="tolerance-slider" min="10" max="100" step="5" value="50"
              aria-describedby="tolerance-output tolerance-hint">
            <output id="tolerance-output" for="tolerance-slider">50%</output>
          </div>
          <p id="tolerance-hint" class="hint">Higher = more forgiving. Normalized defaults to 50%, Strict ms to 65%.</p>
        </div>

        <output id="result-output" class="result-output" aria-live="polite">Ready.</output>

        <div class="actions">
          <button type="submit" id="submit-rep-btn" class="btn btn-primary">Save repetition</button>
          <button type="button" id="clear-attempt-btn" class="btn" aria-label="Clear attempt">Clear</button>
          <button type="button" id="clear-profile-btn" class="btn btn-danger">Clear saved profile</button>
        </div>
      </form>
    </section>

    <section class="panel" aria-labelledby="bars-heading">
      <h2 id="bars-heading">Cadence comparison</h2>
      <p class="hint">
        Paired bars per gap: <span class="legend-swatch legend-expected" aria-hidden="true"></span> expected (enrolled)
        vs. <span class="legend-swatch legend-actual" aria-hidden="true"></span> actual, coloured by gap score
        (red â†’ green). Bars appear live while you type (raw-ms colours); the finished attempt is re-scored
        in the chosen mode. Lengths are raw milliseconds; in Normalized mode the final colour uses tempo-rescaled gaps.
        Hatched actual bars were tainted by a backspace and are excluded from the score.
      </p>
      <div id="cadence-bars" class="cadence-bars">
        <p id="bars-empty" class="empty-state">No attempt yet â€” complete an unlock attempt to see your cadence bars.</p>
      </div>
      <div id="cadence-table-wrap" class="visually-hidden">
        <table id="cadence-table">
          <caption>Expected versus actual cadence for every gap, with its gap score.</caption>
          <thead>
            <tr>
              <th scope="col">Gap</th>
              <th scope="col">Between</th>
              <th scope="col">Expected (ms)</th>
              <th scope="col">Actual (ms)</th>
              <th scope="col">Gap score</th>
            </tr>
          </thead>
          <tbody id="cadence-table-body"></tbody>
        </table>
      </div>
    </section>

    <section class="panel" aria-labelledby="history-heading">
      <h2 id="history-heading">Recent unlock attempts</h2>
      <ul id="attempt-history" class="history-list">
        <li class="empty-state">No attempts recorded yet.</li>
      </ul>
    </section>
  </main>

  <footer class="site-footer">
    <p>CadenceLock (Lite) is a learning demo and a <strong>weak second factor</strong>: a similar-rhythm impostor can pass.
      Timing is captured with <code>performance.now()</code>; scoring lives in the DOM-free <code>core.js</code>.</p>
  </footer>

  <noscript><p class="noscript">CadenceLock needs JavaScript enabled â€” it is a vanilla-JS keystroke dynamics demo.</p></noscript>
</body>
</html>

===== END FILE: index.html =====

===== BEGIN FILE: style.css =====
/* CadenceLock (Lite) â€” pure CSS, custom properties drive dynamic states. */
:root {
  --bg: #0f172a;
  --panel: #ffffff;
  --ink: #0f172a;
  --muted: #475569;
  --accent: #2563eb;
  --accent-dark: #1d4ed8;
  --expected: #64748b;
  --ok: #15803d;
  --bad: #b91c1c;
  --warn-bg: #fef3c7;
  --ok-bg: #dcfce7;
  --bad-bg: #fee2e2;
  --border: #cbd5e1;
  --radius: 14px;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: linear-gradient(180deg, #e0e7ff 0%, #f1f5f9 320px);
  color: var(--ink);
  line-height: 1.5;
}

.site-header {
  text-align: center;
  padding: 2.5rem 1rem 1rem;
}

.eyebrow {
  text-transform: uppercase;
  letter-spacing: 0.08em;
  font-size: 0.78rem;
  color: var(--accent-dark);
  font-weight: 700;
  margin: 0 0 0.5rem;
}

.site-header h1 { margin: 0; font-size: clamp(2rem, 5vw, 3rem); }
.site-header h1 span { color: var(--accent); }

.tagline { color: var(--muted); max-width: 38rem; margin: 0.5rem auto 0; }

.layout {
  max-width: 64rem;
  margin: 0 auto;
  padding: 1rem;
  display: grid;
  gap: 1.25rem;
}

.panel {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 1.25rem 1.5rem;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
}

.panel h2 { margin-top: 0; }

.mode-fieldset {
  border: 1px solid var(--border);
  border-radius: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  margin: 0 0 1rem;
}

.mode-fieldset legend { font-weight: 600; padding: 0 0.35rem; }

.radio-card {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0.35rem 0.85rem;
  cursor: pointer;
}

.radio-card:has(input:checked) {
  border-color: var(--accent);
  background: #eff6ff;
  font-weight: 600;
}

.radio-card:has(input:disabled) { opacity: 0.45; cursor: not-allowed; }

.status-line { font-weight: 600; color: var(--accent-dark); }

.field { margin-bottom: 1.1rem; }
.field label { display: block; font-weight: 600; margin-bottom: 0.35rem; }
.field-hint { font-weight: 400; color: var(--muted); font-size: 0.88rem; }

.phrase-input {
  width: 100%;
  font-size: 1.15rem;
  letter-spacing: 0.04em;
  padding: 0.7rem 0.85rem;
  border: 2px solid var(--border);
  border-radius: 10px;
}

.phrase-input:focus { border-color: var(--accent); outline: none; }

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-weight: 400;
  margin-top: 0.45rem;
}
.checkbox-row input { width: 1.05rem; height: 1.05rem; accent-color: var(--accent); }

.hint { color: var(--muted); font-size: 0.9rem; }

.slider-row { display: flex; align-items: center; gap: 1rem; }
.slider-row input[type="range"] { flex: 1; accent-color: var(--accent); height: 2rem; }
.slider-row output { font-weight: 700; min-width: 3.2rem; text-align: right; font-variant-numeric: tabular-nums; }

.result-output {
  display: block;
  border-radius: 10px;
  padding: 0.85rem 1rem;
  background: #f8fafc;
  border: 1px solid var(--border);
  font-weight: 600;
  min-height: 3rem;
}

.result-output.is-pass { background: var(--ok-bg); border-color: var(--ok); }
.result-output.is-fail { background: var(--bad-bg); border-color: var(--bad); }
.result-output.is-warn { background: var(--warn-bg); border-color: #d97706; }

.actions { display: flex; flex-wrap: wrap; gap: 0.6rem; margin-top: 1rem; }

.btn {
  font: inherit;
  font-weight: 600;
  padding: 0.55rem 1.1rem;
  border-radius: 999px;
  border: 2px solid var(--border);
  background: #fff;
  cursor: pointer;
}

.btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn-primary:hover { background: var(--accent-dark); }
.btn-danger { color: var(--bad); }
.btn-danger:hover { border-color: var(--bad); }

/* Visible keyboard focus everywhere. */
:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}

/* --- Cadence bars --- */
.cadence-bars { display: grid; gap: 0.85rem; }

.cadence-row {
  display: grid;
  grid-template-columns: 7.5rem 1fr 3.4rem;
  gap: 0.75rem;
  align-items: center;
}

.cadence-label { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
.cadence-score { text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); }

.bar-pair { display: grid; gap: 0.25rem; }

.cadence-track {
  height: 0.65rem;
  background: #f1f5f9;
  border-radius: 999px;
  overflow: hidden;
}

.cadence-fill {
  height: 100%;
  width: 0;
  border-radius: inherit;
  transition: width 240ms ease;
}

.cadence-fill.is-expected { background: var(--expected); }
.cadence-fill.is-actual.is-tainted {
  opacity: 0.55;
  background-image: repeating-linear-gradient(45deg, rgba(255,255,255,0.65) 0 4px, transparent 4px 8px);
}

.legend-swatch {
  display: inline-block;
  width: 0.9rem;
  height: 0.9rem;
  border-radius: 3px;
  vertical-align: -0.12rem;
}
.legend-expected { background: var(--expected); }
.legend-actual { background: hsl(120 65% 42%); }

.empty-state { color: var(--muted); font-style: italic; }

/* Screen-reader-only (the cadence table stays reachable by assistive tech). */
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.history-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.4rem; }
.history-list li {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.45rem 0.8rem;
  font-variant-numeric: tabular-nums;
}
.history-list li.is-pass { border-left: 6px solid var(--ok); }
.history-list li.is-fail { border-left: 6px solid var(--bad); }

.site-footer {
  max-width: 64rem;
  margin: 0 auto;
  padding: 0 1rem 2.5rem;
  color: var(--muted);
  font-size: 0.92rem;
}

.noscript { text-align: center; font-weight: 700; padding: 1rem; }

@media (max-width: 640px) {
  .panel { padding: 1rem; }
  .cadence-row { grid-template-columns: 1fr 3rem; }
  .bar-pair { grid-column: 1 / -1; order: 3; }
  .actions .btn { flex: 1 1 auto; }
}

@media (prefers-reduced-motion: reduce) {
  .cadence-fill { transition: none; }
}

===== END FILE: style.css =====

===== BEGIN FILE: test.mjs =====
import assert from 'node:assert';
import {
  createCapture,
  getIntervals,
  gapScore,
  similarity,
  buildProfile,
  selectConsistentProfile,
  verify,
  hashPhrase,
  DEFAULT_PHRASE,
} from './core.js';
import {
  PROFILE_KEY,
  HISTORY_KEY,
  parseProfile,
  parseHistory,
  loadProfile,
  saveProfile,
  loadHistory,
  saveHistory,
  addHistoryEntry,
  isValidProfile,
} from './storage.js';

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}: ${err && err.message ? err.message : err}`);
  }
}
const approx = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} !~= ${expected}`);

// Seeded RNG (mulberry32) so test 5 is deterministic.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('1. gapScore known values', () => {
  approx(gapScore(200, 300, 0.35), 0);
  approx(gapScore(200, 300, 0.5), 0);
  approx(gapScore(200, 300, 0.6), 1 / 6);
  approx(gapScore(200, 300, 0.65), 0.23076923076923078);
  approx(gapScore(200, 300, 0.75), 1 / 3);
});

test('2. capture: Backspace x2 + Shift+A, tainted gaps, invariant length 4', () => {
  let t = 1000;
  const cap = createCapture({ now: () => t });
  for (const ch of 'abcde') {
    t += 100;
    assert.deepStrictEqual(cap.onKeyDown({ key: ch }, true), { preventDefault: false });
  }
  assert.strictEqual(cap.timestamps.length, 5);
  cap.onKeyDown({ key: 'Backspace' }, true);
  cap.onKeyDown({ key: 'Backspace' }, true);
  assert.strictEqual(cap.timestamps.length, 3);
  // Shift alone adds nothing.
  cap.onKeyDown({ key: 'Shift', shiftKey: true }, true);
  assert.strictEqual(cap.timestamps.length, 3);
  t += 100;
  cap.onKeyDown({ key: 'A', shiftKey: true }, true);
  assert.strictEqual(cap.timestamps.length, 4);
  assert.strictEqual(cap.valueLength, 4);
  // Only gap 2 stays tainted: it runs from the surviving 3rd letter into
  // the retyped 4th ('A') and includes the correction pause. Gap 3 sits
  // between two cleanly retyped chars, so the stale-taint cleanup on the
  // second Backspace correctly drops it.
  assert.deepStrictEqual([...cap.tainted].sort((a, b) => a - b), [2]);
  // Retyping one more clean character adds no new taint (gap 3 stays clean).
  t += 100;
  cap.onKeyDown({ key: 'x' }, true);
  assert.strictEqual(cap.timestamps.length, 5);
  assert.deepStrictEqual([...cap.tainted].sort((a, b) => a - b), [2]);
  // Arrows / Tab / modified keys add nothing.
  cap.onKeyDown({ key: 'ArrowLeft' }, true);
  cap.onKeyDown({ key: 'Tab' }, true);
  cap.onKeyDown({ key: 'a', ctrlKey: true }, true);
  cap.onKeyDown({ key: 'a', metaKey: true }, true);
  cap.onKeyDown({ key: 'a', altKey: true }, true);
  assert.strictEqual(cap.timestamps.length, 5);
});

test('2b. capture: caret-not-at-end rejected; onInput violation resets', () => {
  let t = 0;
  const cap = createCapture({ now: () => t });
  t += 50; cap.onKeyDown({ key: 'a' }, true);
  t += 50;
  assert.deepStrictEqual(cap.onKeyDown({ key: 'b' }, false), { preventDefault: true });
  assert.strictEqual(cap.timestamps.length, 1);
  // No keyboard trap: navigation keys pass through even mid-text.
  for (const key of ['Tab', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Shift']) {
    assert.deepStrictEqual(
      cap.onKeyDown({ key }, false),
      { preventDefault: false },
      `${key} must pass through when caret is mid-text`,
    );
  }
  // Editing keys are still blocked mid-text, and Delete/Ctrl+Backspace never desync.
  assert.deepStrictEqual(cap.onKeyDown({ key: 'Backspace' }, false), { preventDefault: true });
  assert.deepStrictEqual(cap.onKeyDown({ key: 'Delete' }, true), { preventDefault: true });
  assert.deepStrictEqual(cap.onKeyDown({ key: 'Backspace', ctrlKey: true }, true), { preventDefault: true });
  assert.strictEqual(cap.timestamps.length, 1);
  cap.onInput('ab'); // violates invariant (2 !== 1) â€” e.g. undo/paste/autocorrect changed text without a keystroke
  assert.strictEqual(cap.timestamps.length, 0);
  assert.strictEqual(cap.valueLength, 0);
  t += 50; cap.onKeyDown({ key: 'a' }, true);
  cap.onInput('a'); // consistent: no reset
  assert.strictEqual(cap.timestamps.length, 1);
  cap.reset();
  assert.strictEqual(cap.valueLength, 0);
  assert.strictEqual(cap.tainted.size, 0);
});

test('3. repeat keydown rejected, adds nothing', () => {
  let t = 0;
  const cap = createCapture({ now: () => t });
  t += 10; cap.onKeyDown({ key: 'a' }, true);
  t += 10;
  assert.deepStrictEqual(cap.onKeyDown({ key: 'a', repeat: true }, true), { preventDefault: true });
  assert.strictEqual(cap.timestamps.length, 1);
});

test('4. perfect replay scores 1.0; length mismatch scores 0', () => {
  const gaps = Array.from({ length: 15 }, (_, i) => 120 + i * 9);
  const profile = { v: 1, phraseHash: 'x', gaps, reps: 3 };
  const ok = verify(profile, [...gaps], { tol: 0.5, mode: 'norm', passAt: 0.6 });
  assert.strictEqual(ok.pass, true);
  approx(ok.score, 1);
  assert.strictEqual(ok.perGap.length, 15);
  ok.perGap.forEach((s) => approx(s, 1));
  const bad = verify(profile, gaps.slice(0, 14), { tol: 0.5, mode: 'norm', passAt: 0.6 });
  assert.strictEqual(bad.pass, false);
  approx(bad.score, 0);
  approx(similarity(gaps, gaps.slice(0, 14), { tol: 0.5, mode: 'norm' }), 0);
  approx(similarity(gaps, [...gaps], { tol: 0.5, mode: 'norm' }), 1);
});

test('4b. getIntervals caps at 1500ms', () => {
  assert.deepStrictEqual(getIntervals([0, 100, 5000]), [100, 1500]);
});

test('5. simulation: noisy enrollment, 500 genuine vs 500 random + 500 close impostors', () => {
  const rng = mulberry32(2026);
  // True underlying rhythm. NOT used directly as the profile and NOT used
  // directly as attempts: every draw below is a fresh noisy typing of it.
  const truth = Array.from({ length: 15 }, (_, i) => 95 + ((i * 53) % 170));
  // Gaussian (Boxâ€“Muller) noise: unbounded, unlike uniform Â±% jitter which
  // can never produce the occasional wild gap a real typist produces.
  const gauss = () => {
    let u = 0; let v = 0;
    while (!u) u = rng();
    while (!v) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const noisyTyping = (base = truth) => {
    const drift = Math.max(0.5, 1 + gauss() * 0.12); // tempo drift, Ïƒ=12%
    return base.map((g) => Math.max(10, g * drift * (1 + gauss() * 0.18))); // jitter Ïƒ=18%
  };
  // Enrollment noise included: profile comes from buildProfile on 3 noisy reps.
  const profile = buildProfile([noisyTyping(), noisyTyping(), noisyTyping()], 'sha256:x');
  let genuinePass = 0;
  let impostorPass = 0;
  let closePass = 0;
  for (let n = 0; n < 500; n++) {
    if (verify(profile, noisyTyping(), { tol: 0.5, mode: 'norm', passAt: 0.6 }).pass) genuinePass++;
  }
  for (let n = 0; n < 500; n++) {
    const attempt = Array.from({ length: 15 }, () => 70 + rng() * 310);
    if (verify(profile, attempt, { tol: 0.5, mode: 'norm', passAt: 0.6 }).pass) impostorPass++;
  }
  // Close impostor: aims at the true rhythm perturbed by Ïƒ=15% per gap,
  // then types it with the same motor noise (drift + jitter) as a genuine user.
  for (let n = 0; n < 500; n++) {
    const aimed = truth.map((g) => Math.max(10, g * (1 + gauss() * 0.15)));
    const attempt = noisyTyping(aimed);
    if (verify(profile, attempt, { tol: 0.5, mode: 'norm', passAt: 0.6 }).pass) closePass++;
  }
  console.log(
    `  genuine accepted: ${genuinePass}/500 (${(genuinePass / 5).toFixed(1)}%), ` +
    `random impostors accepted: ${impostorPass}/500 (${(impostorPass / 5).toFixed(1)}%), ` +
    `close impostors (Â±15%) accepted: ${closePass}/500 (${(closePass / 5).toFixed(1)}%)`,
  );
  assert.ok(genuinePass >= 425, `genuine ${genuinePass} < 425 (85%)`);
  assert.ok(impostorPass <= 15, `impostors ${impostorPass} > 15 (3%)`);
});

test('6. buildProfile rejects an inconsistent rep; accepts consistent reps', () => {
  const good = Array.from({ length: 15 }, () => 200);
  const near = good.map((g, i) => g + (i % 2 ? 8 : -8));
  const bad = Array.from({ length: 15 }, (_, i) => (i % 2 ? 320 : 80));
  assert.throws(() => buildProfile([good, near, bad]), /inconsistent/);
  const profile = buildProfile([good, near, [...good]], 'sha256:deadbeef');
  assert.strictEqual(profile.v, 1);
  assert.strictEqual(profile.reps, 3);
  assert.strictEqual(profile.phraseHash, 'sha256:deadbeef');
  assert.strictEqual(profile.gaps.length, 15);
  assert.throws(() => buildProfile([good, near]), /exactly 3/);
  // Default threshold is the spec's 0.5; the option only relaxes/tightens on request.
  assert.throws(() => buildProfile([good, near, [...good]], 'x', { minSimilarity: 0.99 }), /inconsistent/);
  assert.doesNotThrow(() => buildProfile([good, near, [...good]], 'x', { minSimilarity: 0.35 }));
});

// Test 7 (async): hashPhrase uses SHA-256 when available, deterministic.
try {
  const h = await hashPhrase(DEFAULT_PHRASE);
  assert.strictEqual(typeof h, 'string');
  assert.ok(h.length > 0);
  assert.strictEqual(h, await hashPhrase(DEFAULT_PHRASE));
  passed++;
  console.log(`PASS 7. hashPhrase (${h.startsWith('sha256:') ? 'SHA-256 via crypto.subtle' : 'plain-string fallback'})`);
} catch (err) {
  failed++;
  console.log(`FAIL 7. hashPhrase: ${err && err.message ? err.message : err}`);
}

test('8. storage: corrupt JSON / invalid shapes rejected, valid round-trips', () => {
  const store = new Map();
  const fake = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const profile = { v: 1, phraseHash: 'sha256:x', gaps: Array(15).fill(120), reps: 3 };
  assert.strictEqual(saveProfile(fake, profile), true);
  assert.deepStrictEqual(loadProfile(fake), profile);
  store.set(PROFILE_KEY, '{not json');
  assert.strictEqual(loadProfile(fake), null);
  assert.strictEqual(parseProfile('{"v":2}'), null);
  assert.strictEqual(isValidProfile({ ...profile, gaps: [1, 2] }), false); // < min gaps
  assert.strictEqual(isValidProfile({ ...profile, gaps: Array(15).fill(9999) }), false); // > 1500 cap
  assert.strictEqual(saveProfile(fake, { v: 2 }), false);

  assert.deepStrictEqual(loadHistory(fake), []);
  const h1 = { at: '2026-12-20T00:00:00.000Z', pass: true, score: 0.9, mode: 'norm', tol: 0.5 };
  let hist = addHistoryEntry([], h1);
  for (let i = 0; i < 7; i++) {
    hist = addHistoryEntry(hist, { ...h1, pass: false, score: i / 10 });
  }
  assert.strictEqual(hist.length, 5); // last-5 cap, newest first
  assert.strictEqual(saveHistory(fake, hist), true);
  assert.strictEqual(loadHistory(fake).length, 5);
  store.set(HISTORY_KEY, 'nope');
  assert.deepStrictEqual(parseHistory(store.get(HISTORY_KEY)), []);
  assert.deepStrictEqual(parseHistory('[{"bogus":true}]'), []);
});

test('9. storage: throwing storage never breaks load/save', () => {
  const hostile = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.strictEqual(loadProfile(hostile), null);
  assert.deepStrictEqual(loadHistory(hostile), []);
  assert.strictEqual(saveProfile(hostile, { v: 1, phraseHash: 'x', gaps: Array(15).fill(1), reps: 3 }), false);
  assert.strictEqual(loadProfile(null), null);
});

test('10. enrollment selection: 25% jitter succeeds within 6 reps >=95%; 60% jitter finds no consistent set', () => {
  const rng = mulberry32(777);
  const gauss = () => {
    let u = 0; let v = 0;
    while (!u) u = rng();
    while (!v) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const truth = Array.from({ length: 15 }, (_, i) => 95 + ((i * 53) % 170));
  const noisyRep = (sigma) => {
    const drift = Math.max(0.5, 1 + gauss() * 0.12);
    return truth.map((g) => Math.max(10, g * drift * (1 + gauss() * sigma)));
  };

  // Fast typists (sigma=25%): best-3-of-6 at the strict 0.5 gate enrolls >=95%.
  const TRIALS = 200;
  let enrolled = 0;
  for (let n = 0; n < TRIALS; n++) {
    const reps = Array.from({ length: 6 }, () => noisyRep(0.25));
    if (selectConsistentProfile(reps, 'sha256:x')) enrolled++;
  }
  console.log(`  sigma=25% enrollments succeeded: ${enrolled}/${TRIALS} (${(enrolled / 2).toFixed(1)}%)`);
  assert.ok(enrolled >= TRIALS * 0.95, `only ${enrolled}/${TRIALS} enrolled at sigma=25%`);

  // Absurd jitter (sigma=60%): no consistent triple exists -> null, no profile saved.
  for (let n = 0; n < 50; n++) {
    const reps = Array.from({ length: 6 }, () => noisyRep(0.6));
    assert.strictEqual(selectConsistentProfile(reps, 'sha256:x'), null);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

===== END FILE: test.mjs =====

===== BEGIN FILE: package.json =====
{
  "name": "cadencelock-lite",
  "private": true,
  "version": "1.0.0",
  "description": "CadenceLock (Lite) â€” pure vanilla HTML/CSS/JS keystroke rhythm authenticator (Script Wars 2026). No dependencies, no build step.",
  "type": "module",
  "scripts": {
    "test": "node test.mjs",
    "start": "npx serve ."
  }
}

===== END FILE: package.json =====
===== END FILE: README.md =====

===== REVIEW BRIEF (spec to check against the code above) =====
Contract: (1) Passphrase default "script wars 2026" (16 chars=15 gaps); custom 4+ char passphrases, first clean rep defines it.
(2) core.js exports createCapture{onKeyDown,onInput,reset,timestamps,tainted,valueLength}, getIntervals, gapScore, similarity, buildProfile, verify{pass,score,perGap}, hashPhrase/createProfile/selectConsistentProfile. Logic must be DOM-free in core.js; app.js wires DOM only; clock performance.now() injected in app.js, never Date.now() for capture.
(3) Timestamp ONLY key.length===1 without ctrl/meta/alt. repeat/caret-not-at-end blocked ONLY for editing keys; Tab/arrows/Home/End/Shift must pass through (keyboard trap check).
(4) Backspace pops 1 timestamp, taints only the gap into the next retyped char, drops stale taints. Trace: 5 chars, Backspace x2, Shift+A, +1 char => timestamps 5, tainted exactly {2}.
(5) timestamps.length===input length invariant; onInput resets on violation. Gaps capped 1500ms.
(6) gapScore=max(0,1-|act-exp|/max(tol*exp,30)); verify (200,300): tol.35=0,.5=0,.6=.167,.65=.231,.75=.333; whole-attempt 1 bad gap of 15 = (14+score)/15 (93.3%@.5).
(7) similarity=mean over non-tainted; length mismatch=0; >40% tainted=fail. norm mode rescales attempt mean to enrolled mean; ms doesn't. Defaults norm tol .50 / ms .65 / passAt .60 unchanged.
(8) Enrollment: up to 6 clean reps, best 3 must pass strict buildProfile gate (similarity to mean-of-others >=0.5). NO relaxed fallback anywhere (grep mentally for 0.35 retry in app.js). Profile {v:1,phraseHash,gaps,reps:3} at localStorage cadencelock.profile.v1. SHA-256 via crypto.subtle, FNV-1a fallback (never plaintext stored). FAIL CLOSED hashing both ways.
(9) UI: main/section/form/output aria-live polite; enroll+unlock; mode radios; slider 10-100% live output; bars live during typing + final, colored by gapScore, hidden accessible table; paste/drop/cut/copy/contextmenu blocked; Ctrl+Z blocked; caret collapse on focus/click/select; Clear button; Enter evaluates wrong-length too; field type=text default + Mask checkbox to password; autocomplete etc off; history capped 5 in storage.js cadencelock.history.v1.
(10) Zero console errors by construction: icon data:, all JSON.parse/localStorage try/catch+validated, completeAttempt .catch-guarded (no void promise).
Check test.mjs statically: test2 canonical scenario, test5 sim (profile from buildProfile on 3 noisy reps, fresh noisy genuine; reported genuine 90.6%, random 0.4%, close-impostor 62.2% at tol.5/pass.6), test10 (sigma25 enrolls within 6 >=95% reported 98%; sigma60 => null). Flag if tests are written to be kind rather than honest. README: live URL top, run-locally (file:// warning), Q1/Q2 with permalinks + tainted {2} walkthrough, 12-row coverage table, screenshots referenced (files exist in repo, unverifiable here), honest limitations with sim numbers.
Explicitly confirm/refute by reading: (a) no keyboard trap, (b) tainted={2}, (c) no relaxed enrollment fallback, (d) live bars code path exists, (e) fail-closed hash paths, (f) .catch on completeAttempt, (g) history cap in storage.js, (h) every identifier the README names exists in code.
===== END BRIEF =====

