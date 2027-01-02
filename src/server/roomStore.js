import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  canOfferPenaltySettlement,
  cloneState,
  createInitialState,
  serializeStatePublic,
} from '../engine/gameEngine.js';
import {
  DEFAULT_TIME_CONTROL,
  cloneClock,
  createClock,
} from '../engine/gameClock.js';

const MAX_ROOMS_DEFAULT = 500;
const MAX_PERSIST_SNAPSHOT_BYTES = 200_000;

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function hashToken(token) {
  if (!token || typeof token !== 'string') return null;
  return crypto.createHash('sha256').update(token).digest('hex');
}

function timingSafeHexEqual(aStr, bStr) {
  if (typeof aStr !== 'string' || typeof bStr !== 'string') return false;
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function serializePlayerForDisk(player) {
  if (!player) return null;
  return {
    token: player.token || null,
    tokenHash: player.tokenHash || hashToken(player.token),
    disconnectedAt: player.disconnectedAt ?? null,
    lastSeenAt: player.lastSeenAt ?? null,
  };
}

function deserializePlayerFromDisk(raw) {
  if (!raw) return null;
  return {
    token: raw.token || null,
    tokenHash: raw.tokenHash || hashToken(raw.token),
    ws: null,
    disconnectedAt: raw.disconnectedAt ?? Date.now(),
    lastSeenAt: raw.lastSeenAt ?? null,
  };
}

function compactPreSnapshot(state) {
  if (!state || !state.preLastMoveSnapshot) return null;
  try {
    const snap = cloneState(state.preLastMoveSnapshot, false);
    snap.preLastMoveSnapshot = null;
    const size = Buffer.byteLength(JSON.stringify(snap), 'utf8');
    return size <= MAX_PERSIST_SNAPSHOT_BYTES ? snap : null;
  } catch {
    return null;
  }
}

/**
 * Persistent room manager with HMAC-signed snapshots, atomic disk backup,
 * token-based exact reconnects, and safe reclaim of disconnected seats for
 * mobile/Telegram WebView link reopens that lose localStorage.
 */
export function createRoomStore({
  storePath = process.env.ROOMS_FILE || path.join(os.tmpdir(), 'pokechess-rooms.json'),
  secret = process.env.ROOM_SECRET || '',
  maxRooms = MAX_ROOMS_DEFAULT,
  isOpenWs = (ws) => Boolean(ws && ws.readyState === 1),
  debounceMs = 150,
} = {}) {
  const rooms = new Map();
  let signSecret = secret || '';
  let persistTimer = null;

  function loadFromDisk() {
    if (!storePath) return;
    try {
      if (!fs.existsSync(storePath)) return;
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (!signSecret && typeof raw.secret === 'string' && raw.secret.length >= 16) {
        signSecret = raw.secret;
      }
      if (Array.isArray(raw.rooms)) {
        for (const r of raw.rooms) {
          if (!r || !r.code || !r.state) continue;
          rooms.set(r.code, {
            code: r.code,
            state: r.state,
            players: {
              w: deserializePlayerFromDisk(r.players?.w),
              b: deserializePlayerFromDisk(r.players?.b),
            },
            penalty: r.penalty || null,
            penaltyOffer: r.penaltyOffer || null,
            clock: r.clock ? cloneClock(r.clock) : null,
            createdAt: r.createdAt || Date.now(),
            updatedAt: r.updatedAt || Date.now(),
          });
        }
      }
    } catch {
      // Corrupt/unreadable backup file should not prevent server boot
    }
  }

  loadFromDisk();

  if (!signSecret) {
    signSecret = crypto.randomBytes(32).toString('hex');
  }

  function evictOverflow() {
    if (rooms.size <= maxRooms) return;
    const sorted = [...rooms.values()].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    while (rooms.size > maxRooms && sorted.length > 0) {
      const oldest = sorted.shift();
      const anyOpen = isOpenWs(oldest.players.w?.ws) || isOpenWs(oldest.players.b?.ws);
      if (!anyOpen) rooms.delete(oldest.code);
    }
  }

  function persistNow() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!storePath) return;
    try {
      evictOverflow();
      const dir = path.dirname(storePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = {
        version: 1,
        secret: signSecret,
        savedAt: Date.now(),
        rooms: [...rooms.values()].map((r) => ({
          code: r.code,
          state: r.state,
          players: {
            w: serializePlayerForDisk(r.players.w),
            b: serializePlayerForDisk(r.players.b),
          },
          penalty: r.penalty || null,
          penaltyOffer: r.penaltyOffer || null,
          clock: r.clock || null,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        })),
      };
      const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmpPath, storePath);
    } catch {
      // Disk persistence is best-effort; never crash active matches
    }
  }

  function schedulePersist() {
    if (!storePath) return;
    if (debounceMs <= 0) {
      persistNow();
      return;
    }
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, debounceMs);
    if (typeof persistTimer.unref === 'function') persistTimer.unref();
  }

  function generateRoomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    return rooms.has(code) ? generateRoomCode() : code;
  }

  function signSnapshot(payload) {
    const json = JSON.stringify(payload);
    const sig = crypto.createHmac('sha256', signSecret).update(json).digest('hex');
    return { json, sig };
  }

  function verifySnapshot(snapshot) {
    if (!snapshot || typeof snapshot.json !== 'string' || typeof snapshot.sig !== 'string') return null;
    const expected = crypto.createHmac('sha256', signSecret).update(snapshot.json).digest('hex');
    if (!timingSafeHexEqual(expected, snapshot.sig)) return null;
    try {
      return JSON.parse(snapshot.json);
    } catch {
      return null;
    }
  }

  function matchesPlayerToken(player, providedToken) {
    if (!player || !providedToken || typeof providedToken !== 'string') return false;
    if (player.token && timingSafeHexEqual(player.token, providedToken)) return true;
    if (player.tokenHash) {
      const h = hashToken(providedToken);
      if (h && timingSafeHexEqual(player.tokenHash, h)) return true;
    }
    return false;
  }

  function createRoom(ws, timeControl = DEFAULT_TIME_CONTROL) {
    const code = generateRoomCode();
    const token = generateToken();
    const now = Date.now();
    const room = {
      code,
      state: createInitialState(),
      players: {
        w: { token, tokenHash: hashToken(token), ws, disconnectedAt: null, lastSeenAt: now },
        b: null,
      },
      penalty: null,
      penaltyOffer: null,
      clock: createClock(timeControl),
      createdAt: now,
      updatedAt: now,
    };
    rooms.set(code, room);
    persistNow();
    return { room, color: 'w', token };
  }

  function rehydrateFromSnapshot(code, verified) {
    const state = cloneState(verified.state, false);
    if (verified.preSnap) {
      state.preLastMoveSnapshot = verified.preSnap;
    }
    state.canContest = Boolean(verified.preSnap || verified.hasPreSnap || verified.state.canContest);
    if (Array.isArray(verified.state.history)) {
      state.history = verified.state.history.map((h) => ({ ...h }));
    }
    const now = Date.now();
    const room = {
      code,
      state,
      players: {
        w: verified.tokenHashes?.w
          ? { token: null, tokenHash: verified.tokenHashes.w, ws: null, disconnectedAt: now, lastSeenAt: null }
          : null,
        b: verified.tokenHashes?.b
          ? { token: null, tokenHash: verified.tokenHashes.b, ws: null, disconnectedAt: now, lastSeenAt: null }
          : null,
      },
      penalty: verified.penalty || null,
      penaltyOffer: verified.penaltyOffer || null,
      clock: verified.clock ? cloneClock(verified.clock) : null,
      createdAt: verified.createdAt || now,
      updatedAt: now,
    };
    rooms.set(code, room);
    return room;
  }

  function chooseDisconnectedSeat(room) {
    const wConn = isOpenWs(room.players.w?.ws);
    const bConn = isOpenWs(room.players.b?.ws);
    if (!wConn && bConn) return 'w';
    if (wConn && !bConn) return 'b';
    if (!wConn && !bConn) {
      const wDisc = room.players.w?.disconnectedAt ?? 0;
      const bDisc = room.players.b?.disconnectedAt ?? 0;
      // Prefer the seat that has been offline longer; break exact ties toward 'b' (invitee)
      return wDisc < bDisc ? 'w' : 'b';
    }
    return null;
  }

  function joinRoom({ roomCode, playerToken = null, snapshot = null, ws = null }) {
    const code = String(roomCode || '').trim().toUpperCase();
    if (!code || code.length < 4) {
      return { ok: false, code: 'ROOM_NOT_FOUND' };
    }

    let room = rooms.get(code);
    if (!room && snapshot) {
      const verified = verifySnapshot(snapshot);
      if (verified && verified.code === code && verified.state) {
        room = rehydrateFromSnapshot(code, verified);
      }
    }

    if (!room) {
      return { ok: false, code: 'ROOM_NOT_FOUND' };
    }

    const now = Date.now();

    // 1. Exact token match (same browser, cookie, or post-restart snapshot hash match)
    for (const color of ['w', 'b']) {
      const seat = room.players[color];
      if (matchesPlayerToken(seat, playerToken)) {
        const replacedWs = seat.ws && seat.ws !== ws ? seat.ws : null;
        seat.token = playerToken;
        seat.tokenHash = hashToken(playerToken);
        seat.ws = ws;
        seat.disconnectedAt = null;
        seat.lastSeenAt = now;
        room.updatedAt = now;
        schedulePersist();
        return { ok: true, room, color, token: playerToken, reclaimed: true, replacedWs };
      }
    }

    // 2. Empty seat
    for (const color of ['w', 'b']) {
      if (!room.players[color]) {
        const token = generateToken();
        room.players[color] = {
          token,
          tokenHash: hashToken(token),
          ws,
          disconnectedAt: null,
          lastSeenAt: now,
        };
        room.updatedAt = now;
        persistNow();
        return { ok: true, room, color, token, reclaimed: false, replacedWs: null };
      }
    }

    // 3. Reclaim a disconnected seat (handles Telegram WebView / cross-browser link reopen without localStorage)
    const reclaimColor = chooseDisconnectedSeat(room);
    if (reclaimColor) {
      const seat = room.players[reclaimColor];
      const replacedWs = seat.ws && seat.ws !== ws ? seat.ws : null;
      const token = generateToken();
      room.players[reclaimColor] = {
        token,
        tokenHash: hashToken(token),
        ws,
        disconnectedAt: null,
        lastSeenAt: now,
      };
      room.updatedAt = now;
      persistNow();
      return { ok: true, room, color: reclaimColor, token, reclaimed: true, replacedWs };
    }

    // 4. Both seats are actively connected with different tokens
    return { ok: false, code: 'ROOM_FULL' };
  }

  function handleDisconnect(room, color, ws) {
    if (!room || !color) return false;
    const seat = room.players[color];
    if (!seat || seat.ws !== ws) return false;
    const now = Date.now();
    seat.ws = null;
    seat.disconnectedAt = now;
    seat.lastSeenAt = now;
    room.updatedAt = now;
    schedulePersist();
    return true;
  }

  function getRoomPayload(room) {
    const statePublic = serializeStatePublic(room.state);
    const presence = {
      w: isOpenWs(room.players.w?.ws),
      b: isOpenWs(room.players.b?.ws),
      wJoined: Boolean(room.players.w),
      bJoined: Boolean(room.players.b),
    };
    const snapshot = signSnapshot({
      code: room.code,
      state: statePublic,
      hasPreSnap: Boolean(room.state.preLastMoveSnapshot),
      preSnap: compactPreSnapshot(room.state),
      tokenHashes: {
        w: room.players.w?.tokenHash || hashToken(room.players.w?.token),
        b: room.players.b?.tokenHash || hashToken(room.players.b?.token),
      },
      penalty: room.penalty || null,
      penaltyOffer: room.penaltyOffer || null,
      clock: room.clock || null,
      createdAt: room.createdAt,
    });
    return {
      type: 'room_state',
      roomCode: room.code,
      state: statePublic,
      presence,
      penalty: room.penalty,
      penaltyOffer: room.penaltyOffer,
      clock: room.clock || null,
      serverNow: Date.now(),
      canOfferSettlement: canOfferPenaltySettlement(room.state),
      snapshot,
    };
  }

  return {
    rooms,
    createRoom,
    joinRoom,
    handleDisconnect,
    getRoomPayload,
    signSnapshot,
    verifySnapshot,
    persistNow,
    schedulePersist,
  };
}
