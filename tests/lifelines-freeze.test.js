import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFiftyFifty,
  canContestLastMove,
  canOfferPenaltySettlement,
  commitMove,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getLegalMovesForSquare,
  isKingInCheck,
  resolveContestResult,
  serializeStatePublic,
} from '../src/engine/gameEngine.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  return s;
}

describe('50:50 Freeze, Contest Move & Penalty Settlement Lifelines', () => {
  it('regression: freezing checking Queen allows King to step toward it, clears CHECK!, thaws after 1 opponent turn, then allows capturing Queen', () => {
    const s = blankState('w');
    s.board[6][1] = createPiece('k', 'w', 'wk'); // b2
    s.board[7][1] = createPiece('r', 'w', 'wr'); // b1
    s.board[6][3] = createPiece('q', 'b', 'bq'); // d2 checking Kb2
    s.board[0][4] = createPiece('k', 'b', 'bk'); // e8
    s.status = 'check';

    assert.equal(isKingInCheck(s, 'w'), true);
    assert.ok(!getLegalMovesForSquare(s, 6, 1).some((m) => m.to.r === 6 && m.to.c === 2));

    const frozen = applyFiftyFifty(s, 'w', () => 0.0);
    const fr = frozen.frozenSquares[0].pieceType === 'q' ? frozen : applyFiftyFifty(s, 'w', () => 0.99);
    assert.ok(fr.ok);
    assert.equal(fr.state.board[6][3].frozenTurns, 1);
    assert.equal(fr.state.status, 'active');
    assert.equal(isKingInCheck(fr.state, 'w'), false);

    const afterMoves = getLegalMovesForSquare(fr.state, 6, 1);
    assert.ok(afterMoves.some((m) => m.to.r === 6 && m.to.c === 2), 'King can step b2 -> c2');
    assert.ok(afterMoves.some((m) => m.to.r === 7 && m.to.c === 2), 'King can step b2 -> c1');

    const rW1 = commitMove(fr.state, afterMoves.find((m) => m.to.r === 6 && m.to.c === 2));
    assert.ok(rW1.ok);
    assert.equal(getLegalMovesForSquare(rW1.state, 6, 3).length, 0);

    const rB1 = commitMove(rW1.state, { kind: 'move', from: { r: 0, c: 4 }, to: { r: 0, c: 5 } });
    assert.ok(rB1.ok);
    assert.equal(rB1.state.board[6][3].frozenTurns, 0);
    assert.equal(rB1.state.status, 'check');

    const captureQ = getLegalMovesForSquare(rB1.state, 6, 2).find((m) => m.to.r === 6 && m.to.c === 3);
    assert.ok(captureQ);
    assert.equal(commitMove(rB1.state, captureQ).state.board[6][3].type, 'k');
  });

  it('handles back-to-back 50:50 freezes by both players without cross-thawing', () => {
    const s = createInitialState();
    const wFr = applyFiftyFifty(s, 'w', () => 0.25).state;
    assert.equal(wFr.lifelines.w.fiftyFifty, true);
    const wm = generateLegalMoves(wFr).find((m) => m.from?.r === 6 && m.from?.c === 4);
    const afterW = commitMove(wFr, wm).state;

    // Now Black uses 50:50 while half of Black's own pieces are frozen
    const bFr = applyFiftyFifty(afterW, 'b', () => 0.4).state;
    assert.equal(bFr.lifelines.b.fiftyFifty, true);
    const bm = generateLegalMoves(bFr)[0];
    const afterB = commitMove(bFr, bm).state;

    // All Black pieces should now be thawed, while frozen White pieces stay frozen for White's turn
    let bFrozen = 0;
    let wFrozen = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = afterB.board[r][c];
        if (p && p.frozenTurns > 0) {
          if (p.color === 'b') bFrozen++;
          else wFrozen++;
        }
      }
    }
    assert.equal(bFrozen, 0);
    assert.equal(wFrozen, 8);
  });

  it('50:50 freezes exact floor(N/2) across piece counts, rejects reuse, and rejects after GAME_OVER', () => {
    for (const [count, expected] of [[16, 8], [15, 7], [14, 7], [3, 1], [2, 1], [1, 0]]) {
      const s = blankState('w');
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[0][4] = createPiece('k', 'b', 'bk');
      let placed = 1;
      for (let r = 0; r < 2 && placed < count; r++) {
        for (let c = 0; c < 8 && placed < count; c++) {
          if (!s.board[r][c]) {
            s.board[r][c] = createPiece('p', 'b', `bp_${placed++}`);
          }
        }
      }
      const res = applyFiftyFifty(s, 'w', () => 0.5);
      assert.ok(res.ok);
      assert.equal(res.frozenSquares.length, expected, `Expected floor(${count}/2)=${expected}`);
    }

    const done = createInitialState();
    done.status = 'checkmate';
    assert.equal(applyFiftyFifty(done, 'w').error, 'GAME_OVER');
  });

  it('Contest Move reverses checkmate, bans retry, allows sole legal move, and NEVER refunds spent lifelines', () => {
    assert.equal(canContestLastMove(createInitialState(), 'w'), false);

    const s = blankState('b');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[6][2] = createPiece('q', 'b', 'bq');
    s.board[3][1] = createPiece('r', 'b', 'br');
    const r1 = commitMove(s, { kind: 'move', from: { r: 6, c: 2 }, to: { r: 6, c: 1 } }).state;
    assert.equal(r1.status, 'checkmate');

    // Simulate White had spent callFriend and Black had spent fiftyFifty on the contested state
    r1.lifelines.w.callFriend = true;
    r1.lifelines.b.fiftyFifty = true;
    const rev = resolveContestResult(r1, 'w', true);
    assert.equal(rev.lifelines.w.contest, true);
    assert.equal(rev.lifelines.w.callFriend, true, 'Spent Call a Friend must NOT be refunded');
    assert.equal(rev.lifelines.b.fiftyFifty, true, 'Spent 50:50 must NOT be refunded');
    assert.ok(generateLegalMoves(rev).every((m) => !(m.from?.r === 6 && m.from?.c === 2 && m.to?.r === 6 && m.to?.c === 1)));

    // If only 1 legal move exists, bannedMoveKey must NOT soft-lock into 0 legal moves
    const sole = blankState('w');
    sole.board[7][0] = createPiece('k', 'w', 'wk');
    sole.board[0][7] = createPiece('k', 'b', 'bk');
    sole.board[5][1] = createPiece('r', 'b', 'br');
    sole.board[6][2] = createPiece('r', 'b', 'br2');
    // Only legal move for wk at a1 is none? Wait (6,0) is attacked by br2(6,2), (7,1) attacked by br(5,1) — put br at (5,2) -> only a2(6,0) legal? No (6,0) covered by br2. Put br2 on (6,2) -> b1(7,1) covered by (5,1), move br to (4,0)? Then b1(7,1) is sole legal move!
    sole.board[5][1] = null;
    sole.bannedMoveKey = 'move:7,0:7,1:';
    const soleLegal = generateLegalMoves(sole);
    assert.equal(soleLegal.length, 1, 'Sole legal move still allowed even if bannedMoveKey matches');
  });

  it('detects penalty settlement eligibility on stalemate, low material, and stagnation only', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[5][4] = createPiece('p', 'w', 'wp');
    assert.equal(canOfferPenaltySettlement(s), true);

    const full = createInitialState();
    assert.equal(canOfferPenaltySettlement(full), false);
    full.halfMoveClock = 24;
    assert.equal(canOfferPenaltySettlement(full), true);

    full.status = 'checkmate';
    assert.equal(canOfferPenaltySettlement(full), false);
  });

  it('preserves Contest Move eligibility across serializeStatePublic for multiplayer clients', () => {
    const start = createInitialState();
    assert.equal(canContestLastMove(serializeStatePublic(start), 'w'), false);

    // After a normal move, opponent client must see Contest Move enabled despite stripped snapshot
    const m1 = commitMove(start, { kind: 'move', from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, doublePush: true });
    assert.equal(m1.ok, true);
    const pub1 = serializeStatePublic(m1.state);
    assert.equal(pub1.preLastMoveSnapshot, null);
    assert.equal(pub1.history.length, 1);
    assert.equal(pub1.canContest, true);
    assert.equal(canContestLastMove(pub1, 'b'), true);
    assert.equal(canContestLastMove(pub1, 'w'), false);

    // After spent contest lifeline, client sees Contest Move disabled
    const spent = { ...m1.state, lifelines: { ...m1.state.lifelines, b: { ...m1.state.lifelines.b, contest: true } } };
    assert.equal(canContestLastMove(serializeStatePublic(spent), 'b'), false);

    // After Fool's Mate checkmate, mated player client must see Contest Move enabled
    let s = createInitialState();
    s = commitMove(s, { kind: 'move', from: { r: 6, c: 5 }, to: { r: 5, c: 5 } }).state;
    s = commitMove(s, { kind: 'move', from: { r: 1, c: 4 }, to: { r: 3, c: 4 }, doublePush: true }).state;
    s = commitMove(s, { kind: 'move', from: { r: 6, c: 6 }, to: { r: 4, c: 6 }, doublePush: true }).state;
    s = commitMove(s, { kind: 'move', from: { r: 0, c: 3 }, to: { r: 4, c: 7 } }).state;
    assert.equal(s.status, 'checkmate');
    const pubMate = serializeStatePublic(s);
    assert.equal(pubMate.canContest, true);
    assert.equal(canContestLastMove(pubMate, 'w'), true);
    assert.equal(canContestLastMove(pubMate, 'b'), false);
  });
});
