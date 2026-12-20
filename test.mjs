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
  cap.onInput('ab'); // violates invariant (2 !== 1) — e.g. undo/paste/autocorrect changed text without a keystroke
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
  // Gaussian (Box–Muller) noise: unbounded, unlike uniform ±% jitter which
  // can never produce the occasional wild gap a real typist produces.
  const gauss = () => {
    let u = 0; let v = 0;
    while (!u) u = rng();
    while (!v) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const noisyTyping = (base = truth) => {
    const drift = Math.max(0.5, 1 + gauss() * 0.12); // tempo drift, σ=12%
    return base.map((g) => Math.max(10, g * drift * (1 + gauss() * 0.18))); // jitter σ=18%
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
  // Close impostor: aims at the true rhythm perturbed by σ=15% per gap,
  // then types it with the same motor noise (drift + jitter) as a genuine user.
  for (let n = 0; n < 500; n++) {
    const aimed = truth.map((g) => Math.max(10, g * (1 + gauss() * 0.15)));
    const attempt = noisyTyping(aimed);
    if (verify(profile, attempt, { tol: 0.5, mode: 'norm', passAt: 0.6 }).pass) closePass++;
  }
  console.log(
    `  genuine accepted: ${genuinePass}/500 (${(genuinePass / 5).toFixed(1)}%), ` +
    `random impostors accepted: ${impostorPass}/500 (${(impostorPass / 5).toFixed(1)}%), ` +
    `close impostors (±15%) accepted: ${closePass}/500 (${(closePass / 5).toFixed(1)}%)`,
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

  // Fast typists (sigma=25%): a consistent triple among 6 reps at the strict 0.5 gate enrolls >=95%.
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

test('11. similarity: ms gap values are never read as taint indices', () => {
  const expected = Array(15).fill(120);
  const actual = [...expected];
  actual[2] = 2; // a 2 ms gap, NOT "index 2 is tainted"
  // Exact repro arithmetic in ms mode (no tempo rescale): 14 gaps score 1,
  // the 2 ms gap scores 0 -> 14/15. The bug returned 1.0 by skipping index 2.
  approx(similarity(expected, actual, { mode: 'ms', tol: 0.5 }), 14 / 15);
  // Norm mode rescales to the enrolled mean first, so the exact value differs,
  // but the outlier gap must still be scored, not skipped as "tainted".
  const norm = similarity(expected, actual, { mode: 'norm', tol: 0.5 });
  assert.ok(norm < 0.95, `norm ${norm} still skips the outlier gap`);
  // Explicit taint input still skips the index.
  approx(similarity(expected, actual, { mode: 'norm', tol: 0.5, tainted: [2] }), 1);
  approx(similarity(expected, actual, { mode: 'ms', tol: 0.5, tainted: [2] }), 1);
  // The { gaps, tainted } object shape still carries taint.
  approx(similarity(expected, { gaps: actual, tainted: [2] }, { mode: 'ms', tol: 0.5 }), 1);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
