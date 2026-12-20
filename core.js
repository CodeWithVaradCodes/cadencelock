// CadenceLock (Lite) — DOM-free core.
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

  // A bare array passed as `actual` is never a taint list: its values are
  // milliseconds, not indices. Only an explicit options.tainted, or an
  // object carrying a .tainted field (the { gaps, tainted } shape), counts.
  const taintInput =
    options.tainted != null ? options.tainted : actual && !Array.isArray(actual) ? actual : null;
  const tainted = toTaintedSet(taintInput, expGaps.length);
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
    // (Tab, arrows, Home, End, Shift, …) always pass through — blocking them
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
          // This triple is inconsistent — try the next combination.
        }
      }
    }
  }
  return null;
}
