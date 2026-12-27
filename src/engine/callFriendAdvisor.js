/**
 * Human-Only "Call a Friend" Lifeline Advisor.
 * Uses the shared core search module (`./aiSearch.js`) to compute a deep (min depth 10)
 * move suggestion for the human player. Never called by autonomous AI players.
 */

import { searchBestMove } from './aiSearch.js';

export function getCallFriendAdvice(state, options = {}) {
  const minDepth = Math.max(10, options.minDepth ?? 10);
  const maxDepth = Math.max(minDepth, options.maxDepth ?? 11);
  return searchBestMove(state, {
    minDepth,
    maxDepth,
    maxTimeMs: options.maxTimeMs ?? 4200,
    hardMaxTimeMs: options.hardMaxTimeMs ?? 30000,
    randomness: 0,
    onProgress: options.onProgress || null,
  });
}
