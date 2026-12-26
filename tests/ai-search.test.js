import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyBoard,
  createInitialState,
  createPiece,
  getMoveKey,
} from '../src/engine/gameEngine.js';
import { evaluateState, findBestMove } from '../src/engine/aiEngine.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  return s;
}

describe('AI Engine (Tactics, Mud, Freezes, Contest Bans & Depth-10+ Search)', () => {
  it('exploits a profitable multi-hop Pikachu chain to KO 1-HP Queen and Rook', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('p', 'b', 'b1');
    s.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    s.board[1][4] = createPiece('r', 'b', 'br', true, { hp: 1 });
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'pikachu_attack');
  });

  it('avoids a backfiring Pikachu chain that harms its own Queen', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('p', 'b', 'bp');
    s.board[2][4] = createPiece('q', 'w', 'wq', true, { hp: 1 });
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.notEqual(res.move?.kind, 'pikachu_attack');
  });

  it('values trapping an enemy Knight in Grimer mud higher than leaving it free', () => {
    const free = blankState('w');
    free.board[7][0] = createPiece('k', 'w', 'wk');
    free.board[0][7] = createPiece('k', 'b', 'bk');
    free.board[4][4] = createPiece('grimer', 'w', 'wg');
    free.board[2][2] = createPiece('n', 'b', 'bn');

    const trapped = blankState('w');
    trapped.board[7][0] = createPiece('k', 'w', 'wk');
    trapped.board[0][7] = createPiece('k', 'b', 'bk');
    trapped.board[4][4] = createPiece('grimer', 'w', 'wg');
    trapped.board[4][3] = createPiece('n', 'b', 'bn');

    assert.ok(evaluateState(trapped) > evaluateState(free));
  });

  it('steps King safely toward a frozen checking Queen without crashing', () => {
    const s = blankState('w');
    s.board[6][1] = createPiece('k', 'w', 'wk');
    s.board[6][3] = createPiece('q', 'b', 'bq', true, { frozenTurns: 1 });
    s.board[0][4] = createPiece('k', 'b', 'bk');
    const res = findBestMove(s, { minDepth: 3, maxDepth: 3, maxTimeMs: 1500 });
    assert.ok(res.move);
  });

  it('respects bannedMoveKey after Contest Move reversal', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('p', 'b', 'b1');
    s.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    const banned = { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } };
    s.bannedMoveKey = getMoveKey(banned);
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.notEqual(getMoveKey(res.move), s.bannedMoveKey);
  });

  it('reaches Depth 10+ reliably for Call a Friend', () => {
    const s = createInitialState();
    s.board[7][3] = null;
    const res = findBestMove(s, { minDepth: 10, maxDepth: 10, maxTimeMs: 6000 });
    assert.ok(res.move);
    assert.ok(res.depth >= 10, `Expected depth >= 10, got ${res.depth}`);
  });
});
