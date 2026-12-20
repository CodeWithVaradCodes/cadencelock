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
