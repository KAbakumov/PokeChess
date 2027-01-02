import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_TIME_CONTROL,
  TIME_CONTROLS,
  TIME_CONTROL_ORDER,
  commitClock,
  createClock,
  formatClockMs,
  getClockDisplayState,
  getRemainingMs,
  normalizeTimeControl,
  pauseClock,
  startClockFor,
} from '../src/engine/gameClock.js';
import { createRoomStore } from '../src/server/roomStore.js';

test('TIME_CONTROLS defines exact Speedrun (1m), Blitz (3m), Rapid (5m), and Normal (10m) presets', () => {
  assert.deepEqual(TIME_CONTROL_ORDER, ['speedrun', 'blitz', 'five', 'normal']);
  assert.equal(TIME_CONTROLS.speedrun.ms, 60_000);
  assert.equal(TIME_CONTROLS.blitz.ms, 180_000);
  assert.equal(TIME_CONTROLS.five.ms, 300_000);
  assert.equal(TIME_CONTROLS.normal.ms, 600_000);
  assert.equal(normalizeTimeControl('unknown'), DEFAULT_TIME_CONTROL);
  assert.equal(normalizeTimeControl('FIVE'), 'five');
  assert.equal(normalizeTimeControl('speedrun'), 'speedrun');
});

test('createClock initializes paused waiting state with symmetric remaining time', () => {
  const c = createClock('blitz');
  assert.equal(c.controlId, 'blitz');
  assert.equal(c.remainingMs.w, 180_000);
  assert.equal(c.remainingMs.b, 180_000);
  assert.equal(c.activeColor, null);
  assert.equal(c.runningSince, null);
  assert.equal(c.pauseReason, 'waiting');
  assert.equal(getRemainingMs(c, 'w', Date.now() + 99_999), 180_000);
});

test('startClockFor with animation delayMs never deducts time during the animation window', () => {
  const t0 = 1_000_000;
  const c = createClock('speedrun');
  startClockFor(c, 'w', t0, 605);

  // Mid-animation (t0 + 400ms): zero time deducted and display reports paused
  assert.equal(getRemainingMs(c, 'w', t0 + 400), 60_000);
  const midDisplay = getClockDisplayState(c, 'w', t0 + 400);
  assert.equal(midDisplay.isRunning, false);
  assert.equal(midDisplay.isPaused, true);

  // Move made early during animation window commits 0ms loss
  const earlyCommit = commitClock(c, t0 + 500);
  assert.equal(earlyCommit.flaggedColor, null);
  assert.equal(c.remainingMs.w, 60_000);

  // After animation completes (t0 + 605ms + 2500ms thinking): exact 2500ms deducted
  const laterDisplay = getClockDisplayState(c, 'w', t0 + 605 + 2500);
  assert.equal(laterDisplay.isRunning, true);
  assert.equal(laterDisplay.remainingMs, 57_500);
  commitClock(c, t0 + 605 + 2500);
  assert.equal(c.remainingMs.w, 57_500);
});

test('pauseClock freezes elapsed time during penalty shot flight without losing extra ms', () => {
  const t0 = 2_000_000;
  const c = createClock('five');
  startClockFor(c, 'w', t0, 0);

  // Player aims for 4.2 seconds, then fires pawn
  pauseClock(c, t0 + 4200, 'penalty_flight');
  assert.equal(c.remainingMs.w, 300_000 - 4200);
  assert.equal(c.activeColor, null);
  assert.equal(c.pauseReason, 'penalty_flight');

  // Physics simulation runs for 3.8 seconds — clock stays completely frozen
  const midFlight = getClockDisplayState(c, 'w', t0 + 8000);
  assert.equal(midFlight.remainingMs, 300_000 - 4200);
  assert.equal(midFlight.isRunning, false);
  assert.equal(midFlight.isPaused, true);

  // Shot settles; next shot aiming begins
  startClockFor(c, 'w', t0 + 8000, 0);
  assert.equal(getRemainingMs(c, 'w', t0 + 9000), 300_000 - 5200);
});

test('commitClock flags expired color and stops the clock cleanly', () => {
  const t0 = 3_000_000;
  const c = createClock('speedrun');
  c.remainingMs.b = 1500;
  startClockFor(c, 'b', t0, 0);

  assert.equal(commitClock(c, t0 + 1499).flaggedColor, null);
  assert.equal(c.remainingMs.b, 1);

  const expired = commitClock(c, t0 + 1500);
  assert.equal(expired.flaggedColor, 'b');
  assert.equal(c.remainingMs.b, 0);
  assert.equal(c.activeColor, null);
  assert.equal(c.flaggedColor, 'b');
  assert.equal(c.pauseReason, 'gameover');

  // Subsequent startClockFor refuses to restart a flagged clock
  const restarted = startClockFor(c, 'w', t0 + 2000, 0);
  assert.equal(restarted.flaggedColor, 'b');
  assert.equal(c.activeColor, null);
});

test('formatClockMs displays M:SS normally and tenths under 10 seconds', () => {
  assert.equal(formatClockMs(600_000), '10:00');
  assert.equal(formatClockMs(300_000), '5:00');
  assert.equal(formatClockMs(180_000), '3:00');
  assert.equal(formatClockMs(60_000), '1:00');
  assert.equal(formatClockMs(42_100), '0:43');
  assert.equal(formatClockMs(9_450), '0:09.4');
  assert.equal(formatClockMs(500), '0:00.5');
  assert.equal(formatClockMs(0), '0:00.0');
});

test('roomStore persists and rehydrates clock state across server restart and snapshots', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokechess-clock-store-'));
  const storePath = path.join(tmpDir, 'rooms.json');
  try {
    const fakeWs = { readyState: 1 };
    const s1 = createRoomStore({ storePath, secret: 'test-secret-123456', debounceMs: 0, isOpenWs: () => true });
    const { room, token } = s1.createRoom(fakeWs, 'blitz');
    assert.equal(room.clock.controlId, 'blitz');
    assert.equal(room.clock.remainingMs.w, 180_000);

    room.clock.remainingMs.w = 152_340;
    s1.persistNow();
    const payload = s1.getRoomPayload(room);
    assert.equal(payload.clock.controlId, 'blitz');
    assert.equal(payload.clock.remainingMs.w, 152_340);
    assert.equal(typeof payload.serverNow, 'number');

    // Restart from disk
    const s2 = createRoomStore({ storePath, secret: 'test-secret-123456', debounceMs: 0, isOpenWs: () => true });
    const loaded = s2.rooms.get(room.code);
    assert.ok(loaded);
    assert.equal(loaded.clock.controlId, 'blitz');
    assert.equal(loaded.clock.remainingMs.w, 152_340);

    // Rehydrate purely from signed snapshot (fresh empty store)
    const s3 = createRoomStore({ storePath: path.join(tmpDir, 'empty.json'), secret: 'test-secret-123456', debounceMs: 0, isOpenWs: () => true });
    const joined = s3.joinRoom({ roomCode: room.code, playerToken: token, snapshot: payload.snapshot, ws: fakeWs });
    assert.equal(joined.ok, true);
    assert.equal(joined.room.clock.controlId, 'blitz');
    assert.equal(joined.room.clock.remainingMs.w, 152_340);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
