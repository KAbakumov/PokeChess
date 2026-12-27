/**
 * Compatibility barrel re-exporting the shared AI core (`aiSearch.js`),
 * autonomous AI player (`aiPlayer.js`), and human-only Call a Friend advisor (`callFriendAdvisor.js`).
 */

import { searchBestMove } from './aiSearch.js';

export { PIECE_VALUE, MATE_SCORE, evaluateState, isGravelerPromoPush, isTacticalMove, searchBestMove } from './aiSearch.js';
export { getCallFriendAdvice } from './callFriendAdvisor.js';
export {
  AI_AVAILABLE_LIFELINES,
  chooseAIMove,
  planAITurn,
  shouldAIContestMove,
  shouldAISettleDeadlock,
  shouldAIUseFiftyFifty,
} from './aiPlayer.js';

export function findBestMove(state, options = {}) {
  return searchBestMove(state, {
    minDepth: 10,
    maxDepth: 12,
    maxTimeMs: 3500,
    ...options,
  });
}
