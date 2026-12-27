/**
 * Isomorphic Pure ES Module Game Engine for Pokémon Mod Chess.
 * Shared between browser UI, Depth-10+ Web Worker AI, Node.js server, and unit tests.
 */

export const POKEMON_TYPES = ['jigglypuff', 'graveler', 'grimer', 'pikachu', 'charmander'];
export const CHESS_TYPES = ['k', 'q', 'r', 'b', 'n', 'p'];
export const ALL_TYPES = [...CHESS_TYPES, ...POKEMON_TYPES];

export const DIRS_8 = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];
export const DIRS_ORTHO = [[-1, 0], [1, 0], [0, -1], [0, 1]];
export const DIRS_DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
export const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2],  [1, 2],  [2, -1],  [2, 1],
];

export const PIECE_MAX_HP = {
  p: 4,
  k: 2, q: 2, r: 2, b: 2, n: 2,
  jigglypuff: 2, graveler: 2, grimer: 2, pikachu: 2, charmander: 2,
};

export function isPokemon(type) {
  return POKEMON_TYPES.includes(type);
}

export function oppositeColor(color) {
  return color === 'w' ? 'b' : 'w';
}

export function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

export function createPiece(type, color, id, hasMoved = false, overrides = {}) {
  const maxHp = PIECE_MAX_HP[type] ?? 2;
  return {
    id,
    type,
    color,
    hp: maxHp,
    maxHp,
    hasMoved,
    frozenTurns: 0,
    ...overrides,
  };
}

export function createEmptyBoard() {
  return Array.from({ length: 8 }, () => Array(8).fill(null));
}

export function createInitialState() {
  const board = createEmptyBoard();
  let seq = 1;
  const nextId = (c, t) => `${c}_${t}_${seq++}`;

  const backRank = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  for (let c = 0; c < 8; c++) {
    board[0][c] = createPiece(backRank[c], 'b', nextId('b', backRank[c]));
    board[1][c] = createPiece('p', 'b', nextId('b', 'p'));
    board[6][c] = createPiece('p', 'w', nextId('w', 'p'));
    board[7][c] = createPiece(backRank[c], 'w', nextId('w', backRank[c]));
  }

  return {
    board,
    turn: 'w',
    hands: {
      w: [...POKEMON_TYPES],
      b: [...POKEMON_TYPES],
    },
    lifelines: {
      w: { callFriend: false, fiftyFifty: false, contest: false },
      b: { callFriend: false, fiftyFifty: false, contest: false },
    },
    castling: {
      wK: true, wQ: true, bK: true, bQ: true,
    },
    enPassant: null, // { r, c } target square a pawn can capture into
    halfMoveClock: 0,
    fullMoveNumber: 1,
    nextPieceSeq: seq,
    lastMove: null,
    bannedMoveKey: null, // set when Contest Move penalty is won by challenger
    pendingContestOffer: false, // true if last move can still be contested
    preLastMoveSnapshot: null, // stripped JSON-safe snapshot before last move
    status: 'active', // 'active' | 'check' | 'checkmate' | 'stalemate' | 'draw' | 'penalty_win' | 'resigned'
    winner: null, // 'w' | 'b' | 'draw' | null
    winReason: null, // 'checkmate' | 'penalty' | 'resign' | 'stalemate'
    history: [], // lightweight move logs
    frozenThisTurnBy: null, // color whose 50:50 froze current turn's pieces
    fiftyFiftyUsedThisTurn: false,
    callFriendUsedThisTurn: false,
  };
}

/**
 * Creates a clean deep clone without recursively copying preLastMoveSnapshot.
 */
export function cloneState(state, includeSnapshot = false) {
  const board = state.board.map((row) =>
    row.map((cell) => (cell ? { ...cell } : null))
  );
  return {
    board,
    turn: state.turn,
    hands: {
      w: [...state.hands.w],
      b: [...state.hands.b],
    },
    lifelines: {
      w: { ...state.lifelines.w },
      b: { ...state.lifelines.b },
    },
    castling: { ...state.castling },
    enPassant: state.enPassant ? { ...state.enPassant } : null,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    nextPieceSeq: state.nextPieceSeq,
    lastMove: state.lastMove ? JSON.parse(JSON.stringify(state.lastMove)) : null,
    bannedMoveKey: state.bannedMoveKey,
    pendingContestOffer: state.pendingContestOffer,
    preLastMoveSnapshot: includeSnapshot && state.preLastMoveSnapshot
      ? JSON.parse(JSON.stringify(state.preLastMoveSnapshot))
      : null,
    status: state.status,
    winner: state.winner,
    winReason: state.winReason,
    history: includeSnapshot ? state.history.map((h) => ({ ...h })) : [],
    frozenThisTurnBy: state.frozenThisTurnBy,
    fiftyFiftyUsedThisTurn: state.fiftyFiftyUsedThisTurn,
    callFriendUsedThisTurn: state.callFriendUsedThisTurn,
  };
}

/**
 * Returns a canonical key string uniquely identifying a move for Contest Move banning.
 */
export function getMoveKey(move) {
  if (!move) return '';
  if (move.kind === 'deploy') {
    return `deploy:${move.pokemonType}:${move.to.r},${move.to.c}`;
  }
  if (move.kind === 'graveler_push') {
    return `push:${move.from.r},${move.from.c}:${move.target.r},${move.target.c}:${move.to.r},${move.to.c}`;
  }
  if (move.kind === 'pikachu_attack' || move.kind === 'charmander_attack') {
    return `${move.kind}:${move.from.r},${move.from.c}:${move.target.r},${move.target.c}`;
  }
  const promo = move.promotion || '';
  return `${move.kind || 'move'}:${move.from.r},${move.from.c}:${move.to.r},${move.to.c}:${promo}`;
}

/**
 * Computes an 8x8 boolean grid of muddy cells.
 * Any cell adjacent (8-way) to ANY Grimer is muddy.
 */
export function computeMudGrid(board) {
  const mud = Array.from({ length: 8 }, () => Array(8).fill(false));
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type === 'grimer') {
        for (const [dr, dc] of DIRS_8) {
          const nr = r + dr;
          const nc = c + dc;
          if (inBounds(nr, nc)) mud[nr][nc] = true;
        }
      }
    }
  }
  return mud;
}

export function isCellMuddy(board, r, c) {
  for (const [dr, dc] of DIRS_8) {
    const nr = r + dr;
    const nc = c + dc;
    if (inBounds(nr, nc)) {
      const p = board[nr][nc];
      if (p && p.type === 'grimer') return true;
    }
  }
  return false;
}

export function findKing(board, color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'k') {
        return { r, c, piece: p };
      }
    }
  }
  return null;
}

/**
 * Checks whether (targetR, targetC) is attacked directly by `attackerColor`
 * with a standard capture OR a lethal elemental attack (against a 1-HP target).
 * Used for castling safety and King check detection. Frozen pieces cannot move
 * or attack during their upcoming turn, so they are skipped here — allowing the
 * active player's King to approach and capture a frozen piece after it thaws.
 */
export function isSquareAttacked(state, targetR, targetC, attackerColor, targetHp = 2, mudGrid = null) {
  const board = state.board;
  const mud = mudGrid || computeMudGrid(board);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p.color !== attackerColor || p.frozenTurns > 0) continue;
      const inMud = mud[r][c];

      switch (p.type) {
        case 'p': {
          const dir = attackerColor === 'w' ? -1 : 1;
          if (r + dir === targetR && Math.abs(c - targetC) === 1) return true;
          break;
        }
        case 'k': {
          if (Math.max(Math.abs(r - targetR), Math.abs(c - targetC)) === 1) return true;
          break;
        }
        case 'n': {
          if (!inMud) {
            const dr = Math.abs(r - targetR);
            const dc = Math.abs(c - targetC);
            if ((dr === 1 && dc === 2) || (dr === 2 && dc === 1)) return true;
          }
          break;
        }
        case 'b':
        case 'r':
        case 'q': {
          const dirs =
            p.type === 'b' ? DIRS_DIAG :
            p.type === 'r' ? DIRS_ORTHO : DIRS_8;
          const maxSteps = inMud ? 1 : 7;
          for (const [dr, dc] of dirs) {
            for (let step = 1; step <= maxSteps; step++) {
              const nr = r + dr * step;
              const nc = c + dc * step;
              if (!inBounds(nr, nc)) break;
              if (nr === targetR && nc === targetC) return true;
              if (board[nr][nc]) break;
            }
          }
          break;
        }
        case 'charmander': {
          // Only lethal if target has 1 HP (or checking general elemental danger)
          if (targetHp <= 1) {
            const dr = Math.abs(r - targetR);
            const dc = Math.abs(c - targetC);
            if ((dr === 1 && dc === 2) || (dr === 2 && dc === 1)) return true;
          }
          break;
        }
        case 'pikachu': {
          if (targetHp <= 1) {
            // Recursive unlimited-length chain through any adjacent conductive opponent piece
            const targetOccupied = Boolean(board[targetR][targetC]);
            if (!targetOccupied && Math.max(Math.abs(r - targetR), Math.abs(c - targetC)) === 1) {
              return true;
            }
            for (const [dr, dc] of DIRS_8) {
              const mr = r + dr;
              const mc = c + dc;
              if (!inBounds(mr, mc)) continue;
              const mid = board[mr][mc];
              if (mid && mid.color !== attackerColor && mid.type !== 'pikachu') {
                const chain = getPikachuAffectedSquares(board, mr, mc);
                if (targetOccupied) {
                  if (chain.some((sq) => sq.r === targetR && sq.c === targetC)) return true;
                } else {
                  if (chain.some((sq) => Math.max(Math.abs(sq.r - targetR), Math.abs(sq.c - targetC)) === 1)) {
                    return true;
                  }
                }
              }
            }
          }
          break;
        }
        default:
          // jigglypuff, graveler, grimer cannot attack
          break;
      }
    }
  }
  return false;
}

function isKingThreatenedByGravelerPush(state, kingR, kingC, kingHp, attackerColor, mud) {
  const board = state.board;
  let hasAdjGraveler = false;
  for (const [dr, dc] of DIRS_8) {
    const gr = kingR + dr;
    const gc = kingC + dc;
    if (!inBounds(gr, gc)) continue;
    const gp = board[gr][gc];
    if (gp && gp.color === attackerColor && gp.type === 'graveler' && gp.frozenTurns <= 0) {
      hasAdjGraveler = true;
      break;
    }
  }
  if (!hasAdjGraveler) return false;

  const kingPiece = board[kingR][kingC];
  for (const [dr, dc] of DIRS_8) {
    const destR = kingR + dr;
    const destC = kingC + dc;
    if (!inBounds(destR, destC) || board[destR][destC]) continue;
    // Temporarily relocate the King so X-ray rays and Pikachu chains evaluate accurately
    board[kingR][kingC] = null;
    board[destR][destC] = kingPiece;
    let attacked = false;
    try {
      attacked = isSquareAttacked(state, destR, destC, attackerColor, kingHp, mud);
    } finally {
      board[destR][destC] = null;
      board[kingR][kingC] = kingPiece;
    }
    if (attacked) return true;
  }
  return false;
}

export function isKingInCheck(state, color, mudGrid = null) {
  const k = findKing(state.board, color);
  if (!k) return true;
  const opp = oppositeColor(color);
  const mud = mudGrid || computeMudGrid(state.board);
  if (isSquareAttacked(state, k.r, k.c, opp, k.piece.hp, mud)) return true;
  return isKingThreatenedByGravelerPush(state, k.r, k.c, k.piece.hp, opp, mud);
}

/**
 * Generates pseudo-legal moves for a piece at (r, c) (without self-check filtering).
 */
export function generatePiecePseudoMoves(state, r, c, mudGrid = null) {
  const board = state.board;
  const p = board[r][c];
  if (!p) return [];
  if (p.frozenTurns > 0) return [];

  const mud = mudGrid || computeMudGrid(board);
  const inMud = mud[r][c];
  const color = p.color;
  const opp = oppositeColor(color);
  const moves = [];

  if (p.type === 'p') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    const promoRow = color === 'w' ? 0 : 7;

    // Forward 1
    const r1 = r + dir;
    if (inBounds(r1, c) && !board[r1][c]) {
      if (r1 === promoRow) {
        for (const promo of ['q', 'r', 'b', 'n']) {
          moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c }, promotion: promo });
        }
      } else {
        moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c } });
        // Forward 2 (not allowed in mud!)
        if (!inMud && r === startRow) {
          const r2 = r + dir * 2;
          if (inBounds(r2, c) && !board[r2][c]) {
            moves.push({ kind: 'move', from: { r, c }, to: { r: r2, c }, doublePush: true });
          }
        }
      }
    }
    // Diagonal captures + en passant
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (!inBounds(r1, nc)) continue;
      const target = board[r1][nc];
      if (target && target.color === opp) {
        if (r1 === promoRow) {
          for (const promo of ['q', 'r', 'b', 'n']) {
            moves.push({ kind: 'capture', from: { r, c }, to: { r: r1, c: nc }, promotion: promo });
          }
        } else {
          moves.push({ kind: 'capture', from: { r, c }, to: { r: r1, c: nc } });
        }
      } else if (state.enPassant && state.enPassant.r === r1 && state.enPassant.c === nc) {
        const epVictim = board[r][nc];
        if (epVictim && epVictim.color === opp && epVictim.type === 'p') {
          moves.push({ kind: 'en_passant', from: { r, c }, to: { r: r1, c: nc } });
        }
      }
    }
  } else if (p.type === 'n') {
    if (!inMud) {
      for (const [dr, dc] of KNIGHT_OFFSETS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const target = board[nr][nc];
        if (!target) {
          moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
        } else if (target.color === opp) {
          moves.push({ kind: 'capture', from: { r, c }, to: { r: nr, c: nc } });
        }
      }
    }
    // Stuck in mud: Knight only jumps >1 cell so it cannot move at all until Grimer moves away.
  } else if (p.type === 'b' || p.type === 'r' || p.type === 'q') {
    const dirs = p.type === 'b' ? DIRS_DIAG : p.type === 'r' ? DIRS_ORTHO : DIRS_8;
    const maxSteps = inMud ? 1 : 7;
    for (const [dr, dc] of dirs) {
      for (let step = 1; step <= maxSteps; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!inBounds(nr, nc)) break;
        const target = board[nr][nc];
        if (!target) {
          moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
        } else {
          if (target.color === opp) {
            moves.push({ kind: 'capture', from: { r, c }, to: { r: nr, c: nc } });
          }
          break;
        }
      }
    }
  } else if (p.type === 'k') {
    for (const [dr, dc] of DIRS_8) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (!target) {
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      } else if (target.color === opp) {
        moves.push({ kind: 'capture', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
    // Castling (only if not in mud, king hasn't moved, not currently in check)
    if (!inMud && !p.hasMoved && !isKingInCheck(state, color, mud)) {
      const homeRow = color === 'w' ? 7 : 0;
      if (r === homeRow && c === 4) {
        const canK = color === 'w' ? state.castling.wK : state.castling.bK;
        const canQ = color === 'w' ? state.castling.wQ : state.castling.bQ;
        if (canK) {
          const rook = board[homeRow][7];
          if (
            rook && rook.type === 'r' && rook.color === color && !rook.hasMoved &&
            !rook.frozenTurns && !mud[homeRow][7] &&
            !board[homeRow][5] && !board[homeRow][6] &&
            !isSquareAttacked(state, homeRow, 5, opp, p.hp, mud) &&
            !isSquareAttacked(state, homeRow, 6, opp, p.hp, mud)
          ) {
            moves.push({ kind: 'castle_k', from: { r, c }, to: { r: homeRow, c: 6 } });
          }
        }
        if (canQ) {
          const rook = board[homeRow][0];
          if (
            rook && rook.type === 'r' && rook.color === color && !rook.hasMoved &&
            !rook.frozenTurns && !mud[homeRow][0] &&
            !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
            !isSquareAttacked(state, homeRow, 3, opp, p.hp, mud) &&
            !isSquareAttacked(state, homeRow, 2, opp, p.hp, mud)
          ) {
            moves.push({ kind: 'castle_q', from: { r, c }, to: { r: homeRow, c: 2 } });
          }
        }
      }
    }
  } else if (p.type === 'jigglypuff') {
    const maxSteps = inMud ? 1 : 7;
    for (const [dr, dc] of DIRS_8) {
      for (let step = 1; step <= maxSteps; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!inBounds(nr, nc) || board[nr][nc]) break;
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
  } else if (p.type === 'grimer') {
    for (const [dr, dc] of DIRS_8) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && !board[nr][nc]) {
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
  } else if (p.type === 'graveler') {
    // Move self 1 adjacent cell to empty cell
    for (const [dr, dc] of DIRS_8) {
      const nr = r + dr;
      const nc = c + dc;
      if (inBounds(nr, nc) && !board[nr][nc]) {
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
    // Ability: move any adjacent piece (friendly or opponent) by 1 cell to an empty cell
    for (const [dr, dc] of DIRS_8) {
      const tr = r + dr;
      const tc = c + dc;
      if (!inBounds(tr, tc)) continue;
      const adj = board[tr][tc];
      if (!adj) continue;
      for (const [pr, pc] of DIRS_8) {
        const destR = tr + pr;
        const destC = tc + pc;
        if (inBounds(destR, destC) && !board[destR][destC]) {
          moves.push({
            kind: 'graveler_push',
            from: { r, c },
            target: { r: tr, c: tc },
            to: { r: destR, c: destC },
          });
        }
      }
    }
  } else if (p.type === 'pikachu') {
    // Walk 1-2 cells in any of 8 directions (1 if in mud)
    const maxSteps = inMud ? 1 : 2;
    for (const [dr, dc] of DIRS_8) {
      for (let step = 1; step <= maxSteps; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!inBounds(nr, nc) || board[nr][nc]) break;
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
    // Electric attack: target any adjacent conductive (non-Pikachu) opponent piece
    for (const [dr, dc] of DIRS_8) {
      const tr = r + dr;
      const tc = c + dc;
      if (!inBounds(tr, tc)) continue;
      const target = board[tr][tc];
      if (target && target.color === opp && target.type !== 'pikachu') {
        moves.push({
          kind: 'pikachu_attack',
          from: { r, c },
          target: { r: tr, c: tc },
          to: { r: tr, c: tc },
        });
      }
    }
  } else if (p.type === 'charmander') {
    // Walk 1-2 cells orthogonally matching the exact diagram (1 if in mud)
    const maxSteps = inMud ? 1 : 2;
    for (const [dr, dc] of DIRS_ORTHO) {
      for (let step = 1; step <= maxSteps; step++) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        if (!inBounds(nr, nc) || board[nr][nc]) break;
        moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
      }
    }
    // Fire attack: L-shape knight jump hitting any opponent piece in place
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const tr = r + dr;
      const tc = c + dc;
      if (!inBounds(tr, tc)) continue;
      const target = board[tr][tc];
      if (target && target.color === opp) {
        moves.push({
          kind: 'charmander_attack',
          from: { r, c },
          target: { r: tr, c: tc },
          to: { r: tr, c: tc },
        });
      }
    }
  }

  return moves;
}

/**
 * Generates deployment moves for a player's unplayed Pokémon cards on their first row.
 */
export function generateDeployMoves(state, color = state.turn) {
  const row = color === 'w' ? 7 : 0;
  const hand = state.hands[color];
  if (!hand || hand.length === 0) return [];
  const uniqueCards = [...new Set(hand)];
  const moves = [];
  for (let c = 0; c < 8; c++) {
    if (!state.board[row][c]) {
      for (const pokemonType of uniqueCards) {
        moves.push({
          kind: 'deploy',
          pokemonType,
          to: { r: row, c },
        });
      }
    }
  }
  return moves;
}

/**
 * Returns all squares damaged by Pikachu's recursive unlimited-length chain lightning
 * starting at `(targetR, targetC)`. Every piece conducts electricity to all 8-way
 * adjacent pieces (friendly or enemy), EXCEPT Pikachu, which does not conduct electricity.
 * Entries are ordered by BFS hop distance and include `parent` for drawing the chain tree.
 */
export function getPikachuAffectedSquares(board, targetR, targetC) {
  if (!inBounds(targetR, targetC)) return [];
  const start = board[targetR][targetC];
  if (!start || start.type === 'pikachu') return [];

  const visited = Array.from({ length: 8 }, () => Array(8).fill(false));
  const queue = [{ r: targetR, c: targetC, direct: true, hop: 0, parent: null }];
  visited[targetR][targetC] = true;
  const affected = [];

  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    affected.push(cur);
    for (const [dr, dc] of DIRS_8) {
      const nr = cur.r + dr;
      const nc = cur.c + dc;
      if (!inBounds(nr, nc) || visited[nr][nc]) continue;
      const nextPiece = board[nr][nc];
      if (nextPiece && nextPiece.type !== 'pikachu') {
        visited[nr][nc] = true;
        queue.push({
          r: nr,
          c: nc,
          direct: false,
          hop: cur.hop + 1,
          parent: { r: cur.r, c: cur.c },
        });
      }
    }
  }
  return affected;
}

function updateCastlingForSquare(castling, r, c) {
  if (r === 7 && c === 4) { castling.wK = false; castling.wQ = false; }
  if (r === 7 && c === 7) castling.wK = false;
  if (r === 7 && c === 0) castling.wQ = false;
  if (r === 0 && c === 4) { castling.bK = false; castling.bQ = false; }
  if (r === 0 && c === 7) castling.bK = false;
  if (r === 0 && c === 0) castling.bQ = false;
}

/**
 * Applies a move onto a cloned state WITHOUT legality checking.
 * Returns { nextState, events } where events captures VFX/damage details.
 */
export function applyMoveRaw(state, move, { fast = false } = {}) {
  const next = cloneState(state, false);
  const board = next.board;
  const color = state.turn;
  const opp = oppositeColor(color);
  const events = {
    kind: move.kind,
    captured: [],
    damaged: [],
    deployed: null,
    promoted: null,
    pushed: null,
  };

  next.enPassant = null;
  let resetsHalfMove = false;

  if (move.kind === 'deploy') {
    const idx = next.hands[color].indexOf(move.pokemonType);
    if (idx !== -1) next.hands[color].splice(idx, 1);
    const piece = createPiece(move.pokemonType, color, `${color}_${move.pokemonType}_${next.nextPieceSeq++}`, true);
    board[move.to.r][move.to.c] = piece;
    events.deployed = { piece: { ...piece }, to: { ...move.to } };
    resetsHalfMove = true;
  } else if (move.kind === 'graveler_push') {
    const targetPiece = board[move.target.r][move.target.c];
    if (targetPiece) {
      board[move.target.r][move.target.c] = null;
      targetPiece.hasMoved = true;
      // Auto-promote pushed pawn reaching last rank
      if (targetPiece.type === 'p') {
        const promoRow = targetPiece.color === 'w' ? 0 : 7;
        if (move.to.r === promoRow) {
          targetPiece.type = 'q';
          targetPiece.hp = 2;
          targetPiece.maxHp = 2;
          events.promoted = { to: { ...move.to }, type: 'q' };
        }
        resetsHalfMove = true;
      }
      board[move.to.r][move.to.c] = targetPiece;
      updateCastlingForSquare(next.castling, move.target.r, move.target.c);
      updateCastlingForSquare(next.castling, move.to.r, move.to.c);
      events.pushed = {
        from: { ...move.from },
        target: { ...move.target },
        to: { ...move.to },
        pieceType: targetPiece.type,
      };
    }
  } else if (move.kind === 'pikachu_attack') {
    const affected = getPikachuAffectedSquares(board, move.target.r, move.target.c);
    for (const sq of affected) {
      const victim = board[sq.r][sq.c];
      if (!victim) continue;
      victim.hp -= 1;
      events.damaged.push({
        r: sq.r, c: sq.c,
        amount: 1,
        hpLeft: Math.max(0, victim.hp),
        killed: victim.hp <= 0,
        pieceType: victim.type,
        color: victim.color,
        direct: sq.direct,
        hop: sq.hop,
        parent: sq.parent,
      });
      if (victim.hp <= 0) {
        events.captured.push({ ...victim, r: sq.r, c: sq.c });
        updateCastlingForSquare(next.castling, sq.r, sq.c);
        board[sq.r][sq.c] = null;
      }
    }
    resetsHalfMove = true;
  } else if (move.kind === 'charmander_attack') {
    const victim = board[move.target.r][move.target.c];
    if (victim) {
      victim.hp -= 1;
      events.damaged.push({
        r: move.target.r, c: move.target.c,
        amount: 1,
        hpLeft: Math.max(0, victim.hp),
        killed: victim.hp <= 0,
        pieceType: victim.type,
        color: victim.color,
        direct: true,
      });
      if (victim.hp <= 0) {
        events.captured.push({ ...victim, r: move.target.r, c: move.target.c });
        updateCastlingForSquare(next.castling, move.target.r, move.target.c);
        board[move.target.r][move.target.c] = null;
      }
    }
    resetsHalfMove = true;
  } else {
    // Standard move / capture / en passant / castle
    const piece = board[move.from.r][move.from.c];
    board[move.from.r][move.from.c] = null;

    if (move.kind === 'en_passant') {
      const capR = move.from.r;
      const capC = move.to.c;
      const victim = board[capR][capC];
      if (victim) {
        events.captured.push({ ...victim, r: capR, c: capC });
        board[capR][capC] = null;
      }
      resetsHalfMove = true;
    } else if (board[move.to.r][move.to.c]) {
      const victim = board[move.to.r][move.to.c];
      events.captured.push({ ...victim, r: move.to.r, c: move.to.c });
      resetsHalfMove = true;
    }

    if (piece) {
      piece.hasMoved = true;
      if (piece.type === 'p') {
        resetsHalfMove = true;
        if (move.doublePush || Math.abs(move.to.r - move.from.r) === 2) {
          next.enPassant = { r: (move.from.r + move.to.r) / 2, c: move.from.c };
        }
        if (move.promotion) {
          piece.type = move.promotion;
          piece.hp = 2;
          piece.maxHp = 2;
          events.promoted = { to: { ...move.to }, type: move.promotion };
        }
      }

      if (move.kind === 'castle_k') {
        const homeRow = color === 'w' ? 7 : 0;
        const rook = board[homeRow][7];
        if (rook) {
          board[homeRow][7] = null;
          rook.hasMoved = true;
          board[homeRow][5] = rook;
        }
      } else if (move.kind === 'castle_q') {
        const homeRow = color === 'w' ? 7 : 0;
        const rook = board[homeRow][0];
        if (rook) {
          board[homeRow][0] = null;
          rook.hasMoved = true;
          board[homeRow][3] = rook;
        }
      }

      board[move.to.r][move.to.c] = piece;
    }

    updateCastlingForSquare(next.castling, move.from.r, move.from.c);
    updateCastlingForSquare(next.castling, move.to.r, move.to.c);
  }

  // Unfreeze the mover's pieces now that their turn is completed
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.frozenTurns > 0) {
        p.frozenTurns = Math.max(0, p.frozenTurns - 1);
      }
    }
  }

  next.halfMoveClock = resetsHalfMove ? 0 : next.halfMoveClock + 1;
  if (color === 'b') next.fullMoveNumber += 1;
  next.turn = opp;
  next.bannedMoveKey = null;
  next.fiftyFiftyUsedThisTurn = false;
  next.callFriendUsedThisTurn = false;
  if (next.frozenThisTurnBy === opp) {
    next.frozenThisTurnBy = null;
  }

  if (!fast) {
    next.lastMove = JSON.parse(JSON.stringify(move));
    next.pendingContestOffer = true;
  }

  return { nextState: next, events };
}

/**
 * Generates all strictly legal moves for `state.turn`.
 */
export function generateLegalMoves(state, { ignoreBannedKey = false, precomputedMud = null } = {}) {
  const color = state.turn;
  const mud = precomputedMud || computeMudGrid(state.board);
  const pseudo = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (p && p.color === color) {
        pseudo.push(...generatePiecePseudoMoves(state, r, c, mud));
      }
    }
  }

  pseudo.push(...generateDeployMoves(state, color));

  const legal = [];
  for (const move of pseudo) {
    const { nextState } = applyMoveRaw(state, move, { fast: true });
    if (!isKingInCheck(nextState, color)) {
      legal.push(move);
    }
  }

  if (!ignoreBannedKey && state.bannedMoveKey && legal.length > 1) {
    return legal.filter((m) => getMoveKey(m) !== state.bannedMoveKey);
  }

  return legal;
}

export function generateLegalTacticalMoves(state, filterFn, precomputedMud = null) {
  if (state.bannedMoveKey) {
    return generateLegalMoves(state, { precomputedMud }).filter((m) => filterFn(m, state));
  }
  const color = state.turn;
  const mud = precomputedMud || computeMudGrid(state.board);
  const legal = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p || p.color !== color) continue;
      const pieceMoves = generatePiecePseudoMoves(state, r, c, mud);
      for (const move of pieceMoves) {
        if (!filterFn(move, state)) continue;
        const { nextState } = applyMoveRaw(state, move, { fast: true });
        if (!isKingInCheck(nextState, color)) {
          legal.push(move);
        }
      }
    }
  }

  return legal;
}

export function getLegalMovesForSquare(state, r, c) {
  const all = generateLegalMoves(state);
  return all.filter((m) => m.from && m.from.r === r && m.from.c === c);
}

export function getLegalDeployMovesForCard(state, pokemonType) {
  const all = generateLegalMoves(state);
  return all.filter((m) => m.kind === 'deploy' && m.pokemonType === pokemonType);
}

/**
 * Commits a validated move with snapshot saving (for Contest Move) and status evaluation.
 */
export function commitMove(state, move) {
  if (state.status !== 'active' && state.status !== 'check') {
    return { ok: false, error: 'GAME_OVER' };
  }
  const legal = generateLegalMoves(state);
  const key = getMoveKey(move);
  const matched = legal.find((m) => getMoveKey(m) === key);
  if (!matched) {
    return { ok: false, error: 'ILLEGAL_MOVE' };
  }

  const preSnapshot = cloneState(state, false);
  preSnapshot.preLastMoveSnapshot = null;

  const { nextState, events } = applyMoveRaw(state, matched, { fast: false });
  nextState.preLastMoveSnapshot = preSnapshot;
  nextState.history = [
    ...state.history.slice(-60),
    {
      turn: state.turn,
      move: matched,
      notation: formatMoveShort(state, matched),
      events: {
        capturedCount: events.captured.length,
        damagedCount: events.damaged.length,
      },
    },
  ];

  // Check game state for next player
  const opp = nextState.turn;
  if (!findKing(nextState.board, opp)) {
    nextState.status = 'checkmate';
    nextState.winner = state.turn;
    nextState.winReason = 'checkmate';
    return { ok: true, state: nextState, events, move: matched };
  }
  const oppInCheck = isKingInCheck(nextState, opp);
  const oppLegal = generateLegalMoves(nextState);

  if (oppLegal.length === 0) {
    if (oppInCheck) {
      nextState.status = 'checkmate';
      nextState.winner = state.turn;
      nextState.winReason = 'checkmate';
    } else {
      nextState.status = 'stalemate';
      nextState.winner = 'draw';
      nextState.winReason = 'stalemate';
    }
  } else if (oppInCheck) {
    nextState.status = 'check';
    nextState.winner = null;
  } else {
    nextState.status = 'active';
    nextState.winner = null;
  }

  return { ok: true, state: nextState, events, move: matched };
}

/**
 * 50:50 lifeline: freezes exactly half of opponent pieces for the opponent's next turn only.
 */
export function applyFiftyFifty(state, color, rng = Math.random) {
  if (state.status !== 'active' && state.status !== 'check') {
    return { ok: false, error: 'GAME_OVER' };
  }
  if (state.turn !== color || state.lifelines[color].fiftyFifty) {
    return { ok: false, error: 'LIFELINE_UNAVAILABLE' };
  }
  const next = cloneState(state, true);
  const opp = oppositeColor(color);
  const oppCoords = [];

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = next.board[r][c];
      if (p && p.color === opp) {
        oppCoords.push({ r, c, type: p.type });
      }
    }
  }

  if (oppCoords.length === 0) {
    return { ok: false, error: 'NO_TARGETS' };
  }

  const freezeCount = oppCoords.length === 1 ? 0 : Math.floor(oppCoords.length / 2);
  // Fisher-Yates shuffle
  for (let i = oppCoords.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [oppCoords[i], oppCoords[j]] = [oppCoords[j], oppCoords[i]];
  }
  const frozenSquares = [];
  for (let i = 0; i < freezeCount; i++) {
    const { r, c } = oppCoords[i];
    next.board[r][c].frozenTurns = 1;
    frozenSquares.push({ r, c, pieceType: next.board[r][c].type });
  }

  next.lifelines[color].fiftyFifty = true;
  next.fiftyFiftyUsedThisTurn = true;
  next.frozenThisTurnBy = color;
  next.status = isKingInCheck(next, color) ? 'check' : 'active';

  return { ok: true, state: next, frozenSquares };
}

export function canContestLastMove(state, challengerColor) {
  const hasPreSnapshot = Boolean(state.preLastMoveSnapshot || state.canContest);
  if (!hasPreSnapshot || !state.lastMove || !state.pendingContestOffer) return false;
  if (state.lifelines[challengerColor].contest) return false;
  // Challenger must be the side whose turn it just became (or who was just checkmated/stalemated)
  if (state.turn !== challengerColor) return false;
  return true;
}

/**
 * Resolves a Contest Move penalty result.
 * If challenger wins: reverts the previous move and bans it for the opponent's retry.
 * Preserves spent lifelines across both colors so winning a contest never refunds a spent lifeline.
 * If challenger loses: keeps the move (game ends if checkmate).
 */
export function resolveContestResult(state, challengerColor, challengerWon) {
  if (challengerWon && state.preLastMoveSnapshot) {
    const reverted = cloneState(state.preLastMoveSnapshot, false);
    const bannedKey = getMoveKey(state.lastMove);
    for (const c of ['w', 'b']) {
      for (const k of ['callFriend', 'fiftyFifty', 'contest']) {
        reverted.lifelines[c][k] = Boolean(reverted.lifelines[c][k] || state.lifelines[c][k]);
      }
    }
    reverted.lifelines[challengerColor].contest = true;
    reverted.bannedMoveKey = bannedKey;
    reverted.pendingContestOffer = false;
    reverted.preLastMoveSnapshot = null;
    // Re-evaluate check status
    const inCheck = isKingInCheck(reverted, reverted.turn);
    reverted.status = inCheck ? 'check' : 'active';
    reverted.winner = null;
    reverted.winReason = null;
    return reverted;
  }

  const kept = cloneState(state, true);
  kept.lifelines[challengerColor].contest = true;
  kept.pendingContestOffer = false;
  return kept;
}

/**
 * Detects whether the board has reached low-material / stagnation so players can
 * agree to settle the match with a 3D Chapayev Penalty Series.
 */
export function canOfferPenaltySettlement(state) {
  if (state.status === 'stalemate') return true;
  if (state.status !== 'active' && state.status !== 'check') return false;
  if (state.halfMoveClock >= 24) return true;

  let total = 0;
  let strongAttackers = 0;
  let pawns = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = state.board[r][c];
      if (!p) continue;
      total++;
      if (p.type === 'p') pawns++;
      if (['q', 'r', 'b', 'pikachu', 'charmander'].includes(p.type)) strongAttackers++;
    }
  }
  const hasCards = state.hands.w.length + state.hands.b.length > 0;
  if (total <= 4) return true;
  if (total <= 6 && strongAttackers === 0 && !hasCards) return true;
  if (!hasCards && strongAttackers <= 1 && pawns <= 2 && total <= 5) return true;
  return false;
}

export function squareName(r, c) {
  return `${'abcdefgh'[c]}${8 - r}`;
}

export function formatMoveShort(state, move) {
  if (!move) return '';
  if (move.kind === 'deploy') {
    const capName = move.pokemonType[0].toUpperCase() + move.pokemonType.slice(1);
    return `+${capName} → ${squareName(move.to.r, move.to.c)}`;
  }
  if (move.kind === 'castle_k') return 'O-O';
  if (move.kind === 'castle_q') return 'O-O-O';
  if (move.kind === 'graveler_push') {
    return `🪨 ${squareName(move.target.r, move.target.c)}→${squareName(move.to.r, move.to.c)}`;
  }
  if (move.kind === 'pikachu_attack') {
    return `⚡ ${squareName(move.from.r, move.from.c)}⇒${squareName(move.target.r, move.target.c)}`;
  }
  if (move.kind === 'charmander_attack') {
    return `🔥 ${squareName(move.from.r, move.from.c)}⇒${squareName(move.target.r, move.target.c)}`;
  }
  const piece = state.board[move.from.r]?.[move.from.c];
  const label = piece ? (isPokemon(piece.type) ? piece.type[0].toUpperCase() + piece.type.slice(1, 3) : piece.type.toUpperCase()) : '';
  const sep = move.kind === 'capture' || move.kind === 'en_passant' ? '×' : '→';
  const promo = move.promotion ? `=${move.promotion.toUpperCase()}` : '';
  return `${piece && piece.type === 'p' ? '' : label}${squareName(move.from.r, move.from.c)}${sep}${squareName(move.to.r, move.to.c)}${promo}`;
}

/**
 * Strips heavy internal fields before sending state over WebSocket to clients.
 * Re-attaches minimal snapshot only when server manages rehydration.
 */
export function serializeStatePublic(state) {
  const pub = cloneState(state, false);
  pub.preLastMoveSnapshot = null; // keep payload light
  pub.history = Array.isArray(state.history) ? state.history.map((h) => ({ ...h })) : [];
  pub.canContest = Boolean(state.preLastMoveSnapshot && state.pendingContestOffer);
  return pub;
}
