# PokéChess Arena

**Play Live:** [https://pokechess-arena.cloud.run](https://pokechess-arena.cloud.run)

**PokéChess Arena** is a mobile-friendly web game that combines classic Chess with **Pokémon cards**, **Hit Points (HP)**, *Who Wants to Be a Millionaire*-style **Lifelines** (including a Depth-10+ AI advisor), and a **3D Three.js "Chapayev" Penalty shootout** mini-game. Playable in both **English** and **Russian**, with **no time limit**.

### Pokémon Roster

| Jigglypuff | Graveler | Grimer | Pikachu | Charmander |
| :---: | :---: | :---: | :---: | :---: |
| ![Jigglypuff](public/assets/card_jigglypuff.jpg) | ![Graveler](public/assets/card_graveler.jpg) | ![Grimer](public/assets/card_grimer.jpg) | ![Pikachu](public/assets/card_pikachu.jpg) | ![Charmander](public/assets/card_charmander.jpg) |

---

## Features

- **5 Collectible Pokémon Pieces** with bespoke card art, team-colored board tokens, and highlighted legal moves/abilities.
- **Hit Points (HP) System** — Pawns act as 4-HP tanks; all other chess pieces and Pokémon have 2 HP.
- **3 Once-Per-Game Lifelines** with confirmation popovers explaining each power before activation.
- **3D "Chapayev" Physics Penalty Series** built with Three.js (plus automatic 2D Canvas fallback).
- **No Time Limit** — Play casually or competitively at your own pace.
- **Bilingual (English & Russian)** — Instant `EN` / `RU` switcher persisted in both cookies (`pokechess_lang`) and `localStorage`.
- **Responsive Mobile & Desktop UI** with sound effects (mute toggle), live visual effects (recursive chain lightning, fire arcs, mud aura, ice crystals, floating `-1 HP` / `KO!` damage), and a tabbed **Rules & Help** encyclopedia with 5×5 movement/attack diagrams.

---

## Game Rules

### 1. Pokémon Cards & Deployment
At the start of every match, both players receive the same **5 Pokémon cards**: **Jigglypuff**, **Graveler**, **Grimer**, **Pikachu**, and **Charmander**.

Whenever your first row (**Rank 1** for White, **Rank 8** for Black) has an empty square, you may spend a **turn** to deploy one of your unplayed Pokémon cards onto any empty first-row cell (as long as it does not leave your King in check).

| Card | Pokémon | Move | Attack / Special Ability |
| :---: | --- | --- | --- |
| <img src="public/assets/card_jigglypuff.jpg" width="96" alt="Jigglypuff" /> | **Jigglypuff** | Slides any distance in all 8 directions (like a Queen). | Cannot attack. Used to block lanes, shield your King, and control space. |
| <img src="public/assets/card_graveler.jpg" width="96" alt="Graveler" /> | **Graveler** | Moves 1 cell in any direction to an empty square. | Cannot attack. **Push:** Move any adjacent piece (yours or opponent's) by 1 cell in any direction to an empty square (cannot cause captures). |
| <img src="public/assets/card_grimer.jpg" width="96" alt="Grimer" /> | **Grimer** | Moves 1 cell in any direction to an empty square. | Cannot attack. **Mud Aura:** All 8 cells around Grimer become **muddy**. Pieces inside mud can only move 1 cell **in their normally allowed directions** until Grimer moves away (distant cells immediately clear). **Knights cannot move at all** in mud; **Kings are unaffected** for their normal 1-cell moves. |
| <img src="public/assets/card_pikachu.jpg" width="96" alt="Pikachu" /> | **Pikachu** | Walks 1–2 cells in any direction to an empty square. | **Recursive Chain Lightning:** Attacks an adjacent enemy piece **in place** (does not move on KO). Electricity conducts **recursively with unlimited length** through every 8-way adjacent piece (both opponent's and player's), dealing **1 HP** damage to every shocked piece. **Pikachu itself does not conduct electricity** (it is immune and blocks chains from passing through it). |
| <img src="public/assets/card_charmander.jpg" width="96" alt="Charmander" /> | **Charmander** | Walks 1–2 cells orthogonally (`+` shape) to an empty square. | **Ranged Fire:** Attacks **in place** along **Knight L-shape** squares over blockers, dealing **1 HP** damage to the target. |

#### Charmander Movement & Attack Diagram
`C` = Charmander, `W` = Walk (1–2 orthogonal), `H` = Hit with Fire (Knight L-shape):

```text
_ _ H W H _ _
_ H _ W _ H _
_ W W C W W _
_ H _ W _ H _
_ _ H W H _ _
```

### 2. Hit Points (HP)
- **Pawn:** **4 HP**
- **All other chess pieces** (King, Queen, Rook, Bishop, Knight) and **all 5 Pokémon:** **2 HP**
- Standard chess captures eliminate a piece immediately regardless of remaining HP; Pikachu and Charmander deal **1 HP** damage per hit and stay on their square even when knocking a piece out.

### 3. Lifelines (Once Per Game, Per Player)
Each player can activate each lifeline **once per match** during their turn:

- **Call a Friend** — Consults the built-in Web Worker AI (iterative-deepening Principal Variation Search with Zobrist transposition table, null-move pruning, and LMR) at **depth 10+** to recommend the strongest move aware of Pokémon, HP, recursive chain lightning, mud, and rules. Does not consume your turn.
- **50:50** — Randomly freezes **half** of the opponent's pieces for their **next turn only**. Frozen pieces display ice crystals and cannot move or attack until they thaw after that turn.
- **Contest Move** *(gavel icon)* — Challenges the opponent's previous move (including **Checkmate!**) in a **3D Chapayev Penalty Series**. If you win, their move is **reversed** and banned for their retry so they must pick a different move.

### 4. 3D "Chapayev" Penalty Series
The penalty mini-game triggers in two scenarios:
1. A player activates the **Contest Move** lifeline.
2. When very few pieces remain or no meaningful progress can be made (low material, stalemate, or stagnation), players can agree to **Settle via Penalty Series**.

**Penalty Rules:**
- Played on a 3D Three.js chessboard over a wooden tabletop with **240 Hz fixed-timestep physics**: pieces can hop, bounce, wobble when grazed, spin, topple onto their sides, roll along their tapered profiles, and tumble off the board edge onto the table below.
- You get **5 pawns** lined up on your first row and **5 shots**; the opponent's **King** spawns randomly on the opposite first row.
- **Fired pawns stay on the board** as obstacles for subsequent shots, but **each pawn can only be flicked once**.
- Drag/flick an unused pawn (touch or mouse) with a live aiming arrow to **knock down (topple) or knock off the board** the opponent's King. **Force is applied at the exact 3D spot where you touch the pawn**: hit **low & centered** for a clean slide, whereas striking high, off-center, or carelessly hard imparts tipping torque, spin, and deflection so the pawn topples and rolls short or off-line.
- **Only the King respawns**, and **only when knocked down or off the board** (awarding **+1 point**). If a shot misses or only nudges the King while it stays standing on the board, no point is scored and the King remains at its new spot.
- Each player shoots all 5 pawns sequentially (against AI with calibrated distance power and fair human-like randomness). Higher score wins; ties enter **sudden-death overtime**: **all existing pawns stay on the board** in their exact resting positions, **only the Kings respawn**, and **1 extra unused pawn** is added for each player per round until one player scores and the other misses.

### 5. Endgame
Matches end with **Checkmate**, resignation, or a **Penalty Series** settlement. Just like any other move, Checkmate can be contested once per game via the **Contest Move** lifeline.

---

## Game Modes

- **Online Lobby & Matchmaking** — Enter a live matchmaking queue as a **signed-in player** or **guest** (auto-assigned `Guest_XXXX` or custom session name). If no opponent is waiting, jump into **Play vs AI While Waiting** while staying queued — when another human joins, a non-intrusive prompt lets you switch straight into the live match (`Join Match`) or keep playing AI. Includes mid-game disconnect grace forfeit plus post-game **Find New Match**, **Rematch**, and **Return to Lobby** actions.
- **Google Login, Profile & Persistent Statistics** — Optional **Sign in with Google** unlocks unique custom nicknames (English/Russian letters, digits, spaces, `_`, `-`, 3–20 chars) and persists every completed match across **Overall Totals**, **Online Lobby**, **vs. AI** (including fallback AI games), and **vs. Friends (Invite Link)**. Guests can still access every mode and view the Leaderboard.
- **Competitive Elo Ranking & Top Players Leaderboard** — Signed-in accounts start at **1200 Elo** (`K=32`, floor `100`). Only **Online Lobby matches between two signed-in players** update Elo ratings (showing deltas like `+16` / `-16` post-game); guest, friend-link, and AI matches remain unranked. The **Leaderboard** displays rank, nickname, rating, online W/L, win rate, and games played, highlighting and pinning your own standing when signed in.
- **Single Player vs AI** — Play against the Pokémon-aware AI (`Standard` and `Master` difficulty levels) with smooth animated piece moves, skills, and lifelines. AI players use **`50:50`**, **`Contest Move`**, and all 5 Pokémon abilities (AI players do **not** have `Call a Friend`, since they are already AI; the human player's **Call a Friend** button shares the same core search engine).
- **Watch AI vs AI** — Spectate two Pokémon-aware AIs battling each other with **smooth move animations**, a calm configurable move delay (`1.5s`, `2.5s`, `4.0s`), **Pause / Resume**, **Step Next Move**, live lifeline indicators (`50:50` and `Contest Move`), and automated 3D Chapayev Penalty shootouts on contests or deadlocks.
- **Play with a Friend (Online Multiplayer)** — Create a private room and share the generated `/?room=CODE` link. Synced over WebSockets with **no time limit** and persistent snapshot/token storage for seamless reconnects (including mobile WebView tabs).
- **Interactive Tutorial** — A 6-stage hands-on walkthrough covering Pokémon deployment, HP & chain lightning, Charmander L-shape fire, mud & Graveler push, lifelines, and 3D Penalty.
- **3D Penalty Practice** — Jump straight into the Chapayev physics shootout anytime.

---

## Cloud Run Environments (`dev` vs `prod`) & Deployment Policy

PokéChess Arena runs on **two separate Google Cloud Run services** in project `zen-proxy-63zd3` (`us-east1`), backed by **Firebase Authentication (Google Sign-In)** and **Firestore Enterprise (`pokechess-arena-db`)** accessed exclusively server-side via Firebase Admin SDK (`firestore.rules` denies all direct client reads/writes):

| Environment | Cloud Run Service | URL | Purpose |
| --- | --- | --- | --- |
| **Development (`dev`)** | `pokechess-arena-dev` | https://pokechess-arena-dev-278266250854.us-east1.run.app | **Default target for ALL changes, bug fixes, and new features** |
| **Production (`prod`)** | `pokechess-arena` | https://pokechess-arena.cloud.run | Stable live release — updated **only** on explicit promotion request |

### Deployment Instructions
1. **Always deploy changes to `dev` (`pokechess-arena-dev`) only.** Never deploy directly to `prod` (`pokechess-arena`) unless explicitly asked to promote to production.
2. Run tests and build before pruning devDependencies and deploying to `dev`:
   ```bash
   npm install
   npm test
   node --check server.js
   npm run build
   npm prune --omit=dev
   CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy pokechess-arena-dev \
     --project="zen-proxy-63zd3" \
     --billing-project="zen-proxy-63zd3" \
     --source . --no-build --base-image=nodejs22 --run-upload \
     --region=us-east1 --allow-unauthenticated \
     --set-env-vars APP_ENV=dev,FIRESTORE_DATABASE_ID=pokechess-arena-db,ROOM_SECRET=<secret>,FIREBASE_API_KEY=<key>,FIREBASE_AUTH_DOMAIN=<domain>,FIREBASE_PROJECT_ID=<project>,FIREBASE_APP_ID=<app-id>,FIREBASE_STORAGE_BUCKET=<bucket>,FIREBASE_MESSAGING_SENDER_ID=<sender-id> \
     --max=1 --no-cpu-boost \
     --labels=managed-by=antigravity --quiet
   ```
   > **Security Note:** Never commit API keys, secrets, or `firebase-applet-config.json` to this public repository. All Firebase config and `ROOM_SECRET` values are injected via Cloud Run environment variables and served to the browser at runtime via `GET /api/firebase-config`.
3. Only when explicitly promoting a verified `dev` build to production, target `pokechess-arena` (omitting `APP_ENV=dev`).

---

## Local Development

### Prerequisites
- Node.js 22+

### Commands
```bash
# Install dependencies
npm install

# Run automated rule, accounts/Elo, lobby & Depth-10 AI tests
npm test

# Run Playwright 2-browser multiplayer E2E test suite
npm run test:e2e

# Run Playwright 2-browser Online Lobby, Accounts, Elo & Leaderboard E2E suite
npm run test:e2e:lobby

# Start Vite dev server (proxies /ws and /api to port 8080)
npm run dev

# Build production bundle into dist/
npm run build

# Start production Express + WebSocket server (http://localhost:8080)
npm start
```

---

## Project Structure

```text
├── index.html                  # Entry HTML, mobile viewport, favicon & fonts
├── server.js                   # Express REST APIs (/api/firebase-config, etc.) + authoritative WS lobby & rooms
├── vite.config.js              # Vite bundler & dev proxy configuration
├── firebase-blueprint.json     # Firestore data schema blueprint
├── firestore.rules             # Strict deny-all client rules (server-side Admin SDK access)
├── AGENTS.md                   # Repo agent guidelines (dev-only deploys & AI decoupling)
├── .agents/rules/              # Always-on Antigravity workspace rules
├── public/assets/              # Bespoke illustrated artwork for the 5 Pokémon cards
├── src/
│   ├── main.js                 # UI controller, lobby/account flows, animations, workers & modals
│   ├── auth/firebaseClient.js  # Browser Google Sign-In popup wrapper (Firebase Auth)
│   ├── shared/accountRules.js  # Pure nickname, guest name, stats & Elo rating rules
│   ├── server/
│   │   ├── accountStore.js     # Dual-backend Firestore Enterprise / file account & Elo store
│   │   ├── lobbyManager.js     # Matchmaking queue, AI fallback & opponent-ready reservations
│   │   └── roomStore.js        # Persistent room store with reconnect tokens & match metadata
│   ├── ui/communityViews.js    # Online Lobby, Profile/Stats modal & Leaderboard views
│   ├── assets/piecesSvg.js     # Inline SVG chess pieces, Pokémon tokens & lifeline icons
│   ├── audio/sfx.js            # Web Audio API sound effects synthesizer
│   ├── engine/
│   │   ├── gameEngine.js       # Isomorphic rules engine (HP, mud, push, lifelines, contest)
│   │   ├── aiSearch.js         # Shared core AI search & evaluation (PVS, Zobrist TT, LMR)
│   │   ├── aiPlayer.js         # Autonomous AI player module (50:50 & Contest Move; no Call a Friend)
│   │   ├── callFriendAdvisor.js# Human-only Call a Friend advisor (Depth 10+ via aiSearch.js)
│   │   ├── aiEngine.js         # Compatibility barrel re-exporting shared & role AI modules
│   │   ├── moveAnimation.js    # Pure animation descriptor helper for moves & Pokémon skills
│   │   └── aiWorker.js         # Web Worker dispatching ai_turn and call_friend tasks
│   ├── i18n/translations.js    # Complete English & Russian dictionary + cookie persistence
│   ├── penalty/
│   │   ├── penalty3d.js        # Three.js 3D Chapayev physics mini-game (+ 2D fallback)
│   │   └── suddenDeath.js      # Sudden-death extra pawn snapshot logic
│   ├── styles/index.css        # Responsive tabletop theme, lobby, profile, leaderboard & animations
│   └── tutorial/
│       └── tutorialController.js # 6-stage interactive playable tutorial
└── tests/                      # Comprehensive node:test & Playwright E2E suites
    ├── chess-rules.test.js     # Standard chess, HP, castling, en passant, pins, mate/stalemate
    ├── pokemon-rules.test.js   # Deploy, Jigglypuff, Graveler, Grimer, Pikachu, Charmander
    ├── pokemon-interactions.test.js # Pairwise cross-interaction matrix across all skills
    ├── lifelines-freeze.test.js# 50:50 freeze/unfreeze, Contest Move, settlement edge cases
    ├── penalty-physics.test.js # 3D Chapayev physics, persistent pawns, King knock-off & AI
    ├── ai-search.test.js       # Tactical chain awareness, freeze handling & Depth-10+ search
    ├── ai-lifelines-skills.test.js # Decoupled AI, 50:50/Contest, all 5 Pokémon skills & settlement
    ├── ai-regressions.test.js  # Stall, hardMaxTimeMs, worker, contest, 16-ply AIvAI & anim regressions
    ├── accounts-ranking.test.js# Nickname validation, Elo math, ranked/unranked integrity & leaderboard
    ├── lobby-matchmaking.test.js # Queue pairing, self-match guard, AI fallback & cancel recovery
    └── e2e/
        ├── multiplayer.e2e.mjs # Playwright 2-browser multiplayer E2E suite
        └── lobby-accounts.e2e.mjs # Playwright 2-browser lobby, accounts, Elo, stats & leaderboard E2E
```
