import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_TYPES,
  POKEMON_TYPES,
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

describe('Standard Chess Rules, HP & Termination Edge Cases', () => {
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

  it('standard chess captures instantly eliminate 4-HP Pawns and all 5 Pokémon', () => {
    const targets = ['p', ...POKEMON_TYPES];
    for (const targetType of targets) {
      const s = blankState('w');
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[0][4] = createPiece('k', 'b', 'bk');
      s.board[4][4] = createPiece('q', 'w', 'wq');
      s.board[4][7] = createPiece(targetType, 'b', `bt_${targetType}`);
      const res = commitMove(s, { kind: 'capture', from: { r: 4, c: 4 }, to: { r: 4, c: 7 } });
      assert.ok(res.ok, `Queen captures ${targetType}`);
      assert.equal(res.state.board[4][7].type, 'q');
      assert.equal(res.events.captured.length, 1);
      assert.equal(res.events.captured[0].type, targetType);
    }
  });

  it('handles all 6 standard piece types capturing instantly regardless of target HP', () => {
    const attackers = [
      { type: 'k', from: [4, 4], to: [4, 5] },
      { type: 'q', from: [4, 4], to: [4, 7] },
      { type: 'r', from: [4, 4], to: [1, 4] },
      { type: 'b', from: [4, 4], to: [2, 6] },
      { type: 'n', from: [4, 4], to: [2, 5] },
      { type: 'p', from: [4, 4], to: [3, 5] },
    ];
    for (const a of attackers) {
      const s = blankState('w');
      s.board[7][0] = createPiece('k', 'w', 'wk');
      s.board[0][7] = createPiece('k', 'b', 'bk');
      s.board[a.from[0]][a.from[1]] = createPiece(a.type, 'w', `wa_${a.type}`);
      if (a.type === 'k') s.board[7][0] = null;
      s.board[a.to[0]][a.to[1]] = createPiece('p', 'b', 'bp');
      const move = getLegalMovesForSquare(s, a.from[0], a.from[1]).find(
        (m) => m.to.r === a.to[0] && m.to.c === a.to[1]
      );
      assert.ok(move, `${a.type} can capture 4-HP pawn`);
      const res = commitMove(s, move);
      assert.ok(res.ok);
      assert.equal(res.state.board[a.to[0]][a.to[1]].type, a.type);
    }
  });

  it('handles en passant for both White & Black and expires after 1 ply', () => {
    // White en passant
    const sw = blankState('b');
    sw.board[7][4] = createPiece('k', 'w', 'wk');
    sw.board[0][4] = createPiece('k', 'b', 'bk');
    sw.board[3][4] = createPiece('p', 'w', 'wp'); // e5
    sw.board[1][3] = createPiece('p', 'b', 'bp'); // d7
    const r1 = commitMove(sw, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.deepEqual(r1.state.enPassant, { r: 2, c: 3 });
    const epW = getLegalMovesForSquare(r1.state, 3, 4).find((m) => m.kind === 'en_passant');
    assert.ok(epW);
    const rEpW = commitMove(r1.state, epW);
    assert.equal(rEpW.state.board[3][3], null);
    assert.equal(rEpW.state.board[2][3].color, 'w');
    const rSkip = commitMove(r1.state, { kind: 'move', from: { r: 7, c: 4 }, to: { r: 7, c: 5 } });
    assert.equal(rSkip.state.enPassant, null);

    // Black en passant
    const sb = blankState('w');
    sb.board[7][4] = createPiece('k', 'w', 'wk');
    sb.board[0][4] = createPiece('k', 'b', 'bk');
    sb.board[4][3] = createPiece('p', 'b', 'bp'); // d4
    sb.board[6][4] = createPiece('p', 'w', 'wp'); // e2
    const rb1 = commitMove(sb, { kind: 'move', from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, doublePush: true });
    assert.deepEqual(rb1.state.enPassant, { r: 5, c: 4 });
    const epB = getLegalMovesForSquare(rb1.state, 4, 3).find((m) => m.kind === 'en_passant');
    assert.ok(epB);
    const rEpB = commitMove(rb1.state, epB);
    assert.equal(rEpB.state.board[4][4], null);
    assert.equal(rEpB.state.board[5][4].color, 'b');
  });

  it('rejects horizontal-pin and diagonal-pin en passant, allows en passant escaping check', () => {
    // Horizontal pin
    const sh = blankState('b');
    sh.board[3][0] = createPiece('k', 'w', 'wk');
    sh.board[3][7] = createPiece('r', 'b', 'br');
    sh.board[3][4] = createPiece('p', 'w', 'wp');
    sh.board[1][3] = createPiece('p', 'b', 'bp');
    sh.board[0][4] = createPiece('k', 'b', 'bk');
    const rh = commitMove(sh, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.equal(getLegalMovesForSquare(rh.state, 3, 4).filter((m) => m.kind === 'en_passant').length, 0);

    // Diagonal pin
    const sd = blankState('b');
    sd.board[6][1] = createPiece('k', 'w', 'wk'); // b2
    sd.board[3][4] = createPiece('p', 'w', 'wp'); // e5
    sd.board[2][5] = createPiece('b', 'b', 'bb'); // f6 pins wp to b2
    sd.board[1][3] = createPiece('p', 'b', 'bp'); // d7
    sd.board[0][7] = createPiece('k', 'b', 'bk');
    const rd = commitMove(sd, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.equal(getLegalMovesForSquare(rd.state, 3, 4).filter((m) => m.kind === 'en_passant').length, 0);

    // En passant resolving check (double-pushed pawn gives check to White King)
    const se = blankState('b');
    se.board[2][2] = createPiece('k', 'w', 'wk'); // c6? No c4=(4,2) checked by d5? Put wk on c4(4,2), bp moves d7->d5(3,3) checks c4? Yes! (3,3) attacks (4,2)
    se.board[3][4] = createPiece('p', 'w', 'wp'); // e5
    se.board[1][3] = createPiece('p', 'b', 'bp'); // d7
    se.board[0][7] = createPiece('k', 'b', 'bk');
    se.board[2][2] = null;
    se.board[4][2] = createPiece('k', 'w', 'wk');
    const re = commitMove(se, { kind: 'move', from: { r: 1, c: 3 }, to: { r: 3, c: 3 }, doublePush: true });
    assert.equal(re.state.status, 'check');
    const epEscape = getLegalMovesForSquare(re.state, 3, 4).find((m) => m.kind === 'en_passant');
    assert.ok(epEscape, 'En passant captures the checking pawn');
    assert.equal(commitMove(re.state, epEscape).state.status, 'active');
  });

  it('defensively ignores stale en passant square when adjacent square does not hold an enemy pawn', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[3][4] = createPiece('p', 'w', 'wp');
    s.board[3][3] = createPiece('jigglypuff', 'b', 'bj'); // NOT a pawn!
    s.enPassant = { r: 2, c: 3 };
    assert.equal(getLegalMovesForSquare(s, 3, 4).filter((m) => m.kind === 'en_passant').length, 0);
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
    s.board[6][0] = createPiece('b', 'b', 'bb_b1'); // attacks b1

    const wm = getLegalMovesForSquare(s, 7, 4);
    assert.ok(wm.some((m) => m.kind === 'castle_k'));
    assert.ok(wm.some((m) => m.kind === 'castle_q'));

    const rCast = commitMove(s, wm.find((m) => m.kind === 'castle_q'));
    assert.equal(rCast.state.board[7][2].type, 'k');
    assert.equal(rCast.state.board[7][3].type, 'r');
    assert.equal(rCast.state.castling.wK, false);
    assert.equal(rCast.state.castling.wQ, false);

    // White's castled Rook on d1 attacks d8, legally blocking Black's O-O-O while O-O stays legal
    const bm = getLegalMovesForSquare(rCast.state, 0, 4);
    assert.ok(bm.some((m) => m.kind === 'castle_k'));
    assert.ok(!bm.some((m) => m.kind === 'castle_q'));

    // Black O-O and O-O-O with b8 attacked (and d-file clear of enemy Rooks)
    const sb = blankState('b');
    sb.castling = { wK: false, wQ: false, bK: true, bQ: true };
    sb.board[7][4] = createPiece('k', 'w', 'wk');
    sb.board[0][4] = createPiece('k', 'b', 'bk');
    sb.board[0][0] = createPiece('r', 'b', 'bra');
    sb.board[0][7] = createPiece('r', 'b', 'brh');
    sb.board[1][0] = createPiece('b', 'w', 'wb_b8'); // attacks b8
    const bBoth = getLegalMovesForSquare(sb, 0, 4);
    assert.ok(bBoth.some((m) => m.kind === 'castle_k'));
    assert.ok(bBoth.some((m) => m.kind === 'castle_q'));
  });

  it('blocks castling for every illegal condition (moved, blocked, check, path, mud, frozen Rook)', () => {
    const base = () => {
      const s = blankState('w');
      s.castling = { wK: true, wQ: false, bK: false, bQ: false };
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[7][7] = createPiece('r', 'w', 'wrh');
      s.board[0][4] = createPiece('k', 'b', 'bk');
      return s;
    };

    const cases = [
      ['piece between', (s) => { s.board[7][5] = createPiece('b', 'w', 'wb'); }],
      ['passing through check f1', (s) => { s.board[2][5] = createPiece('r', 'b', 'br'); }],
      ['landing in check g1', (s) => { s.board[2][6] = createPiece('r', 'b', 'br'); }],
      ['currently in check e1', (s) => { s.board[2][4] = createPiece('r', 'b', 'br'); }],
      ['King in mud', (s) => { s.board[6][4] = createPiece('grimer', 'b', 'bg'); }],
      ['Rook in mud', (s) => { s.board[6][7] = createPiece('grimer', 'b', 'bg'); }],
      ['Rook frozen', (s) => { s.board[7][7].frozenTurns = 1; }],
      ['Rook already moved', (s) => { s.board[7][7].hasMoved = true; }],
      ['King already moved', (s) => { s.board[7][4].hasMoved = true; }],
      ['Rook missing', (s) => { s.board[7][7] = null; }],
    ];

    for (const [label, mutate] of cases) {
      const s = base();
      mutate(s);
      assert.ok(!getLegalMovesForSquare(s, 7, 4).some((m) => m.kind === 'castle_k'), `Expected castling blocked: ${label}`);
    }
  });

  it('promotes Pawns to Q/R/B/N on walk or capture with 2 HP and detects immediate check', () => {
    for (const promo of ['q', 'r', 'b', 'n']) {
      const s = blankState('w');
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[0][7] = createPiece('k', 'b', 'bk');
      s.board[1][0] = createPiece('p', 'w', 'wp');
      const res = commitMove(s, { kind: 'move', from: { r: 1, c: 0 }, to: { r: 0, c: 0 }, promotion: promo });
      assert.ok(res.ok);
      assert.equal(res.state.board[0][0].type, promo);
      assert.equal(res.state.board[0][0].hp, 2);
      assert.equal(res.state.board[0][0].maxHp, 2);
      if (promo === 'q' || promo === 'r') {
        assert.equal(res.state.status, 'check', `Promoted ${promo} checks h8 King`);
      }
    }

    // Capture promotion
    const sc = blankState('w');
    sc.board[7][4] = createPiece('k', 'w', 'wk');
    sc.board[0][7] = createPiece('k', 'b', 'bk');
    sc.board[1][0] = createPiece('p', 'w', 'wp');
    sc.board[0][1] = createPiece('n', 'b', 'bn');
    const rc = commitMove(sc, { kind: 'capture', from: { r: 1, c: 0 }, to: { r: 0, c: 1 }, promotion: 'q' });
    assert.ok(rc.ok);
    assert.equal(rc.state.board[0][1].type, 'q');
    assert.equal(rc.state.board[0][1].hp, 2);
  });

  it('enforces orthogonal/diagonal pins, double check, checkmate, stalemate, King KO, and rejects moves after GAME_OVER', () => {
    // Orthogonal pin
    const sPin = blankState('w');
    sPin.board[7][4] = createPiece('k', 'w', 'wk');
    sPin.board[6][4] = createPiece('r', 'w', 'wr');
    sPin.board[0][4] = createPiece('k', 'b', 'bk');
    sPin.board[1][4] = createPiece('r', 'b', 'br');
    assert.ok(getLegalMovesForSquare(sPin, 6, 4).every((m) => m.to.c === 4));

    // Diagonal pin
    const sdPin = blankState('w');
    sdPin.board[7][0] = createPiece('k', 'w', 'wk'); // a1
    sdPin.board[6][1] = createPiece('b', 'w', 'wb'); // b2
    sdPin.board[3][4] = createPiece('b', 'b', 'bb'); // e5
    sdPin.board[0][7] = createPiece('k', 'b', 'bk');
    assert.ok(getLegalMovesForSquare(sdPin, 6, 1).every((m) => m.to.r + m.to.c === 7));

    // Double check: only King can move
    const sDbl = blankState('w');
    sDbl.board[7][4] = createPiece('k', 'w', 'wk');
    sDbl.board[5][4] = createPiece('r', 'b', 'br');
    sDbl.board[5][6] = createPiece('b', 'b', 'bb');
    sDbl.board[6][3] = createPiece('r', 'w', 'wr_blocker');
    sDbl.board[0][0] = createPiece('k', 'b', 'bk');
    assert.equal(isKingInCheck(sDbl, 'w'), true);
    const dblLegal = generateLegalMoves(sDbl);
    assert.ok(dblLegal.length > 0 && dblLegal.every((m) => m.from.r === 7 && m.from.c === 4));

    // Stalemate + reject subsequent move
    const sSm = blankState('w');
    sSm.board[0][7] = createPiece('k', 'b', 'bk');
    sSm.board[2][5] = createPiece('k', 'w', 'wk');
    sSm.board[2][6] = createPiece('q', 'w', 'wq');
    const rSm = commitMove(sSm, { kind: 'move', from: { r: 2, c: 6 }, to: { r: 1, c: 5 } });
    assert.equal(rSm.state.status, 'stalemate');
    assert.equal(rSm.state.winner, 'draw');
    assert.equal(commitMove(rSm.state, { kind: 'move', from: { r: 0, c: 7 }, to: { r: 0, c: 6 } }).error, 'GAME_OVER');

    // Direct King KO by Charmander fire + reject subsequent move
    const sKo = blankState('w');
    sKo.board[7][4] = createPiece('k', 'w', 'wk');
    sKo.board[0][4] = createPiece('k', 'b', 'bk', true, { hp: 1 });
    sKo.board[2][3] = createPiece('charmander', 'w', 'wc');
    const rKo = commitMove(sKo, { kind: 'charmander_attack', from: { r: 2, c: 3 }, target: { r: 0, c: 4 } });
    assert.equal(rKo.state.status, 'checkmate');
    assert.equal(rKo.state.winner, 'w');
    assert.equal(commitMove(rKo.state, { kind: 'move', from: { r: 7, c: 4 }, to: { r: 7, c: 5 } }).error, 'GAME_OVER');

    // Sanity check ALL_TYPES has 11 distinct types
    assert.equal(ALL_TYPES.length, 11);
  });
});
