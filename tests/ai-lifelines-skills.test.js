import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyFiftyFifty,
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getMoveKey,
} from '../src/engine/gameEngine.js';
import * as aiPlayer from '../src/engine/aiPlayer.js';
import {
  AI_AVAILABLE_LIFELINES,
  chooseAIMove,
  planAITurn,
  shouldAIContestMove,
  shouldAISettleDeadlock,
  shouldAIUseFiftyFifty,
} from '../src/engine/aiPlayer.js';
import { getCallFriendAdvice } from '../src/engine/callFriendAdvisor.js';
import { isGravelerPromoPush } from '../src/engine/aiSearch.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  s.fullMoveNumber = 2;
  return s;
}

function makeDeployState(pokemonType, extraSetup = () => {}) {
  const s = blankState('w');
  s.board[7][7] = createPiece('k', 'w', 'wk');
  s.board[0][7] = createPiece('k', 'b', 'bk');
  // Block all other Rank 1 squares with frozen Jigglypuffs so d1 (7,3) is the sole deploy square
  for (let c = 0; c < 7; c++) {
    if (c === 3) continue;
    s.board[7][c] = createPiece('jigglypuff', 'w', `wj_${c}`, true, { frozenTurns: 1 });
  }
  // Box in White King so King-wandering doesn't obscure deployment evaluation
  s.board[6][6] = createPiece('p', 'w', 'wp66', true, { frozenTurns: 1 });
  s.board[6][7] = createPiece('p', 'w', 'wp67', true, { frozenTurns: 1 });
  s.board[6][0] = createPiece('p', 'w', 'wp0', true, { frozenTurns: 1 });
  s.board[6][1] = createPiece('p', 'w', 'wp1', true, { frozenTurns: 1 });
  // One unfrozen pawn on a3 so White has a legal quiet alternative
  s.board[5][0] = createPiece('p', 'w', 'wp_quiet');
  s.hands.w = [pokemonType];
  extraSetup(s);
  return s;
}

describe('Decoupled AI Architecture & Call a Friend Separation', () => {
  it('exposes only fiftyFifty and contest as frozen AI_AVAILABLE_LIFELINES', () => {
    assert.deepEqual(AI_AVAILABLE_LIFELINES, ['fiftyFifty', 'contest']);
    assert.equal(Object.isFrozen(AI_AVAILABLE_LIFELINES), true);
    assert.equal(AI_AVAILABLE_LIFELINES.includes('callFriend'), false);
  });

  it('does not export or import Call a Friend advisor logic in aiPlayer.js', () => {
    assert.equal('shouldAIUseCallFriend' in aiPlayer, false);
    assert.equal('useAICallFriendMove' in aiPlayer, false);
    const src = fs.readFileSync(new URL('../src/engine/aiPlayer.js', import.meta.url), 'utf8');
    assert.equal(src.includes('callFriendAdvisor'), false);
    assert.equal(src.includes('getCallFriendAdvice'), false);
  });

  it('keeps human-only getCallFriendAdvice reaching depth 10+ with progress callbacks', () => {
    const s = createInitialState();
    s.board[7][3] = null;
    const progressDepths = [];
    const advice = getCallFriendAdvice(s, {
      minDepth: 10,
      maxDepth: 10,
      maxTimeMs: 6000,
      onProgress: (p) => progressDepths.push(p.depth),
    });
    assert.ok(advice.move);
    assert.ok(advice.depth >= 10, `Expected depth >= 10, got ${advice.depth}`);
    assert.ok(progressDepths.length > 0, 'Expected progress callbacks from advisor');
    assert.ok(Math.max(...progressDepths) >= 10);
  });
});

describe('AI Pokémon Deployments & Skills (All 5 Pokémon)', () => {
  it('deploys Pikachu onto d1 when it threatens high-value cluster immediately', () => {
    const s = makeDeployState('pikachu', (st) => {
      st.board[6][3] = createPiece('p', 'b', 'bp', true, { hp: 1 });
      st.board[5][3] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    });
    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'deploy');
    assert.equal(res.move?.pokemonType, 'pikachu');
    assert.deepEqual(res.move?.to, { r: 7, c: 3 });
  });

  it('deploys Charmander onto d1 when L-shape fire immediately threatens a 1-HP Queen', () => {
    const s = makeDeployState('charmander', (st) => {
      st.board[5][2] = createPiece('q', 'b', 'bq', true, { hp: 1, frozenTurns: 1 });
      st.board[5][3] = createPiece('jigglypuff', 'w', 'wb1', true, { frozenTurns: 1 });
      st.board[6][3] = createPiece('jigglypuff', 'w', 'wb2', true, { frozenTurns: 1 });
    });
    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'deploy');
    assert.equal(res.move?.pokemonType, 'charmander');
    assert.deepEqual(res.move?.to, { r: 7, c: 3 });
  });

  it('deploys Graveler onto d1 next to friendly pawns/enemy pieces', () => {
    const s = makeDeployState('graveler', (st) => {
      st.board[6][3] = createPiece('n', 'b', 'bn', true, { frozenTurns: 1 });
      st.board[6][4] = createPiece('p', 'w', 'wp4', true, { frozenTurns: 1 });
    });
    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'deploy');
    assert.equal(res.move?.pokemonType, 'graveler');
    assert.deepEqual(res.move?.to, { r: 7, c: 3 });
  });

  it('deploys Grimer onto d1 to trap an adjacent enemy Knight in mud', () => {
    const s = makeDeployState('grimer', (st) => {
      st.board[6][3] = createPiece('n', 'b', 'bn');
    });
    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'deploy');
    assert.equal(res.move?.pokemonType, 'grimer');
    assert.deepEqual(res.move?.to, { r: 7, c: 3 });
  });

  it('deploys Jigglypuff onto d1 to interpose and block a checking Rook', () => {
    const s = makeDeployState('jigglypuff', (st) => {
      // Trap White King at h1 (7,7) with no escape squares so blocking on d1 is forced
      st.board[7][7] = createPiece('k', 'w', 'wk');
      st.board[6][7] = createPiece('p', 'w', 'wp7', true, { frozenTurns: 1 });
      st.board[6][6] = createPiece('p', 'w', 'wp6', true, { frozenTurns: 1 });
      st.board[7][0] = createPiece('r', 'b', 'br');
      // Only d1 (7,3) is open on Rank 1 between a1 Rook and h1 King
      st.board[7][3] = null;
      st.status = 'check';
    });
    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'deploy');
    assert.equal(res.move?.pokemonType, 'jigglypuff');
    assert.deepEqual(res.move?.to, { r: 7, c: 3 });
  });

  it('slides Jigglypuff long-range to interpose and block check', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[7][3] = createPiece('p', 'w', 'wp3', true, { frozenTurns: 1 });
    s.board[7][5] = createPiece('p', 'w', 'wp5', true, { frozenTurns: 1 });
    s.board[6][3] = createPiece('p', 'w', 'wp63', true, { frozenTurns: 1 });
    s.board[6][5] = createPiece('p', 'w', 'wp65', true, { frozenTurns: 1 });
    s.board[6][0] = createPiece('r', 'b', 'br_cut'); // covers rank 6 so King can't step to e2
    s.board[0][4] = createPiece('r', 'b', 'br_chk'); // checks along e-file
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][1] = createPiece('jigglypuff', 'w', 'wjg');
    s.status = 'check';

    const res = chooseAIMove(s, { difficulty: 'standard' });
    assert.equal(res.move?.kind, 'move');
    assert.deepEqual(res.move?.from, { r: 4, c: 1 });
    assert.equal(res.move?.to.c, 4);
    assert.ok(res.move.to.r >= 1 && res.move.to.r <= 6);
  });

  it('uses Graveler push to auto-promote a frozen Rook-threatened 7th-rank pawn to Queen', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[1][2] = createPiece('graveler', 'w', 'wgv');
    s.board[1][3] = createPiece('p', 'w', 'wp_promo', true, { frozenTurns: 1 });
    s.board[1][7] = createPiece('r', 'b', 'br_threat'); // threatens frozen pawn on rank 7

    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'graveler_push');
    assert.equal(isGravelerPromoPush(s, res.move), true);
    assert.deepEqual(res.move?.target, { r: 1, c: 3 });
    assert.equal(res.move?.to.r, 0);
  });

  it('uses Graveler push to shove an enemy Knight into frozen Grimer mud', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][2] = createPiece('graveler', 'w', 'wgv');
    s.board[4][3] = createPiece('n', 'b', 'bn');
    s.board[4][5] = createPiece('grimer', 'w', 'wgr', true, { frozenTurns: 1 });

    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'graveler_push');
    assert.deepEqual(res.move?.target, { r: 4, c: 3 });
    const afterMud = computeMudGrid(commitMove(s, res.move).state.board);
    assert.equal(afterMud[res.move.to.r][res.move.to.c], true);
  });

  it('moves Grimer adjacent to an enemy Knight to immobilize it in mud', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][1] = createPiece('grimer', 'w', 'wgr');
    s.board[4][3] = createPiece('n', 'b', 'bn');

    const res = chooseAIMove(s, { difficulty: 'master' });
    assert.equal(res.move?.kind, 'move');
    assert.deepEqual(res.move?.from, { r: 4, c: 1 });
    assert.equal(Math.max(Math.abs(res.move.to.r - 4), Math.abs(res.move.to.c - 3)), 1);
    assert.equal(computeMudGrid(commitMove(s, res.move).state.board)[4][3], true);
  });

  it('uses Pikachu recursive chain lightning to KO an enemy cluster without self-zapping', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wpk');
    s.board[3][4] = createPiece('p', 'b', 'bp1', true, { hp: 1 });
    s.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    s.board[1][4] = createPiece('r', 'b', 'br', true, { hp: 1 });

    const res = planAITurn(s, { aiColor: 'w', difficulty: 'standard' });
    assert.equal(res.action, 'move');
    assert.equal(res.move?.kind, 'pikachu_attack');
    assert.deepEqual(res.move?.target, { r: 3, c: 4 });
  });

  it('refuses Pikachu chain lightning when it would KO its own Queen or King', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wpk');
    s.board[3][4] = createPiece('p', 'b', 'bp1');
    s.board[2][4] = createPiece('q', 'w', 'wq', true, { hp: 1 });

    const res = chooseAIMove(s, { difficulty: 'standard' });
    assert.notEqual(res.move?.kind, 'pikachu_attack');
  });

  it('uses Charmander L-shape fire over friendly Jigglypuff blockers without moving', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('charmander', 'w', 'wch');
    // Surround Charmander with friendly Jigglypuffs so it cannot walk and nothing else captures Queen
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        s.board[4 + dr][4 + dc] = createPiece('jigglypuff', 'w', `wb_${dr}_${dc}`, true, { frozenTurns: 1 });
      }
    }
    s.board[2][5] = createPiece('q', 'b', 'bq', true, { hp: 1 });

    const res = chooseAIMove(s, { difficulty: 'standard' });
    assert.equal(res.move?.kind, 'charmander_attack');
    assert.deepEqual(res.move?.from, { r: 4, c: 4 });
    assert.deepEqual(res.move?.target, { r: 2, c: 5 });
    const after = commitMove(s, res.move).state;
    assert.equal(after.board[4][4]?.type, 'charmander');
    assert.equal(after.board[2][5], null);
  });
});

describe('AI Lifelines (Contest Move, 50:50) & Deadlock Settlement', () => {
  it('contests immediate checkmate when opponent had alternative legal moves', () => {
    const mateSetup = blankState('b');
    mateSetup.board[7][0] = createPiece('k', 'w', 'wk');
    mateSetup.board[0][7] = createPiece('k', 'b', 'bk');
    mateSetup.board[1][1] = createPiece('r', 'b', 'br_prot');
    mateSetup.board[4][1] = createPiece('q', 'b', 'bq_mate');
    const mateRes = commitMove(mateSetup, { kind: 'move', from: { r: 4, c: 1 }, to: { r: 6, c: 1 } });
    assert.equal(mateRes.ok, true);
    assert.equal(mateRes.state.status, 'checkmate');
    assert.ok(generateLegalMoves(mateSetup).length > 1);

    const decision = shouldAIContestMove(mateRes.state, 'w');
    assert.equal(decision.shouldContest, true);
    assert.equal(decision.reason, 'checkmate');

    const planned = planAITurn(mateRes.state, { aiColor: 'w' });
    assert.equal(planned.action, 'contest');
  });

  it('skips Contest Move when the checkmate was the opponent sole legal move', () => {
    const oneMovePre = blankState('b');
    oneMovePre.board[0][7] = createPiece('k', 'b', 'bk');
    oneMovePre.board[1][7] = createPiece('p', 'b', 'bp1', true, { frozenTurns: 1 });
    oneMovePre.board[1][6] = createPiece('p', 'b', 'bp2', true, { frozenTurns: 1 });
    // White Rook on a8 checks bk on h8; Black's ONLY legal move is blocking with the Queen on g8
    oneMovePre.board[0][0] = createPiece('r', 'w', 'wr_chk');
    oneMovePre.board[4][6] = createPiece('q', 'b', 'bq_only');
    oneMovePre.board[7][0] = createPiece('k', 'w', 'wk');
    oneMovePre.status = 'check';
    assert.equal(generateLegalMoves(oneMovePre).length, 1);

    const post = blankState('w');
    post.board[7][0] = createPiece('k', 'w', 'wk');
    post.board[0][7] = createPiece('k', 'b', 'bk');
    post.status = 'checkmate';
    post.winner = 'b';
    post.pendingContestOffer = true;
    post.lastMove = { kind: 'move', from: { r: 4, c: 6 }, to: { r: 0, c: 6 } };
    post.preLastMoveSnapshot = oneMovePre;

    const decision = shouldAIContestMove(post, 'w');
    assert.equal(decision.shouldContest, false);
    assert.equal(decision.reason, 'sole_move');
  });

  it('contests an uncompensated Queen loss but skips equal recapturable Queen trades and minor swings', () => {
    // 1) Uncompensated Queen loss
    const lossPre = blankState('b');
    lossPre.board[7][7] = createPiece('k', 'w', 'wk');
    lossPre.board[0][7] = createPiece('k', 'b', 'bk');
    lossPre.board[4][4] = createPiece('q', 'w', 'wq');
    lossPre.board[4][0] = createPiece('r', 'b', 'br');
    const lossRes = commitMove(lossPre, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } });
    assert.equal(lossRes.ok, true);
    const lossDecision = shouldAIContestMove(lossRes.state, 'w');
    assert.equal(lossDecision.shouldContest, true);
    assert.equal(lossDecision.reason, 'major_loss');

    // 2) Equal recapturable Queen trade
    const tradePre = blankState('b');
    tradePre.board[7][7] = createPiece('k', 'w', 'wk');
    tradePre.board[0][7] = createPiece('k', 'b', 'bk');
    tradePre.board[4][4] = createPiece('q', 'w', 'wq');
    tradePre.board[4][0] = createPiece('q', 'b', 'bq');
    tradePre.board[6][4] = createPiece('r', 'w', 'wr_recap');
    const tradeRes = commitMove(tradePre, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } });
    assert.equal(tradeRes.ok, true);
    const tradeDecision = shouldAIContestMove(tradeRes.state, 'w');
    assert.equal(tradeDecision.shouldContest, false);
    assert.equal(tradeDecision.reason, 'recapturable');

    // 3) Minor swing (pawn capture)
    const minorPre = blankState('b');
    minorPre.board[7][7] = createPiece('k', 'w', 'wk');
    minorPre.board[0][7] = createPiece('k', 'b', 'bk');
    minorPre.board[4][4] = createPiece('p', 'w', 'wp');
    minorPre.board[3][3] = createPiece('p', 'b', 'bp');
    const minorRes = commitMove(minorPre, { kind: 'capture', from: { r: 3, c: 3 }, to: { r: 4, c: 4 } });
    const minorDecision = shouldAIContestMove(minorRes.state, 'w');
    assert.equal(minorDecision.shouldContest, false);
    assert.equal(minorDecision.reason, 'minor_swing');

    // 4) Spent contest lifeline
    const spent = { ...lossRes.state, lifelines: { w: { ...lossRes.state.lifelines.w, contest: true }, b: { ...lossRes.state.lifelines.b } } };
    assert.equal(shouldAIContestMove(spent, 'w').shouldContest, false);
    assert.equal(shouldAIContestMove(spent, 'w').reason, 'unavailable');
  });

  it('triggers 50:50 on check, low-HP King, threatened high-value piece, and middlegame attack', () => {
    // In check
    const chk = blankState('w');
    chk.board[7][4] = createPiece('k', 'w', 'wk');
    chk.board[0][4] = createPiece('r', 'b', 'br');
    chk.board[0][7] = createPiece('k', 'b', 'bk');
    chk.status = 'check';
    assert.deepEqual(shouldAIUseFiftyFifty(chk, 'w'), { shouldUse: true, reason: 'in_check' });

    // Low HP King
    const lowHp = blankState('w');
    lowHp.board[7][0] = createPiece('k', 'w', 'wk', true, { hp: 1 });
    lowHp.board[0][7] = createPiece('k', 'b', 'bk');
    lowHp.board[0][0] = createPiece('p', 'b', 'bp1');
    lowHp.board[0][1] = createPiece('p', 'b', 'bp2');
    assert.deepEqual(shouldAIUseFiftyFifty(lowHp, 'w'), { shouldUse: true, reason: 'king_low_hp' });

    // Threatened high-value piece (Queen)
    const threat = blankState('w');
    threat.board[7][7] = createPiece('k', 'w', 'wk');
    threat.board[4][4] = createPiece('q', 'w', 'wq');
    threat.board[0][7] = createPiece('k', 'b', 'bk');
    threat.board[4][0] = createPiece('r', 'b', 'br');
    threat.board[1][0] = createPiece('p', 'b', 'bp1');
    threat.board[1][1] = createPiece('p', 'b', 'bp2');
    assert.deepEqual(shouldAIUseFiftyFifty(threat, 'w'), { shouldUse: true, reason: 'protect_high_value' });

    // Middlegame attack
    const mid = blankState('w');
    mid.fullMoveNumber = 7;
    mid.board[7][7] = createPiece('k', 'w', 'wk');
    mid.board[2][3] = createPiece('n', 'w', 'wn_adv');
    mid.board[0][7] = createPiece('k', 'b', 'bk');
    for (let c = 0; c < 5; c++) mid.board[1][c] = createPiece('p', 'b', `bp_${c}`);
    assert.deepEqual(shouldAIUseFiftyFifty(mid, 'w'), { shouldUse: true, reason: 'middlegame_attack' });

    // Too few targets & spent
    const few = blankState('w');
    few.board[7][7] = createPiece('k', 'w', 'wk');
    few.board[0][7] = createPiece('k', 'b', 'bk');
    assert.deepEqual(shouldAIUseFiftyFifty(few, 'w'), { shouldUse: false, reason: 'too_few_targets' });

    const spent = { ...chk, lifelines: { w: { ...chk.lifelines.w, fiftyFifty: true }, b: { ...chk.lifelines.b } } };
    assert.deepEqual(shouldAIUseFiftyFifty(spent, 'w'), { shouldUse: false, reason: 'unavailable' });

    // Full planAITurn 50:50 -> freeze floor(N/2) -> follow-up move without re-using 50:50
    const p1 = planAITurn(mid, { aiColor: 'w' });
    assert.equal(p1.action, 'fiftyFifty');
    const ffRes = applyFiftyFifty(mid, 'w');
    assert.equal(ffRes.ok, true);
    assert.equal(ffRes.frozenSquares.length, Math.floor(6 / 2));
    const p2 = planAITurn(ffRes.state, { aiColor: 'w' });
    assert.equal(p2.action, 'move');
    assert.ok(p2.move);
    assert.equal(ffRes.state.lifelines.w.callFriend, false);
  });

  it('settles stalemate/deadlock only when allowSettlement is enabled', () => {
    const stale = blankState('w');
    stale.status = 'stalemate';
    assert.equal(shouldAISettleDeadlock(stale), true);
    assert.equal(planAITurn(stale, { aiColor: 'w', allowSettlement: true }).action, 'settle');
    assert.equal(planAITurn(stale, { aiColor: 'w', allowSettlement: false }).action, 'none');

    const clock = blankState('w');
    clock.board[7][7] = createPiece('k', 'w', 'wk');
    clock.board[0][7] = createPiece('k', 'b', 'bk');
    clock.halfMoveClock = 24;
    assert.equal(shouldAISettleDeadlock(clock), true);
    assert.equal(planAITurn(clock, { aiColor: 'w', allowSettlement: true }).action, 'settle');
    assert.equal(planAITurn(clock, { aiColor: 'w', allowSettlement: false }).action, 'move');

    const lowMat = blankState('w');
    lowMat.board[7][7] = createPiece('k', 'w', 'wk');
    lowMat.board[0][7] = createPiece('k', 'b', 'bk');
    lowMat.fullMoveNumber = 14;
    lowMat.hands = { w: [], b: [] };
    assert.equal(shouldAISettleDeadlock(lowMat), true);
  });
});
