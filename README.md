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
- Each player shoots all 5 pawns sequentially (against AI with calibrated distance power and fair human-like randomness). Higher score wins; ties enter **sudden-death overtime** (1 extra pawn each per round until one player scores and the other misses).

### 5. Endgame
Matches end with **Checkmate**, resignation, or a **Penalty Series** settlement. Just like any other move, Checkmate can be contested once per game via the **Contest Move** lifeline.

---

## Game Modes

- **Single Player vs AI** — Play against the Pokémon-aware AI (`Standard` and `Master` difficulty levels). Both sides see smooth animated piece moves, skills, and lifelines (the AI uses **Call a Friend**, **50:50**, **Contest Move**, and all 5 Pokémon abilities).
- **Watch AI vs AI** — Spectate two Pokémon-aware AIs battling each other with **smooth move animations**, a calm configurable move delay (`1.5s`, `2.5s`, `4.0s`), Pause/Resume, Step Next Move, live lifeline indicators, and automatic deadlock/contest 3D Penalty shootouts.
- **Play with a Friend (Online Multiplayer)** — Create a private room and share the generated `/?room=CODE` link. Synced over WebSockets with **no time limit** and signed snapshot persistence for seamless reconnects.
- **Interactive Tutorial** — A 6-stage hands-on walkthrough covering Pokémon deployment, HP & chain lightning, Charmander L-shape fire, mud & Graveler push, lifelines, and 3D Penalty.
- **3D Penalty Practice** — Jump straight into the Chapayev physics shootout anytime.

---

## Local Development

### Prerequisites
- Node.js 22+

### Commands
```bash
# Install dependencies
npm install

# Run automated rule & Depth-10 AI tests
npm test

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
├── server.js                   # Express static server + authoritative WebSocket rooms
├── vite.config.js              # Vite bundler & dev proxy configuration
├── public/assets/              # Bespoke illustrated artwork for the 5 Pokémon cards
├── src/
│   ├── main.js                 # UI controller, move animations, AI vs AI, VFX, rooms & modals
│   ├── assets/piecesSvg.js     # Inline SVG chess pieces, Pokémon tokens & lifeline icons
│   ├── audio/sfx.js            # Web Audio API sound effects synthesizer
│   ├── engine/
│   │   ├── gameEngine.js       # Isomorphic rules engine (HP, mud, push, lifelines, contest)
│   │   ├── aiEngine.js         # Depth-10+ Alpha-Beta/PVS AI + lifeline decision engine
│   │   └── aiWorker.js         # Web Worker wrapper for non-blocking AI search
│   ├── i18n/translations.js    # Complete English & Russian dictionary + cookie persistence
│   ├── penalty/penalty3d.js    # Three.js 3D Chapayev physics mini-game (+ 2D fallback)
│   ├── styles/index.css        # Responsive tabletop theme, piece animations & spectator UI
│   └── tutorial/
│       └── tutorialController.js # 6-stage interactive playable tutorial
└── tests/                      # Comprehensive node:test edge-case suite
    ├── chess-rules.test.js     # Standard chess, HP, castling, en passant, pins, mate/stalemate
    ├── pokemon-rules.test.js   # Deploy, Jigglypuff, Graveler, Grimer, Pikachu, Charmander
    ├── pokemon-interactions.test.js # Pairwise cross-interaction matrix across all skills
    ├── lifelines-freeze.test.js# 50:50 freeze/unfreeze, Contest Move, settlement edge cases
    ├── penalty-physics.test.js # 3D Chapayev physics, persistent pawns, King knock-off & AI
    ├── ai-search.test.js       # Tactical chain awareness, freeze handling & Depth-10+ search
    └── ai-lifelines-skills.test.js # AI usage of all 3 lifelines & all 5 Pokémon skills + AI vs AI
```
