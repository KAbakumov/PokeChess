/**
 * Pure, zero-dependency account, nickname validation, statistics, and Elo rating rules.
 * Shared across server.js, accountStore.js, browser UI, and unit tests.
 */

export const BASELINE_RATING = 1200;
export const ELO_K_FACTOR = 32;
export const MIN_RATING = 100;
export const NICKNAME_MIN_LEN = 3;
export const NICKNAME_MAX_LEN = 20;
export const GUEST_NAME_MIN_LEN = 2;
export const GUEST_NAME_MAX_LEN = 20;

const NICKNAME_PATTERN = /^[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+)*$/u;
const GUEST_NAME_PATTERN = /^[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+)*$/u;
const RESERVED_GUEST_PREFIX = /^guest_/i;

export function createEmptyBucket() {
  return { games: 0, wins: 0, losses: 0, draws: 0 };
}

export function createEmptyStats() {
  return {
    overall: createEmptyBucket(),
    online: createEmptyBucket(),
    vsAi: createEmptyBucket(),
    vsFriends: createEmptyBucket(),
  };
}

function normalizeBucket(raw) {
  const toNonNegInt = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.floor(n);
  };
  return {
    games: toNonNegInt(raw?.games),
    wins: toNonNegInt(raw?.wins),
    losses: toNonNegInt(raw?.losses),
    draws: toNonNegInt(raw?.draws),
  };
}

export function normalizeStats(raw) {
  return {
    overall: normalizeBucket(raw?.overall),
    online: normalizeBucket(raw?.online),
    vsAi: normalizeBucket(raw?.vsAi),
    vsFriends: normalizeBucket(raw?.vsFriends),
  };
}

export function computeWinRate(wins, games) {
  const g = Number(games) || 0;
  const w = Number(wins) || 0;
  if (g <= 0) return 0;
  return Math.round((w / g) * 100);
}

/**
 * Validates a custom nickname for logged-in accounts.
 * Supports Latin/Cyrillic letters, digits, underscores, hyphens, and single spaces.
 */
export function validateNickname(raw) {
  const nickname = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (nickname.length < NICKNAME_MIN_LEN || nickname.length > NICKNAME_MAX_LEN) {
    return { ok: false, error: 'NICKNAME_LENGTH' };
  }
  if (RESERVED_GUEST_PREFIX.test(nickname)) {
    return { ok: false, error: 'NICKNAME_RESERVED' };
  }
  if (!NICKNAME_PATTERN.test(nickname)) {
    return { ok: false, error: 'NICKNAME_CHARS' };
  }
  return { ok: true, nickname, nicknameLower: nickname.toLowerCase() };
}

export function generateGuestName(seed = null) {
  let num;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    num = Math.abs(Math.floor(seed)) % 10000;
  } else {
    num = 1000 + Math.floor(Math.random() * 9000);
  }
  return `Guest_${String(num).padStart(4, '0')}`;
}

export function validateGuestName(raw, fallback = null) {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    const name = fallback || generateGuestName();
    return { ok: true, name };
  }
  if (cleaned.length < GUEST_NAME_MIN_LEN || cleaned.length > GUEST_NAME_MAX_LEN) {
    return { ok: false, error: 'GUEST_NAME_LENGTH' };
  }
  if (!GUEST_NAME_PATTERN.test(cleaned)) {
    return { ok: false, error: 'GUEST_NAME_CHARS' };
  }
  return { ok: true, name: cleaned };
}

/**
 * Builds a clean initial nickname from Google displayName or email local-part,
 * guaranteeing compliance with validateNickname rules even after adding a suffix.
 */
export function sanitizeInitialNickname(displayName = '', email = '', suffix = '') {
  const sfx = String(suffix || '');
  const rawSource = String(displayName || '').trim()
    || (String(email || '').split('@')[0] || '').trim()
    || 'Trainer';

  let base = rawSource
    .replace(/[^\p{L}\p{N}_ -]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (RESERVED_GUEST_PREFIX.test(base) || base.length < NICKNAME_MIN_LEN) {
    base = `Trainer ${base}`.replace(/\s+/g, ' ').trim();
  }
  if (!base || base.length < NICKNAME_MIN_LEN) {
    base = 'Trainer';
  }

  const maxBaseLen = Math.max(NICKNAME_MIN_LEN, NICKNAME_MAX_LEN - sfx.length);
  if (base.length > maxBaseLen) {
    base = base.slice(0, maxBaseLen).trim();
  }
  // Remove trailing punctuation/spaces if truncation landed awkwardly
  base = base.replace(/^[^a-zA-Z0-9\p{L}\p{N}_-]+|[\s]+$/gu, '').trim();
  if (base.length < 1 || RESERVED_GUEST_PREFIX.test(base)) {
    base = 'Trainer'.slice(0, maxBaseLen);
  }
  const combined = `${base}${sfx}`.trim().replace(/\s+/g, ' ');
  const check = validateNickname(combined);
  if (check.ok) return check.nickname;
  return (`Trainer${sfx}`).slice(0, NICKNAME_MAX_LEN);
}

/**
 * Standard Elo rating update for a pair of logged-in players.
 * Ensures decisive matches always move ratings by at least 1 point (above MIN_RATING floor).
 */
export function calculateEloChange(ratingA, ratingB, scoreA, kFactor = ELO_K_FACTOR) {
  const rA = Math.max(MIN_RATING, Math.round(Number(ratingA) || BASELINE_RATING));
  const rB = Math.max(MIN_RATING, Math.round(Number(ratingB) || BASELINE_RATING));
  const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
  let delta = Math.round(kFactor * (scoreA - expectedA));

  if (scoreA === 1 && delta < 1) delta = 1;
  if (scoreA === 0 && delta > -1) delta = -1;

  const afterA = Math.max(MIN_RATING, rA + delta);
  const afterB = Math.max(MIN_RATING, rB - delta);

  return {
    beforeA: rA,
    afterA,
    deltaA: afterA - rA,
    beforeB: rB,
    afterB,
    deltaB: afterB - rB,
  };
}

/**
 * Applies (direction = 1) or reverts (direction = -1) a match outcome on a stats object.
 * Always updates both the specific mode bucket and the overall totals.
 */
export function applyOutcomeToStats(rawStats, category, outcome, direction = 1) {
  const stats = normalizeStats(rawStats);
  if (!['online', 'vsAi', 'vsFriends'].includes(category)) return stats;
  if (!['win', 'loss', 'draw'].includes(outcome)) return stats;

  const d = direction < 0 ? -1 : 1;
  const targets = [stats[category], stats.overall];
  for (const bucket of targets) {
    bucket.games = Math.max(0, bucket.games + d);
    if (outcome === 'win') bucket.wins = Math.max(0, bucket.wins + d);
    else if (outcome === 'loss') bucket.losses = Math.max(0, bucket.losses + d);
    else bucket.draws = Math.max(0, bucket.draws + d);
  }
  return stats;
}
