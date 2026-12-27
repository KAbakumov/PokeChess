import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  POKEMON_TYPES,
  applyFiftyFifty,
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getMoveKey,
} from '../src/engine/gameEngine.js';
import {
  findBestMove,
  shouldAIContestMove,
  shouldAIUseCallFriend,
  shouldAIUseFiftyFifty,
  useAICallFriendMove,
} from '../src/engine/aiEngine.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  return s;
}

describe('AI Lifelines & All Pokémon Skills Suite', () => {
  it('can legally deploy all 5 Pokémon types when back-rank squares are open', () => {
    for (const pokeType of POKEMON_TYPES) {
      const s = blankState('w');
      s.board[7][4] = createPiece('k', 'w', 'wk');
      s.board[0][7] = createPiece('k', 'b', 'bk');
      s.hands.w = [pokeType];
      // Block most Rank 1 squares so only one deploy square is open for focused check
      for (const c of [0, 1, 2, 5, 6, 7]) {
        s.board[7][c] = createPiece('r', 'w', `wr_${c}`);
      }
      // Put enemy rook checking on e-file? For non-blocking test check deployment is picked when advantageous
      if (pokeType === 'jigglypuff') {
        // Enemy Rook checks King on Rank 1 from a8? Use Rook on d3 attacking d-file? Actually King at e1, Rook at e5 -> can't deploy on e1. Put King at a1, Rook at h1, leave d1 empty to block!
        const sj = blankState('w');
        sj.hands.w = ['jigglypuff'];
        sj.board[7][0] = createPiece('k', 'w', 'wk');
        sj.board[7][7] = createPiece('r', 'b', 'br');
        sj.board[0][0] = createPiece('k', 'b', 'bk');
        const res = findBestMove(sj, { minDepth: 2, maxDepth: 2, maxTimeMs: 800 });
        assert.equal(res.move?.kind, 'deploy', 'AI should deploy Jigglypuff to block back-rank check');
        assert.equal(res.move?.pokemonType, 'jigglypuff');
      } else if (pokeType === 'grimer') {
        const sg = blankState('w');
        sg.hands.w = ['grimer'];
        sg.board[7][0] = createPiece('k', 'w', 'wk');
        sg.board[0][7] = createPiece('k', 'b', 'bk');
        sg.board[6][3] = createPiece('n', 'b', 'bn');
        // Fill rank 1 except d1 so Grimer deploys directly adjacent to the Knight
        for (const c of [1, 2, 4, 5, 6, 7]) {
          sg.board[7][c] = createPiece('p', 'w', `wp_${c}`);
        }
        const res = findBestMove(sg, { minDepth: 2, maxDepth: 2, maxTimeMs: 800 });
        assert.equal(res.move?.kind, 'deploy', 'AI should deploy Grimer to trap invading Knight');
        assert.equal(res.move?.pokemonType, 'grimer');
        const after = commitMove(sg, res.move).state;
        assert.equal(computeMudGrid(after.board)[6][3], true);
      } else {
        const sp = blankState('w');
        sp.hands.w = [pokeType];
        sp.board[7][0] = createPiece('k', 'w', 'wk');
        sp.board[0][7] = createPiece('k', 'b', 'bk');
        // Occupy all other Rank 1 squares with frozen Jigglypuffs and tuck pawns in front of the King
        // so deploying the Pokémon card onto open d1 (c=3) is the sole active development.
        for (const c of [1, 2, 4, 5, 6, 7]) {
          sp.board[7][c] = createPiece('jigglypuff', 'w', `wj_${c}`, true, { frozenTurns: 1 });
        }
        sp.board[6][0] = createPiece('p', 'w', 'wp_a2', true, { frozenTurns: 1 });
        sp.board[6][1] = createPiece('p', 'w', 'wp_b2', true, { frozenTurns: 1 });
        const res = findBestMove(sp, { minDepth: 2, maxDepth: 2, maxTimeMs: 800 });
        assert.equal(res.move?.kind, 'deploy', `AI should deploy ${pokeType}`);
        assert.equal(res.move?.pokemonType, pokeType);
      }
    }
  });

  it('uses Jigglypuff Queen-like slide to interpose and block check', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[7][3] = createPiece('p', 'w', 'wp_l');
    s.board[7][5] = createPiece('p', 'w', 'wp_r');
    s.board[6][3] = createPiece('p', 'w', 'wp_ul');
    s.board[6][5] = createPiece('p', 'w', 'wp_ur');
    s.board[0][4] = createPiece('r', 'b', 'br'); // vertical check on e-file
    s.board[6][0] = createPiece('r', 'b', 'br_rank2'); // cuts off rank 2 so King cannot escape
    s.board[0][0] = createPiece('k', 'b', 'bk');
    s.board[4][1] = createPiece('jigglypuff', 'w', 'wj'); // slides to e4 (4,4) to block check!
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 800 });
    assert.ok(res.move);
    assert.equal(res.move.from?.r, 4);
    assert.equal(res.move.from?.c, 1);
    assert.equal(res.move.to?.c, 4);
  });

  it('uses Graveler push to auto-promote a 7th-rank Pawn into a Queen', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[1][3] = createPiece('p', 'w', 'wp', true, { frozenTurns: 1 }); // frozen Pawn cannot promote on its own
    s.board[1][7] = createPiece('r', 'b', 'br_threat'); // Black Rook threatens to take Pawn if White delays!
    s.board[2][3] = createPiece('graveler', 'w', 'wg');
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'graveler_push');
    assert.equal(res.move?.to?.r, 0);
    const after = commitMove(s, res.move);
    assert.equal(after.ok, true);
    assert.equal(after.state.board[0][res.move.to.c]?.type, 'q');
  });

  it('uses Graveler push to shove an enemy Knight into Grimer mud', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][2] = createPiece('graveler', 'w', 'wg');
    s.board[4][3] = createPiece('n', 'b', 'bn'); // currently NOT in mud
    s.board[4][5] = createPiece('grimer', 'w', 'wgr', true, { frozenTurns: 1 }); // mud covers col 4 (c=4), Grimer cannot move
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'graveler_push');
    assert.equal(res.move?.target?.r, 4);
    assert.equal(res.move?.target?.c, 3);
    const after = commitMove(s, res.move).state;
    assert.equal(computeMudGrid(after.board)[res.move.to.r][res.move.to.c], true);
  });

  it('moves Grimer adjacent to trap an active enemy Knight in mud', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][2] = createPiece('grimer', 'w', 'wg');
    s.board[4][4] = createPiece('n', 'b', 'bn'); // step to c=3 traps Knight
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'move');
    const after = commitMove(s, res.move).state;
    assert.equal(computeMudGrid(after.board)[4][4], true);
  });

  it('uses Pikachu recursive chain lightning to KO connected enemy pieces without moving', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('p', 'b', 'b1');
    s.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    s.board[1][4] = createPiece('r', 'b', 'br', true, { hp: 1 });
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'pikachu_attack');
    const after = commitMove(s, res.move).state;
    assert.equal(after.board[4][4]?.type, 'pikachu');
    assert.equal(after.board[2][4], null);
    assert.equal(after.board[1][4], null);
  });

  it('uses Charmander L-shape ranged fire over blockers to KO a 1-HP Queen', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('charmander', 'w', 'wc');
    s.board[3][4] = createPiece('jigglypuff', 'w', 'wj_block'); // non-capturing blocker between Charmander & Queen
    s.board[3][5] = createPiece('jigglypuff', 'w', 'wj_block2');
    s.board[2][5] = createPiece('q', 'b', 'bq', true, { hp: 1 }); // Knight jump from (4,4)
    const res = findBestMove(s, { minDepth: 2, maxDepth: 2, maxTimeMs: 1000 });
    assert.equal(res.move?.kind, 'charmander_attack');
    assert.equal(res.move?.target?.r, 2);
    assert.equal(res.move?.target?.c, 5);
    const after = commitMove(s, res.move).state;
    assert.equal(after.board[4][4]?.type, 'charmander');
    assert.equal(after.board[2][5], null);
  });

  it('uses Contest Move on checkmate and uncompensated Queen loss, skips equal trades and spent lifeline', () => {
    // 1) Immediate Checkmate -> must contest
    const matePre = blankState('w');
    matePre.board[7][7] = createPiece('k', 'w', 'wk');
    matePre.board[7][6] = createPiece('p', 'w', 'wp1');
    matePre.board[6][6] = createPiece('p', 'w', 'wp2');
    matePre.board[6][7] = createPiece('p', 'w', 'wp3');
    matePre.board[1][0] = createPiece('r', 'b', 'br');
    matePre.board[0][0] = createPiece('k', 'b', 'bk');
    matePre.board[6][0] = createPiece('q', 'b', 'bq');
    // Black Queen delivers checkmate on h7? Simpler: White King at h1 (7,7), White pawns at g2 (6,6) & h2 (6,7), Black Rook at g8->g1 mate
    const m0 = blankState('b');
    m0.board[7][7] = createPiece('k', 'w', 'wk');
    m0.board[6][6] = createPiece('p', 'w', 'wp1');
    m0.board[6][7] = createPiece('p', 'w', 'wp2');
    m0.board[5][6] = createPiece('r', 'b', 'br1');
    m0.board[0][4] = createPiece('k', 'b', 'bk');
    m0.board[7][0] = createPiece('r', 'b', 'br2');
    const afterMate = commitMove(m0, { kind: 'move', from: { r: 7, c: 0 }, to: { r: 7, c: 5 } }).state;
    assert.equal(afterMate.status, 'checkmate');
    assert.equal(shouldAIContestMove(afterMate, 'w').shouldContest, true);
    assert.equal(shouldAIContestMove(afterMate, 'w').reason, 'checkmate');

    afterMate.lifelines.w.contest = true;
    assert.equal(shouldAIContestMove(afterMate, 'w').shouldContest, false);

    // 2) Undefended Queen loss -> must contest
    const qLoss = blankState('b');
    qLoss.board[7][0] = createPiece('k', 'w', 'wk');
    qLoss.board[0][0] = createPiece('k', 'b', 'bk');
    qLoss.board[4][4] = createPiece('q', 'w', 'wq');
    qLoss.board[4][0] = createPiece('r', 'b', 'br');
    qLoss.board[7][6] = createPiece('n', 'w', 'wn'); // alternate legal move so pre has >1 moves
    const afterQLoss = commitMove(qLoss, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } }).state;
    const qlDecision = shouldAIContestMove(afterQLoss, 'w');
    assert.equal(qlDecision.shouldContest, true);
    assert.equal(qlDecision.reason, 'major_loss');

    // 3) Equal Queen trade (can immediately recapture) -> do NOT waste Contest Move
    const qTrade = blankState('b');
    qTrade.board[7][0] = createPiece('k', 'w', 'wk');
    qTrade.board[0][0] = createPiece('k', 'b', 'bk');
    qTrade.board[4][4] = createPiece('q', 'w', 'wq');
    qTrade.board[4][0] = createPiece('q', 'b', 'bq');
    qTrade.board[4][7] = createPiece('r', 'w', 'wr'); // immediately recaptures on e4!
    const afterQTrade = commitMove(qTrade, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } }).state;
    const qtDecision = shouldAIContestMove(afterQTrade, 'w');
    assert.equal(qtDecision.shouldContest, false);
  });

  it('uses 50:50 lifeline when in check or protecting high-value pieces, freezes floor(N/2), and continues legally', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[3][4] = createPiece('q', 'b', 'bq'); // gives check
    s.board[1][0] = createPiece('r', 'b', 'br1');
    s.board[1][7] = createPiece('r', 'b', 'br2');
    s.board[1][2] = createPiece('n', 'b', 'bn1');
    s.board[1][5] = createPiece('b', 'b', 'bb1'); // 6 Black pieces total -> freezes 3
    s.status = 'check';

    const d = shouldAIUseFiftyFifty(s, 'w');
    assert.equal(d.shouldUse, true);
    assert.equal(d.reason, 'in_check');

    const frozenRes = applyFiftyFifty(s, 'w', () => 0.1);
    assert.equal(frozenRes.ok, true);
    assert.equal(frozenRes.frozenSquares.length, 3);
    assert.equal(frozenRes.state.lifelines.w.fiftyFifty, true);
    assert.equal(shouldAIUseFiftyFifty(frozenRes.state, 'w').shouldUse, false);

    const followUp = findBestMove(frozenRes.state, { minDepth: 2, maxDepth: 2, maxTimeMs: 800 });
    assert.ok(followUp.move);
    assert.equal(commitMove(frozenRes.state, followUp.move).ok, true);
  });

  it('uses Call a Friend lifeline (Depth 10+) in complex tactical middlegames and marks it spent', () => {
    const s = blankState('w');
    s.fullMoveNumber = 8;
    s.board[7][6] = createPiece('k', 'w', 'wk');
    s.board[0][6] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('p', 'b', 'b1');
    s.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    s.board[1][4] = createPiece('r', 'b', 'br', true, { hp: 1 });
    s.board[5][2] = createPiece('charmander', 'w', 'wc');
    s.board[3][3] = createPiece('n', 'b', 'bn');
    s.board[6][5] = createPiece('q', 'w', 'wq');
    s.board[2][5] = createPiece('b', 'b', 'bb');

    const decision = shouldAIUseCallFriend(s, 'w');
    assert.equal(decision.shouldUse, true);

    const cfRes = useAICallFriendMove(s, { minDepth: 10, maxDepth: 10, maxTimeMs: 4500 });
    assert.equal(cfRes.ok, true);
    assert.equal(cfRes.state.lifelines.w.callFriend, true);
    assert.ok(cfRes.depth >= 10, `Expected depth >= 10, got ${cfRes.depth}`);
    assert.ok(cfRes.move);
    assert.equal(cfRes.move.kind, 'pikachu_attack');
    assert.equal(useAICallFriendMove(cfRes.state).ok, false);
  });

  it('runs a multi-turn AI vs AI simulation legally with zero double-spent lifelines', () => {
    let state = createInitialState();
    for (let ply = 0; ply < 12; ply++) {
      if (state.status !== 'active' && state.status !== 'check') break;
      const color = state.turn;
      if (shouldAIUseFiftyFifty(state, color).shouldUse) {
        const ff = applyFiftyFifty(state, color, () => 0.37);
        if (ff.ok) state = ff.state;
      }
      const best = findBestMove(state, { minDepth: 2, maxDepth: 2, maxTimeMs: 400 });
      assert.ok(best.move, `Expected legal AI move at ply ${ply}`);
      const legalKeys = generateLegalMoves(state).map(getMoveKey);
      assert.ok(legalKeys.includes(getMoveKey(best.move)), `AI move must be legal at ply ${ply}`);
      const committed = commitMove(state, best.move);
      assert.equal(committed.ok, true);
      state = committed.state;
    }
    assert.ok(state.history.length >= 6);
  });
});
