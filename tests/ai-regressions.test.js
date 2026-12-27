import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFiftyFifty,
  cloneState,
  commitMove,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getMoveKey,
  getPikachuAffectedSquares,
  isKingInCheck,
  resolveContestResult,
} from '../src/engine/gameEngine.js';
import { chooseAIMove, planAITurn } from '../src/engine/aiPlayer.js';
import { getCallFriendAdvice } from '../src/engine/callFriendAdvisor.js';
import { searchBestMove } from '../src/engine/aiSearch.js';
import { handleWorkerTask } from '../src/engine/aiWorker.js';
import { computeMoveAnimation } from '../src/engine/moveAnimation.js';
import { Penalty3D } from '../src/penalty/penalty3d.js';

function blankState(turn = 'w') {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.hands = { w: [], b: [] };
  s.castling = { wK: false, wQ: false, bK: false, bQ: false };
  s.turn = turn;
  return s;
}

function assertLegalAction(state, decision) {
  if (decision.action === 'move') {
    assert.ok(decision.move, 'Expected non-null move');
    const legalKeys = new Set(generateLegalMoves(state).map(getMoveKey));
    assert.ok(legalKeys.has(getMoveKey(decision.move)), `AI picked illegal move: ${getMoveKey(decision.move)}`);
  } else {
    assert.ok(['fiftyFifty', 'contest', 'settle', 'none'].includes(decision.action));
  }
}

describe('AI Stall, Deadline & Worker Protocol Regressions (43a3f6a Fixes)', () => {
  it('completes full-board midgame turns at move 4, 6, and 8 quickly without using Call a Friend', () => {
    for (const fullMove of [4, 6, 8]) {
      // Develop pieces, vacate d1 & d8, and deploy Pokémon so >=3 tactical moves and Pokémon exist on board
      let s = createInitialState();
      const applyChecked = (move) => {
        const res = commitMove(s, move);
        assert.equal(res.ok, true, `Setup move failed: ${JSON.stringify(move)}`);
        s = res.state;
      };
      applyChecked({ kind: 'move', from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, doublePush: true });
      applyChecked({ kind: 'move', from: { r: 1, c: 4 }, to: { r: 3, c: 4 }, doublePush: true });
      applyChecked({ kind: 'move', from: { r: 7, c: 3 }, to: { r: 3, c: 7 } });
      applyChecked({ kind: 'move', from: { r: 0, c: 3 }, to: { r: 2, c: 5 } });
      applyChecked({ kind: 'move', from: { r: 7, c: 6 }, to: { r: 5, c: 5 } });
      applyChecked({ kind: 'deploy', pokemonType: 'pikachu', to: { r: 0, c: 3 } });
      applyChecked({ kind: 'deploy', pokemonType: 'charmander', to: { r: 7, c: 3 } });
      s.fullMoveNumber = fullMove;
      // Disable 50:50 so search path is exercised on every fullMove
      s.lifelines.b.fiftyFifty = true;

      for (const difficulty of ['standard', 'master']) {
        const t0 = Date.now();
        const decision = planAITurn(s, { aiColor: 'b', difficulty });
        const elapsed = Date.now() - t0;
        assert.ok(elapsed < 2800, `Expected ${difficulty} move ${fullMove} < 2800ms, got ${elapsed}ms`);
        assertLegalAction(s, decision);
        assert.equal(s.lifelines.w.callFriend, false);
        assert.equal(s.lifelines.b.callFriend, false);
      }
    }
  });

  it('never picks fail-low blunder moves when PVS zero-window search runs with randomness > 0', () => {
    const ch = blankState('w');
    ch.board[7][7] = createPiece('k', 'w', 'wk');
    ch.board[0][7] = createPiece('k', 'b', 'bk');
    ch.board[4][4] = createPiece('charmander', 'w', 'wch');
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        ch.board[4 + dr][4 + dc] = createPiece('jigglypuff', 'w', `wb_${dr}_${dc}`, true, { frozenTurns: 1 });
      }
    }
    ch.board[2][5] = createPiece('q', 'b', 'bq', true, { hp: 1 });

    for (let trial = 0; trial < 15; trial++) {
      const res = searchBestMove(ch, { minDepth: 3, maxDepth: 4, maxTimeMs: 1000, randomness: 30 });
      assert.equal(res.move?.kind, 'charmander_attack', `Trial ${trial} picked blunder ${getMoveKey(res.move)}`);
    }
  });

  it('enforces hardMaxTimeMs ceiling even when minDepth is unreachable quickly', () => {
    const t0 = Date.now();
    const res = searchBestMove(createInitialState(), {
      minDepth: 12,
      maxDepth: 12,
      maxTimeMs: 40,
      hardMaxTimeMs: 160,
    });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 600, `Expected hardDeadline exit < 600ms, got ${elapsed}ms`);
    assert.ok(res.move);
    const legalKeys = new Set(generateLegalMoves(createInitialState()).map(getMoveKey));
    assert.ok(legalKeys.has(getMoveKey(res.move)));
  });

  it('completes Move-1 full 32-piece Call a Friend Depth-10 search within 10s', () => {
    const start = createInitialState();
    const t0 = Date.now();
    const advice = getCallFriendAdvice(start, {
      minDepth: 10,
      maxDepth: 10,
      maxTimeMs: 4200,
    });
    const elapsed = Date.now() - t0;
    assert.ok(advice.move);
    assert.ok(advice.depth >= 10, `Expected depth >= 10, got ${advice.depth}`);
    assert.ok(elapsed < 10000, `Expected Move-1 Call a Friend < 10000ms, got ${elapsed}ms`);
  });

  it('preserves preLastMoveSnapshot across JSON clone and handles worker tasks independently', () => {
    const lossPre = blankState('b');
    lossPre.board[7][7] = createPiece('k', 'w', 'wk');
    lossPre.board[0][7] = createPiece('k', 'b', 'bk');
    lossPre.board[4][4] = createPiece('q', 'w', 'wq');
    lossPre.board[4][0] = createPiece('r', 'b', 'br');
    const lossRes = commitMove(lossPre, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } });

    const serialized = JSON.parse(JSON.stringify(cloneState(lossRes.state, true)));
    assert.ok(serialized.preLastMoveSnapshot, 'Expected snapshot to survive JSON serialization');

    const aiMsgs = [];
    handleWorkerTask(
      { task: 'ai_turn', requestId: 7, state: serialized, options: { aiColor: 'w' } },
      (m) => aiMsgs.push(m),
    );
    const doneAi = aiMsgs.find((m) => m.type === 'done');
    assert.ok(doneAi);
    assert.equal(doneAi.requestId, 7);
    assert.equal(doneAi.task, 'ai_turn');
    assert.equal(doneAi.action, 'contest');

    // Separate human advisor task preserves its own requestId and reaches depth >= 10
    const advisorState = createInitialState();
    advisorState.board[7][3] = null;
    const advMsgs = [];
    handleWorkerTask(
      {
        task: 'call_friend',
        requestId: 42,
        state: JSON.parse(JSON.stringify(cloneState(advisorState, false))),
        options: { minDepth: 10, maxDepth: 10, maxTimeMs: 6000 },
      },
      (m) => advMsgs.push(m),
    );
    assert.ok(advMsgs.some((m) => m.type === 'progress' && m.requestId === 42));
    const doneAdv = advMsgs.find((m) => m.type === 'done');
    assert.ok(doneAdv);
    assert.equal(doneAdv.requestId, 42);
    assert.equal(doneAdv.task, 'call_friend');
    assert.ok(doneAdv.depth >= 10);
  });

  it('emits structured error message on corrupt worker payload without throwing', () => {
    const msgs = [];
    assert.doesNotThrow(() => {
      handleWorkerTask(
        {
          task: 'ai_turn',
          requestId: 99,
          state: { board: null, status: 'active', turn: 'w', lifelines: { w: {}, b: {} }, hands: { w: [], b: [] } },
        },
        (m) => msgs.push(m),
      );
    });
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].type, 'error');
    assert.equal(msgs[0].task, 'ai_turn');
    assert.equal(msgs[0].requestId, 99);
    assert.ok(typeof msgs[0].error === 'string' && msgs[0].error.length > 0);
  });

  it('continues cleanly after both Contest Move win (respecting ban) and Contest Move loss', () => {
    const pre = blankState('b');
    pre.board[7][7] = createPiece('k', 'w', 'wk');
    pre.board[0][7] = createPiece('k', 'b', 'bk');
    pre.board[4][4] = createPiece('q', 'w', 'wq');
    pre.board[4][0] = createPiece('r', 'b', 'br');
    const lossState = commitMove(pre, { kind: 'capture', from: { r: 4, c: 0 }, to: { r: 4, c: 4 } }).state;
    const bannedKey = getMoveKey(lossState.lastMove);

    // 1) AI wins contest -> opponent (Black) must retry and avoid banned move
    const wonState = resolveContestResult(lossState, 'w', true);
    assert.equal(wonState.lifelines.w.contest, true);
    assert.equal(wonState.bannedMoveKey, bannedKey);
    const retryDecision = planAITurn(wonState, { aiColor: wonState.turn, difficulty: 'standard' });
    assertLegalAction(wonState, retryDecision);
    if (retryDecision.action === 'move') {
      assert.notEqual(getMoveKey(retryDecision.move), bannedKey);
    }

    // 2) AI loses non-mate contest -> turn stays White with contest spent, AI plays on immediately
    const lostState = resolveContestResult(lossState, 'w', false);
    assert.equal(lostState.turn, 'w');
    assert.equal(lostState.lifelines.w.contest, true);
    const afterLoss = planAITurn(lostState, { aiColor: 'w', difficulty: 'standard' });
    assert.notEqual(afterLoss.action, 'contest');
    assertLegalAction(lostState, afterLoss);
  });

  it('runs a 16-ply AI vs AI stress loop with legal moves, fast turns, zero Call a Friend, and no double-spent lifelines', () => {
    let s = createInitialState();
    const spentCount = {
      w: { fiftyFifty: 0, contest: 0 },
      b: { fiftyFifty: 0, contest: 0 },
    };
    const tStart = Date.now();
    let plies = 0;
    let contestSimToggle = false;

    for (let step = 0; step < 32 && plies < 16; step++) {
      if (['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(s.status)) break;
      const aiColor = s.turn;
      const decision = planAITurn(s, { aiColor, difficulty: 'standard', allowSettlement: true });
      assertLegalAction(s, decision);
      assert.equal(s.lifelines.w.callFriend, false, 'White AI must never spend Call a Friend');
      assert.equal(s.lifelines.b.callFriend, false, 'Black AI must never spend Call a Friend');

      if (decision.action === 'contest') {
        assert.equal(s.lifelines[aiColor].contest, false, `${aiColor} AI tried to double-spend contest`);
        spentCount[aiColor].contest += 1;
        contestSimToggle = !contestSimToggle;
        s = resolveContestResult(s, aiColor, contestSimToggle);
        continue;
      }
      if (decision.action === 'fiftyFifty') {
        assert.equal(s.lifelines[aiColor].fiftyFifty, false, `${aiColor} AI tried to double-spend 50:50`);
        spentCount[aiColor].fiftyFifty += 1;
        const ff = applyFiftyFifty(s, aiColor);
        assert.equal(ff.ok, true);
        s = ff.state;
        continue;
      }
      if (decision.action === 'settle' || decision.action === 'none') break;

      const committed = commitMove(s, decision.move);
      assert.equal(committed.ok, true, `Illegal AI move at ply ${plies}`);
      // Verify any opponent freeze applied by aiColor expires once that opponent finishes moving
      s = committed.state;
      let stillFrozenForMover = 0;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const p = s.board[r][c];
          if (p && p.color === aiColor && p.frozenTurns > 0) stillFrozenForMover++;
        }
      }
      assert.equal(stillFrozenForMover, 0, `${aiColor} pieces should thaw after ${aiColor}'s turn completes`);
      plies++;
    }

    const totalElapsed = Date.now() - tStart;
    const endedLegally = ['checkmate', 'stalemate', 'penalty_win'].includes(s.status);
    assert.ok(plies >= 16 || endedLegally, `Expected 16 plies or legal game end, ran ${plies} (status=${s.status})`);
    assert.ok(totalElapsed < 28000, `Expected 16-ply AIvAI < 28s, got ${totalElapsed}ms`);
    assert.ok(spentCount.w.fiftyFifty <= 1 && spentCount.b.fiftyFifty <= 1);
    assert.ok(spentCount.w.contest <= 1 && spentCount.b.contest <= 1);
    assert.equal(s.lifelines.w.callFriend, false);
    assert.equal(s.lifelines.b.callFriend, false);
  });
});

describe('Prior Gameplay Bugs, Move Animations & Penalty Timer Regressions', () => {
  it('handles frozen Queen check bug cleanly with AI search (null-move disabled)', () => {
    const s = blankState('w');
    s.board[6][1] = createPiece('k', 'w', 'wk');
    s.board[6][3] = createPiece('q', 'b', 'bq', true, { frozenTurns: 1 });
    s.board[0][4] = createPiece('k', 'b', 'bk');
    assert.equal(isKingInCheck(s, 'w'), false);

    // Moving King one square toward frozen Queen (6,2) must be legal
    const moves = generateLegalMoves(s);
    assert.ok(moves.some((m) => m.to?.r === 6 && m.to?.c === 2));

    const ai = chooseAIMove(s, { difficulty: 'master' });
    assert.ok(ai.move);
    const legalKeys = new Set(moves.map(getMoveKey));
    assert.ok(legalKeys.has(getMoveKey(ai.move)));
  });

  it('prevents Pikachu from conducting chain lightning across itself', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wpk');
    s.board[4][3] = createPiece('p', 'b', 'bp_left');
    s.board[4][5] = createPiece('p', 'w', 'wp_right'); // separated ONLY by Pikachu

    const affected = getPikachuAffectedSquares(s.board, 4, 3);
    assert.equal(affected.length, 1);
    assert.deepEqual({ r: affected[0].r, c: affected[0].c }, { r: 4, c: 3 });
  });

  it('builds exact computeMoveAnimation descriptors for every move & skill type', () => {
    // 1) Normal move
    const b1 = createEmptyBoard();
    b1[6][4] = createPiece('p', 'w', 'wp');
    const a1 = computeMoveAnimation(b1, { kind: 'move', from: { r: 6, c: 4 }, to: { r: 4, c: 4 } }, {});
    assert.equal(a1.duration, 350);
    assert.equal(a1.movers.length, 1);
    assert.equal(a1.movers[0].isJump, false);
    assert.equal(a1.hiddenSquares.has('4,4'), true);

    // 2) Knight jump (dramatic)
    const b2 = createEmptyBoard();
    b2[7][1] = createPiece('n', 'w', 'wn');
    const a2 = computeMoveAnimation(b2, { kind: 'move', from: { r: 7, c: 1 }, to: { r: 5, c: 2 } }, {}, { dramatic: true });
    assert.equal(a2.duration, 580);
    assert.equal(a2.movers[0].isJump, true);

    // 3) En passant victim at (from.r, to.c)
    const b3 = createEmptyBoard();
    b3[3][4] = createPiece('p', 'w', 'wp');
    const epVictim = createPiece('p', 'b', 'bp');
    const a3 = computeMoveAnimation(
      b3,
      { kind: 'en_passant', from: { r: 3, c: 4 }, to: { r: 2, c: 5 } },
      { captured: [{ ...epVictim, r: 3, c: 5 }] },
    );
    assert.equal(a3.fadingVictims.length, 1);
    assert.deepEqual(a3.fadingVictims[0].at, { r: 3, c: 5 });

    // 4) Castling dual movers (King + Rook)
    const b4 = createEmptyBoard();
    b4[7][4] = createPiece('k', 'w', 'wk');
    b4[7][7] = createPiece('r', 'w', 'wr');
    const a4 = computeMoveAnimation(b4, { kind: 'castle_k', from: { r: 7, c: 4 }, to: { r: 7, c: 6 } }, {});
    assert.equal(a4.movers.length, 2);
    assert.equal(a4.hiddenSquares.has('7,6'), true);
    assert.equal(a4.hiddenSquares.has('7,5'), true);

    const b4q = createEmptyBoard();
    b4q[7][4] = createPiece('k', 'w', 'wk');
    b4q[7][0] = createPiece('r', 'w', 'wr');
    const a4q = computeMoveAnimation(b4q, { kind: 'castle_q', from: { r: 7, c: 4 }, to: { r: 7, c: 2 } }, {});
    assert.equal(a4q.movers.length, 2);
    assert.equal(a4q.hiddenSquares.has('7,2'), true);
    assert.equal(a4q.hiddenSquares.has('7,3'), true);

    // 5) Deploy drop
    const b5 = createEmptyBoard();
    const a5 = computeMoveAnimation(b5, { kind: 'deploy', pokemonType: 'pikachu', to: { r: 7, c: 3 } }, {}, { turnColor: 'w' });
    assert.equal(a5.movers[0].isDeploy, true);
    assert.equal(a5.movers[0].piece.type, 'pikachu');
    assert.equal(a5.hiddenSquares.has('7,3'), true);

    // 6) Graveler push (hides both Graveler origin bumper and pushed destination)
    const b6 = createEmptyBoard();
    b6[4][2] = createPiece('graveler', 'w', 'wgv');
    b6[4][3] = createPiece('p', 'w', 'wp');
    const a6 = computeMoveAnimation(
      b6,
      { kind: 'graveler_push', from: { r: 4, c: 2 }, target: { r: 4, c: 3 }, to: { r: 4, c: 4 } },
      {},
    );
    assert.equal(a6.bumpers.length, 1);
    assert.equal(a6.movers.length, 1);
    assert.equal(a6.hiddenSquares.has('4,2'), true);
    assert.equal(a6.hiddenSquares.has('4,4'), true);

    // 7) Pikachu multi-KO attack (bumper hidden + multiple fadingVictims)
    const b7 = createEmptyBoard();
    b7[4][4] = createPiece('pikachu', 'w', 'wpk');
    const a7 = computeMoveAnimation(
      b7,
      { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } },
      {
        captured: [
          { type: 'p', color: 'b', r: 3, c: 4 },
          { type: 'q', color: 'b', r: 2, c: 4 },
        ],
      },
    );
    assert.equal(a7.bumpers.length, 1);
    assert.equal(a7.hiddenSquares.has('4,4'), true);
    assert.equal(a7.fadingVictims.length, 2);

    // 8) Charmander L-fire (bumper hidden + fire projectile + KO victim)
    const b8 = createEmptyBoard();
    b8[4][4] = createPiece('charmander', 'w', 'wch');
    const a8 = computeMoveAnimation(
      b8,
      { kind: 'charmander_attack', from: { r: 4, c: 4 }, target: { r: 2, c: 5 } },
      { captured: [{ type: 'q', color: 'b', r: 2, c: 5 }] },
    );
    assert.equal(a8.bumpers.length, 1);
    assert.equal(a8.hiddenSquares.has('4,4'), true);
    assert.deepEqual(a8.projectile, { type: 'fire', from: { r: 4, c: 4 }, to: { r: 2, c: 5 } });
    assert.equal(a8.fadingVictims.length, 1);
  });

  it('guards Penalty3D.scheduleAIShot against double scheduling and cancels timer on dispose', async () => {
    let fireCount = 0;
    const mock = {
      disposed: false,
      aiShotScheduled: false,
      aiShotTimer: null,
      phase: 'idle',
      pawns: [{ idx: 0, x: 0, z: 3.2, radius: 0.36, used: false, offBoard: false }],
      king: { x: 0, z: -3.2 },
      animId: null,
      container: { removeEventListener() {} },
      renderer: { dispose() {} },
      onPointerDown() {},
      onPointerMove() {},
      onPointerUp() {},
      onResize() {},
      standUpUnusedPawn() {},
      firePawn() { fireCount++; },
    };

    const prevWin = globalThis.window;
    globalThis.window = { removeEventListener() {} };
    try {
      Penalty3D.prototype.scheduleAIShot.call(mock);
      const firstTimer = mock.aiShotTimer;
      assert.equal(mock.aiShotScheduled, true);
      assert.ok(firstTimer !== null);

      // Calling a second time while scheduled must be ignored
      Penalty3D.prototype.scheduleAIShot.call(mock);
      assert.equal(mock.aiShotTimer, firstTimer);

      // Disposing cancels the timer so firePawn never fires
      Penalty3D.prototype.dispose.call(mock);
      assert.equal(mock.disposed, true);
      assert.equal(mock.aiShotScheduled, false);
      assert.equal(mock.aiShotTimer, null);

      await new Promise((resolve) => setTimeout(resolve, 1020));
      assert.equal(fireCount, 0);
    } finally {
      if (prevWin === undefined) delete globalThis.window;
      else globalThis.window = prevWin;
    }
  });
});
