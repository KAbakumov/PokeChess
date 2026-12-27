# PokéChess Arena — Agent Instructions

## Deployment Policy (`dev` vs `prod`)
- **Development (`dev`)**: Cloud Run service `pokechess-arena-dev` (`us-east1`, project `zen-proxy-63zd3`, `https://pokechess-arena-dev-278266250854.us-east1.run.app`).
- **Production (`prod`)**: Cloud Run service `pokechess-arena` (`us-east1`, project `zen-proxy-63zd3`, `https://pokechess-arena.cloud.run`).
- **Default target**: Deploy ALL changes, fixes, and features **ONLY to `pokechess-arena-dev` (`dev`)**. **Never** deploy to `pokechess-arena` (`prod`) unless the user explicitly requests a production deployment/promotion.

## AI Architecture Guidelines
- **`src/engine/aiSearch.js`** is the **shared core AI search & evaluation module** (Zobrist TT, PVS, LMR, `evaluateState`, `searchBestMove`).
- **`src/engine/callFriendAdvisor.js`** is the **human-only "Call a Friend" advisor** (`minDepth: 10`), calling `searchBestMove` from `aiSearch.js`.
- **`src/engine/aiPlayer.js`** is the **autonomous AI player module**, calling `searchBestMove` and `evaluateState` from `aiSearch.js`. AI players **do NOT have the `Call a Friend` lifeline** (`AI_AVAILABLE_LIFELINES = ['fiftyFifty', 'contest']`) and must never route through the Call a Friend button/module.
- **`src/engine/aiEngine.js`** re-exports the common core and role modules for compatibility.
- Keep AI turn planning (`planAITurn`) inside the Web Worker (`task: 'ai_turn'`), completely separate from the human advisor worker (`task: 'call_friend'`).
