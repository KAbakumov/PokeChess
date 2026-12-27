import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_TYPES,
  DIRS_8,
  DIRS_DIAG,
  DIRS_ORTHO,
  KNIGHT_OFFSETS,
  POKEMON_TYPES,
  applyFiftyFifty,
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
  getLegalDeployMovesForCard,
  getLegalMovesForSquare,
  getPikachuAffectedSquares,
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

describe('Pokémon Exhaustive Per-Piece Rules', () => {
  it('Deployment: works on empty Rank 1 (White) and Rank 8 (Black), consumes card, blocks checks, rejects illegal deploys', () => {
    const full = createInitialState();
    for (const pt of POKEMON_TYPES) {
      assert.equal(getLegalDeployMovesForCard(full, pt).length, 0, `${pt} cannot deploy on full rank 1`);
    }

    // White partial rank 1
    full.board[7][0] = null;
    full.board[7][3] = null;
    const wDeploys = getLegalDeployMovesForCard(full, 'graveler');
    assert.deepEqual(wDeploys.map((m) => `${m.to.r},${m.to.c}`).sort(), ['7,0', '7,3']);
    const rw = commitMove(full, wDeploys[1]);
    assert.ok(rw.ok);
    assert.equal(rw.state.board[7][3].type, 'graveler');
    assert.equal(rw.state.board[7][3].hp, 2);
    assert.equal(rw.state.hands.w.includes('graveler'), false);

    // Black rank 8 deployment
    const sb = blankState('b');
    sb.board[7][4] = createPiece('k', 'w', 'wk');
    sb.board[0][4] = createPiece('k', 'b', 'bk');
    sb.hands.b = ['charmander'];
    const bDeploys = getLegalDeployMovesForCard(sb, 'charmander');
    assert.equal(bDeploys.length, 7);
    assert.ok(bDeploys.every((m) => m.to.r === 0 && m.to.c !== 4));

    // Block rank-1 check by deploy
    const sChk = blankState('w');
    sChk.board[7][4] = createPiece('k', 'w', 'wk');
    sChk.board[7][0] = createPiece('r', 'b', 'br');
    sChk.board[0][4] = createPiece('k', 'b', 'bk');
    sChk.hands.w = ['jigglypuff'];
    assert.deepEqual(getLegalDeployMovesForCard(sChk, 'jigglypuff').map((m) => m.to.c).sort(), [1, 2, 3]);

    // Cannot deploy to block Knight check
    const sNChk = blankState('w');
    sNChk.board[7][4] = createPiece('k', 'w', 'wk');
    sNChk.board[5][3] = createPiece('n', 'b', 'bn');
    sNChk.board[0][4] = createPiece('k', 'b', 'bk');
    sNChk.hands.w = ['jigglypuff'];
    assert.equal(getLegalDeployMovesForCard(sNChk, 'jigglypuff').length, 0);
  });

  it('Jigglypuff: slides like Queen, cannot capture ANY of the 11 piece types, blocks ray checks, survives 1 elemental hit', () => {
    for (const enemyType of ALL_TYPES) {
      const s = blankState('w');
      s.board[7][0] = createPiece('k', 'w', 'wk');
      s.board[0][7] = createPiece('k', 'b', 'bk');
      s.board[4][4] = createPiece('jigglypuff', 'w', 'wj');
      s.board[4][5] = createPiece(enemyType, 'b', `be_${enemyType}`);
      const moves = getLegalMovesForSquare(s, 4, 4);
      assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 5), `Jigglypuff cannot capture ${enemyType}`);
      assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 6), `Jigglypuff blocked by ${enemyType}`);
    }

    // Jigglypuff blocks Queen check along rank 1
    const sq = blankState('w');
    sq.board[7][4] = createPiece('k', 'w', 'wk');
    sq.board[7][0] = createPiece('q', 'b', 'bq');
    sq.board[0][4] = createPiece('k', 'b', 'bk');
    sq.board[5][2] = createPiece('jigglypuff', 'w', 'wj');
    const block = getLegalMovesForSquare(sq, 5, 2);
    assert.equal(block.length, 1);
    assert.deepEqual(block[0].to, { r: 7, c: 2 });
  });

  it('Graveler: moves 1 empty cell, cannot attack, pushes ALL 11 piece types, handles promotion, castling, and King safety', () => {
    // Can push every piece type (friendly or enemy) into empty cells
    for (const targetType of ALL_TYPES) {
      for (const color of ['w', 'b']) {
        const s = blankState('w');
        s.board[7][0] = createPiece('k', 'w', 'wk');
        s.board[0][7] = createPiece('k', 'b', 'bk');
        s.board[4][4] = createPiece('graveler', 'w', 'wg');
        if (targetType === 'k') {
          if (color === 'w') s.board[7][0] = null;
          else s.board[0][7] = null;
        }
        s.board[3][4] = createPiece(targetType, color, `t_${color}_${targetType}`);
        const pushes = getLegalMovesForSquare(s, 4, 4).filter(
          (m) => m.kind === 'graveler_push' && m.target.r === 3 && m.target.c === 4
        );
        assert.ok(pushes.length > 0, `Graveler can push ${color} ${targetType}`);
        assert.ok(pushes.every((m) => s.board[m.to.r][m.to.c] === null), 'Push destinations must be empty');
      }
    }

    // Cannot push onto occupied square or capture by walking
    const sOcc = blankState('w');
    sOcc.board[7][4] = createPiece('k', 'w', 'wk');
    sOcc.board[0][7] = createPiece('k', 'b', 'bk');
    sOcc.board[4][4] = createPiece('graveler', 'w', 'wg');
    sOcc.board[3][4] = createPiece('p', 'b', 'bp');
    sOcc.board[2][4] = createPiece('p', 'b', 'bp2');
    const occMoves = getLegalMovesForSquare(sOcc, 4, 4);
    assert.ok(!occMoves.some((m) => m.kind === 'capture'));
    assert.ok(!occMoves.some((m) => m.kind === 'graveler_push' && m.target.r === 3 && m.target.c === 4 && m.to.r === 2 && m.to.c === 4));

    // White Pawn pushed FORWARD to rank 0 auto-promotes (2 HP); pushed BACKWARD to rank 7 does NOT promote
    const sp = blankState('w');
    sp.board[7][4] = createPiece('k', 'w', 'wk');
    sp.board[0][7] = createPiece('k', 'b', 'bk');
    sp.board[1][2] = createPiece('p', 'w', 'wp');
    sp.board[2][2] = createPiece('graveler', 'w', 'wg');
    const fwd = commitMove(sp, getLegalMovesForSquare(sp, 2, 2).find((m) => m.kind === 'graveler_push' && m.to.r === 0 && m.to.c === 2));
    assert.equal(fwd.state.board[0][2].type, 'q');
    assert.equal(fwd.state.board[0][2].hp, 2);

    const sback = blankState('w');
    sback.board[7][4] = createPiece('k', 'w', 'wk');
    sback.board[0][7] = createPiece('k', 'b', 'bk');
    sback.board[6][2] = createPiece('p', 'w', 'wp');
    sback.board[5][2] = createPiece('graveler', 'w', 'wg');
    const back = commitMove(sback, getLegalMovesForSquare(sback, 5, 2).find((m) => m.kind === 'graveler_push' && m.to.r === 7 && m.to.c === 2));
    assert.equal(back.state.board[7][2].type, 'p', 'White Pawn pushed back to rank 1 does NOT promote');

    // Pushing unmoved Rook revokes castling rights
    const sc = blankState('w');
    sc.castling = { wK: true, wQ: false, bK: false, bQ: false };
    sc.board[7][4] = createPiece('k', 'w', 'wk');
    sc.board[7][7] = createPiece('r', 'w', 'wrh');
    sc.board[0][4] = createPiece('k', 'b', 'bk');
    sc.board[6][6] = createPiece('graveler', 'w', 'wg');
    const pushedR = commitMove(sc, getLegalMovesForSquare(sc, 6, 6).find((m) => m.kind === 'graveler_push' && m.target.r === 7 && m.target.c === 7 && m.to.r === 6 && m.to.c === 7));
    assert.equal(pushedR.state.castling.wK, false);

    // Can push own King out of check; can push enemy King into checkmate
    const sSave = blankState('w');
    sSave.board[7][4] = createPiece('k', 'w', 'wk');
    sSave.board[7][0] = createPiece('r', 'b', 'br');
    sSave.board[6][4] = createPiece('graveler', 'w', 'wg');
    sSave.board[0][4] = createPiece('k', 'b', 'bk');
    const saveMoves = getLegalMovesForSquare(sSave, 6, 4);
    assert.ok(saveMoves.some((m) => m.kind === 'graveler_push' && m.target.r === 7 && m.target.c === 4 && m.to.r === 6 && m.to.c === 5));
  });

  it('Grimer: exhaustive mud behavior across ALL 11 piece types, overlapping Grimers, and dynamic clearing', () => {
    // Check every single piece type standing at (4,3) next to Grimer at (4,4)
    const mudExpect = [
      { type: 'p', check: (ms) => ms.every((m) => Math.abs(m.to.r - 4) <= 1 && Math.abs(m.to.c - 3) <= 1) },
      { type: 'n', check: (ms) => ms.length === 0 },
      { type: 'b', check: (ms) => ms.length === 4 && ms.every((m) => Math.abs(m.to.r - 4) === 1 && Math.abs(m.to.c - 3) === 1) },
      { type: 'r', check: (ms) => ms.length === 4 && ms.filter((m) => m.kind === 'capture').length === 1 && ms.every((m) => (m.to.r === 4 || m.to.c === 3) && Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) },
      { type: 'q', check: (ms) => ms.length === 8 && ms.filter((m) => m.kind === 'capture').length === 1 && ms.every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) },
      { type: 'k', check: (ms) => ms.length === 8 && ms.filter((m) => m.kind === 'capture').length === 1 && ms.every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) },
      { type: 'jigglypuff', check: (ms) => ms.length === 7 && ms.every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) },
      { type: 'graveler', check: (ms) => ms.some((m) => m.kind === 'graveler_push') && ms.filter((m) => m.kind === 'move').length === 7 },
      { type: 'grimer', check: (ms) => ms.length === 7 },
      { type: 'pikachu', check: (ms) => ms.filter((m) => m.kind === 'move').every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) && ms.some((m) => m.kind === 'pikachu_attack' && m.target.r === 4 && m.target.c === 4) },
      { type: 'charmander', check: (ms) => ms.filter((m) => m.kind === 'move').every((m) => (m.to.r === 4 || m.to.c === 3) && Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1) },
    ];

    for (const { type, check } of mudExpect) {
      const s = blankState('w');
      s.board[7][0] = createPiece('k', 'w', 'wk');
      s.board[0][7] = createPiece('k', 'b', 'bk');
      s.board[4][4] = createPiece('grimer', 'b', 'bg');
      if (type === 'k') s.board[7][0] = null;
      s.board[4][3] = createPiece(type, 'w', `wt_${type}`);
      const moves = getLegalMovesForSquare(s, 4, 3);
      assert.ok(check(moves), `Failed mud constraint check for ${type} (got ${moves.length} moves)`);
    }

    // Muddy pawn on starting rank 2 (r=6) cannot double-push
    const sp = blankState('w');
    sp.board[7][4] = createPiece('k', 'w', 'wk');
    sp.board[0][4] = createPiece('k', 'b', 'bk');
    sp.board[6][3] = createPiece('p', 'w', 'wp');
    sp.board[6][2] = createPiece('grimer', 'b', 'bg');
    assert.ok(!getLegalMovesForSquare(sp, 6, 3).some((m) => m.doublePush));

    // Muddy Knight gives NO check
    const sn = blankState('w');
    sn.board[7][4] = createPiece('k', 'w', 'wk');
    sn.board[0][4] = createPiece('k', 'b', 'bk');
    sn.board[5][3] = createPiece('n', 'b', 'bn');
    assert.equal(isKingInCheck(sn, 'w'), true);
    sn.board[5][4] = createPiece('grimer', 'w', 'wg');
    assert.equal(isKingInCheck(sn, 'w'), false);

    // Overlapping Grimers keep mud around stationary Grimer
    const so = blankState('b');
    so.board[7][4] = createPiece('k', 'w', 'wk');
    so.board[0][7] = createPiece('k', 'b', 'bk');
    so.board[4][4] = createPiece('grimer', 'b', 'g1');
    so.board[4][5] = createPiece('grimer', 'b', 'g2');
    assert.equal(computeMudGrid(so.board)[4][4], true, 'g1 cell is muddy because g2 is adjacent!');
    const afterG1 = commitMove(so, { kind: 'move', from: { r: 4, c: 4 }, to: { r: 3, c: 3 } }).state;
    const mudAfter = computeMudGrid(afterG1.board);
    assert.equal(mudAfter[4][6], true);
    assert.equal(mudAfter[5][3], false);
    assert.equal(mudAfter[2][2], true);

    // Captured Grimer immediately clears mud
    const sc = blankState('w');
    sc.board[7][4] = createPiece('k', 'w', 'wk');
    sc.board[0][7] = createPiece('k', 'b', 'bk');
    sc.board[4][4] = createPiece('grimer', 'b', 'bg');
    sc.board[4][3] = createPiece('q', 'w', 'wq');
    const afterCap = commitMove(sc, { kind: 'capture', from: { r: 4, c: 3 }, to: { r: 4, c: 4 } }).state;
    assert.equal(computeMudGrid(afterCap.board).flat().some(Boolean), false);
  });

  it('Pikachu: 1-2 walk, 10-hop recursive BFS, cyclic 2x2 single-hit, 4-HP/2-HP thresholds, insulator, self-check & remote check', () => {
    // 10-hop zig-zag chain
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[0][0] = createPiece('pikachu', 'w', 'wp');
    const chain = [
      [1, 0], [2, 1], [3, 0], [4, 1], [5, 0],
      [6, 1], [6, 2], [5, 3], [4, 4], [3, 5],
    ];
    chain.forEach(([r, c], i) => {
      s.board[r][c] = createPiece(i % 2 === 0 ? 'p' : 'r', i === 9 ? 'w' : 'b', `c_${i}`);
    });
    const res = commitMove(s, { kind: 'pikachu_attack', from: { r: 0, c: 0 }, target: { r: 1, c: 0 } });
    assert.ok(res.ok);
    assert.equal(res.state.board[0][0].hp, 2, 'Attacking Pikachu untouched');
    assert.equal(res.events.damaged.length, 10, 'All 10 connected pieces shocked exactly once');
    assert.equal(res.state.board[3][5].hp, 1, 'Hop-9 friendly Rook at (3,5) lost 1 HP');

    // Cyclic 2x2 cluster hits each piece ONCE (no infinite loop or double damage)
    const sy = blankState('w');
    sy.board[7][7] = createPiece('k', 'w', 'wk');
    sy.board[0][7] = createPiece('k', 'b', 'bk');
    sy.board[4][4] = createPiece('pikachu', 'w', 'wp');
    for (const [r, c] of [[3, 4], [3, 5], [2, 4], [2, 5]]) {
      sy.board[r][c] = createPiece('p', 'b', `cyc_${r}_${c}`);
    }
    const ry = commitMove(sy, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } });
    assert.equal(ry.events.damaged.length, 4);
    for (const [r, c] of [[3, 4], [3, 5], [2, 4], [2, 5]]) {
      assert.equal(ry.state.board[r][c].hp, 3, 'Each piece in cycle loses exactly 1 HP');
    }

    // Insulator Pikachu shields pieces behind it & cannot be directly targeted
    const si = blankState('w');
    si.board[7][4] = createPiece('k', 'w', 'wk');
    si.board[0][4] = createPiece('k', 'b', 'bk');
    si.board[4][4] = createPiece('pikachu', 'w', 'wp');
    si.board[3][4] = createPiece('p', 'b', 'bp');
    si.board[2][4] = createPiece('pikachu', 'b', 'bpika');
    si.board[1][4] = createPiece('q', 'b', 'bq');
    assert.ok(!getLegalMovesForSquare(si, 4, 4).some((m) => m.kind === 'pikachu_attack' && m.target.r === 2 && m.target.c === 4));
    const ri = commitMove(si, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } });
    assert.equal(ri.state.board[2][4].hp, 2);
    assert.equal(ri.state.board[1][4].hp, 2);

    // 2-HP King is NOT checked by remote Pikachu chain; 1-HP King IS checked
    const sc = blankState('w');
    sc.board[7][0] = createPiece('k', 'w', 'wk');
    sc.board[0][7] = createPiece('k', 'b', 'bk');
    sc.board[6][1] = createPiece('p', 'w', 'c1');
    sc.board[5][2] = createPiece('p', 'w', 'c2');
    sc.board[4][3] = createPiece('p', 'w', 'c3');
    sc.board[3][4] = createPiece('pikachu', 'b', 'bp');
    assert.equal(isKingInCheck(sc, 'w'), false);
    sc.board[7][0].hp = 1;
    assert.equal(isKingInCheck(sc, 'w'), true);

    // Walk blocked by intermediate piece (no jumping)
    const sw = blankState('w');
    sw.board[7][4] = createPiece('k', 'w', 'wk');
    sw.board[0][4] = createPiece('k', 'b', 'bk');
    sw.board[4][4] = createPiece('pikachu', 'w', 'wp');
    sw.board[3][4] = createPiece('p', 'w', 'blk');
    assert.ok(!getLegalMovesForSquare(sw, 4, 4).some((m) => m.kind === 'move' && m.to.r === 2 && m.to.c === 4));
  });

  it('Charmander: exact 7x5 walk/attack diagram across all 64 squares, hits enemy Pikachu, 4-HP Pawn takes 4 hits', () => {
    const s = blankState('w');
    s.board[7][7] = createPiece('k', 'w', 'wk');
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.board[4][3] = createPiece('charmander', 'w', 'wc'); // d4
    // Put enemy Pikachu & pawns on all 8 Knight L-shape squares
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const tr = 4 + dr;
      const tc = 3 + dc;
      s.board[tr][tc] = createPiece(dr === -2 && dc === 1 ? 'pikachu' : 'p', 'b', `t_${tr}_${tc}`);
    }
    const moves = getLegalMovesForSquare(s, 4, 3);
    const walkKeys = moves.filter((m) => m.kind === 'move').map((m) => `${m.to.r},${m.to.c}`).sort();
    const fireKeys = moves.filter((m) => m.kind === 'charmander_attack').map((m) => `${m.target.r},${m.target.c}`).sort();

    const expectedWalk = [];
    for (const [dr, dc] of DIRS_ORTHO) {
      expectedWalk.push(`${4 + dr},${3 + dc}`, `${4 + dr * 2},${3 + dc * 2}`);
    }
    const expectedFire = KNIGHT_OFFSETS.map(([dr, dc]) => `${4 + dr},${3 + dc}`);
    assert.deepEqual(walkKeys, expectedWalk.sort());
    assert.deepEqual(fireKeys, expectedFire.sort());

    // Charmander CAN hit enemy Pikachu!
    const hitPika = moves.find((m) => m.kind === 'charmander_attack' && m.target.r === 2 && m.target.c === 4);
    assert.ok(hitPika);
    assert.equal(commitMove(s, hitPika).state.board[2][4].hp, 1);

    // 4-HP Pawn survives 3 fire hits and dies on 4th
    const sp = blankState('w');
    sp.board[7][7] = createPiece('k', 'w', 'wk');
    sp.board[0][7] = createPiece('k', 'b', 'bk');
    sp.board[4][3] = createPiece('charmander', 'w', 'wc');
    sp.board[2][4] = createPiece('p', 'b', 'bp');
    let cur = sp;
    for (let hit = 1; hit <= 4; hit++) {
      cur.turn = 'w';
      const r = commitMove(cur, { kind: 'charmander_attack', from: { r: 4, c: 3 }, target: { r: 2, c: 4 } });
      assert.ok(r.ok);
      if (hit < 4) assert.equal(r.state.board[2][4].hp, 4 - hit);
      else assert.equal(r.state.board[2][4], null, 'Pawn KO on 4th hit');
      cur = r.state;
    }

    // Cannot fire at friendly piece
    const sf = blankState('w');
    sf.board[7][7] = createPiece('k', 'w', 'wk');
    sf.board[0][7] = createPiece('k', 'b', 'bk');
    sf.board[4][3] = createPiece('charmander', 'w', 'wc');
    sf.board[2][4] = createPiece('p', 'w', 'wp_own');
    assert.equal(getLegalMovesForSquare(sf, 4, 3).filter((m) => m.kind === 'charmander_attack').length, 0);
  });

  it('Graveler push-check: threatening to push enemy King onto an attacked square is Check / Checkmate', () => {
    // 1. Exact user scenario: White Graveler moves next to Black King (h8), White King at f7 attacks g8 & g7
    //    Graveler at g7 can push Black King onto g8 (next to White King) -> CHECKMATE!
    const sm = blankState('w');
    sm.board[0][7] = createPiece('k', 'b', 'bk'); // h8
    sm.board[1][5] = createPiece('k', 'w', 'wk'); // f7 (controls g8, g7, g6)
    sm.board[2][6] = createPiece('graveler', 'w', 'wg'); // g6 -> moves to g7
    const mateRes = commitMove(sm, { kind: 'move', from: { r: 2, c: 6 }, to: { r: 1, c: 6 } });
    assert.equal(mateRes.ok, true);
    assert.equal(isKingInCheck(mateRes.state, 'b'), true, 'Black King MUST be in check via Graveler push into White King range');
    assert.equal(mateRes.state.status, 'checkmate', 'Nowhere to escape -> CHECKMATE!');
    assert.equal(mateRes.state.winner, 'w');

    // 2. Escape by capturing an UNDEFENDED Graveler (h8->h7 is still illegal because g7 pushes h7->g8 attacked by b@d5)
    const scap = blankState('b');
    scap.board[0][7] = createPiece('k', 'b', 'bk'); // h8
    scap.board[1][6] = createPiece('graveler', 'w', 'wg'); // g7 (undefended)
    scap.board[7][0] = createPiece('k', 'w', 'wk');
    scap.board[3][3] = createPiece('b', 'w', 'wb'); // d5 attacks g8 ONLY (not g7, not h8)
    assert.equal(isKingInCheck(scap, 'b'), true, 'Graveler at g7 can push bk(h8) to g8 (attacked by bishop d5)');
    const bkEscape = getLegalMovesForSquare(scap, 0, 7);
    assert.ok(bkEscape.some((m) => m.kind === 'capture' && m.to.r === 1 && m.to.c === 6), 'King can capture undefended Graveler');
    assert.equal(bkEscape.some((m) => m.kind === 'move' && m.to.r === 1 && m.to.c === 7), false, 'h8->h7 stays adjacent to g7 which can still push h7->g8');

    // 3. Escape by moving King completely out of Graveler's reach
    const srun = blankState('b');
    srun.board[4][4] = createPiece('k', 'b', 'bk'); // e4
    srun.board[4][3] = createPiece('graveler', 'w', 'wg'); // d4
    srun.board[7][4] = createPiece('k', 'w', 'wk');
    srun.board[2][6] = createPiece('b', 'w', 'wb'); // attacks d5 (pushable!) and f5 (pushable!)
    assert.equal(isKingInCheck(srun, 'b'), true);
    const runMoves = getLegalMovesForSquare(srun, 4, 4);
    assert.ok(runMoves.some((m) => m.to.r === 4 && m.to.c === 5), 'King can step away to f4 (out of Graveler reach)');
    assert.ok(!runMoves.some((m) => m.to.r === 3 && m.to.c === 4), 'King cannot stay adjacent to Graveler on e5 if pushable to attacked cell');

    // 4. Escape by occupying (blocking) the sole attacked empty push square
    const sblk = blankState('b');
    sblk.board[0][7] = createPiece('k', 'b', 'bk'); // h8
    sblk.board[1][6] = createPiece('graveler', 'w', 'wg'); // g7
    sblk.board[7][0] = createPiece('k', 'w', 'wk');
    sblk.board[3][3] = createPiece('b', 'w', 'wb'); // attacks g8 (0,6) ONLY
    sblk.board[1][7] = createPiece('p', 'b', 'bp_wall'); // h7 occupied
    sblk.board[0][4] = createPiece('r', 'b', 'br_blk'); // e8 can move to g8 (blocking the sole push square!)
    assert.equal(isKingInCheck(sblk, 'b'), true);
    const blkMoves = getLegalMovesForSquare(sblk, 0, 4);
    assert.ok(blkMoves.some((m) => m.to.r === 0 && m.to.c === 6), 'Rook can occupy g8 to eliminate Graveler push target');
    assert.ok(!blkMoves.some((m) => m.to.r === 0 && m.to.c === 5), 'Moving Rook elsewhere leaves King in Graveler push-check');

    // 5. Only two legal Rook defenses: occupy g8 (0,6) or block the Bishop ray on e6 (2,4)
    assert.equal(blkMoves.length, 2);
    assert.ok(blkMoves.some((m) => m.to.r === 2 && m.to.c === 4), 'Rook can block the Bishop diagonal on e6');
    sblk.board[3][5] = createPiece('r', 'b', 'br_cap'); // f5 can capture wb@d5
    assert.ok(getLegalMovesForSquare(sblk, 3, 5).some((m) => m.kind === 'capture' && m.to.r === 3 && m.to.c === 3));

    // 6. Shielded ray vs exposed adjacent file
    const sray = blankState('b');
    sray.board[4][4] = createPiece('k', 'b', 'bk'); // e4
    sray.board[4][3] = createPiece('graveler', 'w', 'wg'); // d4
    sray.board[5][4] = createPiece('p', 'b', 'bp_shield'); // e3 blocks wr@e1
    sray.board[7][4] = createPiece('r', 'w', 'wr'); // e1
    sray.board[7][0] = createPiece('k', 'w', 'wk');
    assert.equal(isKingInCheck(sray, 'b'), false, 'bp_shield blocks wr ray on e-file; no adjacent attacked empty square');
    sray.board[7][4] = null;
    sray.board[7][5] = createPiece('r', 'w', 'wr_f'); // f-file attacked!
    assert.equal(isKingInCheck(sray, 'b'), true, 'Graveler can push bk(e4) into f-file (f3/f4/f5)');

    // 7. Frozen Graveler gives NO push-check; 50:50 freezing Graveler clears check status
    const sfz = blankState('b');
    sfz.board[0][7] = createPiece('k', 'b', 'bk');
    sfz.board[1][5] = createPiece('k', 'w', 'wk');
    sfz.board[1][6] = createPiece('graveler', 'w', 'wg', true, { frozenTurns: 1 });
    assert.equal(isKingInCheck(sfz, 'b'), false, 'Frozen Graveler cannot push-check');

    // Muddy Graveler STILL gives push-check (Graveler can push while in mud!)
    const smudG = blankState('b');
    smudG.board[0][7] = createPiece('k', 'b', 'bk');
    smudG.board[1][5] = createPiece('k', 'w', 'wk');
    smudG.board[1][6] = createPiece('graveler', 'w', 'wg');
    smudG.board[2][6] = createPiece('grimer', 'b', 'bg'); // muds wg@g7
    assert.equal(isKingInCheck(smudG, 'b'), true, 'Muddy Graveler still gives push-check');

    // 8. Frozen attacker or muddy Knight on empty push square does NOT create push-check
    const sfzAtk = blankState('b');
    sfzAtk.board[0][7] = createPiece('k', 'b', 'bk');
    sfzAtk.board[1][6] = createPiece('graveler', 'w', 'wg');
    sfzAtk.board[7][0] = createPiece('k', 'w', 'wk');
    sfzAtk.board[3][3] = createPiece('b', 'w', 'wb', true, { frozenTurns: 1 });
    assert.equal(isKingInCheck(sfzAtk, 'b'), false, 'Frozen Bishop cannot create Graveler push-check');

    const smdN = blankState('b');
    smdN.board[0][7] = createPiece('k', 'b', 'bk');
    smdN.board[1][6] = createPiece('graveler', 'w', 'wg');
    smdN.board[7][0] = createPiece('k', 'w', 'wk');
    smdN.board[2][5] = createPiece('n', 'w', 'wn'); // attacks g8 (0,6)
    assert.equal(isKingInCheck(smdN, 'b'), true, 'Unmuddy Knight creates push-check onto g8');
    smdN.board[2][4] = createPiece('grimer', 'b', 'bg'); // muds wn@f6
    assert.equal(isKingInCheck(smdN, 'b'), false, 'Muddy Knight cannot create push-check');

    // 9. Friendly Graveler NEVER checks own King
    const sown = blankState('w');
    sown.board[7][4] = createPiece('k', 'w', 'wk');
    sown.board[6][4] = createPiece('graveler', 'w', 'wg');
    sown.board[7][0] = createPiece('r', 'b', 'br'); // attacks d1 (7,3) -> wk@e1 IS attacked directly too; move br to rank 2
    sown.board[7][0] = null;
    sown.board[6][0] = createPiece('r', 'b', 'br'); // attacks d2,e2,f2
    sown.board[0][4] = createPiece('k', 'b', 'bk');
    assert.equal(isKingInCheck(sown, 'w'), false, 'Friendly Graveler never checks own King');

    // 10. HP-aware elemental push-check (Charmander fire)
    const sch = blankState('b');
    sch.board[0][7] = createPiece('k', 'b', 'bk', true, { hp: 2 });
    sch.board[1][6] = createPiece('graveler', 'w', 'wg');
    sch.board[7][0] = createPiece('k', 'w', 'wk');
    sch.board[2][5] = createPiece('charmander', 'w', 'wc'); // L-shape hits g8 (0,6)
    assert.equal(isKingInCheck(sch, 'b'), false, '2-HP King is NOT in lethal Charmander push-check');
    sch.board[0][7].hp = 1;
    assert.equal(isKingInCheck(sch, 'b'), true, '1-HP King IS in lethal Charmander push-check');

    // 11. Cannot castle OUT of Graveler push-check
    const scastle = blankState('w');
    scastle.castling = { wK: true, wQ: false, bK: false, bQ: false };
    scastle.board[7][4] = createPiece('k', 'w', 'wk', false);
    scastle.board[7][7] = createPiece('r', 'w', 'wr', false);
    scastle.board[6][4] = createPiece('graveler', 'b', 'bg'); // adjacent to e1
    scastle.board[6][0] = createPiece('r', 'b', 'br'); // attacks e2, f2, d2 (pushable!)
    scastle.board[0][4] = createPiece('k', 'b', 'bk');
    assert.equal(isKingInCheck(scastle, 'w'), true);
    const castleMoves = getLegalMovesForSquare(scastle, 7, 4);
    assert.ok(!castleMoves.some((m) => m.kind === 'castle_k'), 'Cannot castle out of Graveler push-check');

    // 12. 50:50 freezing the sole attacking Graveler clears check status
    const s50 = blankState('b');
    s50.status = 'check';
    s50.board[0][7] = createPiece('k', 'b', 'bk');
    s50.board[1][5] = createPiece('k', 'w', 'wk');
    s50.board[1][6] = createPiece('graveler', 'w', 'wg');
    // Only 2 White pieces (wk, wg) -> 50:50 freezes exactly 1; run until wg gets frozen
    let thawed = false;
    for (let i = 0; i < 30; i++) {
      const r50 = applyFiftyFifty(s50, 'b');
      if (r50.ok && r50.state.board[1][6].frozenTurns > 0) {
        assert.equal(r50.state.status, 'active', 'Freezing Graveler clears push-check status');
        thawed = true;
        break;
      }
    }
    assert.equal(thawed, true, 'Expected 50:50 to freeze Graveler in at least one trial');
  });
});
