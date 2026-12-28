/**
 * Pure, dependency-free helpers for Chapayev sudden-death overtime persistence.
 * Shared by Penalty3D (browser), main.js (local/AI modes), and server.js (multiplayer)
 * without pulling Three.js into the Node server runtime.
 */

export const PAWN_RADIUS_NORM = 0.36;
export const KING_RADIUS_NORM = 0.44;
export const PAWN_HOME_Z = 3.2;
export const KING_HOME_Z = -3.2;
export const MAX_PAWN_SNAPSHOT_COUNT = 64;

const EXTRA_PAWN_X_CANDIDATES = [
  0, -1.4, 1.4, -2.8, 2.8,
  -0.7, 0.7, -2.1, 2.1,
  -3.15, 3.15, -3.45, 3.45,
];

function round3(n, fallback = 0) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(num * 1000) / 1000;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function effectivePawnRadius(p) {
  return p && p.toppled ? PAWN_RADIUS_NORM * 1.28 : PAWN_RADIUS_NORM;
}

export function getRegulationPawnXs(count = 5) {
  if (count <= 1) return [0];
  return Array.from({ length: count }, (_, i) => round3(-2.8 + (5.6 * i) / (count - 1)));
}

export function serializePawnBody(b, fallbackIdx = 0) {
  return {
    idx: Number.isInteger(b?.idx) ? b.idx : fallbackIdx,
    homeX: round3(b?.homeX, round3(b?.x, 0)),
    x: round3(b?.x, 0),
    y: round3(b?.y, 0),
    z: round3(b?.z, PAWN_HOME_Z),
    yaw: round3(b?.yaw, 0),
    tiltAngle: round3(b?.tiltAngle, 0),
    tiltDir: round3(b?.tiltDir, 0),
    rollAngle: round3(b?.rollAngle, 0),
    used: Boolean(b?.used),
    toppled: Boolean(b?.toppled),
    offBoard: Boolean(b?.offBoard),
  };
}

export function sanitizePawnSnapshotList(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const trimmed = list.slice(0, MAX_PAWN_SNAPSHOT_COUNT);
  return trimmed.map((p, i) => ({
    idx: i,
    homeX: clamp(round3(p?.homeX, round3(p?.x, 0)), -11.5, 11.5),
    x: clamp(round3(p?.x, 0), -11.5, 11.5),
    y: clamp(round3(p?.y, 0), -2.0, 6.0),
    z: clamp(round3(p?.z, PAWN_HOME_Z), -11.5, 11.5),
    yaw: round3(p?.yaw, 0),
    tiltAngle: clamp(round3(p?.tiltAngle, 0), -Math.PI, Math.PI),
    tiltDir: round3(p?.tiltDir, 0),
    rollAngle: round3(p?.rollAngle, 0),
    used: Boolean(p?.used),
    toppled: Boolean(p?.toppled),
    offBoard: Boolean(p?.offBoard),
  }));
}

export function createInitialPawnsSnapshot(count = 5, rowZ = PAWN_HOME_Z) {
  return getRegulationPawnXs(count).map((x, idx) => ({
    idx,
    homeX: x,
    x,
    y: 0,
    z: rowZ,
    yaw: 0,
    tiltAngle: 0,
    tiltDir: 0,
    rollAngle: 0,
    used: false,
    toppled: false,
    offBoard: false,
  }));
}

/**
 * Picks a clear starting-row X coordinate for a new sudden-death extra pawn
 * without overlapping any resting on-board pawn.
 */
export function findExtraPawnX(existingPawns = [], rowZ = PAWN_HOME_Z) {
  const onBoard = (Array.isArray(existingPawns) ? existingPawns : []).filter((p) => p && !p.offBoard);

  for (const cx of EXTRA_PAWN_X_CANDIDATES) {
    const blocked = onBoard.some(
      (p) => Math.hypot((p.x ?? 0) - cx, (p.z ?? 0) - rowZ) < (effectivePawnRadius(p) + PAWN_RADIUS_NORM + 0.08)
    );
    if (!blocked) return round3(cx);
  }

  // Crowded row fallback: choose spot maximizing clearance from existing on-board pawns
  let bestX = 0;
  let bestDist = -1;
  for (let cx = -3.45; cx <= 3.451; cx += 0.25) {
    let minDist = Infinity;
    for (const p of onBoard) {
      const d = Math.hypot((p.x ?? 0) - cx, (p.z ?? 0) - rowZ) - effectivePawnRadius(p);
      if (d < minDist) minDist = d;
    }
    if (minDist > bestDist) {
      bestDist = minDist;
      bestX = cx;
    }
  }
  return round3(bestX);
}

/**
 * Returns a new pawn snapshot array with ALL existing pawns preserved verbatim
 * in their resting positions/poses plus 1 fresh unused extra pawn on the starting row.
 */
export function appendExtraPawnSnapshot(existingPawns = [], rowZ = PAWN_HOME_Z) {
  const base = Array.isArray(existingPawns) && existingPawns.length > 0
    ? existingPawns.map((p, i) => serializePawnBody(p, i))
    : createInitialPawnsSnapshot(5, rowZ);
  const extraX = findExtraPawnX(base, rowZ);
  base.push({
    idx: base.length,
    homeX: extraX,
    x: extraX,
    y: 0,
    z: rowZ,
    yaw: 0,
    tiltAngle: 0,
    tiltDir: 0,
    rollAngle: 0,
    used: false,
    toppled: false,
    offBoard: false,
  });
  return base;
}

/**
 * Nudges a respawned King away from any resting pawn occupying its spawn spot.
 */
export function resolveKingSpawnX(existingPawns = [], desiredX = 0, kingZ = KING_HOME_Z) {
  const onBoard = (Array.isArray(existingPawns) ? existingPawns : []).filter((p) => p && !p.offBoard);
  let chosenX = desiredX;
  for (let attempt = 0; attempt < 10; attempt++) {
    const blocked = onBoard.some(
      (p) => Math.hypot((p.x ?? 0) - chosenX, (p.z ?? 0) - kingZ) < (KING_RADIUS_NORM + effectivePawnRadius(p) + 0.12)
    );
    if (!blocked) break;
    chosenX = Math.max(-3.1, Math.min(3.1, ((chosenX + 1.35 + 3.1) % 6.2) - 3.1));
  }
  return round3(chosenX);
}
