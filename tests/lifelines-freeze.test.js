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
    // Exact scenario from user screenshot: White King on b2, Black Queen on d2 giving check
    const s = blankState('w');
    s.board[6][1] = createPiece('k', 'w', 'wk'); // b2
    s.board[7][1] = createPiece('r', 'w', 'wr'); // b1
    s.board[6][3] = createPiece('q', 'b', 'bq'); // d2 checking Kb2!
    s.board[0][4] = createPiece('k', 'b', 'bk'); // e8
    s.status = 'check';

    // Before 50:50: King cannot move onto c2 or c1 because Qd2 covers them
    const beforeMoves = getLegalMovesForSquare(s, 6, 1);
    assert.equal(isKingInCheck(s, 'w'), true);
    assert.ok(!beforeMoves.some((m) => m.to.r === 6 && m.to.c === 2), 'c2 blocked while Qd2 unfrozen');

    // Activate 50:50 freezing Qd2 (1 of 2 black pieces -> floor(2/2)=1)
    const frozen = applyFiftyFifty(s, 'w', () => 0.0);
    const fr = frozen.frozenSquares[0].pieceType === 'q' ? frozen : applyFiftyFifty(s, 'w', () => 0.99);
    assert.ok(fr.ok);
    assert.equal(fr.state.board[6][3].frozenTurns, 1, 'Black Queen on d2 is frozen');
    assert.equal(fr.state.status, 'active', 'CHECK! status clears immediately when attacker is frozen');
    assert.equal(isKingInCheck(fr.state, 'w'), false);

    // White King can NOW step onto c2 and c1 toward the frozen Queen!
    const afterMoves = getLegalMovesForSquare(fr.state, 6, 1);
    assert.ok(afterMoves.some((m) => m.to.r === 6 && m.to.c === 2), 'King can move b2 -> c2');
    assert.ok(afterMoves.some((m) => m.to.r === 7 && m.to.c === 2), 'King can move b2 -> c1');

    // Move King to c2
    const rW1 = commitMove(fr.state, afterMoves.find((m) => m.to.r === 6 && m.to.c === 2));
    assert.ok(rW1.ok);
    assert.equal(getLegalMovesForSquare(rW1.state, 6, 3).length, 0, 'Frozen Queen cannot move on Black turn');

    // Black moves King e8 -> f8 (completes Black turn -> Queen thaws!)
    const rB1 = commitMove(rW1.state, { kind: 'move', from: { r: 0, c: 4 }, to: { r: 0, c: 5 } });
    assert.ok(rB1.ok);
    assert.equal(rB1.state.board[6][3].frozenTurns, 0, 'Queen thawed after Black turn');
    assert.equal(rB1.state.status, 'check', 'Thawed Queen now checks White King on c2');

    // White King captures Qd2!
    const captureQ = getLegalMovesForSquare(rB1.state, 6, 2).find((m) => m.to.r === 6 && m.to.c === 3);
    assert.ok(captureQ, 'White King can capture the Queen on c2 x d2');
    const rCap = commitMove(rB1.state, captureQ);
    assert.ok(rCap.ok);
    assert.equal(rCap.state.board[6][3].type, 'k');
  });

  it('frozen enemy pieces of all types do not give check or block King castling', () => {
    const s = blankState('w');
    s.castling = { wK: true, wQ: false, bK: false, bQ: false };
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[7][7] = createPiece('r', 'w', 'wrh');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    // Enemy Rook covering f1, frozen
    s.board[2][5] = createPiece('r', 'b', 'br', true, { frozenTurns: 1 });
    assert.ok(getLegalMovesForSquare(s, 7, 4).some((m) => m.kind === 'castle_k'), 'Frozen Rook does not block castling');

    // Frozen Knight & Pawn & Charmander (vs 1-HP King) do not give check
    s.board[7][4].hp = 1;
    s.board[5][3] = createPiece('charmander', 'b', 'bc', true, { frozenTurns: 1 });
    s.board[6][5] = createPiece('p', 'b', 'bp', true, { frozenTurns: 1 });
    s.board[5][5] = createPiece('n', 'b', 'bn', true, { frozenTurns: 1 });
    assert.equal(isKingInCheck(s, 'w'), false);
  });

  it('50:50 freezes exact floor(N/2) opponent pieces and cannot be used twice', () => {
    const s = createInitialState();
    const res = applyFiftyFifty(s, 'w', () => 0.3);
    assert.ok(res.ok);
    assert.equal(res.frozenSquares.length, 8);
    assert.equal(res.state.lifelines.w.fiftyFifty, true);
    assert.equal(applyFiftyFifty(res.state, 'w').ok, false);

    // 1 opponent piece left -> 0 frozen (never soft-lock King alone)
    const s1 = blankState('w');
    s1.board[7][4] = createPiece('k', 'w', 'wk');
    s1.board[0][4] = createPiece('k', 'b', 'bk');
    const r1 = applyFiftyFifty(s1, 'w');
    assert.ok(r1.ok);
    assert.equal(r1.frozenSquares.length, 0);
  });

  it('Contest Move reverses checkmate, bans repeated move, or keeps move when challenger loses', () => {
    const initial = createInitialState();
    assert.equal(canContestLastMove(initial, 'w'), false);

    const s = blankState('b');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[6][2] = createPiece('q', 'b', 'bq');
    s.board[3][1] = createPiece('r', 'b', 'br');
    const r1 = commitMove(s, { kind: 'move', from: { r: 6, c: 2 }, to: { r: 6, c: 1 } });
    assert.equal(r1.state.status, 'checkmate');
    assert.equal(canContestLastMove(r1.state, 'w'), true);

    // Challenger wins -> reverted & move banned
    const rev = resolveContestResult(r1.state, 'w', true);
    assert.equal(rev.lifelines.w.contest, true);
    assert.ok(rev.bannedMoveKey);
    assert.ok(generateLegalMoves(rev).every((m) => !(m.from?.r === 6 && m.from?.c === 2 && m.to?.r === 6 && m.to?.c === 1)));

    // Challenger loses -> checkmate stands & contest lifeline spent
    const lost = resolveContestResult(r1.state, 'w', false);
    assert.equal(lost.status, 'checkmate');
    assert.equal(lost.lifelines.w.contest, true);
    assert.equal(canContestLastMove(lost, 'w'), false);
  });

  it('detects penalty settlement eligibility on stalemate, low material, and stagnation', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[5][4] = createPiece('p', 'w', 'wp');
    assert.equal(canOfferPenaltySettlement(s), true);

    const full = createInitialState();
    assert.equal(canOfferPenaltySettlement(full), false);
    full.halfMoveClock = 24;
    assert.equal(canOfferPenaltySettlement(full), true);
  });
});
