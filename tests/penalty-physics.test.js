import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAIShot, simulateShotHeadless } from '../src/penalty/penalty3d.js';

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
});
