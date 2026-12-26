import assert from 'assert';
import {
  applyFiftyFifty,
  canContestLastMove,
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
  generateLegalMoves,
  getLegalDeployMovesForCard,
  getLegalMovesForSquare,
  isKingInCheck,
  resolveContestResult,
} from '../src/engine/gameEngine.js';
import { findBestMove } from '../src/engine/aiEngine.js';
import { computeAIShot, simulateShotHeadless } from '../src/penalty/penalty3d.js';

function testInitialHPAndCards() {
  const s = createInitialState();
  assert.strictEqual(s.hands.w.length, 5, 'White starts with 5 pokemon cards');
  assert.strictEqual(s.hands.b.length, 5, 'Black starts with 5 pokemon cards');
  for (let c = 0; c < 8; c++) {
    assert.strictEqual(s.board[6][c].hp, 4, 'White pawn has 4 HP');
    assert.strictEqual(s.board[1][c].hp, 4, 'Black pawn has 4 HP');
    assert.strictEqual(s.board[7][c].hp, 2, 'White back-rank piece has 2 HP');
    assert.strictEqual(s.board[0][c].hp, 2, 'Black back-rank piece has 2 HP');
  }
  console.log('✓ Initial HP (Pawn=4, Others=2) & 5 Pokémon cards');
}

function testPokemonDeployOnlyOnFirstRowEmpty() {
  const s = createInitialState();
  assert.strictEqual(getLegalDeployMovesForCard(s, 'pikachu').length, 0, 'Full rank 1 cannot deploy');
  s.board[7][3] = null; // vacate d1
  const deploys = getLegalDeployMovesForCard(s, 'pikachu');
  assert.strictEqual(deploys.length, 1);
  assert.deepStrictEqual(deploys[0].to, { r: 7, c: 3 });
  const res = commitMove(s, deploys[0]);
  assert.ok(res.ok);
  assert.strictEqual(res.state.board[7][3].type, 'pikachu');
  assert.strictEqual(res.state.board[7][3].hp, 2);
  assert.strictEqual(res.state.hands.w.includes('pikachu'), false);
  console.log('✓ Pokémon deployment strictly on empty first-row squares');
}

function testJigglypuffNonAttacking() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[4][4] = createPiece('jigglypuff', 'w', 'wj');
  s.board[4][6] = createPiece('p', 'b', 'bp');
  const moves = getLegalMovesForSquare(s, 4, 4);
  assert.ok(moves.some((m) => m.to.r === 4 && m.to.c === 5), 'Can slide to empty f4');
  assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 6), 'Cannot capture g4');
  assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 7), 'Blocked by enemy piece');
  console.log('✓ Jigglypuff slides like Queen and cannot attack');
}

function testGravelerPush() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[4][4] = createPiece('graveler', 'w', 'wg');
  s.board[3][4] = createPiece('p', 'b', 'bp');
  const moves = getLegalMovesForSquare(s, 4, 4);
  const pushMove = moves.find((m) => m.kind === 'graveler_push' && m.target.r === 3 && m.target.c === 4 && m.to.r === 2 && m.to.c === 4);
  assert.ok(pushMove, 'Graveler can push adjacent enemy pawn north to empty cell');
  const res = commitMove(s, pushMove);
  assert.ok(res.ok);
  assert.strictEqual(res.state.board[3][4], null);
  assert.strictEqual(res.state.board[2][4].type, 'p');
  assert.strictEqual(res.state.board[4][4].type, 'graveler', 'Graveler stays on its cell when pushing');
  console.log('✓ Graveler moves adjacent and pushes adjacent pieces into empty squares');
}

function testGrimerMudAura() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[4][4] = createPiece('grimer', 'b', 'bg');
  s.board[4][3] = createPiece('q', 'w', 'wq'); // muddy
  s.board[3][3] = createPiece('n', 'w', 'wn'); // muddy

  const mud = computeMudGrid(s.board);
  assert.strictEqual(mud[4][3], true);
  assert.strictEqual(mud[3][3], true);
  assert.strictEqual(mud[4][4], false, 'Grimer cell itself is not muddy');
  assert.strictEqual(mud[2][2], false, 'Distant cell is clean');

  const qMoves = getLegalMovesForSquare(s, 4, 3);
  assert.ok(qMoves.every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1), 'Muddy Queen max 1 step');
  const nMoves = getLegalMovesForSquare(s, 3, 3);
  assert.ok(nMoves.every((m) => Math.max(Math.abs(m.to.r - 3), Math.abs(m.to.c - 3)) === 1), 'Muddy Knight crawls 1 step');

  // Move Grimer away -> mud clears
  s.turn = 'b';
  const grimerMove = getLegalMovesForSquare(s, 4, 4).find((m) => m.to.r === 5 && m.to.c === 5);
  const res = commitMove(s, grimerMove);
  const qMovesAfter = getLegalMovesForSquare(res.state, 4, 3);
  assert.ok(qMovesAfter.some((m) => m.to.c === 0), 'Queen slides freely once Grimer moves away');
  console.log('✓ Grimer dynamic mud restricts adjacent pieces and clears when Grimer moves');
}

function testPikachuElectricSplash() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[4][4] = createPiece('pikachu', 'w', 'wp'); // e4
  s.board[3][4] = createPiece('p', 'b', 'bp'); // e5 (4 HP)
  s.board[3][3] = createPiece('n', 'b', 'bn'); // d5 (2 HP)
  s.board[3][5] = createPiece('r', 'b', 'br', true, { hp: 1 }); // f5 (1 HP -> dies!)
  s.board[4][5] = createPiece('p', 'w', 'wpf'); // f4 (friendly -> loses 1 HP!)

  const moves = getLegalMovesForSquare(s, 4, 4);
  const shock = moves.find((m) => m.kind === 'pikachu_attack' && m.target.r === 3 && m.target.c === 4);
  assert.ok(shock, 'Pikachu can shock adjacent e5');
  const res = commitMove(s, shock);
  assert.ok(res.ok);
  assert.strictEqual(res.state.board[4][4].type, 'pikachu', 'Pikachu stays in place');
  assert.strictEqual(res.state.board[4][4].hp, 2, 'Pikachu does NOT conduct electricity');
  assert.strictEqual(res.state.board[3][4].hp, 3, 'Enemy Pawn drops 4 -> 3 HP');
  assert.strictEqual(res.state.board[3][3].hp, 1, 'Adjacent enemy Knight drops 2 -> 1 HP');
  assert.strictEqual(res.state.board[3][5], null, '1-HP Rook dies from splash');
  assert.strictEqual(res.state.board[4][5].hp, 3, 'Friendly Pawn adjacent to target also loses 1 HP');
  console.log('✓ Pikachu stays in place, damages target + all adjacent (friendly & enemy), self immune');
}

function testCharmanderDiagramAndAttack() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[4][3] = createPiece('charmander', 'w', 'wc'); // d4
  s.board[3][3] = createPiece('p', 'w', 'blocker'); // blocks ortho north, should NOT block L-shape fire
  s.board[2][4] = createPiece('n', 'b', 'bn'); // e6 (L-shape)

  const moves = getLegalMovesForSquare(s, 4, 3);
  assert.ok(moves.some((m) => m.kind === 'move' && m.to.r === 4 && m.to.c === 1), 'Walks 2 west');
  assert.ok(!moves.some((m) => m.kind === 'move' && m.to.r === 3 && m.to.c === 2), 'Does NOT walk diagonally');
  const fire = moves.find((m) => m.kind === 'charmander_attack' && m.target.r === 2 && m.target.c === 4);
  assert.ok(fire, 'Fires L-shape over blocker');
  const res = commitMove(s, fire);
  assert.ok(res.ok);
  assert.strictEqual(res.state.board[4][3].type, 'charmander', 'Charmander stays in place');
  assert.strictEqual(res.state.board[2][4].hp, 1, 'Enemy Knight loses 1 HP');
  console.log('✓ Charmander exact orthogonal walk + L-shape ranged fire attack');
}

function testFiftyFiftyFreeze() {
  const s = createInitialState();
  const res = applyFiftyFifty(s, 'w', () => 0.2);
  assert.ok(res.ok);
  assert.strictEqual(res.frozenSquares.length, 8, 'Freezes exactly half of 16 opponent pieces (8)');
  assert.strictEqual(res.state.lifelines.w.fiftyFifty, true);
  // Make white move, then verify black frozen pieces remain frozen on black's turn, then thaw after black moves
  const wm = generateLegalMoves(res.state).find((m) => m.from && m.from.r === 6 && m.from.c === 4);
  const afterW = commitMove(res.state, wm).state;
  const { r: fr, c: fc } = res.frozenSquares[0];
  assert.strictEqual(getLegalMovesForSquare(afterW, fr, fc).length, 0, 'Frozen black piece cannot move');
  const bm = generateLegalMoves(afterW)[0];
  const afterB = commitMove(afterW, bm).state;
  assert.strictEqual(afterB.board[fr][fc].frozenTurns, 0, 'Unfreezes after opponent turn finishes');
  console.log('✓ 50:50 lifeline freezes half of opponent pieces for exactly 1 turn');
}

function testContestMoveAndCheckmate() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][0] = createPiece('k', 'w', 'wk');
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[6][2] = createPiece('q', 'b', 'bq'); // will deliver mate on b2
  s.board[3][1] = createPiece('r', 'b', 'br'); // guards b2 along b-file
  s.turn = 'b';
  const mateMove = { kind: 'move', from: { r: 6, c: 2 }, to: { r: 6, c: 1 } };
  const r1 = commitMove(s, mateMove);
  assert.ok(r1.ok);
  assert.strictEqual(r1.state.status, 'checkmate');
  assert.strictEqual(canContestLastMove(r1.state, 'w'), true, 'Can contest even checkmate!');
  const reverted = resolveContestResult(r1.state, 'w', true);
  assert.strictEqual(reverted.status === 'active' || reverted.status === 'check', true);
  assert.strictEqual(reverted.lifelines.w.contest, true);
  assert.ok(reverted.bannedMoveKey, 'Reversed move is banned on retry');
  const retryMoves = generateLegalMoves(reverted);
  assert.ok(retryMoves.every((m) => !(m.from?.r === 6 && m.from?.c === 2 && m.to?.r === 6 && m.to?.c === 1)));
  console.log('✓ Contest Move reverses previous move (including Checkmate!) and bans retry');
}

function testOneHpKingCheckByCharmander() {
  const s = createInitialState();
  s.board = createEmptyBoard();
  s.board[7][4] = createPiece('k', 'w', 'wk', true, { hp: 1 });
  s.board[0][4] = createPiece('k', 'b', 'bk');
  s.board[5][3] = createPiece('charmander', 'b', 'bc'); // L-shape attacks e1!
  assert.strictEqual(isKingInCheck(s, 'w'), true, '1-HP King threatened by Charmander fire is in check');
  console.log('✓ 1-HP King check detection against Charmander fire');
}

function testDepth10AI() {
  const s = createInitialState();
  s.board[7][3] = null; // open slot so Pokémon deploy branch is also evaluated
  const t0 = Date.now();
  const res = findBestMove(s, { minDepth: 10, maxDepth: 10, maxTimeMs: 6000 });
  const dt = Date.now() - t0;
  assert.ok(res.move, 'AI returned a valid move');
  assert.ok(res.depth >= 10, `AI reached depth ${res.depth} >= 10`);
  console.log(`✓ Depth-10 AI search succeeded: depth=${res.depth}, nodes=${res.nodes}, time=${dt}ms`);
}

function testChapayevPhysicsAndAI() {
  // 1. Fired moderate pawn stays on the board and is marked used
  const moderate = simulateShotHeadless({ pawnX: -2.0, kingX: 2.5, vx: 0, vz: -8.0, spin: 4.0 });
  assert.strictEqual(moderate.scored, false, 'Miss leaves King standing without scoring');
  assert.strictEqual(moderate.pawn.used, true, 'Fired pawn is marked used');
  assert.strictEqual(moderate.pawn.offBoard, false, 'Moderate shot pawn stays on board');
  assert.strictEqual(moderate.king.toppled, false, 'Untouched King remains upright');
  assert.strictEqual(moderate.king.offBoard, false, 'Untouched King stays on board');

  // 2. Weak grazing tap nudges King (-3.2 -> ~-3.97) without knocking it over/off -> no score
  const nudge = simulateShotHeadless({ pawnX: 0, kingX: 0, vx: 0, vz: -9.0 });
  assert.strictEqual(nudge.scored, false, 'Weak tap that leaves King standing does not score');
  assert.ok(nudge.king.z < -3.3, 'King visibly slid from the nudge');
  assert.strictEqual(nudge.king.toppled, false, 'King remains standing after weak nudge');
  assert.strictEqual(nudge.king.offBoard, false, 'King remains on board after weak nudge');

  // 3. Strong direct hit knocks King down or off the board -> scores!
  const strong = simulateShotHeadless({ pawnX: 0, kingX: 0, vx: 0, vz: -22.0, spin: 2.5 });
  assert.strictEqual(strong.scored, true, 'Strong direct hit knocks King down or off board');
  assert.ok(strong.king.toppled || strong.king.offBoard, 'King either toppled or went off board');

  // 4. AI shots reach the King row and achieve a fair knock-off rate (25%-85% across 40 trials)
  let seed = 1234567;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let aiHits = 0;
  const trials = 40;
  for (let i = 0; i < trials; i++) {
    const kx = -2.8 + rng() * 5.6;
    const pawns = [-2.8, -1.4, 0, 1.4, 2.8].map((x, idx) => ({
      idx, x, z: 3.2, radius: 0.36, used: false, offBoard: false,
    }));
    const shot = computeAIShot(pawns, { x: kx, z: -3.2 }, rng);
    assert.ok(shot, 'AI computed a valid shot');
    const sim = simulateShotHeadless({
      pawnX: pawns[shot.pawnIndex].x,
      kingX: kx,
      kingZ: -3.2,
      vx: shot.vx,
      vz: shot.vz,
      spin: shot.spin,
    });
    if (sim.scored) aiHits++;
  }
  const hitRate = aiHits / trials;
  assert.ok(hitRate >= 0.25 && hitRate <= 0.85, `Expected fair AI knock-off rate in [0.25, 0.85], got ${hitRate}`);
  console.log(`✓ Chapayev 3D physics: persistent pawns, knock-off scoring & AI hit rate (${aiHits}/${trials} = ${Math.round(hitRate * 100)}%)`);
}

testInitialHPAndCards();
testPokemonDeployOnlyOnFirstRowEmpty();
testJigglypuffNonAttacking();
testGravelerPush();
testGrimerMudAura();
testPikachuElectricSplash();
testCharmanderDiagramAndAttack();
testFiftyFiftyFreeze();
testContestMoveAndCheckmate();
testOneHpKingCheckByCharmander();
testChapayevPhysicsAndAI();
testDepth10AI();
console.log('\nAll 12 PokéChess Arena engine, physics & AI tests passed!');
