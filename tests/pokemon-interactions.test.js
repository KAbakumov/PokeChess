import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFiftyFifty,
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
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

describe('Pairwise Pokémon × Pokémon × Skill × Lifeline Interaction Matrix', () => {
  it('Graveler × Grimer: push enemy Knight INTO mud (immobilized), friendly Knight OUT of mud (freed), and push Grimer itself', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('grimer', 'w', 'wg_mud'); // muddies (3..5, 3..5)
    s.board[2][3] = createPiece('graveler', 'w', 'wg_push');
    s.board[2][4] = createPiece('n', 'b', 'bn'); // currently clean at (2,4)
    assert.ok(getLegalMovesForSquare({ ...s, turn: 'b' }, 2, 4).length > 0);

    // Push enemy Knight (2,4) -> (3,4) INTO mud!
    const intoMud = commitMove(s, {
      kind: 'graveler_push',
      from: { r: 2, c: 3 },
      target: { r: 2, c: 4 },
      to: { r: 3, c: 4 },
    });
    assert.ok(intoMud.ok);
    assert.equal(computeMudGrid(intoMud.state.board)[3][4], true);
    assert.equal(getLegalMovesForSquare(intoMud.state, 3, 4).length, 0, 'Enemy Knight immobilized in mud');

    // Push friendly Knight OUT of mud -> immediately regains L-jumps
    const sOut = blankState('w');
    sOut.board[7][0] = createPiece('k', 'w', 'wk');
    sOut.board[0][7] = createPiece('k', 'b', 'bk');
    sOut.board[4][4] = createPiece('grimer', 'b', 'bg');
    sOut.board[3][3] = createPiece('n', 'w', 'wn'); // muddy
    sOut.board[2][3] = createPiece('graveler', 'w', 'wg');
    assert.equal(getLegalMovesForSquare(sOut, 3, 3).length, 0);
    const outMud = commitMove(sOut, {
      kind: 'graveler_push',
      from: { r: 2, c: 3 },
      target: { r: 3, c: 3 },
      to: { r: 2, c: 2 },
    });
    outMud.state.turn = 'w';
    assert.ok(getLegalMovesForSquare(outMud.state, 2, 2).length > 0, 'Knight freed after being pushed out');

    // Push Grimer itself -> mud aura relocates immediately
    const sg = blankState('w');
    sg.board[7][0] = createPiece('k', 'w', 'wk');
    sg.board[0][7] = createPiece('k', 'b', 'bk');
    sg.board[4][4] = createPiece('grimer', 'b', 'bg');
    sg.board[4][3] = createPiece('graveler', 'w', 'wg');
    const pushedG = commitMove(sg, {
      kind: 'graveler_push',
      from: { r: 4, c: 3 },
      target: { r: 4, c: 4 },
      to: { r: 4, c: 5 },
    });
    const m = computeMudGrid(pushedG.state.board);
    assert.equal(m[4][3], false, 'Old square next to Grimer is now clean');
    assert.equal(m[4][6], true, 'New square next to pushed Grimer is now muddy');
  });

  it('Graveler × Pikachu: push piece to bridge a lightning chain OR insert Pikachu insulator to shield', () => {
    // Bridge gap: (4,4) Pikachu, (3,4) bp1, gap at (2,4), (1,4) bq(1 HP). Push bp2 from (2,3) -> (2,4)? Put bp2 at (2,2), Graveler at (2,3)? Easier: bp2 at (3,3), Graveler at (3,2) pushes bp2 (3,3) -> (2,4)? No, 1 cell: (3,4)=bp1, (2,4)=empty, (1,4)=bq(1HP), Graveler at (2,2), bp2 at (2,3) pushes (2,3)->(2,4) bridging!
    const sb = blankState('w');
    sb.board[7][0] = createPiece('k', 'w', 'wk');
    sb.board[0][7] = createPiece('k', 'b', 'bk');
    sb.board[4][4] = createPiece('pikachu', 'w', 'wp');
    sb.board[3][4] = createPiece('p', 'b', 'bp1');
    sb.board[1][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    sb.board[2][3] = createPiece('p', 'b', 'bp2'); // wait (2,3) is diagonally adjacent to BOTH (3,4) and (1,4)! Put bp2 at (2,2) and push to (2,3)!
    sb.board[2][3] = null;
    sb.board[2][2] = createPiece('p', 'b', 'bp2');
    sb.board[2][1] = createPiece('graveler', 'w', 'wg');
    const rBridge = commitMove(sb, {
      kind: 'graveler_push',
      from: { r: 2, c: 1 },
      target: { r: 2, c: 2 },
      to: { r: 2, c: 3 },
    });
    rBridge.state.turn = 'w';
    const rShock = commitMove(rBridge.state, {
      kind: 'pikachu_attack',
      from: { r: 4, c: 4 },
      target: { r: 3, c: 4 },
    });
    assert.equal(rShock.state.board[1][4], null, 'Queen KO after Graveler bridged the lightning chain!');
  });

  it('Graveler × Frozen pieces: unfrozen Graveler can push a frozen piece without prematurely thawing it; frozen Graveler cannot push', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('graveler', 'w', 'wg');
    s.board[3][4] = createPiece('q', 'b', 'bq', true, { frozenTurns: 1 });
    const res = commitMove(s, {
      kind: 'graveler_push',
      from: { r: 4, c: 4 },
      target: { r: 3, c: 4 },
      to: { r: 2, c: 4 },
    });
    assert.ok(res.ok);
    assert.equal(res.state.board[2][4].frozenTurns, 1, 'Enemy frozen piece stays frozen after being pushed');

    s.board[4][4].frozenTurns = 1;
    assert.equal(getLegalMovesForSquare(s, 4, 4).length, 0, 'Frozen Graveler cannot walk or push');
  });

  it('Pikachu & Charmander × Grimer: KOing a 1-HP Grimer clears its mud aura immediately', () => {
    // Pikachu chain KO
    const sp = blankState('w');
    sp.board[7][0] = createPiece('k', 'w', 'wk');
    sp.board[0][7] = createPiece('k', 'b', 'bk');
    sp.board[4][4] = createPiece('pikachu', 'w', 'wp');
    sp.board[3][4] = createPiece('p', 'b', 'bp');
    sp.board[2][4] = createPiece('grimer', 'b', 'bg', true, { hp: 1 });
    assert.equal(computeMudGrid(sp.board)[1][4], true);
    const rp = commitMove(sp, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } });
    assert.equal(rp.state.board[2][4], null);
    assert.equal(computeMudGrid(rp.state.board).flat().some(Boolean), false);

    // Charmander fire KO
    const sc = blankState('w');
    sc.board[7][0] = createPiece('k', 'w', 'wk');
    sc.board[0][7] = createPiece('k', 'b', 'bk');
    sc.board[4][3] = createPiece('charmander', 'w', 'wc');
    sc.board[2][4] = createPiece('grimer', 'b', 'bg', true, { hp: 1 });
    const rc = commitMove(sc, { kind: 'charmander_attack', from: { r: 4, c: 3 }, target: { r: 2, c: 4 } });
    assert.equal(rc.state.board[2][4], null);
    assert.equal(computeMudGrid(rc.state.board).flat().some(Boolean), false);
  });

  it('Pikachu & Charmander × Castling: KOing an unmoved corner Rook revokes castling rights', () => {
    // Pikachu chain KO of h8 Rook
    const sp = blankState('w');
    sp.castling = { wK: false, wQ: false, bK: true, bQ: false };
    sp.board[7][0] = createPiece('k', 'w', 'wk');
    sp.board[0][4] = createPiece('k', 'b', 'bk');
    sp.board[0][7] = createPiece('r', 'b', 'br', false, { hp: 1 });
    sp.board[1][7] = createPiece('p', 'b', 'bp');
    sp.board[2][7] = createPiece('pikachu', 'w', 'wp');
    const rp = commitMove(sp, { kind: 'pikachu_attack', from: { r: 2, c: 7 }, target: { r: 1, c: 7 } });
    assert.equal(rp.state.board[0][7], null);
    assert.equal(rp.state.castling.bK, false);

    // Charmander fire KO of h8 Rook
    const sc = blankState('w');
    sc.castling = { wK: false, wQ: false, bK: true, bQ: false };
    sc.board[7][0] = createPiece('k', 'w', 'wk');
    sc.board[0][4] = createPiece('k', 'b', 'bk');
    sc.board[0][7] = createPiece('r', 'b', 'br', false, { hp: 1 });
    sc.board[2][6] = createPiece('charmander', 'w', 'wc');
    const rc = commitMove(sc, { kind: 'charmander_attack', from: { r: 2, c: 6 }, target: { r: 0, c: 7 } });
    assert.equal(rc.state.board[0][7], null);
    assert.equal(rc.state.castling.bK, false);
  });

  it('Pikachu × Jigglypuff, Graveler & Grimer: other Pokémon DO conduct electricity and lose 1 HP', () => {
    const s = blankState('w');
    s.board[7][0] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp');
    s.board[3][4] = createPiece('jigglypuff', 'b', 'bj');
    s.board[2][4] = createPiece('graveler', 'b', 'bgv');
    s.board[1][4] = createPiece('grimer', 'b', 'bgm');
    s.board[0][4] = createPiece('charmander', 'b', 'bch');
    const res = commitMove(s, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } });
    assert.equal(res.state.board[4][4].hp, 2, 'Pikachu immune');
    assert.equal(res.state.board[3][4].hp, 1, 'Jigglypuff shocked');
    assert.equal(res.state.board[2][4].hp, 1, 'Graveler conducts & shocked');
    assert.equal(res.state.board[1][4].hp, 1, 'Grimer conducts & shocked');
    assert.equal(res.state.board[0][4].hp, 1, 'Charmander conducts & shocked');
  });

  it('Deploy × Grimer & Freeze: deployed Pokémon inherits mud aura; deploying unfreezes own pieces at turn end', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[6][2] = createPiece('grimer', 'b', 'bg'); // muddies (7,1),(7,2),(7,3)
    s.board[6][6] = createPiece('p', 'w', 'wp_frozen', false, { frozenTurns: 1 });
    s.hands.w = ['jigglypuff'];
    const r = commitMove(s, { kind: 'deploy', pokemonType: 'jigglypuff', to: { r: 7, c: 2 } });
    assert.ok(r.ok);
    assert.equal(r.state.board[6][6].frozenTurns, 0, 'Friendly frozen piece thaws after deploy turn');
    r.state.turn = 'w';
    const jigMoves = getLegalMovesForSquare(r.state, 7, 2);
    assert.ok(jigMoves.every((m) => Math.max(Math.abs(m.to.r - 7), Math.abs(m.to.c - 2)) === 1), 'Deployed Jigglypuff affected by mud');
  });

  it('50:50 × Every Pokémon: frozen attackers give no check; frozen Grimer still emits mud', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk', true, { hp: 1 });
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[5][3] = createPiece('charmander', 'b', 'bc', true, { frozenTurns: 1 });
    s.board[6][4] = createPiece('pikachu', 'b', 'bp', true, { frozenTurns: 1 });
    s.board[6][3] = createPiece('grimer', 'b', 'bg', true, { frozenTurns: 1 });
    s.board[6][2] = createPiece('graveler', 'b', 'bgv', true, { frozenTurns: 1 });
    s.board[6][1] = createPiece('jigglypuff', 'b', 'bj', true, { frozenTurns: 1 });

    assert.equal(isKingInCheck(s, 'w'), false, 'Frozen Charmander & Pikachu do not check 1-HP King');
    assert.equal(computeMudGrid(s.board)[7][4], true, 'Frozen Grimer still emits mud aura');

    s.turn = 'b';
    for (const [r, c] of [[5, 3], [6, 4], [6, 3], [6, 2], [6, 1]]) {
      assert.equal(getLegalMovesForSquare(s, r, c).length, 0, `Frozen piece at (${r},${c}) has 0 moves`);
    }
  });

  it('Contest Move × Every Pokémon Ability: winning restores card, HP, KOs, promotion, and mud aura', () => {
    // (a) Deploy reversal returns card to hand
    const sDep = createInitialState();
    sDep.board[7][3] = null;
    const rDep = commitMove(sDep, { kind: 'deploy', pokemonType: 'pikachu', to: { r: 7, c: 3 } }).state;
    const revDep = resolveContestResult(rDep, 'b', true);
    assert.equal(revDep.board[7][3], null);
    assert.ok(revDep.hands.w.includes('pikachu'));

    // (b) Pikachu chain KO reversal restores killed piece and damaged HP
    const sPk = blankState('w');
    sPk.board[7][0] = createPiece('k', 'w', 'wk');
    sPk.board[0][7] = createPiece('k', 'b', 'bk');
    sPk.board[4][4] = createPiece('pikachu', 'w', 'wp');
    sPk.board[3][4] = createPiece('p', 'b', 'bp');
    sPk.board[2][4] = createPiece('r', 'b', 'br', true, { hp: 1 });
    const rPk = commitMove(sPk, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } }).state;
    const revPk = resolveContestResult(rPk, 'b', true);
    assert.equal(revPk.board[3][4].hp, 4);
    assert.equal(revPk.board[2][4].type, 'r');
    assert.equal(revPk.board[2][4].hp, 1);

    // (c) Charmander fire KO reversal
    const sCh = blankState('w');
    sCh.board[7][0] = createPiece('k', 'w', 'wk');
    sCh.board[0][7] = createPiece('k', 'b', 'bk');
    sCh.board[4][3] = createPiece('charmander', 'w', 'wc');
    sCh.board[2][4] = createPiece('q', 'b', 'bq', true, { hp: 1 });
    const rCh = commitMove(sCh, { kind: 'charmander_attack', from: { r: 4, c: 3 }, target: { r: 2, c: 4 } }).state;
    const revCh = resolveContestResult(rCh, 'b', true);
    assert.equal(revCh.board[2][4].type, 'q');
    assert.equal(revCh.board[2][4].hp, 1);

    // (d) Graveler push auto-promotion reversal
    const sGv = blankState('w');
    sGv.board[7][0] = createPiece('k', 'w', 'wk');
    sGv.board[0][7] = createPiece('k', 'b', 'bk');
    sGv.board[1][2] = createPiece('p', 'w', 'wp');
    sGv.board[2][2] = createPiece('graveler', 'w', 'wg');
    const rGv = commitMove(sGv, { kind: 'graveler_push', from: { r: 2, c: 2 }, target: { r: 1, c: 2 }, to: { r: 0, c: 2 } }).state;
    const revGv = resolveContestResult(rGv, 'b', true);
    assert.equal(revGv.board[1][2].type, 'p');
    assert.equal(revGv.board[0][2], null);

    // (e) Grimer move reversal restores old mud
    const sGm = blankState('w');
    sGm.board[7][0] = createPiece('k', 'w', 'wk');
    sGm.board[0][7] = createPiece('k', 'b', 'bk');
    sGm.board[4][4] = createPiece('grimer', 'w', 'wg');
    const rGm = commitMove(sGm, { kind: 'move', from: { r: 4, c: 4 }, to: { r: 5, c: 5 } }).state;
    const revGm = resolveContestResult(rGm, 'b', true);
    assert.equal(revGm.board[4][4].type, 'grimer');
    assert.equal(computeMudGrid(revGm.board)[3][3], true);
  });
});
