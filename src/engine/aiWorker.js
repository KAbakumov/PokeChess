import { searchBestMove } from './aiSearch.js';
import { planAITurn } from './aiPlayer.js';
import { getCallFriendAdvice } from './callFriendAdvisor.js';

export function handleWorkerTask(data, post) {
  const { task, requestId, state, options = {} } = data || {};
  if (!state) return;

  const onProgress = (progress) => {
    post({ type: 'progress', task, requestId, ...progress });
  };

  try {
    if (task === 'ai_turn') {
      const decision = planAITurn(state, { ...options, onProgress });
      post({ type: 'done', task: 'ai_turn', requestId, ...decision });
      return;
    }

    if (task === 'call_friend') {
      const advice = getCallFriendAdvice(state, { ...options, onProgress });
      post({ type: 'done', task: 'call_friend', requestId, ...advice });
      return;
    }

    const result = searchBestMove(state, {
      minDepth: 10,
      maxDepth: 12,
      maxTimeMs: 3500,
      ...options,
      onProgress,
    });
    post({ type: 'done', task: task || 'search', requestId, ...result });
  } catch (err) {
    post({
      type: 'error',
      task,
      requestId,
      error: err?.message || String(err),
    });
  }
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = (event) => handleWorkerTask(event.data, (msg) => self.postMessage(msg));
}
