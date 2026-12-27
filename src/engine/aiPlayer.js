/**
 * Autonomous AI Player Decision Module.
 * Shares the common core search & evaluation module (`./aiSearch.js`) with the human
 * "Call a Friend" advisor, while remaining completely decoupled from it.
 *
 * AI players have ONLY `50:50` and `Contest Move` lifelines — they do NOT have
 * `Call a Friend`, because an AI player is already an AI.
 */

import {
  canContestLastMove,
  canOfferPenaltySettlement,
  computeMudGrid,
  generateLegalMoves,
  isKingInCheck,
  isSquareAttacked,
  oppositeColor,
} from './gameEngine.js';
import { MATE_SCORE, PIECE_VALUE, evaluateState, searchBestMove } from './aiSearch.js';

export const AI_AVAILABLE_LIFELINES = Object.freeze(['fiftyFifty', 'contest']);

function evalForColor(state, color) {
  const raw = evaluateState(state);
  return state.turn === color ? raw : -raw;
}

/**
 * Picks a move for an AI player using fast bounded depths via the shared search core.
 */
export function chooseAIMove(state, { difficulty = 'standard', onProgress = null } = {}) {
  const isMaster = difficulty === 'master';
  return searchBestMove(state, {
    minDepth: isMaster ? 3 : 2,
    maxDepth: isMaster ? 6 : 4,
    maxTimeMs: isMaster ? 1700 : 900,
    hardMaxTimeMs: isMaster ? 2800 : 1600,
    randomness: isMaster ? 0 : 30,
    onProgress,
  });
}

/**
 * Decides whether an AI player should activate Contest Move against the opponent's last move.
 * Contests immediate checkmate or major uncompensated losses (skipping equal trades).
 */
export function shouldAIContestMove(state, aiColor) {
  if (!canContestLastMove(state, aiColor)) {
    return { shouldContest: false, reason: 'unavailable', evalDrop: 0 };
  }
  const pre = state.preLastMoveSnapshot;
  if (generateLegalMoves(pre).length <= 1) {
    return { shouldContest: false, reason: 'sole_move', evalDrop: 0 };
  }
  const opp = oppositeColor(aiColor);
  if (state.status === 'checkmate' && state.winner === opp) {
    return { shouldContest: true, reason: 'checkmate', evalDrop: MATE_SCORE };
  }

  const preEval = evalForColor(pre, aiColor);
  const postStatic = evalForColor(state, aiColor);
  const staticDrop = preEval - postStatic;
  if (staticDrop < 380) {
    return { shouldContest: false, reason: 'minor_swing', evalDrop: staticDrop };
  }

  // Verify the material loss is not immediately recapturable (e.g., equal Queen trade)
  const reply = searchBestMove(state, {
    minDepth: 2,
    maxDepth: 2,
    maxTimeMs: 180,
    hardMaxTimeMs: 400,
  });
  const postBest = reply.move ? reply.score : postStatic;
  const netDrop = preEval - postBest;
  if (netDrop >= 380) {
    return { shouldContest: true, reason: 'major_loss', evalDrop: netDrop };
  }
  return { shouldContest: false, reason: 'recapturable', evalDrop: netDrop };
}

/**
 * Decides whether an AI player should activate 50:50 to freeze half of the opponent's pieces.
 */
export function shouldAIUseFiftyFifty(state, aiColor) {
  if (
    (state.status !== 'active' && state.status !== 'check') ||
    state.turn !== aiColor ||
    state.lifelines[aiColor].fiftyFifty
  ) {
    return { shouldUse: false, reason: 'unavailable' };
  }
  const opp = oppositeColor(aiColor);
  const mud = computeMudGrid(state.board);
  let oppPieces = 0;
  let ownKing = null;
  let threatenedHighValue = false;
  let hasAdvancedAttacker = false;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p) continue;
      if (p.color === opp) {
        oppPieces++;
        continue;
      }
      if (p.type === 'k') ownKing = p;
      if (!p.frozenTurns && (PIECE_VALUE[p.type] ?? 0) >= 460 && p.type !== 'k') {
        if (isSquareAttacked(state, r, c, opp, p.hp, mud)) {
          threatenedHighValue = true;
        }
      }
      const advanced = aiColor === 'w' ? r <= 3 : r >= 4;
      if (advanced && ['q', 'r', 'b', 'n', 'pikachu', 'charmander'].includes(p.type)) {
        hasAdvancedAttacker = true;
      }
    }
  }

  if (oppPieces < 2) return { shouldUse: false, reason: 'too_few_targets' };
  if (isKingInCheck(state, aiColor, mud)) return { shouldUse: true, reason: 'in_check' };
  if (ownKing && ownKing.hp <= 1 && oppPieces >= 3) return { shouldUse: true, reason: 'king_low_hp' };
  if (threatenedHighValue && oppPieces >= 4) return { shouldUse: true, reason: 'protect_high_value' };
  if (state.fullMoveNumber >= 7 && oppPieces >= 6 && hasAdvancedAttacker) {
    return { shouldUse: true, reason: 'middlegame_attack' };
  }
  return { shouldUse: false, reason: 'hold' };
}

export function shouldAISettleDeadlock(state) {
  if (state.status === 'stalemate') return true;
  if (state.halfMoveClock >= 24) return true;
  const noCards = state.hands.w.length + state.hands.b.length === 0;
  return canOfferPenaltySettlement(state) && noCards && state.fullMoveNumber >= 14;
}

/**
 * Full autonomous AI turn planner — designed to run entirely inside the Web Worker.
 * Evaluates: Contest Move -> Deadlock Settlement (AI vs AI) -> 50:50 -> Search Move.
 * Never touches or invokes Call a Friend.
 */
export function planAITurn(state, {
  aiColor = state.turn,
  difficulty = 'standard',
  allowSettlement = false,
  onProgress = null,
} = {}) {
  const contest = shouldAIContestMove(state, aiColor);
  if (contest.shouldContest) {
    return { action: 'contest', reason: contest.reason, evalDrop: contest.evalDrop };
  }

  if (allowSettlement && shouldAISettleDeadlock(state)) {
    return { action: 'settle', reason: 'deadlock' };
  }

  if (state.status !== 'active' && state.status !== 'check') {
    return { action: 'none' };
  }

  if (!state.fiftyFiftyUsedThisTurn) {
    const ff = shouldAIUseFiftyFifty(state, aiColor);
    if (ff.shouldUse) {
      return { action: 'fiftyFifty', reason: ff.reason };
    }
  }

  const search = chooseAIMove(state, { difficulty, onProgress });
  return { action: 'move', ...search };
}
