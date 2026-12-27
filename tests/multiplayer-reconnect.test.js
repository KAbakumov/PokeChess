import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoomStore } from '../src/server/roomStore.js';
import { commitMove, getLegalMovesForSquare } from '../src/engine/gameEngine.js';

function makeWs(open = true) {
  return {
    readyState: open ? 1 : 3,
    closed: false,
    close() {
      this.closed = true;
      this.readyState = 3;
    },
  };
}

function makeTempStoreFile(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pokechess-${label}-`));
  return { dir, file: path.join(dir, 'rooms.json') };
}

describe('Multiplayer Room Persistence & Telegram Rejoin (roomStore)', () => {
  it('reconnects both White and Black with exact tokens and preserves state', () => {
    const { dir, file } = makeTempStoreFile('tokens');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-1', debounceMs: 0 });
      const wsW1 = makeWs(true);
      const created = store.createRoom(wsW1);
      const code = created.room.code;

      const wsB1 = makeWs(true);
      const joinedB = store.joinRoom({ roomCode: code, ws: wsB1 });
      assert.equal(joinedB.ok, true);
      assert.equal(joinedB.color, 'b');

      // White makes 1. e2->e4
      const e2e4 = getLegalMovesForSquare(created.room.state, 6, 4).find((m) => m.to.r === 4 && m.to.c === 4);
      const res = commitMove(created.room.state, e2e4);
      assert.equal(res.ok, true);
      created.room.state = res.state;
      store.persistNow();

      // Both disconnect cleanly
      assert.equal(store.handleDisconnect(created.room, 'w', wsW1), true);
      assert.equal(store.handleDisconnect(created.room, 'b', wsB1), true);
      wsW1.close();
      wsB1.close();

      // Reconnect using saved tokens
      const wsW2 = makeWs(true);
      const reW = store.joinRoom({ roomCode: code, playerToken: created.token, ws: wsW2 });
      assert.equal(reW.ok, true);
      assert.equal(reW.color, 'w');
      assert.equal(reW.reclaimed, true);

      const wsB2 = makeWs(true);
      const reB = store.joinRoom({ roomCode: code, playerToken: joinedB.token, ws: wsB2 });
      assert.equal(reB.ok, true);
      assert.equal(reB.color, 'b');
      assert.equal(reB.reclaimed, true);

      assert.equal(reB.room.state.board[4][4]?.type, 'p');
      assert.equal(reB.room.state.history.length, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reclaims disconnected Black seat when reopening link without localStorage token (Telegram WebView)', () => {
    const { dir, file } = makeTempStoreFile('telegram');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-2', debounceMs: 0 });
      const wsW = makeWs(true);
      const created = store.createRoom(wsW);
      const code = created.room.code;

      const wsB1 = makeWs(true);
      const joinedB = store.joinRoom({ roomCode: code, ws: wsB1 });
      assert.equal(joinedB.ok, true);
      assert.equal(joinedB.color, 'b');

      // Black closes Telegram in-app browser tab
      store.handleDisconnect(created.room, 'b', wsB1);
      wsB1.close();

      // Black reopens link in a fresh browser with NO token and NO snapshot
      const wsB2 = makeWs(true);
      const rejoined = store.joinRoom({ roomCode: code, playerToken: null, snapshot: null, ws: wsB2 });
      assert.equal(rejoined.ok, true);
      assert.equal(rejoined.color, 'b');
      assert.equal(rejoined.reclaimed, true);
      assert.notEqual(rejoined.token, joinedB.token, 'Reclaimed seat issues a fresh token');

      // Verify old stale token can no longer hijack the newly reclaimed seat
      const wsOld = makeWs(true);
      const denied = store.joinRoom({ roomCode: code, playerToken: joinedB.token, ws: wsOld });
      assert.equal(denied.ok, false);
      assert.equal(denied.code, 'ROOM_FULL');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reclaims disconnected White host seat while Black stays connected', () => {
    const { dir, file } = makeTempStoreFile('host');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-3', debounceMs: 0 });
      const wsW1 = makeWs(true);
      const created = store.createRoom(wsW1);
      const wsB = makeWs(true);
      store.joinRoom({ roomCode: created.room.code, ws: wsB });

      store.handleDisconnect(created.room, 'w', wsW1);
      wsW1.close();

      const wsW2 = makeWs(true);
      const reW = store.joinRoom({ roomCode: created.room.code, playerToken: null, ws: wsW2 });
      assert.equal(reW.ok, true);
      assert.equal(reW.color, 'w');
      assert.equal(reW.reclaimed, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a 3rd player with ROOM_FULL when both seats are actively connected', () => {
    const { dir, file } = makeTempStoreFile('full');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-4', debounceMs: 0 });
      const wsW = makeWs(true);
      const created = store.createRoom(wsW);
      const wsB = makeWs(true);
      store.joinRoom({ roomCode: created.room.code, ws: wsB });

      const wsStranger = makeWs(true);
      const rejected = store.joinRoom({ roomCode: created.room.code, playerToken: 'wrong-token', ws: wsStranger });
      assert.equal(rejected.ok, false);
      assert.equal(rejected.code, 'ROOM_FULL');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('replaces a stale zombie WebSocket when the owner reconnects with a valid token and ignores old close', () => {
    const { dir, file } = makeTempStoreFile('zombie');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-5', debounceMs: 0 });
      const wsW1 = makeWs(true);
      const created = store.createRoom(wsW1);
      const wsB = makeWs(true);
      store.joinRoom({ roomCode: created.room.code, ws: wsB });

      // Simulate mobile tab half-open socket (still readyState === OPEN on server)
      const wsW2 = makeWs(true);
      const reW = store.joinRoom({ roomCode: created.room.code, playerToken: created.token, ws: wsW2 });
      assert.equal(reW.ok, true);
      assert.equal(reW.color, 'w');
      assert.equal(reW.replacedWs, wsW1);

      // Closing the replaced old socket must NOT mark White disconnected
      assert.equal(store.handleDisconnect(created.room, 'w', wsW1), false);
      assert.equal(store.getRoomPayload(created.room).presence.w, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists rooms, tokens, history, Contest snapshot, and active penalty across server restart via disk store', () => {
    const { dir, file } = makeTempStoreFile('disk');
    try {
      const store1 = createRoomStore({ storePath: file, secret: 'test-secret-6', debounceMs: 0 });
      const wsW1 = makeWs(true);
      const created = store1.createRoom(wsW1);
      const code = created.room.code;
      const wsB1 = makeWs(true);
      const joinedB = store1.joinRoom({ roomCode: code, ws: wsB1 });

      const move = getLegalMovesForSquare(created.room.state, 6, 3).find((m) => m.to.r === 4 && m.to.c === 3);
      created.room.state = commitMove(created.room.state, move).state;
      created.room.penalty = {
        active: true,
        reason: 'contest',
        initiatedBy: 'b',
        phase: 'shoot',
        currentShooter: 'b',
        scores: { w: 0, b: 1 },
        shotsRemaining: { w: 5, b: 4 },
        shotSeq: 1,
        kingX: 1.2,
        kingZ: -3.2,
      };
      store1.persistNow();

      // Simulate full server restart with a brand-new roomStore reading the same file
      const store2 = createRoomStore({ storePath: file, debounceMs: 0 });
      const wsW2 = makeWs(true);
      const reW = store2.joinRoom({ roomCode: code, playerToken: created.token, ws: wsW2 });
      const wsB2 = makeWs(true);
      const reB = store2.joinRoom({ roomCode: code, playerToken: joinedB.token, ws: wsB2 });

      assert.equal(reW.ok, true);
      assert.equal(reW.color, 'w');
      assert.equal(reB.ok, true);
      assert.equal(reB.color, 'b');
      assert.equal(reW.room.state.board[4][3]?.type, 'p');
      assert.equal(reW.room.state.history.length, 1);
      assert.ok(reW.room.state.preLastMoveSnapshot, 'Contest preLastMoveSnapshot survives restart');
      assert.equal(reW.room.penalty?.scores.b, 1);
      assert.equal(reW.room.penalty?.shotsRemaining.b, 4);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rehydrates room, history, Contest preSnap, and seat tokenHashes from signed snapshot after cold start without disk file', () => {
    const { dir: d1, file: f1 } = makeTempStoreFile('snap1');
    const { dir: d2, file: f2 } = makeTempStoreFile('snap2');
    const sharedSecret = 'stable-cloud-run-room-secret-xyz';
    try {
      const store1 = createRoomStore({ storePath: f1, secret: sharedSecret, debounceMs: 0 });
      const wsW1 = makeWs(true);
      const created = store1.createRoom(wsW1);
      const code = created.room.code;
      const wsB1 = makeWs(true);
      const joinedB = store1.joinRoom({ roomCode: code, ws: wsB1 });

      const move = getLegalMovesForSquare(created.room.state, 6, 4).find((m) => m.to.r === 4 && m.to.c === 4);
      created.room.state = commitMove(created.room.state, move).state;
      const payload = store1.getRoomPayload(created.room);

      // Brand-new container with empty disk store and same ROOM_SECRET
      const store2 = createRoomStore({ storePath: f2, secret: sharedSecret, debounceMs: 0 });

      // Black reconnects first with snapshot + token -> MUST get Black (not White!)
      const wsB2 = makeWs(true);
      const reB = store2.joinRoom({ roomCode: code, playerToken: joinedB.token, snapshot: payload.snapshot, ws: wsB2 });
      assert.equal(reB.ok, true);
      assert.equal(reB.color, 'b');
      assert.equal(reB.room.state.board[4][4]?.type, 'p');
      assert.equal(reB.room.state.history.length, 1);
      assert.ok(reB.room.state.preLastMoveSnapshot, 'Contest preSnap survives cold start via signed snapshot');

      // White reconnects next with token -> MUST get White
      const wsW2 = makeWs(true);
      const reW = store2.joinRoom({ roomCode: code, playerToken: created.token, ws: wsW2 });
      assert.equal(reW.ok, true);
      assert.equal(reW.color, 'w');
    } finally {
      fs.rmSync(d1, { recursive: true, force: true });
      fs.rmSync(d2, { recursive: true, force: true });
    }
  });

  it('safely rejects tampered, wrong-secret, and mismatched-length snapshot signatures without throwing', () => {
    const { dir, file } = makeTempStoreFile('sec');
    try {
      const store = createRoomStore({ storePath: file, secret: 'real-secret', debounceMs: 0 });
      const snap = store.signSnapshot({ code: 'ABCDEF', state: { turn: 'w' } });

      assert.equal(store.verifySnapshot({ json: snap.json, sig: 'short' }), null);
      assert.equal(store.verifySnapshot({ json: snap.json, sig: '0'.repeat(snap.sig.length) }), null);
      assert.equal(store.verifySnapshot({ json: snap.json + ' ', sig: snap.sig }), null);
      assert.equal(store.verifySnapshot({ json: null, sig: null }), null);

      const ws = makeWs(true);
      const failed = store.joinRoom({ roomCode: 'ABCDEF', snapshot: { json: snap.json, sig: 'bad' }, ws });
      assert.equal(failed.ok, false);
      assert.equal(failed.code, 'ROOM_NOT_FOUND');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reclaims the seat disconnected longest when both players are offline without tokens', () => {
    const { dir, file } = makeTempStoreFile('both-off');
    try {
      const store = createRoomStore({ storePath: file, secret: 'test-secret-7', debounceMs: 0 });
      const wsW = makeWs(true);
      const created = store.createRoom(wsW);
      const wsB = makeWs(true);
      store.joinRoom({ roomCode: created.room.code, ws: wsB });

      store.handleDisconnect(created.room, 'w', wsW);
      created.room.players.w.disconnectedAt = 1000;
      store.handleDisconnect(created.room, 'b', wsB);
      created.room.players.b.disconnectedAt = 2000;

      const wsNew = makeWs(true);
      const res = store.joinRoom({ roomCode: created.room.code, ws: wsNew });
      assert.equal(res.ok, true);
      assert.equal(res.color, 'w');
      assert.equal(res.reclaimed, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
