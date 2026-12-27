/**
 * Common Core AI Search & Evaluation Module for Pokémon Mod Chess.
 * Shared by BOTH:
 * - Autonomous AI players (`./aiPlayer.js`)
 * - Human-only "Call a Friend" advisor (`./callFriendAdvisor.js`)
 *
 * Features:
 * - Iterative deepening Alpha-Beta / PVS with Zobrist TT (1 << 18 entries)
 * - Null-Move Pruning (disabled when frozen pieces exist) & Late Move Reductions (LMR)
 * - Node-level precomputed mud grid & check flag (zero redundant scans per move)
 * - Pre-scanned King coordinates in evaluation
 * - Dual soft/hard deadlines so search can never hang indefinitely
 */

import {
  ALL_TYPES,
  DIRS_8,
  KNIGHT_OFFSETS,
  applyMoveRaw,
  computeMudGrid,
  generateLegalMoves,
  generateLegalTacticalMoves,
  getMoveKey,
  getPikachuAffectedSquares,
  isKingInCheck,
  oppositeColor,
} from './gameEngine.js';

const TYPE_INDEX = Object.fromEntries(ALL_TYPES.map((t, i) => [t, i]));

export const MATE_SCORE = 1_000_000;

// Base piece values (centipawns)
export const PIECE_VALUE = {
  p: 110,
  n: 325,
  b: 340,
  r: 510,
  q: 940,
  k: 20000,
  jigglypuff: 290,
  graveler: 310,
  grimer: 345,
  pikachu: 470,
  charmander: 460,
};

const CENTER_BONUS = [
  [0,  5,  8, 10, 10,  8,  5, 0],
  [4, 10, 14, 16, 16, 14, 10, 4],
  [8, 14, 22, 26, 26, 22, 14, 8],
  [10, 16, 26, 32, 32, 26, 16, 10],
  [10, 16, 26, 32, 32, 26, 16, 10],
  [8, 14, 22, 26, 26, 22, 14, 8],
  [4, 10, 14, 16, 16, 14, 10, 4],
  [0,  5,  8, 10, 10,  8,  5, 0],
];

const PAWN_PST = [
  [0,  0,  0,  0,  0,  0,  0,  0],
  [65, 65, 65, 65, 65, 65, 65, 65],
  [25, 28, 34, 42, 42, 34, 28, 25],
  [12, 14, 20, 32, 32, 20, 14, 12],
  [4,  6, 14, 24, 24, 14,  6,  4],
  [2, -2, -4,  8,  8, -4, -2,  2],
  [4,  6,  6, -8, -8,  6,  6,  4],
  [0,  0,  0,  0,  0,  0,  0,  0],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const rng = mulberry32(0xC0FFEE42);
const NUM_SLOTS = 64 * 2 * ALL_TYPES.length * 4;
const Z_HI = new Uint32Array(NUM_SLOTS);
const Z_LO = new Uint32Array(NUM_SLOTS);
for (let i = 0; i < NUM_SLOTS; i++) {
  Z_HI[i] = rng();
  Z_LO[i] = rng();
}
const Z_SIDE_HI = rng();
const Z_SIDE_LO = rng();
const Z_CASTLE_HI = [rng(), rng(), rng(), rng()];
const Z_CASTLE_LO = [rng(), rng(), rng(), rng()];
const Z_HAND_HI = Array.from({ length: 10 }, () => rng());
const Z_HAND_LO = Array.from({ length: 10 }, () => rng());
const Z_FROZEN_HI = new Uint32Array(64);
const Z_FROZEN_LO = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  Z_FROZEN_HI[i] = rng();
  Z_FROZEN_LO[i] = rng();
}

function hashState(state) {
  let hi = 0;
  let lo = 0;
  const board = state.board;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const sq = r * 8 + c;
      const ci = p.color === 'w' ? 0 : 1;
      const ti = TYPE_INDEX[p.type] ?? 0;
      const hpi = Math.max(0, Math.min(3, (p.hp || 1) - 1));
      const idx = (((sq * 2 + ci) * ALL_TYPES.length) + ti) * 4 + hpi;
      hi = (hi ^ Z_HI[idx]) >>> 0;
      lo = (lo ^ Z_LO[idx]) >>> 0;
      if (p.frozenTurns > 0) {
        hi = (hi ^ Z_FROZEN_HI[sq]) >>> 0;
        lo = (lo ^ Z_FROZEN_LO[sq]) >>> 0;
      }
    }
  }
  if (state.turn === 'b') {
    hi = (hi ^ Z_SIDE_HI) >>> 0;
    lo = (lo ^ Z_SIDE_LO) >>> 0;
  }
  if (state.castling.wK) { hi ^= Z_CASTLE_HI[0]; lo ^= Z_CASTLE_LO[0]; }
  if (state.castling.wQ) { hi ^= Z_CASTLE_HI[1]; lo ^= Z_CASTLE_LO[1]; }
  if (state.castling.bK) { hi ^= Z_CASTLE_HI[2]; lo ^= Z_CASTLE_LO[2]; }
  if (state.castling.bQ) { hi ^= Z_CASTLE_HI[3]; lo ^= Z_CASTLE_LO[3]; }
  for (const card of state.hands.w) {
    const ci = Math.max(0, (TYPE_INDEX[card] ?? 6) - 6);
    if (ci < 5) { hi ^= Z_HAND_HI[ci]; lo ^= Z_HAND_LO[ci]; }
  }
  for (const card of state.hands.b) {
    const ci = Math.max(0, (TYPE_INDEX[card] ?? 6) - 6);
    if (ci < 5) { hi ^= Z_HAND_HI[5 + ci]; lo ^= Z_HAND_LO[5 + ci]; }
  }
  return { hi: hi >>> 0, lo: lo >>> 0 };
}

const TT_SIZE = 1 << 18;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;

class SearchContext {
  constructor() {
    this.ttHi = new Uint32Array(TT_SIZE);
    this.ttLo = new Uint32Array(TT_SIZE);
    this.ttDepth = new Int8Array(TT_SIZE);
    this.ttFlag = new Uint8Array(TT_SIZE);
    this.ttScore = new Int32Array(TT_SIZE);
    this.ttMove = new Array(TT_SIZE).fill('');
    this.killers = Array.from({ length: 48 }, () => ['', '']);
    this.history = new Map();
    this.nodes = 0;
    this.deadline = 0;
    this.hardDeadline = 0;
    this.aborted = false;
    this.mustFinishDepth = false;
  }

  checkTime() {
    if ((this.nodes & 2047) !== 0) return false;
    const now = Date.now();
    if (now >= this.hardDeadline || (now >= this.deadline && !this.mustFinishDepth)) {
      this.aborted = true;
      return true;
    }
    return false;
  }

  ttLookup(hi, lo) {
    const idx = lo & TT_MASK;
    if (this.ttDepth[idx] > 0 && this.ttHi[idx] === hi && this.ttLo[idx] === lo) {
      return {
        depth: this.ttDepth[idx],
        flag: this.ttFlag[idx],
        score: this.ttScore[idx],
        moveKey: this.ttMove[idx],
      };
    }
    return null;
  }

  ttStore(hi, lo, depth, flag, score, moveKey) {
    const idx = lo & TT_MASK;
    if (this.ttDepth[idx] <= depth || this.ttHi[idx] !== hi || this.ttLo[idx] !== lo) {
      this.ttHi[idx] = hi;
      this.ttLo[idx] = lo;
      this.ttDepth[idx] = depth;
      this.ttFlag[idx] = flag;
      this.ttScore[idx] = score;
      this.ttMove[idx] = moveKey || '';
    }
  }

  recordHistory(key, depth) {
    this.history.set(key, (this.history.get(key) || 0) + depth * depth);
  }
}

/**
 * Evaluates the board statically from `state.turn`'s perspective.
 */
export function evaluateState(state) {
  const board = state.board;
  const mud = computeMudGrid(board);
  let score = 0;

  // Pre-scan King coordinates once so piece heuristics avoid repeated board scans
  let wKingPos = null;
  let bKingPos = null;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type === 'k') {
        if (p.color === 'w') wKingPos = { r, c };
        else bKingPos = { r, c };
      }
    }
  }

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const sign = p.color === 'w' ? 1 : -1;
      const base = PIECE_VALUE[p.type] ?? 100;

      const hpRatio = p.type === 'k' ? (p.hp === 1 ? 0.996 : 1) : (0.62 + 0.38 * (p.hp / Math.max(1, p.maxHp)));
      let val = base * hpRatio;
      if (p.type === 'k' && p.hp === 1) val -= 260;

      const pr = p.color === 'w' ? r : 7 - r;
      if (p.type === 'p') {
        val += PAWN_PST[pr][c];
      } else if (p.type === 'k') {
        val += pr >= 6 ? 12 : -18;
      } else {
        val += CENTER_BONUS[pr][c] * 0.85;
      }

      if (mud[r][c] && ['q', 'r', 'b', 'n', 'jigglypuff', 'pikachu', 'charmander'].includes(p.type)) {
        val -= p.type === 'n' ? 110 : p.type === 'q' ? 85 : p.type === 'r' ? 50 : 35;
      }

      if (p.frozenTurns > 0) {
        val -= p.type === 'q' ? 110 : 40;
      }

      if (p.type === 'grimer') {
        let enemyMud = 0;
        let ownMud = 0;
        for (const [dr, dc] of DIRS_8) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const q = board[nr][nc];
          if (q && ['q', 'r', 'b', 'n', 'jigglypuff', 'pikachu', 'charmander'].includes(q.type)) {
            const weight = q.type === 'n' ? 2 : 1;
            if (q.color === p.color) ownMud += weight;
            else enemyMud += weight;
          }
        }
        val += enemyMud * 32 - ownMud * 18;
      } else if (p.type === 'graveler') {
        let adjCount = 0;
        let tacticalBonus = 0;
        for (const [dr, dc] of DIRS_8) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const q = board[nr][nc];
          if (!q) continue;
          adjCount++;
          const qPr = q.color === 'w' ? nr : 7 - nr;
          if (q.color === p.color && q.type === 'p' && qPr <= 2) {
            tacticalBonus = Math.max(tacticalBonus, 22);
          } else if (q.color !== p.color && !mud[nr][nc]) {
            for (const [pdr, pdc] of DIRS_8) {
              const mr = nr + pdr;
              const mc = nc + pdc;
              if (mr >= 0 && mr < 8 && mc >= 0 && mc < 8 && !board[mr][mc] && mud[mr][mc]) {
                tacticalBonus = Math.max(tacticalBonus, 22);
                break;
              }
            }
          }
        }
        val += Math.min(42, adjCount * 14) + tacticalBonus;
      } else if (p.type === 'charmander') {
        let fireBonus = 0;
        for (const [dr, dc] of KNIGHT_OFFSETS) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const q = board[nr][nc];
          if (q && q.color !== p.color) {
            fireBonus += q.hp <= 1 ? 42 : 18;
          }
        }
        val += fireBonus;
      } else if (p.type === 'jigglypuff') {
        const ownK = p.color === 'w' ? wKingPos : bKingPos;
        if (ownK && Math.max(Math.abs(ownK.r - r), Math.abs(ownK.c - c)) <= 2) {
          val += 18;
        }
      } else if (p.type === 'pikachu') {
        let bestClusterBonus = 0;
        for (const [dr, dc] of DIRS_8) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const adj = board[nr][nc];
          if (adj && adj.color !== p.color && adj.type !== 'pikachu') {
            const chain = getPikachuAffectedSquares(board, nr, nc);
            let enemies = 0;
            let friendlies = 0;
            for (const sq of chain) {
              const cp = board[sq.r][sq.c];
              if (!cp) continue;
              if (cp.color === p.color) friendlies++;
              else enemies++;
            }
            if (friendlies === 0 && enemies > 1) {
              bestClusterBonus = Math.max(bestClusterBonus, (enemies - 1) * 22);
            }
          }
        }
        val += bestClusterBonus;
      }

      score += sign * val;
    }
  }

  const cardVal = (card) => (PIECE_VALUE[card] ?? 300) * 0.86;
  for (const c of state.hands.w) score += cardVal(c);
  for (const c of state.hands.b) score -= cardVal(c);

  return Math.round(state.turn === 'w' ? score : -score);
}

export function isGravelerPromoPush(state, move) {
  if (!state || !move || move.kind !== 'graveler_push') return false;
  const pushed = state.board?.[move.target.r]?.[move.target.c];
  if (!pushed || pushed.type !== 'p') return false;
  const promoRow = pushed.color === 'w' ? 0 : 7;
  return move.to.r === promoRow;
}

export function isTacticalMove(move, state = null) {
  return (
    move.kind === 'capture' ||
    move.kind === 'en_passant' ||
    move.kind === 'pikachu_attack' ||
    move.kind === 'charmander_attack' ||
    Boolean(move.promotion) ||
    Boolean(state && isGravelerPromoPush(state, move))
  );
}

function scoreMoveOrdering(state, move, ttMoveKey, killers, history, nodeCtx) {
  const key = getMoveKey(move);
  if (key === ttMoveKey) return 10_000_000;

  let s = 0;
  const board = state.board;
  const mud = nodeCtx ? nodeCtx.mud : computeMudGrid(board);
  const inCheck = nodeCtx ? nodeCtx.inCheck : isKingInCheck(state, state.turn, mud);
  const mover = move.from ? board[move.from.r]?.[move.from.c] : null;

  if (move.kind === 'capture' || move.kind === 'en_passant') {
    const victim = move.kind === 'en_passant' ? { type: 'p' } : board[move.to.r]?.[move.to.c];
    s += 500_000 + (PIECE_VALUE[victim?.type] ?? 100) * 10 - (PIECE_VALUE[mover?.type] ?? 100);
  } else if (move.kind === 'pikachu_attack') {
    const affected = getPikachuAffectedSquares(board, move.target.r, move.target.c);
    let ev = 0;
    for (const sq of affected) {
      const p = board[sq.r][sq.c];
      if (!p) continue;
      if (p.type === 'k' && p.hp <= 1 && p.color === state.turn) {
        ev -= MATE_SCORE;
        continue;
      }
      const dmgVal = p.hp <= 1 ? (PIECE_VALUE[p.type] ?? 100) : (PIECE_VALUE[p.type] ?? 100) * 0.42;
      ev += p.color === state.turn ? -dmgVal * 1.2 : dmgVal;
    }
    s += ev > 0 ? 380_000 + ev : -120_000 + ev;
  } else if (move.kind === 'charmander_attack') {
    const victim = board[move.target.r]?.[move.target.c];
    if (victim) {
      const lethal = victim.hp <= 1;
      s += (lethal ? 480_000 : 280_000) + (PIECE_VALUE[victim.type] ?? 100);
    }
  } else if (move.promotion) {
    s += 450_000 + (PIECE_VALUE[move.promotion] ?? 900);
  } else if (move.kind === 'castle_k' || move.kind === 'castle_q') {
    s += 45_000;
  } else if (move.kind === 'deploy') {
    s += move.pokemonType === 'pikachu' || move.pokemonType === 'charmander' ? 28_000 : 16_000;
    if (move.pokemonType === 'grimer') {
      for (const [dr, dc] of DIRS_8) {
        const nr = move.to.r + dr;
        const nc = move.to.c + dc;
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        const q = board[nr][nc];
        if (!q) continue;
        if (q.color !== state.turn) {
          if (q.type === 'n') s += 95_000;
          else if (q.type === 'q') s += 75_000;
          else if (['r', 'b', 'pikachu', 'charmander'].includes(q.type)) s += 35_000;
        } else if (q.type === 'n' || q.type === 'q') {
          s -= 25_000;
        }
      }
    }
    if (inCheck) s += 85_000;
  } else if (move.kind === 'graveler_push') {
    if (isGravelerPromoPush(state, move)) {
      s += 460_000;
    } else {
      const pushed = board[move.target.r]?.[move.target.c];
      const mobile = pushed && ['n', 'q', 'r', 'b', 'pikachu', 'charmander', 'jigglypuff'].includes(pushed.type);
      if (pushed && pushed.color !== state.turn && mobile && !mud[move.target.r][move.target.c] && mud[move.to.r][move.to.c]) {
        s += pushed.type === 'n' ? 140_000 : (pushed.type === 'q' || pushed.type === 'r') ? 95_000 : 55_000;
      } else if (pushed && pushed.color === state.turn && mobile && mud[move.target.r][move.target.c] && !mud[move.to.r][move.to.c]) {
        s += (pushed.type === 'n' || pushed.type === 'q') ? 85_000 : 50_000;
      } else if (pushed && pushed.color === state.turn && pushed.type === 'p' && (pushed.color === 'w' ? move.to.r < move.target.r : move.to.r > move.target.r)) {
        s += 38_000;
      } else {
        s += 14_000;
      }
    }
  } else if (move.kind === 'move' && mover) {
    if (mover.type === 'grimer') {
      for (const [dr, dc] of DIRS_8) {
        const nr = move.to.r + dr;
        const nc = move.to.c + dc;
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        const q = board[nr][nc];
        if (!q || q.color === state.turn) continue;
        if (q.type === 'n') s += 95_000;
        else if (q.type === 'q') s += 70_000;
        else if (['r', 'b', 'pikachu', 'charmander'].includes(q.type)) s += 30_000;
      }
    } else if (mover.type === 'charmander') {
      for (const [dr, dc] of KNIGHT_OFFSETS) {
        const nr = move.to.r + dr;
        const nc = move.to.c + dc;
        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
        const q = board[nr][nc];
        if (q && q.color !== state.turn && (q.hp <= 1 || ['q', 'r', 'k'].includes(q.type))) {
          s += 32_000;
          break;
        }
      }
    } else if (mover.type === 'jigglypuff' && inCheck) {
      s += 90_000;
    }
  }

  if (killers && key === killers[0]) s += 90_000;
  else if (killers && key === killers[1]) s += 80_000;

  s += Math.min(50_000, history.get(key) || 0);
  if (move.to) s += CENTER_BONUS[move.to.r][move.to.c] * 2;
  return s;
}

function quiescence(ctx, state, alpha, beta, qDepth) {
  ctx.nodes++;
  if (ctx.checkTime()) return 0;

  const standPat = evaluateState(state);
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;
  if (qDepth <= 0) return standPat;

  const mud = computeMudGrid(state.board);
  const tactical = generateLegalTacticalMoves(state, isTacticalMove, mud);
  if (tactical.length === 0) return alpha;

  const nodeCtx = { mud, inCheck: false };
  const moves = tactical
    .map((m) => ({ m, s: scoreMoveOrdering(state, m, '', null, ctx.history, nodeCtx) }))
    .filter(({ m, s }) => m.kind !== 'pikachu_attack' || s >= 0);
  moves.sort((a, b) => b.s - a.s);

  const cap = Math.min(moves.length, 10);
  for (let i = 0; i < cap; i++) {
    const move = moves[i].m;
    const { nextState } = applyMoveRaw(state, move, { fast: true });
    const score = -quiescence(ctx, nextState, -beta, -alpha, qDepth - 1);
    if (ctx.aborted) return 0;
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function pvs(ctx, state, depth, alpha, beta, ply, allowNull) {
  if (ctx.aborted) return 0;
  ctx.nodes++;
  if (ctx.checkTime()) return 0;

  const origAlpha = alpha;
  const { hi, lo } = hashState(state);
  const tt = ctx.ttLookup(hi, lo);
  if (tt && tt.depth >= depth && ply > 0) {
    if (tt.flag === TT_EXACT) return tt.score;
    if (tt.flag === TT_LOWER && tt.score > alpha) alpha = tt.score;
    else if (tt.flag === TT_UPPER && tt.score < beta) beta = tt.score;
    if (alpha >= beta) return tt.score;
  }

  if (depth <= 0) {
    return quiescence(ctx, state, alpha, beta, 1);
  }

  const mud = computeMudGrid(state.board);
  const inCheck = isKingInCheck(state, state.turn, mud);
  const nodeCtx = { mud, inCheck };

  // Null-move pruning (disabled when frozen pieces exist so 1-turn freeze stays accurate)
  let hasFrozen = false;
  if (allowNull && !inCheck && depth >= 3 && ply > 0) {
    outer: for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (state.board[r][c]?.frozenTurns > 0) {
          hasFrozen = true;
          break outer;
        }
      }
    }
  }
  if (allowNull && !inCheck && !hasFrozen && depth >= 3 && ply > 0) {
    const nullState = {
      ...state,
      turn: oppositeColor(state.turn),
      enPassant: null,
      bannedMoveKey: null,
    };
    const R = depth >= 6 ? 3 : 2;
    const nullScore = -pvs(ctx, nullState, depth - 1 - R, -beta, -beta + 1, ply + 1, false);
    if (ctx.aborted) return 0;
    if (nullScore >= beta) return beta;
  }

  const moves = generateLegalMoves(state, { precomputedMud: mud });
  if (moves.length === 0) {
    return inCheck ? -MATE_SCORE + ply : 0;
  }

  const ttMoveKey = tt ? tt.moveKey : '';
  const killers = ctx.killers[ply] || ['', ''];

  const scored = moves.map((m) => ({
    m,
    s: scoreMoveOrdering(state, m, ttMoveKey, killers, ctx.history, nodeCtx),
  }));
  scored.sort((a, b) => b.s - a.s);

  const maxBranch = depth >= 8 ? 6 : depth >= 6 ? 9 : depth >= 4 ? 13 : scored.length;
  const limit = Math.min(scored.length, Math.max(maxBranch, inCheck ? Math.min(scored.length, 16) : 6));

  let bestScore = -MATE_SCORE - 10;
  let bestKey = '';

  for (let i = 0; i < limit; i++) {
    const move = scored[i].m;
    const mKey = getMoveKey(move);
    const tactical = isTacticalMove(move, state);
    const { nextState } = applyMoveRaw(state, move, { fast: true });

    let score;
    if (i === 0) {
      score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, ply + 1, true);
    } else {
      let reduction = 0;
      if (depth >= 3 && !inCheck && !tactical) {
        if (i >= 8) reduction = 3;
        else if (i >= 3) reduction = 2;
        else reduction = 1;
      }
      const searchDepth = Math.max(0, depth - 1 - reduction);
      score = -pvs(ctx, nextState, searchDepth, -alpha - 1, -alpha, ply + 1, true);
      if (!ctx.aborted && score > alpha && (reduction > 0 || score < beta)) {
        score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, ply + 1, true);
      }
    }

    if (ctx.aborted) return 0;

    if (score > bestScore) {
      bestScore = score;
      bestKey = mKey;
    }
    if (score > alpha) {
      alpha = score;
      if (alpha >= beta) {
        if (!tactical && ply < 48) {
          if (ctx.killers[ply][0] !== mKey) {
            ctx.killers[ply][1] = ctx.killers[ply][0];
            ctx.killers[ply][0] = mKey;
          }
          ctx.recordHistory(mKey, depth);
        }
        break;
      }
    }
  }

  let flag = TT_EXACT;
  if (bestScore <= origAlpha) flag = TT_UPPER;
  else if (bestScore >= beta) flag = TT_LOWER;
  ctx.ttStore(hi, lo, depth, flag, bestScore, bestKey);

  return bestScore;
}

/**
 * Common iterative-deepening search entry point used by both AI players and Call a Friend.
 */
export function searchBestMove(state, options = {}) {
  const {
    minDepth = 4,
    maxDepth = 8,
    maxTimeMs = 2000,
    hardMaxTimeMs = Math.max(maxTimeMs * 6, 30000),
    onProgress = null,
    randomness = 0,
  } = options;

  const rootMud = computeMudGrid(state.board);
  const legalMoves = generateLegalMoves(state, { precomputedMud: rootMud });
  if (legalMoves.length === 0) return { move: null, depth: 0, score: 0, nodes: 0, elapsedMs: 0 };
  if (legalMoves.length === 1) {
    return { move: legalMoves[0], depth: minDepth, score: evaluateState(state), nodes: 1, elapsedMs: 0 };
  }

  const ctx = new SearchContext();
  const start = Date.now();
  ctx.deadline = start + maxTimeMs;
  ctx.hardDeadline = start + hardMaxTimeMs;

  const rootInCheck = isKingInCheck(state, state.turn, rootMud);
  const rootNodeCtx = { mud: rootMud, inCheck: rootInCheck };

  let bestMove = legalMoves[0];
  let bestScore = -MATE_SCORE - 10;
  let reachedDepth = 0;
  let lastRootScores = [];
  const margin = randomness > 0 ? randomness : 0;

  for (let depth = 1; depth <= maxDepth; depth++) {
    ctx.aborted = false;
    ctx.mustFinishDepth = depth <= minDepth;
    if (Date.now() >= ctx.hardDeadline) break;
    if (depth > minDepth && Date.now() >= ctx.deadline) break;

    const { hi, lo } = hashState(state);
    const tt = ctx.ttLookup(hi, lo);
    const ttKey = tt ? tt.moveKey : getMoveKey(bestMove);

    const ordered = legalMoves
      .map((m) => ({ m, s: scoreMoveOrdering(state, m, ttKey, ctx.killers[0], ctx.history, rootNodeCtx) }))
      .sort((a, b) => b.s - a.s);

    const rootLimit = depth >= 9 ? Math.min(ordered.length, 7) : depth >= 7 ? Math.min(ordered.length, 9) : ordered.length;

    let iterBestMove = ordered[0].m;
    let iterBestScore = -MATE_SCORE - 10;
    let alpha = -MATE_SCORE - 10;
    const beta = MATE_SCORE + 10;
    const currentRootScores = [];

    for (let i = 0; i < rootLimit; i++) {
      const move = ordered[i].m;
      const { nextState } = applyMoveRaw(state, move, { fast: true });
      let score;
      let isExact = false;
      if (i === 0) {
        score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, 1, true);
        isExact = true;
      } else {
        const probeAlpha = margin > 0 ? alpha - margin - 1 : alpha;
        const red = depth >= 4 && !isTacticalMove(move, state) ? (i >= 4 ? 2 : i >= 2 ? 1 : 0) : 0;
        score = -pvs(ctx, nextState, Math.max(0, depth - 1 - red), -probeAlpha - 1, -probeAlpha, 1, true);
        if (!ctx.aborted && score > probeAlpha) {
          score = -pvs(ctx, nextState, depth - 1, -beta, -probeAlpha, 1, true);
          isExact = score > probeAlpha;
        }
      }
      if (ctx.aborted) break;
      if (isExact) {
        currentRootScores.push({ move, score });
      }
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMove = move;
      }
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted) {
      bestMove = iterBestMove;
      bestScore = iterBestScore;
      reachedDepth = depth;
      lastRootScores = currentRootScores;
      ctx.ttStore(hi, lo, depth, TT_EXACT, bestScore, getMoveKey(bestMove));
      if (onProgress) {
        onProgress({ depth, score: bestScore, move: bestMove, nodes: ctx.nodes, elapsedMs: Date.now() - start });
      }
      if (Math.abs(bestScore) > MATE_SCORE - 100 && depth >= Math.min(4, minDepth) && depth >= minDepth) {
        break;
      }
    } else {
      break;
    }

    if (depth >= minDepth && Date.now() - start > maxTimeMs * 0.65) {
      break;
    }
  }

  if (randomness > 0 && lastRootScores.length > 1) {
    lastRootScores.sort((a, b) => b.score - a.score);
    const pool = lastRootScores.filter((e) => lastRootScores[0].score - e.score <= randomness);
    if (pool.length > 1) {
      const pick = pool[Math.floor(Math.random() * Math.min(pool.length, 3))];
      bestMove = pick.move;
      bestScore = pick.score;
    }
  }

  return {
    move: bestMove,
    depth: reachedDepth,
    score: bestScore,
    nodes: ctx.nodes,
    elapsedMs: Date.now() - start,
  };
}
