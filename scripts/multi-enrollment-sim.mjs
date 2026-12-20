// Multi-enrollment robustness check for CadenceLock's similarity scoring.
//
// test.mjs test 5 reports the numbers for ONE seeded enrollment (seed 2026).
// A single draw can be favorable, so this script repeats the exact same model
// across many seeded enrollments and reports the spread:
//   per enrollment: build one profile from 3 noisy reps of a true rhythm,
//   then score 300 genuine / 300 random / 300 close-impostor attempts.
// Thresholds and the model itself are unchanged from test 5
// (norm mode, tol 0.5, passAt 0.6, jitter sigma 18%, drift sigma 12%).
//
// Run from anywhere:  node scripts/multi-enrollment-sim.mjs [enrollments]
// (imports ../core.js relative to this file, so the cwd does not matter)

import { buildProfile, verify } from '../core.js';

const ENROLLMENTS = Number(process.argv[2]) || 300;
const ATTEMPTS = 300;
const TOL = 0.5;
const MODE = 'norm';
const PASS_AT = 0.6;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussFrom(rng) {
  let u = 0; let v = 0;
  while (!u) u = rng();
  while (!v) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const truth = Array.from({ length: 15 }, (_, i) => 95 + ((i * 53) % 170));

function noisyTyping(rng, base = truth) {
  const gauss = () => gaussFrom(rng);
  const drift = Math.max(0.5, 1 + gauss() * 0.12);
  return base.map((g) => Math.max(10, g * drift * (1 + gauss() * 0.18)));
}

function passRate(profile, makeAttempt, rng) {
  let pass = 0;
  for (let n = 0; n < ATTEMPTS; n++) {
    if (verify(profile, makeAttempt(rng), { tol: TOL, mode: MODE, passAt: PASS_AT }).pass) pass++;
  }
  return pass / ATTEMPTS;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { mean, p10: q(0.1), p50: q(0.5), p90: q(0.9), min: sorted[0], max: sorted[sorted.length - 1] };
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const fmt = (s) => `mean ${pct(s.mean)}  p10 ${pct(s.p10)}  p50 ${pct(s.p50)}  p90 ${pct(s.p90)}  min ${pct(s.min)}${s.max != null ? `  max ${pct(s.max)}` : ''}`;

const genuine = [];
const random = [];
const close = [];
let redraws = 0;

for (let e = 0; e < ENROLLMENTS; e++) {
  const rng = mulberry32(1000 + e);
  let profile = null;
  for (let tries = 0; tries < 20 && !profile; tries++) {
    try {
      profile = buildProfile([noisyTyping(rng), noisyTyping(rng), noisyTyping(rng)], 'sha256:x');
    } catch {
      redraws++;
    }
  }
  if (!profile) continue;
  genuine.push(passRate(profile, (r) => noisyTyping(r), rng));
  random.push(passRate(profile, (r) => Array.from({ length: 15 }, () => 70 + r() * 310), rng));
  close.push(passRate(profile, (r) => {
    const aimed = truth.map((g) => Math.max(10, g * (1 + gaussFrom(r) * 0.15)));
    return noisyTyping(r, aimed);
  }, rng));
}

console.log(`CadenceLock multi-enrollment simulation: ${ENROLLMENTS} seeded enrollments x ${ATTEMPTS} attempts each`);
console.log(`model: norm mode, tol ${TOL}, passAt ${PASS_AT}, jitter sigma 18%, drift sigma 12%, close impostor sigma 15%`);
console.log(`enrollment rep redraws (inconsistent first draws): ${redraws}`);
console.log('');
console.log(`genuine        ${fmt(stats(genuine))}`);
console.log(`close impostor ${fmt(stats(close))}`);
console.log(`random impostor ${fmt(stats(random))}`);
console.log('');
console.log('Per-enrollment pass rates fluctuate, so one enrollment can land anywhere in these ranges.');
