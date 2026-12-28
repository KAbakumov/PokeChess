import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAIShot, simulateShotHeadless } from '../src/penalty/penalty3d.js';
import {
  PAWN_HOME_Z,
  KING_HOME_Z,
  appendExtraPawnSnapshot,
  createInitialPawnsSnapshot,
  findExtraPawnX,
  resolveKingSpawnX,
  sanitizePawnSnapshotList,
} from '../src/penalty/suddenDeath.js';

describe('3D Chapayev Penalty Physics & AI Aim', () => {
  it('keeps fired pawn on the board on moderate miss and leaves King upright without scoring', () => {
    const res = simulateShotHeadless({ pawnX: -2.0, kingX: 2.5, vx: 0, vz: -8.0, spin: 4.0 });
    assert.equal(res.scored, false);
    assert.equal(res.pawn.used, true);
    assert.equal(res.pawn.offBoard, false);
    assert.equal(res.king.toppled, false);
    assert.equal(res.king.offBoard, false);
  });

  it('does not score on a weak nudge that slides the King without toppling or knocking it off', () => {
    const res = simulateShotHeadless({ pawnX: 0, kingX: 0, vx: 0, vz: -9.0 });
    assert.equal(res.scored, false);
    assert.ok(res.king.z < -3.3);
    assert.equal(res.king.toppled, false);
    assert.equal(res.king.offBoard, false);
  });

  it('scores when a strong hit topples or knocks the King off the board', () => {
    const res = simulateShotHeadless({ pawnX: 0, kingX: 0, vx: 0, vz: -22.0, spin: 2.5 });
    assert.equal(res.scored, true);
    assert.ok(res.king.toppled || res.king.offBoard);
  });

  it('uses resting fired pawns as physical obstacle pieces for ricochets', () => {
    const res = simulateShotHeadless({
      pawnX: 0,
      pawnZ: 3.2,
      kingX: 0,
      kingZ: -3.2,
      vx: 0,
      vz: -16.0,
      extraPawns: [{ x: 0, z: 0.0, used: true }],
    });
    assert.ok(res.pawns[1].z < -0.5);
  });

  it('AI prefers an unblocked unused pawn lane over a blocked lane', () => {
    const pawns = [
      { idx: 0, x: 0.0, z: 3.2, radius: 0.36, used: false, offBoard: false },
      { idx: 1, x: 0.0, z: 0.5, radius: 0.36, used: true, offBoard: false }, // blocks idx 0
      { idx: 2, x: 2.8, z: 3.2, radius: 0.36, used: false, offBoard: false }, // clear lane
    ];
    const shot = computeAIShot(pawns, { x: 0.0, z: -3.2 }, () => 0.5);
    assert.equal(shot.pawnIndex, 2, 'AI should pick clear lane pawn idx 2');
  });

  it('returns null when all pawns are already used', () => {
    const pawns = [{ idx: 0, x: 0, z: 3.2, radius: 0.36, used: true, offBoard: false }];
    assert.equal(computeAIShot(pawns, { x: 0, z: -3.2 }), null);
  });

  it('achieves a fair AI knock-off rate (25%-85% across 40 trials)', () => {
    let seed = 1234567;
    const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    let hits = 0;
    const trials = 40;
    for (let i = 0; i < trials; i++) {
      const kx = -2.8 + rng() * 5.6;
      const pawns = [-2.8, -1.4, 0, 1.4, 2.8].map((x, idx) => ({
        idx, x, z: 3.2, radius: 0.36, used: false, offBoard: false,
      }));
      const shot = computeAIShot(pawns, { x: kx, z: -3.2 }, rng);
      assert.ok(shot);
      const sim = simulateShotHeadless({
        pawnX: pawns[shot.pawnIndex].x,
        kingX: kx,
        kingZ: -3.2,
        vx: shot.vx,
        vz: shot.vz,
        spin: shot.spin,
        hitY: shot.hitY,
        hitOffsetX: shot.hitOffsetX,
        hitOffsetZ: shot.hitOffsetZ,
      });
      if (sim.scored) hits++;
    }
    const rate = hits / trials;
    assert.ok(rate >= 0.25 && rate <= 0.85, `Expected fair AI hit rate [0.25, 0.85], got ${rate}`);
  });

  it('scores cleanly and stays upright along its lane on a low centered skill shot', () => {
    const glide = simulateShotHeadless({
      pawnX: 0,
      kingX: 3.5,
      vx: 0,
      vz: -18.5,
      hitY: 0.15,
      hitOffsetX: 0,
    });
    assert.equal(glide.pawn.toppled, false);
    assert.equal(glide.pawn.x, 0);

    const res = simulateShotHeadless({
      pawnX: 0,
      kingX: 0,
      vx: 0,
      vz: -18.5,
      hitY: 0.15,
      hitOffsetX: 0,
    });
    assert.equal(res.scored, true);
  });

  it('topples and rolls short on a high head strike', () => {
    const res = simulateShotHeadless({
      pawnX: 0,
      kingX: 0,
      vx: 0,
      vz: -22.0,
      hitY: 0.80,
      hitOffsetX: 0,
    });
    assert.equal(res.pawn.toppled, true);
    assert.equal(res.scored, false);
    assert.ok(res.pawn.z > -2.5, `Expected pawn to stall short of King, got z=${res.pawn.z}`);
  });

  it('tips over and falls short on a careless hard mid-height slam', () => {
    const res = simulateShotHeadless({
      pawnX: 0,
      kingX: 0,
      vx: 0,
      vz: -24.0,
      hitY: 0.48,
      hitOffsetX: 0,
    });
    assert.equal(res.pawn.toppled, true);
    assert.equal(res.scored, false);
  });

  it('deflects, spins, and misses the King on an off-center edge strike', () => {
    const res = simulateShotHeadless({
      pawnX: 0,
      kingX: 0,
      vx: 0,
      vz: -19.0,
      hitY: 0.20,
      hitOffsetX: 0.30,
    });
    assert.ok(Math.abs(res.pawn.yaw) > 0.8, `Expected noticeable yaw spin, got ${res.pawn.yaw}`);
    assert.ok(Math.abs(res.pawn.x) > 0.5, `Expected lateral deflection, got x=${res.pawn.x}`);
    assert.equal(res.scored, false);
  });

  it('deflects and spins symmetrically for left vs right off-center strikes', () => {
    const left = simulateShotHeadless({ pawnX: 0, kingX: 3.5, vx: 0, vz: -18.0, hitY: 0.20, hitOffsetX: -0.28 });
    const right = simulateShotHeadless({ pawnX: 0, kingX: -3.5, vx: 0, vz: -18.0, hitY: 0.20, hitOffsetX: 0.28 });
    assert.ok(Math.abs(left.pawn.x) > 0.5 && Math.sign(left.pawn.x) === -Math.sign(right.pawn.x), `Expected opposite X deflections: left=${left.pawn.x}, right=${right.pawn.x}`);
    assert.ok(left.pawn.yaw < 0 && right.pawn.yaw > 0, `Expected opposite yaw signs: left=${left.pawn.yaw}, right=${right.pawn.yaw}`);
    assert.ok(Math.abs(left.pawn.x + right.pawn.x) < 0.05);
    assert.ok(Math.abs(left.pawn.yaw + right.pawn.yaw) < 0.05);
  });

  it('sudden death: preserves all existing resting/toppled/off-board pawns and adds 1 fresh extra pawn per round', () => {
    const reg = createInitialPawnsSnapshot(5);
    assert.equal(reg.length, 5);
    assert.deepEqual(reg.map((p) => p.x), [-2.8, -1.4, 0, 1.4, 2.8]);
    assert.ok(reg.every((p) => p.used === false && p.z === PAWN_HOME_Z));

    // Simulate end of regulation: all 5 fired, scattered poses including toppled & off-board
    const afterReg = [
      { idx: 0, homeX: -2.8, x: -2.1, y: 0, z: 0.4, yaw: 1.2, tiltAngle: 1.38, tiltDir: 0.4, rollAngle: 0.9, used: true, toppled: true, offBoard: false },
      { idx: 1, homeX: -1.4, x: -1.1, y: 0, z: -2.2, yaw: 0.2, tiltAngle: 0, tiltDir: 0, rollAngle: 0, used: true, toppled: false, offBoard: false },
      { idx: 2, homeX: 0, x: 0.05, y: 0, z: 3.18, yaw: 0.1, tiltAngle: 0, tiltDir: 0, rollAngle: 0, used: true, toppled: false, offBoard: false }, // blocks x=0!
      { idx: 3, homeX: 1.4, x: 1.8, y: -0.5, z: -4.8, yaw: -0.5, tiltAngle: 1.38, tiltDir: -1.0, rollAngle: 2.1, used: true, toppled: true, offBoard: true },
      { idx: 4, homeX: 2.8, x: 2.4, y: 0, z: 1.1, yaw: 0, tiltAngle: 0, tiltDir: 0, rollAngle: 0, used: true, toppled: false, offBoard: false },
    ];

    // Overtime Round 1 -> 6 pawns: original 5 preserved verbatim + 1 fresh extra pawn NOT overlapping x=0
    const ot1 = appendExtraPawnSnapshot(afterReg);
    assert.equal(ot1.length, 6);
    assert.deepEqual(ot1.slice(0, 5), afterReg, 'All 5 regulation pawns must stay untouched with exact resting poses');
    assert.equal(ot1[5].idx, 5);
    assert.equal(ot1[5].used, false);
    assert.equal(ot1[5].z, PAWN_HOME_Z);
    assert.notEqual(ot1[5].x, 0, 'Extra pawn must avoid pawn blocking x=0');
    assert.equal(ot1[5].x, -1.4);

    // Overtime Round 2 -> mark pawn #5 used right where it is, append pawn #6 -> 7 pawns
    ot1[5].used = true;
    const ot2 = appendExtraPawnSnapshot(ot1);
    assert.equal(ot2.length, 7);
    assert.equal(ot2[5].used, true);
    assert.equal(ot2[6].used, false);
    assert.equal(ot2[6].idx, 6);
    assert.equal(ot2[6].x, 1.4, 'Next extra pawn picks next clear starting-row slot');

    // Off-board pawn at (0, 3.2) does NOT block spawning an extra pawn at x=0
    const offBoardCenter = [{ idx: 0, x: 0, y: -0.5, z: 3.2, used: true, toppled: true, offBoard: true }];
    assert.equal(findExtraPawnX(offBoardCenter), 0);

    // Extra pawn triggers no overlap even when row is crowded (13+ pawns)
    const crowded = [];
    for (let i = 0; i < 14; i++) {
      const next = appendExtraPawnSnapshot(crowded);
      crowded.push(next[next.length - 1]);
      crowded[crowded.length - 1].used = true;
    }
    assert.equal(crowded.length, 14);
    assert.ok(crowded.every((p) => Number.isFinite(p.x) && p.x >= -3.5 && p.x <= 3.5));

    // King respawn nudges away from resting on-board pawn near King row, ignores off-board pawn
    const blockingKing = [{ x: 0.2, z: KING_HOME_Z, offBoard: false, toppled: false }];
    const nudgedX = resolveKingSpawnX(blockingKing, 0.2, KING_HOME_Z);
    assert.ok(Math.abs(nudgedX - 0.2) >= 0.8, `Expected King to nudge clear of resting pawn, got ${nudgedX}`);
    assert.equal(resolveKingSpawnX([{ x: 0.2, z: KING_HOME_Z, offBoard: true, toppled: true }], 0.2, KING_HOME_Z), 0.2);

    // Sanitizer rejects invalid inputs, clamps bounds, and caps list length
    assert.equal(sanitizePawnSnapshotList(null), null);
    assert.equal(sanitizePawnSnapshotList([]), null);
    const sanitized = sanitizePawnSnapshotList([
      { x: 999, y: -99, z: -999, tiltAngle: 99, used: 1, toppled: 0, offBoard: true },
    ]);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].x, 11.5);
    assert.equal(sanitized[0].y, -2);
    assert.equal(sanitized[0].z, -11.5);
    assert.equal(sanitized[0].used, true);
    assert.equal(sanitized[0].offBoard, true);
    assert.equal(sanitizePawnSnapshotList(Array.from({ length: 100 }, () => ({ x: 0, z: 3.2 }))).length, 64);
  });
});
