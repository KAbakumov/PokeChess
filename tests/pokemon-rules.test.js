import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  commitMove,
  computeMudGrid,
  createEmptyBoard,
  createInitialState,
  createPiece,
  getLegalDeployMovesForCard,
  getLegalMovesForSquare,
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

describe('Pokémon Deployment & Abilities', () => {
  it('deploys only on empty first-row squares, consumes card, and can block checks', () => {
    const full = createInitialState();
    assert.equal(getLegalDeployMovesForCard(full, 'pikachu').length, 0);

    full.board[7][3] = null; // open d1
    const deploys = getLegalDeployMovesForCard(full, 'pikachu');
    assert.equal(deploys.length, 1);
    assert.deepEqual(deploys[0].to, { r: 7, c: 3 });

    const r1 = commitMove(full, deploys[0]);
    assert.ok(r1.ok);
    assert.equal(r1.state.board[7][3].type, 'pikachu');
    assert.equal(r1.state.board[7][3].hp, 2);
    assert.equal(r1.state.hands.w.includes('pikachu'), false);

    // Block rank-1 check by deploying Jigglypuff between Rook and King
    const sChk = blankState('w');
    sChk.board[7][4] = createPiece('k', 'w', 'wk');
    sChk.board[7][0] = createPiece('r', 'b', 'br');
    sChk.board[0][4] = createPiece('k', 'b', 'bk');
    sChk.hands.w = ['jigglypuff'];
    const blockDeploys = getLegalDeployMovesForCard(sChk, 'jigglypuff');
    assert.deepEqual(
      blockDeploys.map((m) => m.to.c).sort(),
      [1, 2, 3],
      'Only squares b1, c1, d1 block the Rook check'
    );
  });

  it('Jigglypuff slides like Queen on empty cells, cannot attack, and slows to 1 cell in mud', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('jigglypuff', 'w', 'wj');
    s.board[4][6] = createPiece('p', 'b', 'bp');

    const moves = getLegalMovesForSquare(s, 4, 4);
    assert.ok(moves.some((m) => m.to.r === 4 && m.to.c === 5));
    assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 6), 'Cannot capture');
    assert.ok(!moves.some((m) => m.to.r === 4 && m.to.c === 7), 'Blocked by enemy piece');

    // Muddy Jigglypuff -> max 1 empty adjacent cell
    s.board[5][4] = createPiece('grimer', 'b', 'bg');
    const mudMoves = getLegalMovesForSquare(s, 4, 4);
    assert.ok(mudMoves.every((m) => Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 4)) === 1));
    assert.ok(mudMoves.every((m) => s.board[m.to.r][m.to.c] === null));
  });

  it('Graveler moves 1 empty cell, pushes friendly/enemy pieces, auto-promotes Pawns, and revokes castling', () => {
    const s = blankState('w');
    s.castling = { wK: true, wQ: false, bK: false, bQ: false };
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[7][7] = createPiece('r', 'w', 'wrh');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[6][6] = createPiece('graveler', 'w', 'wg');
    s.board[1][2] = createPiece('p', 'w', 'wp_promo');

    // Pushing unmoved Rook off h1 revokes kingside castling
    const rPush = getLegalMovesForSquare(s, 6, 6).find(
      (m) => m.kind === 'graveler_push' && m.target.r === 7 && m.target.c === 7 && m.to.r === 6 && m.to.c === 7
    );
    assert.ok(rPush);
    const afterR = commitMove(s, rPush);
    assert.ok(afterR.ok);
    assert.equal(afterR.state.board[6][7].type, 'r');
    assert.equal(afterR.state.board[6][6].type, 'graveler', 'Graveler stays in place');
    assert.equal(afterR.state.castling.wK, false, 'Castling revoked when Rook pushed');

    // Push own Pawn onto rank 0 -> auto-promotes to Queen (2 HP)
    const sp = blankState('w');
    sp.board[7][4] = createPiece('k', 'w', 'wk');
    sp.board[0][7] = createPiece('k', 'b', 'bk');
    sp.board[1][2] = createPiece('p', 'w', 'wp');
    sp.board[2][2] = createPiece('graveler', 'w', 'wg');
    const promoPush = getLegalMovesForSquare(sp, 2, 2).find(
      (m) => m.kind === 'graveler_push' && m.target.r === 1 && m.target.c === 2 && m.to.r === 0 && m.to.c === 2
    );
    assert.ok(promoPush);
    const afterP = commitMove(sp, promoPush);
    assert.equal(afterP.state.board[0][2].type, 'q');
    assert.equal(afterP.state.board[0][2].hp, 2);

    // Cannot push onto an occupied square
    const sOcc = blankState('w');
    sOcc.board[7][4] = createPiece('k', 'w', 'wk');
    sOcc.board[0][7] = createPiece('k', 'b', 'bk');
    sOcc.board[4][4] = createPiece('graveler', 'w', 'wg');
    sOcc.board[3][4] = createPiece('p', 'b', 'bp');
    sOcc.board[2][4] = createPiece('p', 'b', 'bp2');
    assert.ok(
      !getLegalMovesForSquare(sOcc, 4, 4).some(
        (m) => m.kind === 'graveler_push' && m.target.r === 3 && m.target.c === 4 && m.to.r === 2 && m.to.c === 4
      )
    );
  });

  it('Grimer mud restricts normal-direction travel to 1 cell, immobilizes Knights, preserves Kings, handles overlapping Grimers, and clears when leaving', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('grimer', 'b', 'bg1');
    s.board[4][3] = createPiece('r', 'w', 'wr'); // ortho only, max 1
    s.board[3][3] = createPiece('b', 'w', 'wb'); // diag only, max 1
    s.board[5][3] = createPiece('n', 'w', 'wn'); // immobilized!
    s.board[5][4] = createPiece('q', 'w', 'wq'); // 8-way, max 1
    s.board[6][5] = createPiece('p', 'w', 'wp'); // cannot double-push? wait adjacent to (4,4)? no, put at (5,5)
    s.board[5][5] = createPiece('p', 'w', 'wp');

    const mud = computeMudGrid(s.board);
    assert.equal(mud[4][4], false, 'Single Grimer cell itself is clean');
    assert.equal(mud[4][3], true);
    assert.equal(mud[2][2], false);

    // Rook: only orthogonal 1-step (no diagonals)
    const rMoves = getLegalMovesForSquare(s, 4, 3);
    assert.ok(rMoves.length > 0);
    assert.ok(rMoves.every((m) => (m.to.r === 4 || m.to.c === 3) && Math.max(Math.abs(m.to.r - 4), Math.abs(m.to.c - 3)) === 1));

    // Bishop: only diagonal 1-step (no orthogonals)
    const bMoves = getLegalMovesForSquare(s, 3, 3);
    assert.ok(bMoves.every((m) => Math.abs(m.to.r - 3) === 1 && Math.abs(m.to.c - 3) === 1));

    // Knight: 0 moves and gives NO check while muddy!
    assert.equal(getLegalMovesForSquare(s, 5, 3).length, 0);
    const sKnChk = blankState('w');
    sKnChk.board[7][4] = createPiece('k', 'w', 'wk');
    sKnChk.board[0][4] = createPiece('k', 'b', 'bk');
    sKnChk.board[5][3] = createPiece('n', 'b', 'bn'); // attacks e1 (7,4) normally
    assert.equal(isKingInCheck(sKnChk, 'w'), true);
    sKnChk.board[5][4] = createPiece('grimer', 'w', 'wg'); // muddies Knight on d3!
    assert.equal(isKingInCheck(sKnChk, 'w'), false, 'Muddy Knight cannot give check');

    // Muddy King retains normal 1-cell moves
    const sk = blankState('w');
    sk.board[4][4] = createPiece('grimer', 'b', 'bg');
    sk.board[4][3] = createPiece('k', 'w', 'wk');
    sk.board[0][7] = createPiece('k', 'b', 'bk');
    assert.ok(getLegalMovesForSquare(sk, 4, 3).length > 0);

    // Overlapping Grimers: moving one keeps cells around the other muddy
    const so = blankState('b');
    so.board[7][4] = createPiece('k', 'w', 'wk');
    so.board[0][4] = createPiece('k', 'b', 'bk');
    so.board[4][4] = createPiece('grimer', 'b', 'g1');
    so.board[4][5] = createPiece('grimer', 'b', 'g2');
    const g1Move = getLegalMovesForSquare(so, 4, 4).find((m) => m.to.r === 3 && m.to.c === 3);
    const afterG1 = commitMove(so, g1Move).state;
    const mudAfter = computeMudGrid(afterG1.board);
    assert.equal(mudAfter[4][6], true, 'Cell adjacent to stationary Grimer g2 remains muddy');
    assert.equal(mudAfter[5][4], true, 'Cell adjacent to g2 remains muddy');
    assert.equal(mudAfter[2][2], true, 'Cell adjacent to moved g1 is now muddy');
    assert.equal(mudAfter[5][3], false, 'Cell no longer adjacent to either Grimer is clean');

    // Mud clears when Grimer moves away (ensure Black King isn't pinned behind Grimer on e-file)
    s.board[0][4] = null;
    s.board[0][7] = createPiece('k', 'b', 'bk');
    s.turn = 'b';
    const gm = getLegalMovesForSquare(s, 4, 4).find((m) => m.to.r === 3 && m.to.c === 5);
    assert.ok(gm, 'Grimer can legally move to (3,5)');
    const afterMove = commitMove(s, gm).state;
    assert.ok(getLegalMovesForSquare(afterMove, 5, 3).some((m) => Math.abs(m.to.r - 5) === 2 || Math.abs(m.to.c - 3) === 2));
  });

  it('Pikachu conducts unlimited recursive BFS chain lightning while staying immune and acting as an insulator', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[4][4] = createPiece('pikachu', 'w', 'wp'); // e4
    s.board[3][4] = createPiece('p', 'b', 'bp1'); // e5 (hop 0)
    s.board[2][3] = createPiece('n', 'b', 'bn1'); // d6 (hop 1)
    s.board[1][2] = createPiece('r', 'b', 'br1', true, { hp: 1 }); // c7 (hop 2 -> KO!)
    s.board[1][1] = createPiece('b', 'b', 'bb1'); // b7 (hop 3)
    s.board[2][0] = createPiece('p', 'b', 'bp2'); // a6 (hop 4)
    s.board[3][5] = createPiece('p', 'w', 'wpf'); // f5 (friendly, hop 1)
    s.board[6][0] = createPiece('p', 'b', 'iso'); // isolated

    const res = commitMove(s, { kind: 'pikachu_attack', from: { r: 4, c: 4 }, target: { r: 3, c: 4 } });
    assert.ok(res.ok);
    assert.equal(res.state.board[4][4].hp, 2, 'Attacking Pikachu untouched');
    assert.equal(res.state.board[3][4].hp, 3);
    assert.equal(res.state.board[2][3].hp, 1);
    assert.equal(res.state.board[1][2], null, '1-HP Rook KO at hop 2');
    assert.equal(res.state.board[1][1].hp, 1);
    assert.equal(res.state.board[2][0].hp, 3);
    assert.equal(res.state.board[3][5].hp, 3, 'Friendly piece in chain also takes 1 HP');
    assert.equal(res.state.board[6][0].hp, 4, 'Isolated piece unaffected');

    // Another Pikachu blocks conduction and cannot be targeted directly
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

    // Self-check blocks attacking a chain that kills own 1-HP King
    const ss = blankState('w');
    ss.board[7][0] = createPiece('k', 'w', 'wk', true, { hp: 1 });
    ss.board[0][7] = createPiece('k', 'b', 'bk');
    ss.board[4][4] = createPiece('pikachu', 'w', 'wp');
    ss.board[4][3] = createPiece('p', 'b', 'bp');
    ss.board[5][2] = createPiece('p', 'w', 'wp1');
    ss.board[6][1] = createPiece('p', 'w', 'wp2');
    assert.ok(!getLegalMovesForSquare(ss, 4, 4).some((m) => m.kind === 'pikachu_attack'));

    // Remote check detects 1-HP King inside enemy Pikachu chain
    const sc = blankState('w');
    sc.board[7][0] = createPiece('k', 'w', 'wk', true, { hp: 1 });
    sc.board[0][7] = createPiece('k', 'b', 'bk');
    sc.board[6][1] = createPiece('p', 'w', 'c1');
    sc.board[5][2] = createPiece('p', 'w', 'c2');
    sc.board[4][3] = createPiece('p', 'w', 'c3');
    sc.board[3][4] = createPiece('pikachu', 'b', 'bp');
    assert.equal(isKingInCheck(sc, 'w'), true);
  });

  it('Charmander walks orthogonally 1-2 cells, fires L-shape over blockers, and only checks 1-HP King', () => {
    const s = blankState('w');
    s.board[7][4] = createPiece('k', 'w', 'wk');
    s.board[0][4] = createPiece('k', 'b', 'bk');
    s.board[4][3] = createPiece('charmander', 'w', 'wc');
    s.board[3][3] = createPiece('p', 'w', 'blocker');
    s.board[2][4] = createPiece('n', 'b', 'bn');

    const moves = getLegalMovesForSquare(s, 4, 3);
    assert.ok(moves.some((m) => m.kind === 'move' && m.to.r === 4 && m.to.c === 1));
    assert.ok(!moves.some((m) => m.kind === 'move' && m.to.r === 2 && m.to.c === 3), 'Blocked northward by pawn');
    assert.ok(!moves.some((m) => m.kind === 'move' && m.to.r === 3 && m.to.c === 2), 'No diagonal walk');

    const fire = moves.find((m) => m.kind === 'charmander_attack' && m.target.r === 2 && m.target.c === 4);
    assert.ok(fire);
    const res = commitMove(s, fire);
    assert.equal(res.state.board[4][3].type, 'charmander', 'Stays in place');
    assert.equal(res.state.board[2][4].hp, 1);

    // 2-HP King is NOT in check by Charmander fire, 1-HP King IS in check
    const sK = blankState('w');
    sK.board[7][4] = createPiece('k', 'w', 'wk');
    sK.board[0][4] = createPiece('k', 'b', 'bk');
    sK.board[5][3] = createPiece('charmander', 'b', 'bc');
    assert.equal(isKingInCheck(sK, 'w'), false);
    sK.board[7][4].hp = 1;
    assert.equal(isKingInCheck(sK, 'w'), true);
  });
});
