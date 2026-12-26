import { findBestMove } from './aiEngine.js';

self.onmessage = (event) => {
  const { requestId, state, options = {} } = event.data || {};
  if (!state) return;
  try {
    const result = findBestMove(state, {
      ...options,
      onProgress: (progress) => {
        self.postMessage({ type: 'progress', requestId, ...progress });
      },
    });
    self.postMessage({ type: 'done', requestId, ...result });
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId,
      error: err?.message || String(err),
    });
  }
};
