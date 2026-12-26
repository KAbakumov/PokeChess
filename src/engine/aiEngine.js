/**
 * Depth-10+ Alpha-Beta / PVS AI Engine for Pokémon Mod Chess.
 * Features:
 * - Iterative Deepening (targets minDepth >= 10)
 * - 2x32-bit Zobrist Transposition Table (1 << 19 slots)
 * - Null-Move Pruning (R = 2/3)
 * - Late Move Reductions (LMR)
 * - MVV-LVA, Killer Moves, History Heuristic & Piece-Square Tables
 * - Full awareness of Pokémon deployments, HP damage, Pikachu AoE, Charmander fire, Mud & Graveler pushes
 */

import {
  ALL_TYPES,
  DIRS_8,
  applyMoveRaw,
  computeMudGrid,
  generateLegalMoves,
  getMoveKey,
  getPikachuAffectedSquares,
  isKingInCheck,
  oppositeColor,
} from './gameEngine.js';

const TYPE_INDEX = Object.fromEntries(ALL_TYPES.map((t, i) => [t, i]));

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

// Piece-square bonus encouraging central control (white perspective, r=0 is top)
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

// Deterministic PRNG for Zobrist tables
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
const NUM_SLOTS = 64 * 2 * ALL_TYPES.length * 4; // hp 1..4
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

// Transposition table: 1 << 18 = 262,144 entries (fast allocation & low GC)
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
    this.aborted = false;
    this.mustFinishDepth = 0;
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
    if (this.ttDepth[idx] <= depth || (this.ttHi[idx] !== hi || this.ttLo[idx] !== lo)) {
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

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p) continue;
      const sign = p.color === 'w' ? 1 : -1;
      const base = PIECE_VALUE[p.type] ?? 100;

      // Scale non-king value slightly by remaining HP fraction so AI respects 1-HP threats & heals/saves
      const hpRatio = p.type === 'k' ? (p.hp === 1 ? 0.996 : 1) : (0.62 + 0.38 * (p.hp / Math.max(1, p.maxHp)));
      let val = base * hpRatio;
      if (p.type === 'k' && p.hp === 1) val -= 260;

      // Positional bonus
      const pr = p.color === 'w' ? r : 7 - r;
      if (p.type === 'p') {
        val += PAWN_PST[pr][c];
      } else if (p.type === 'k') {
        // Keep king tucked slightly in middlegame
        val += pr >= 6 ? 12 : -18;
      } else {
        val += CENTER_BONUS[pr][c] * 0.85;
      }

      // Mud penalty for mobile pieces caught in Grimer's aura (Knights cannot move at all)
      if (mud[r][c] && ['q', 'r', 'b', 'n', 'jigglypuff', 'pikachu', 'charmander'].includes(p.type)) {
        val -= p.type === 'n' ? 110 : p.type === 'q' ? 85 : p.type === 'r' ? 50 : 35;
      }

      // Freeze penalty
      if (p.frozenTurns > 0) {
        val -= p.type === 'q' ? 110 : 40;
      }

      // Slight bonus for active Pokémon controlling center / threatening isolated enemy clusters
      if (p.type === 'grimer') {
        // Count enemy pieces slowed/immobilized by mud vs own
        let enemyMud = 0;
        let ownMud = 0;
        for (const [dr, dc] of DIRS_8) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
          const q = board[nr][nc];
          if (q && ['q', 'r', 'b', 'n', 'jigglypuff'].includes(q.type)) {
            const weight = q.type === 'n' ? 2 : 1;
            if (q.color === p.color) ownMud += weight; else enemyMud += weight;
          }
        }
        val += enemyMud * 32 - ownMud * 18;
      } else if (p.type === 'pikachu') {
        // Bonus for threatening an isolated conductive enemy chain without touching friendly pieces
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

  // Value unplayed Pokémon cards in hand (slightly less than active strong pieces on board)
  const cardVal = (card) => (PIECE_VALUE[card] ?? 300) * 0.86;
  for (const c of state.hands.w) score += cardVal(c);
  for (const c of state.hands.b) score -= cardVal(c);

  return Math.round(state.turn === 'w' ? score : -score);
}

function scoreMoveOrdering(state, move, ttMoveKey, killers, history) {
  const key = getMoveKey(move);
  if (key === ttMoveKey) return 10_000_000;

  let s = 0;
  const board = state.board;
  if (move.kind === 'capture' || move.kind === 'en_passant') {
    const attacker = board[move.from.r]?.[move.from.c];
    const victim = move.kind === 'en_passant' ? { type: 'p' } : board[move.to.r]?.[move.to.c];
    s += 500_000 + (PIECE_VALUE[victim?.type] ?? 100) * 10 - (PIECE_VALUE[attacker?.type] ?? 100);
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
    // Prefer deploying attackers early when back rank is clear
    s += move.pokemonType === 'pikachu' || move.pokemonType === 'charmander' ? 28_000 : 12_000;
  } else if (move.kind === 'graveler_push') {
    s += 8_000;
  }

  if (killers && key === killers[0]) s += 90_000;
  else if (killers && key === killers[1]) s += 80_000;

  s += Math.min(50_000, history.get(key) || 0);
  if (move.to) s += CENTER_BONUS[move.to.r][move.to.c] * 2;
  return s;
}

function isTacticalMove(move) {
  return (
    move.kind === 'capture' ||
    move.kind === 'en_passant' ||
    move.kind === 'pikachu_attack' ||
    move.kind === 'charmander_attack' ||
    Boolean(move.promotion)
  );
}

function quiescence(ctx, state, alpha, beta, qDepth) {
  ctx.nodes++;
  if ((ctx.nodes & 2047) === 0 && Date.now() >= ctx.deadline && !ctx.mustFinishDepth) {
    ctx.aborted = true;
    return 0;
  }

  const standPat = evaluateState(state);
  if (standPat >= beta) return beta;
  if (alpha < standPat) alpha = standPat;
  if (qDepth <= 0) return standPat;

  const moves = generateLegalMoves(state)
    .filter(isTacticalMove)
    .map((m) => ({ m, s: scoreMoveOrdering(state, m, '', null, ctx.history) }))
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

const MATE_SCORE = 1_000_000;

function pvs(ctx, state, depth, alpha, beta, ply, allowNull) {
  if (ctx.aborted) return 0;
  ctx.nodes++;
  if ((ctx.nodes & 2047) === 0 && Date.now() >= ctx.deadline && !ctx.mustFinishDepth) {
    ctx.aborted = true;
    return 0;
  }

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

  const inCheck = isKingInCheck(state, state.turn);

  // Null-move pruning (R = 2 or 3); disabled when frozen pieces exist so 1-turn freeze stays accurate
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

  const moves = generateLegalMoves(state);
  if (moves.length === 0) {
    return inCheck ? -MATE_SCORE + ply : 0;
  }

  const ttMoveKey = tt ? tt.moveKey : '';
  const killers = ctx.killers[ply] || ['', ''];

  // Fast move ordering + beam pruning at deep plies keeps depth >= 10 fast with Pokémon branching
  const scored = moves.map((m) => ({
    m,
    s: scoreMoveOrdering(state, m, ttMoveKey, killers, ctx.history),
  }));
  scored.sort((a, b) => b.s - a.s);

  const maxBranch = depth >= 8 ? 8 : depth >= 6 ? 10 : depth >= 4 ? 14 : scored.length;
  const limit = Math.min(scored.length, Math.max(maxBranch, inCheck ? Math.min(scored.length, 16) : 8));

  let bestScore = -MATE_SCORE - 10;
  let bestKey = '';

  for (let i = 0; i < limit; i++) {
    const move = scored[i].m;
    const mKey = getMoveKey(move);
    const tactical = isTacticalMove(move);
    const { nextState } = applyMoveRaw(state, move, { fast: true });

    let score;
    if (i === 0) {
      score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, ply + 1, true);
    } else {
      // Late Move Reductions (LMR)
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
 * Iterative deepening search reaching `minDepth` (default 10) for Call a Friend
 * or strong play for Single Player AI.
 */
export function findBestMove(state, options = {}) {
  const {
    minDepth = 10,
    maxDepth = 12,
    maxTimeMs = 3500,
    onProgress = null,
    randomness = 0, // >0 slightly softens easy/normal AI by picking among top moves
  } = options;

  const legalMoves = generateLegalMoves(state);
  if (legalMoves.length === 0) return { move: null, depth: 0, score: 0, nodes: 0 };
  if (legalMoves.length === 1) return { move: legalMoves[0], depth: minDepth, score: evaluateState(state), nodes: 1 };

  const ctx = new SearchContext();
  const start = Date.now();
  ctx.deadline = start + maxTimeMs;

  let bestMove = legalMoves[0];
  let bestScore = -MATE_SCORE - 10;
  let reachedDepth = 0;

  // Keep root scores for optional randomness
  let lastRootScores = [];

  for (let depth = 1; depth <= maxDepth; depth++) {
    ctx.aborted = false;
    ctx.mustFinishDepth = depth <= minDepth;
    if (depth > minDepth && Date.now() >= ctx.deadline) break;

    const { hi, lo } = hashState(state);
    const tt = ctx.ttLookup(hi, lo);
    const ttKey = tt ? tt.moveKey : getMoveKey(bestMove);

    const ordered = legalMoves
      .map((m) => ({ m, s: scoreMoveOrdering(state, m, ttKey, ctx.killers[0], ctx.history) }))
      .sort((a, b) => b.s - a.s);

    const rootLimit = depth >= 7 ? Math.min(ordered.length, 10) : ordered.length;

    let iterBestMove = ordered[0].m;
    let iterBestScore = -MATE_SCORE - 10;
    let alpha = -MATE_SCORE - 10;
    const beta = MATE_SCORE + 10;
    const currentRootScores = [];

    for (let i = 0; i < rootLimit; i++) {
      const move = ordered[i].m;
      const { nextState } = applyMoveRaw(state, move, { fast: true });
      let score;
      if (i === 0) {
        score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, 1, true);
      } else {
        const red = depth >= 4 && !isTacticalMove(move) && i >= 4 ? 2 : 0;
        score = -pvs(ctx, nextState, Math.max(0, depth - 1 - red), -alpha - 1, -alpha, 1, true);
        if (!ctx.aborted && score > alpha) {
          score = -pvs(ctx, nextState, depth - 1, -beta, -alpha, 1, true);
        }
      }
      if (ctx.aborted) break;
      currentRootScores.push({ move, score });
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
      if (Math.abs(bestScore) > MATE_SCORE - 100 && depth >= Math.min(4, minDepth)) {
        // Forced mate discovered; still satisfy displayed minDepth if requested
        if (depth >= minDepth) break;
      }
    } else {
      break;
    }

    if (depth >= minDepth && Date.now() - start > maxTimeMs * 0.65) {
      break;
    }
  }

  // Optional softening for non-Lifeline AI turns if desired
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
