import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  commitMove,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getLegalMovesForSquare,
  isKingInCheck,
} from '../src/engine/gameEngine.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  return s;
}

describe('Standard Chess Rules & HP Mechanics', () => {
  it('initializes 32 pieces, Pawns with 4 HP, others with 2 HP, and 5 cards each', () => {
    const s = createInitialState();
    assert.equal(s.hands.w.length, 5);
    assert.equal(s.hands.b.length, 5);
    let count = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = s.board[r][c];
        if (!p) continue;
        count++;
        assert.equal(p.hp, p.type === 'p' ? 4 : 2);
        assert.equal(p.maxHp, p.type === 'p' ? 4 : 2);
      }
    }
    assert.equal(count, 32);
  });

  it('eliminates a full 4-HP pawn instantly on standard chess capture', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('q', 'w', 'wq');
    s.board[4][7] = createPiece('p', 'b', 'bp');
    assert.equal(s.board[4][7].hp, 4);
    const res = commitMove(s, { kind: 'capture', from: { r: 4, c: 4 }, to: { r: 4, c: 7 } });
    assert.ok(res.ok);
    assert.equal(res.state.board[4][7].type, 'q');
    assert.equal(res.events.captured.length, 1);
  });

  it('handles en passant capture and expires en passant after 1 ply', () => {
    const s = blankState('b');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[3][4] = createPiece('p', 'w', 'wp'); // e5
    s.board[1][3] = createPiece('p', 'b', 'bp'); // d7

    const r1 = commitMove(s, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.ok(r1.ok);
    assert.deepEqual(r1.state.enPassant, { r: 2, c: 3 });

    const epMoves = getLegalMovesForSquare(r1.state, 3, 4);
    const ep = epMoves.find((m) => m.kind === 'en_passant' && m.to.r === 2 && m.to.c === 3);
    assert.ok(ep, 'En passant move should be available');

    const rEp = commitMove(r1.state, ep);
    assert.ok(rEp.ok);
    assert.equal(rEp.state.board[3][3], null, 'Captured pawn removed');
    assert.equal(rEp.state.board[2][3].type, 'p');

    // Expiration after a different move
    const rSkip = commitMove(r1.state, { kind: 'move', from: { r: 7, c: 4 }, to: { r: 7, c: 5 } });
    assert.equal(rSkip.state.enPassant, null, 'En passant expires after 1 ply');
  });

  it('rejects horizontal-pin en passant that exposes the King', () => {
    const s = blankState('b');
    s.board[3][0] = createPiece('k', 'w', 'wk'); // a5
    s.board[3][7] = createPiece('r', 'b', 'br'); // h5
    s.board[3][4] = createPiece('p', 'w', 'wp'); // e5
    s.board[1][3] = createPiece('p', 'b', 'bp'); // d7
    s.board[0][4] = createPiece('k', 'b', 'bk');

    const r1 = commitMove(s, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.ok(r1.ok);
    const epMoves = getLegalMovesForSquare(r1.state, 3, 4).filter((m) => m.kind === 'en_passant');
    assert.equal(epMoves.length, 0, 'En passant leaving King exposed to Rook along rank 5 is illegal');
  });

  it('supports White & Black castling (O-O and O-O-O), including when b1/b8 is attacked', () => {
    const s = blankState('w');
    s.castling = { wK: true, wQ: true, bK: true, bQ: true };
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[7][0] = createPiece('r', 'w', 'wra');
    s.board[7][7] = createPiece('r', 'w', 'wrh');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[0][0] = createPiece('r', 'b', 'bra');
    s.board[0][7] = createPiece('r', 'b', 'brh');
    // Attack b1 (c=1, r=7) with enemy bishop at a2 — queenside castling MUST still be allowed!
    s.board[6][0] = createPiece('b', 'b', 'bb_b1');

    const wm = getLegalMovesForSquare(s, 7, 4);
    assert.ok(wm.some((m) => m.kind === 'castle_k'), 'White O-O allowed');
    assert.ok(wm.some((m) => m.kind === 'castle_q'), 'White O-O-O allowed even when b1 is attacked');

    const rCast = commitMove(s, wm.find((m) => m.kind === 'castle_q'));
    assert.ok(rCast.ok);
    assert.equal(rCast.state.board[7][2].type, 'k');
    assert.equal(rCast.state.board[7][3].type, 'r');
    assert.equal(rCast.state.castling.wK, false);
    assert.equal(rCast.state.castling.wQ, false);

    // Black can castle kingside too
    const bm = getLegalMovesForSquare(rCast.state, 0, 4);
    assert.ok(bm.some((m) => m.kind === 'castle_k'));
  });

  it('blocks castling when moved, blocked, in check, passing through check, or Rook moved/muddy/frozen', () => {
    const base = () => {
      const s = blankState('w');
      s.castling = { wK: true, wQ: true, bK: false, bQ: false };
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[7][7] = createPiece('r', 'w', 'wrh');
      s.board[0][4] = createPiece('k', 'b', 'bk');
      return s;
    };

    // Blocked by piece
    const sBlock = base();
    sBlock.board[7][5] = createPiece('b', 'w', 'wb');
    assert.ok(!getLegalMovesForSquare(sBlock, 7, 4).some((m) => m.kind === 'castle_k'));

    // Passing through check on f1
    const sPass = base();
    sPass.board[2][5] = createPiece('r', 'b', 'br');
    assert.ok(!getLegalMovesForSquare(sPass, 7, 4).some((m) => m.kind === 'castle_k'));

    // Landing on check on g1
    const sLand = base();
    sLand.board[2][6] = createPiece('r', 'b', 'br');
    assert.ok(!getLegalMovesForSquare(sLand, 7, 4).some((m) => m.kind === 'castle_k'));

    // Currently in check
    const sCheck = base();
    sCheck.board[2][4] = createPiece('r', 'b', 'br');
    assert.ok(!getLegalMovesForSquare(sCheck, 7, 4).some((m) => m.kind === 'castle_k'));

    // King in mud
    const sKMud = base();
    sKMud.board[6][4] = createPiece('grimer', 'b', 'bg');
    assert.ok(!getLegalMovesForSquare(sKMud, 7, 4).some((m) => m.kind === 'castle_k'));

    // Rook in mud
    const sRMud = base();
    sRMud.board[6][7] = createPiece('grimer', 'b', 'bg');
    assert.ok(!getLegalMovesForSquare(sRMud, 7, 4).some((m) => m.kind === 'castle_k'));

    // Rook frozen
    const sRFrozen = base();
    sRFrozen.board[7][7].frozenTurns = 1;
    assert.ok(!getLegalMovesForSquare(sRFrozen, 7, 4).some((m) => m.kind === 'castle_k'));

    // Rook already moved
    const sRMoved = base();
    sRMoved.board[7][7].hasMoved = true;
    assert.ok(!getLegalMovesForSquare(sRMoved, 7, 4).some((m) => m.kind === 'castle_k'));
  });

  it('promotes a Pawn on the final rank with 2 HP', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[1][0] = createPiece('p', 'w', 'wp'); // a7
    const res = commitMove(s, { kind: 'move', from: { r: 1, c: 0 }, to: { r: 0, c: 0 }, promotion: 'q' });
    assert.ok(res.ok);
    assert.equal(res.state.board[0][0].type, 'q');
    assert.equal(res.state.board[0][0].hp, 2);
    assert.equal(res.state.board[0][0].maxHp, 2);
  });

  it('enforces pins, double check, checkmate, and stalemate', () => {
    // Pin: white rook on e2 cannot leave e-file while black rook pins it to e1 King
    const sPin = blankState('w');
    sPin.board[7][4] = createPiece('k', 'w', 'wk');
    sPin.board[6][4] = createPiece('r', 'w', 'wr');
    sPin.board[0][4] = createPiece('k', 'b', 'bk');
    sPin.board[1][4] = createPiece('r', 'b', 'br');
    const pinMoves = getLegalMovesForSquare(sPin, 6, 4);
    assert.ok(pinMoves.every((m) => m.to.c === 4), 'Pinned Rook must stay on e-file');

    // Double check: blocking one attacker is illegal — only King moves allowed
    const sDbl = blankState('w');
    sDbl.board[7][4] = createPiece('k', 'w', 'wk');
    sDbl.board[5][4] = createPiece('r', 'b', 'br'); // e3
    sDbl.board[5][6] = createPiece('b', 'b', 'bb'); // g3 (actually diagonal to e1? e1=(7,4), g3=(5,6) yes!)
    sDbl.board[6][3] = createPiece('r', 'w', 'wr_blocker');
    sDbl.board[0][0] = createPiece('k', 'b', 'bk');
    assert.equal(isKingInCheck(sDbl, 'w'), true);
    const dblLegal = generateLegalMoves(sDbl);
    assert.ok(dblLegal.length > 0);
    assert.ok(dblLegal.every((m) => m.from.r === 7 && m.from.c === 4), 'Only King can move in double check');

    // Stalemate: White K f6, Q g6 -> f7 leaves Black K h8 with 0 legal moves and not in check
    const sSm = blankState('w');
    sSm.board[0][7] = createPiece('k', 'b', 'bk'); // h8
    sSm.board[2][5] = createPiece('k', 'w', 'wk'); // f6
    sSm.board[2][6] = createPiece('q', 'w', 'wq'); // g6
    const rSm = commitMove(sSm, { kind: 'move', from: { r: 2, c: 6 }, to: { r: 1, c: 5 } });
    assert.ok(rSm.ok);
    assert.equal(rSm.state.status, 'stalemate');
    assert.equal(rSm.state.winner, 'draw');

    // Direct King KO by Charmander fire ends match cleanly
    const sKo = blankState('w');
    sKo.board[7][4] = createPiece('k', 'w', 'wk');
    sKo.board[0][4] = createPiece('k', 'b', 'bk', true, { hp: 1 }); // e8 (1 HP)
    sKo.board[2][3] = createPiece('charmander', 'w', 'wc'); // d6 -> L-shape fire to e8!
    const rKo = commitMove(sKo, { kind: 'charmander_attack', from: { r: 2, c: 3 }, target: { r: 0, c: 4 } });
    assert.ok(rKo.ok);
    assert.equal(rKo.state.status, 'checkmate');
    assert.equal(rKo.state.winner, 'w');
  });
});
