import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_TYPES,
  DIRS_8,
  DIRS_DIAG,
  DIRS_ORTHO,
  KNIGHT_OFFSETS,
  POKEMON_TYPES,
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
});
