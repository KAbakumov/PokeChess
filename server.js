import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  applyFiftyFifty,
  canContestLastMove,
  canOfferPenaltySettlement,
  commitMove,
  createInitialState,
  oppositeColor,
  resolveContestResult,
} from './src/engine/gameEngine.js';
import { createAccountStore } from './src/server/accountStore.js';
import { createLobbyManager } from './src/server/lobbyManager.js';
import { createRoomStore } from './src/server/roomStore.js';
import { generateGuestName, validateGuestName } from './src/shared/accountRules.js';
import {
  appendExtraPawnSnapshot,
  createInitialPawnsSnapshot,
  sanitizePawnSnapshotList,
} from './src/penalty/suddenDeath.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const LOBBY_DISCONNECT_GRACE_MS = Math.max(500, Number(process.env.LOBBY_DISCONNECT_GRACE_MS) || 30_000);
const LOBBY_RESERVATION_TIMEOUT_MS = Math.max(1000, Number(process.env.LOBBY_RESERVATION_TIMEOUT_MS) || 30_000);

const isOpenWs = (ws) => Boolean(ws && ws.readyState === WebSocket.OPEN);

const accountStore = createAccountStore();
const store = createRoomStore({ isOpenWs });
const { rooms } = store;

// Per-socket binding & identity maps so matchmaking can atomically bind both paired sockets
const socketBindings = new Map(); // ws -> { room, color }
const socketIdentities = new Map(); // ws -> { uid, guestId, displayName, rating, isGuest }
const disconnectTimers = new Map(); // roomCode -> Timeout

function send(ws, msg) {
  if (isOpenWs(ws)) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(room, msg) {
  for (const color of ['w', 'b']) {
    const player = room.players[color];
    if (player && player.ws) send(player.ws, msg);
  }
}

function getRoomPayload(room) {
  return store.getRoomPayload(room);
}

function getOrDefaultIdentity(ws) {
  if (!socketIdentities.has(ws)) {
    const guestId = crypto.randomUUID();
    socketIdentities.set(ws, {
      uid: null,
      guestId,
      displayName: generateGuestName(),
      rating: null,
      isGuest: true,
    });
  }
  return socketIdentities.get(ws);
}

function toRoomMeta(identity) {
  if (!identity) return null;
  return {
    uid: identity.uid || null,
    displayName: identity.displayName || 'Guest',
    rating: Number.isFinite(Number(identity.rating)) ? Math.round(Number(identity.rating)) : null,
    isGuest: Boolean(identity.isGuest ?? !identity.uid),
  };
}

function clearDisconnectGrace(room) {
  if (!room) return;
  const t = disconnectTimers.get(room.code);
  if (t) {
    clearTimeout(t);
    disconnectTimers.delete(room.code);
  }
  room.disconnectGrace = null;
}

function isGameOverStatus(status) {
  return ['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(status);
}

async function maybeRecordRoomOutcome(room) {
  if (!room || !room.players?.w || !room.players?.b) return;
  if (!isGameOverStatus(room.state?.status)) return;
  if (room.recordedMatchId && room.recordedMatchId === room.currentMatchId) return;

  const matchId = room.currentMatchId || crypto.randomUUID();
  room.currentMatchId = matchId;
  room.recordedMatchId = matchId; // set synchronously before await to prevent double recording

  try {
    const summary = await accountStore.recordCompletedMatch({
      matchId,
      category: room.matchType === 'lobby' ? 'online' : 'vsFriends',
      ranked: Boolean(room.ranked),
      white: room.playerMeta?.w || { uid: null, displayName: 'White', isGuest: true },
      black: room.playerMeta?.b || { uid: null, displayName: 'Black', isGuest: true },
      winnerColor: room.state.winner || 'draw',
      reason: room.state.winReason || room.state.status,
    });
    room.matchSummary = summary;
    if (summary?.ratingChanges) {
      if (summary.ratingChanges.w && room.playerMeta?.w) {
        room.playerMeta.w.rating = summary.ratingChanges.w.after;
        if (room.playerMeta.w.uid) syncActiveUserIdentity(room.playerMeta.w.uid, { rating: summary.ratingChanges.w.after });
      }
      if (summary.ratingChanges.b && room.playerMeta?.b) {
        room.playerMeta.b.rating = summary.ratingChanges.b.after;
        if (room.playerMeta.b.uid) syncActiveUserIdentity(room.playerMeta.b.uid, { rating: summary.ratingChanges.b.after });
      }
    }
    store.persistNow();
    broadcast(room, getRoomPayload(room));
  } catch (err) {
    console.error('[match-record] failed:', err?.message || err);
    room.recordedMatchId = null;
  }
}

function scheduleDisconnectGrace(room, color) {
  if (!room || room.matchType !== 'lobby') return;
  if (!room.players?.w || !room.players?.b) return;
  if (isGameOverStatus(room.state?.status)) return;

  // If the other player is already disconnected too, replace timer only if none running
  clearDisconnectGrace(room);
  const expiresAt = Date.now() + LOBBY_DISCONNECT_GRACE_MS;
  room.disconnectGrace = { color, expiresAt, graceMs: LOBBY_DISCONNECT_GRACE_MS };
  const timer = setTimeout(() => {
    disconnectTimers.delete(room.code);
    if (!rooms.has(room.code)) return;
    if (isOpenWs(room.players[color]?.ws)) {
      room.disconnectGrace = null;
      broadcast(room, getRoomPayload(room));
      return;
    }
    if (isGameOverStatus(room.state?.status)) return;
    room.disconnectGrace = null;
    room.penalty = null;
    room.penaltyOffer = null;
    room.state.status = 'resigned';
    room.state.winner = oppositeColor(color);
    room.state.winReason = 'disconnect';
    store.persistNow();
    broadcast(room, getRoomPayload(room));
    void maybeRecordRoomOutcome(room);
  }, LOBBY_DISCONNECT_GRACE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  disconnectTimers.set(room.code, timer);
}

const lobby = createLobbyManager({
  send,
  isOpenWs,
  getActiveMatchesCount: () => store.getActiveMatchesCount(),
  reservationTimeoutMs: LOBBY_RESERVATION_TIMEOUT_MS,
  onMatchPaired: (entryA, entryB) => {
    // Randomize White/Black seats fairly
    const aIsWhite = crypto.randomInt(0, 2) === 0;
    const whiteEntry = aIsWhite ? entryA : entryB;
    const blackEntry = aIsWhite ? entryB : entryA;
    const ranked = Boolean(!whiteEntry.identity.isGuest && !blackEntry.identity.isGuest);

    const { room, tokens } = store.createMatchedRoom({
      whiteWs: whiteEntry.ws,
      blackWs: blackEntry.ws,
      whiteMeta: toRoomMeta(whiteEntry.identity),
      blackMeta: toRoomMeta(blackEntry.identity),
      ranked,
    });

    socketBindings.set(whiteEntry.ws, { room, color: 'w' });
    socketBindings.set(blackEntry.ws, { room, color: 'b' });

    send(whiteEntry.ws, {
      type: 'lobby_match_started',
      roomCode: room.code,
      color: 'w',
      playerToken: tokens.w,
      ranked,
      opponent: toRoomMeta(blackEntry.identity),
    });
    send(blackEntry.ws, {
      type: 'lobby_match_started',
      roomCode: room.code,
      color: 'b',
      playerToken: tokens.b,
      ranked,
      opponent: toRoomMeta(whiteEntry.identity),
    });

    send(whiteEntry.ws, {
      type: 'room_joined',
      roomCode: room.code,
      color: 'w',
      playerToken: tokens.w,
      reclaimed: false,
      matchType: 'lobby',
      ranked,
    });
    send(blackEntry.ws, {
      type: 'room_joined',
      roomCode: room.code,
      color: 'b',
      playerToken: tokens.b,
      reclaimed: false,
      matchType: 'lobby',
      ranked,
    });
    broadcast(room, getRoomPayload(room));
  },
});

function syncActiveUserIdentity(uid, updates = {}) {
  if (!uid) return;
  for (const [, id] of socketIdentities.entries()) {
    if (id.uid === uid) {
      if (typeof updates.displayName === 'string') id.displayName = updates.displayName;
      if (Number.isFinite(Number(updates.rating))) id.rating = Math.round(Number(updates.rating));
    }
  }
  lobby.updateIdentity(uid, updates);
  store.updateUserMeta(uid, updates);
}

/* ---------- Express REST API ---------- */
const app = express();
app.use(express.json({ limit: '1mb' }));

async function extractAuthUser(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  const verified = await accountStore.verifyAuthToken(token);
  if (!verified) return null;
  return accountStore.ensureUser(verified);
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    storeBackend: accountStore.backend,
    rooms: rooms.size,
    queue: lobby.getQueueCount(),
    uptime: Math.round(process.uptime()),
  });
});

app.get('/api/firebase-config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const apiKey = process.env.FIREBASE_API_KEY || '';
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN || '';
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
  const appId = process.env.FIREBASE_APP_ID || '';
  if (!apiKey || !authDomain || !projectId || !appId) {
    return res.json({ ok: true, configured: false, config: null });
  }
  return res.json({
    ok: true,
    configured: true,
    config: {
      apiKey,
      authDomain,
      projectId,
      appId,
      ...(process.env.FIREBASE_STORAGE_BUCKET ? { storageBucket: process.env.FIREBASE_STORAGE_BUCKET } : {}),
      ...(process.env.FIREBASE_MESSAGING_SENDER_ID ? { messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID } : {}),
    },
  });
});

app.post('/api/auth/session', async (req, res) => {
  try {
    const user = await extractAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    const withRank = await accountStore.getUserWithRank(user.uid);
    return res.json({ ok: true, user: withRank?.user || user, rank: withRank?.rank ?? null, totalPlayers: withRank?.totalPlayers ?? 0 });
  } catch (err) {
    console.error('[api/auth/session]', err);
    return res.status(500).json({ ok: false, code: 'SERVER_ERROR' });
  }
});

app.get('/api/profile', async (req, res) => {
  try {
    const user = await extractAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    const withRank = await accountStore.getUserWithRank(user.uid);
    return res.json({ ok: true, user: withRank?.user || user, rank: withRank?.rank ?? null, totalPlayers: withRank?.totalPlayers ?? 0 });
  } catch (err) {
    console.error('[api/profile]', err);
    return res.status(500).json({ ok: false, code: 'SERVER_ERROR' });
  }
});

app.post('/api/profile/nickname', async (req, res) => {
  try {
    const user = await extractAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    const result = await accountStore.updateNickname(user.uid, req.body?.nickname);
    if (!result.ok) {
      const status = result.code === 'NICKNAME_TAKEN' ? 409 : 400;
      return res.status(status).json({ ok: false, code: result.code });
    }
    syncActiveUserIdentity(user.uid, { displayName: result.user.nickname, rating: result.user.rating });
    const withRank = await accountStore.getUserWithRank(user.uid);
    return res.json({ ok: true, user: withRank?.user || result.user, rank: withRank?.rank ?? null, totalPlayers: withRank?.totalPlayers ?? 0 });
  } catch (err) {
    console.error('[api/profile/nickname]', err);
    return res.status(500).json({ ok: false, code: 'SERVER_ERROR' });
  }
});

app.post('/api/stats/solo-result', async (req, res) => {
  try {
    const user = await extractAuthUser(req);
    if (!user) return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });

    const rawMatchId = typeof req.body?.matchId === 'string' ? req.body.matchId.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(rawMatchId)) {
      return res.status(400).json({ ok: false, code: 'INVALID_MATCH_ID' });
    }
    const scopedMatchId = `solo_${user.uid}_${rawMatchId}`.slice(0, 160);

    if (req.body?.revert === true) {
      const reverted = await accountStore.revertRecordedMatch(scopedMatchId);
      const withRank = await accountStore.getUserWithRank(user.uid);
      return res.json({ ok: true, reverted: reverted.reverted, user: withRank?.user || user, rank: withRank?.rank ?? null });
    }

    const outcome = req.body?.outcome;
    if (!['win', 'loss', 'draw'].includes(outcome)) {
      return res.status(400).json({ ok: false, code: 'INVALID_OUTCOME' });
    }
    const winnerColor = outcome === 'win' ? 'w' : outcome === 'loss' ? 'b' : 'draw';
    const summary = await accountStore.recordCompletedMatch({
      matchId: scopedMatchId,
      category: 'vsAi',
      ranked: false,
      white: { uid: user.uid, displayName: user.nickname, isGuest: false },
      black: { uid: null, displayName: 'AI', isGuest: true },
      winnerColor,
      reason: String(req.body?.reason || 'checkmate').slice(0, 64),
    });
    const withRank = await accountStore.getUserWithRank(user.uid);
    return res.json({ ok: true, summary, user: withRank?.user || user, rank: withRank?.rank ?? null, totalPlayers: withRank?.totalPlayers ?? 0 });
  } catch (err) {
    console.error('[api/stats/solo-result]', err);
    return res.status(500).json({ ok: false, code: 'SERVER_ERROR' });
  }
});

app.get('/api/leaderboard', async (req, res) => {
  try {
    const viewer = await extractAuthUser(req).catch(() => null);
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    const board = await accountStore.getLeaderboard({ limit, viewerUid: viewer?.uid || null });
    return res.json({ ok: true, ...board });
  } catch (err) {
    console.error('[api/leaderboard]', err);
    return res.status(500).json({ ok: false, code: 'SERVER_ERROR' });
  }
});

// Serve built static assets
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir, {
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// Return 404 for missing static assets instead of SPA HTML fallback
app.get('/assets/*', (_req, res) => {
  res.status(404).end();
});

// SPA fallback for /?room=CODE deep links
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

/* ---------- WebSocket Server ---------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function randomKingX() {
  return Math.round(((Math.random() * 2 - 1) * 3.0) * 100) / 100;
}

function createPenaltySession(reason, initiatedBy, firstShooter) {
  return {
    active: true,
    reason,
    initiatedBy,
    phase: 'shoot',
    firstShooter,
    currentShooter: firstShooter,
    turnStage: 'first',
    round: 1,
    shotsRemaining: { w: 5, b: 5 },
    shotsTaken: { w: 0, b: 0 },
    scores: { w: 0, b: 0 },
    pawnsByColor: { w: null, b: null },
    kingX: randomKingX(),
    kingZ: -3.2,
    winner: null,
    overtime: false,
    shotSeq: 0,
  };
}

function advancePenaltyAfterShot(penalty, scored, nextKingX, nextKingZ, shooterPawns) {
  const shooter = penalty.currentShooter;
  const opp = oppositeColor(shooter);
  if (!penalty.pawnsByColor) penalty.pawnsByColor = { w: null, b: null };
  const sanitized = sanitizePawnSnapshotList(shooterPawns);
  if (sanitized) {
    penalty.pawnsByColor[shooter] = sanitized;
  }
  if (scored) {
    penalty.scores[shooter] += 1;
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
  } else if (typeof nextKingX === 'number' && typeof nextKingZ === 'number') {
    penalty.kingX = nextKingX;
    penalty.kingZ = nextKingZ;
  }
  penalty.shotsTaken[shooter] += 1;
  penalty.shotsRemaining[shooter] = Math.max(0, penalty.shotsRemaining[shooter] - 1);
  penalty.shotSeq += 1;

  if (penalty.shotsRemaining[shooter] > 0) {
    return penalty;
  }

  if (penalty.turnStage === 'first') {
    penalty.turnStage = 'second';
    penalty.currentShooter = opp;
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  if (penalty.turnStage === 'second') {
    if (penalty.scores.w !== penalty.scores.b) {
      penalty.winner = penalty.scores.w > penalty.scores.b ? 'w' : 'b';
      penalty.phase = 'done';
      penalty.active = false;
      return penalty;
    }
    penalty.overtime = true;
    penalty.round += 1;
    penalty.turnStage = 'ot_first';
    penalty.currentShooter = penalty.firstShooter;
    penalty.shotsRemaining = { w: 1, b: 1 };
    penalty.pawnsByColor[penalty.currentShooter] = appendExtraPawnSnapshot(
      penalty.pawnsByColor[penalty.currentShooter] || createInitialPawnsSnapshot(5)
    );
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  if (penalty.turnStage === 'ot_first') {
    penalty.turnStage = 'ot_second';
    penalty.currentShooter = opp;
    penalty.pawnsByColor[opp] = appendExtraPawnSnapshot(
      penalty.pawnsByColor[opp] || createInitialPawnsSnapshot(5)
    );
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  if (penalty.turnStage === 'ot_second') {
    if (penalty.scores.w !== penalty.scores.b) {
      penalty.winner = penalty.scores.w > penalty.scores.b ? 'w' : 'b';
      penalty.phase = 'done';
      penalty.active = false;
      return penalty;
    }
    penalty.round += 1;
    penalty.turnStage = 'ot_first';
    penalty.currentShooter = penalty.firstShooter;
    penalty.shotsRemaining = { w: 1, b: 1 };
    penalty.pawnsByColor[penalty.currentShooter] = appendExtraPawnSnapshot(
      penalty.pawnsByColor[penalty.currentShooter] || createInitialPawnsSnapshot(5)
    );
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  return penalty;
}

async function finalizePenaltyOnRoom(room) {
  const pen = room.penalty;
  if (!pen || !pen.winner) return;

  if (pen.reason === 'contest') {
    const challenger = pen.initiatedBy;
    const challengerWon = pen.winner === challenger;
    if (challengerWon && room.recordedMatchId) {
      const rev = await accountStore.revertRecordedMatch(room.recordedMatchId);
      if (rev?.reverted) {
        if (rev.ratingChanges?.w && room.playerMeta?.w) {
          room.playerMeta.w.rating = rev.ratingChanges.w.before;
          if (room.playerMeta.w.uid) syncActiveUserIdentity(room.playerMeta.w.uid, { rating: rev.ratingChanges.w.before });
        }
        if (rev.ratingChanges?.b && room.playerMeta?.b) {
          room.playerMeta.b.rating = rev.ratingChanges.b.before;
          if (room.playerMeta.b.uid) syncActiveUserIdentity(room.playerMeta.b.uid, { rating: rev.ratingChanges.b.before });
        }
      }
      room.recordedMatchId = null;
      room.matchSummary = null;
      room.currentMatchId = crypto.randomUUID();
    }
    room.state = resolveContestResult(room.state, challenger, challengerWon);
    broadcast(room, {
      type: 'contest_resolved',
      challenger,
      challengerWon,
      winner: pen.winner,
      scores: pen.scores,
    });
  } else {
    room.state.status = 'penalty_win';
    room.state.winner = pen.winner;
    room.state.winReason = 'penalty';
    room.state.pendingContestOffer = false;
    broadcast(room, {
      type: 'settlement_resolved',
      winner: pen.winner,
      scores: pen.scores,
    });
  }
  room.penalty = null;
  room.penaltyOffer = null;
  broadcast(room, getRoomPayload(room));
  if (isGameOverStatus(room.state.status)) {
    await maybeRecordRoomOutcome(room);
  }
}

async function resolveIdentityMessage(ws, msg) {
  const cur = getOrDefaultIdentity(ws);
  if (msg.idToken) {
    const verified = await accountStore.verifyAuthToken(msg.idToken);
    if (verified) {
      const user = await accountStore.ensureUser(verified);
      const next = {
        uid: user.uid,
        guestId: cur.guestId,
        displayName: user.nickname,
        rating: user.rating,
        isGuest: false,
      };
      socketIdentities.set(ws, next);
      lobby.updateIdentity(user.uid, { displayName: user.nickname, rating: user.rating });
      return next;
    }
  }
  const guestId = msg.guestId ? String(msg.guestId).slice(0, 64) : cur.guestId;
  const fallback = cur.isGuest && cur.displayName ? cur.displayName : generateGuestName();
  const checked = validateGuestName(msg.guestName, fallback);
  const next = {
    uid: null,
    guestId,
    displayName: checked.ok ? checked.name : fallback,
    rating: null,
    isGuest: true,
  };
  socketIdentities.set(ws, next);
  return next;
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  getOrDefaultIdentity(ws);

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      send(ws, { type: 'pong' });
      return;
    }

    if (msg.type === 'identify') {
      const id = await resolveIdentityMessage(ws, msg);
      send(ws, { type: 'identified', identity: toRoomMeta(id) });
      return;
    }

    if (msg.type === 'lobby_subscribe') {
      lobby.subscribe(ws);
      return;
    }

    if (msg.type === 'lobby_unsubscribe') {
      lobby.unsubscribe(ws);
      return;
    }

    if (msg.type === 'queue_join') {
      const id = await resolveIdentityMessage(ws, msg);
      lobby.joinQueue(ws, id, msg.mode === 'ai_fallback' ? 'ai_fallback' : 'waiting');
      return;
    }

    if (msg.type === 'queue_set_mode') {
      lobby.setQueueMode(ws, msg.mode === 'ai_fallback' ? 'ai_fallback' : 'waiting');
      return;
    }

    if (msg.type === 'queue_leave') {
      lobby.leaveQueue(ws, 'cancelled');
      return;
    }

    if (msg.type === 'lobby_match_respond') {
      lobby.respondMatchReady(ws, String(msg.reservationId || ''), Boolean(msg.accept));
      return;
    }

    if (msg.type === 'create_room') {
      const id = (msg.idToken || msg.guestName || msg.guestId)
        ? await resolveIdentityMessage(ws, msg)
        : getOrDefaultIdentity(ws);
      const { room, color, token } = store.createRoom(ws, toRoomMeta(id));
      socketBindings.set(ws, { room, color });
      send(ws, {
        type: 'room_joined',
        roomCode: room.code,
        color,
        playerToken: token,
        reclaimed: false,
        matchType: 'friend',
        ranked: false,
      });
      broadcast(room, getRoomPayload(room));
      return;
    }

    if (msg.type === 'join_room') {
      const id = (msg.idToken || msg.guestName || msg.guestId)
        ? await resolveIdentityMessage(ws, msg)
        : getOrDefaultIdentity(ws);
      const joined = store.joinRoom({
        roomCode: msg.roomCode,
        playerToken: msg.playerToken,
        snapshot: msg.snapshot,
        ws,
        playerMeta: toRoomMeta(id),
      });
      if (!joined.ok) {
        send(ws, { type: 'error', code: joined.code });
        return;
      }
      if (joined.replacedWs && joined.replacedWs !== ws) {
        try { joined.replacedWs.close(4000, 'Reconnected from another tab'); } catch {}
      }
      if (joined.room.disconnectGrace?.color === joined.color) {
        clearDisconnectGrace(joined.room);
      }
      socketBindings.set(ws, { room: joined.room, color: joined.color });
      send(ws, {
        type: 'room_joined',
        roomCode: joined.room.code,
        color: joined.color,
        playerToken: joined.token,
        reclaimed: Boolean(joined.reclaimed),
        matchType: joined.room.matchType || 'friend',
        ranked: Boolean(joined.room.ranked),
      });
      broadcast(joined.room, getRoomPayload(joined.room));
      lobby.broadcastStatus();
      return;
    }

    if (msg.type === 'leave_room') {
      const binding = socketBindings.get(ws);
      if (binding) {
        socketBindings.delete(ws);
        if (store.handleDisconnect(binding.room, binding.color, ws)) {
          scheduleDisconnectGrace(binding.room, binding.color);
          broadcast(binding.room, getRoomPayload(binding.room));
        }
        lobby.broadcastStatus();
      }
      return;
    }

    const binding = socketBindings.get(ws);
    if (!binding?.room || !binding?.color) return;
    const boundRoom = binding.room;
    const boundColor = binding.color;
    boundRoom.updatedAt = Date.now();
    store.schedulePersist();

    if (msg.type === 'make_move') {
      if (boundRoom.penalty) {
        send(ws, { type: 'error', code: 'PENALTY_ACTIVE' });
        return;
      }
      if (boundRoom.state.turn !== boundColor) {
        send(ws, { type: 'error', code: 'NOT_YOUR_TURN' });
        return;
      }
      const res = commitMove(boundRoom.state, msg.move);
      if (!res.ok) {
        send(ws, { type: 'error', code: res.error || 'ILLEGAL_MOVE' });
        return;
      }
      boundRoom.state = res.state;
      boundRoom.penaltyOffer = null;
      broadcast(boundRoom, {
        type: 'move_applied',
        move: res.move,
        events: res.events,
        by: boundColor,
      });
      broadcast(boundRoom, getRoomPayload(boundRoom));
      if (isGameOverStatus(boundRoom.state.status)) {
        await maybeRecordRoomOutcome(boundRoom);
      }
      return;
    }

    if (msg.type === 'use_lifeline') {
      const kind = msg.lifeline;
      if (boundRoom.penalty) return;

      if (kind === 'fiftyFifty') {
        const res = applyFiftyFifty(boundRoom.state, boundColor);
        if (!res.ok) {
          send(ws, { type: 'error', code: res.error });
          return;
        }
        boundRoom.state = res.state;
        broadcast(boundRoom, {
          type: 'lifeline_event',
          lifeline: 'fiftyFifty',
          by: boundColor,
          frozenSquares: res.frozenSquares,
        });
        broadcast(boundRoom, getRoomPayload(boundRoom));
        return;
      }

      if (kind === 'callFriend') {
        if (
          (boundRoom.state.status !== 'active' && boundRoom.state.status !== 'check') ||
          boundRoom.state.turn !== boundColor ||
          boundRoom.state.lifelines[boundColor].callFriend
        ) {
          send(ws, { type: 'error', code: 'LIFELINE_UNAVAILABLE' });
          return;
        }
        boundRoom.state.lifelines[boundColor].callFriend = true;
        boundRoom.state.callFriendUsedThisTurn = true;
        broadcast(boundRoom, {
          type: 'lifeline_event',
          lifeline: 'callFriend',
          by: boundColor,
        });
        broadcast(boundRoom, getRoomPayload(boundRoom));
        return;
      }

      if (kind === 'contest') {
        if (!canContestLastMove(boundRoom.state, boundColor)) {
          send(ws, { type: 'error', code: 'CONTEST_UNAVAILABLE' });
          return;
        }
        boundRoom.penalty = createPenaltySession('contest', boundColor, boundColor);
        broadcast(boundRoom, {
          type: 'lifeline_event',
          lifeline: 'contest',
          by: boundColor,
        });
        broadcast(boundRoom, getRoomPayload(boundRoom));
        return;
      }
    }

    if (msg.type === 'propose_penalty') {
      if (boundRoom.penalty) return;
      if (!canOfferPenaltySettlement(boundRoom.state)) {
        send(ws, { type: 'error', code: 'SETTLEMENT_UNAVAILABLE' });
        return;
      }
      boundRoom.penaltyOffer = { from: boundColor, at: Date.now() };
      broadcast(boundRoom, getRoomPayload(boundRoom));
      return;
    }

    if (msg.type === 'respond_penalty') {
      if (!boundRoom.penaltyOffer || boundRoom.penaltyOffer.from === boundColor) return;
      if (msg.accept) {
        const initiator = boundRoom.penaltyOffer.from;
        boundRoom.penaltyOffer = null;
        boundRoom.penalty = createPenaltySession('settlement', initiator, initiator);
      } else {
        boundRoom.penaltyOffer = null;
      }
      broadcast(boundRoom, getRoomPayload(boundRoom));
      return;
    }

    if (msg.type === 'penalty_shot_launch') {
      const pen = boundRoom.penalty;
      if (!pen || !pen.active || pen.currentShooter !== boundColor) return;
      broadcast(boundRoom, {
        type: 'penalty_shot_replay',
        shooter: boundColor,
        pawnIndex: Number(msg.pawnIndex) || 0,
        vx: Number(msg.vx) || 0,
        vz: Number(msg.vz) || 0,
        spin: Number(msg.spin) || 0,
        hitY: Number.isFinite(Number(msg.hitY)) ? Number(msg.hitY) : 0.2,
        hitOffsetX: Number.isFinite(Number(msg.hitOffsetX)) ? Number(msg.hitOffsetX) : 0,
        hitOffsetZ: Number.isFinite(Number(msg.hitOffsetZ)) ? Number(msg.hitOffsetZ) : 0,
        kingX: pen.kingX,
        kingZ: pen.kingZ ?? -3.2,
      });
      return;
    }

    if (msg.type === 'penalty_shot_result') {
      const pen = boundRoom.penalty;
      if (!pen || !pen.active || pen.currentShooter !== boundColor) return;
      const kx = typeof msg.kingX === 'number' ? msg.kingX : undefined;
      const kz = typeof msg.kingZ === 'number' ? msg.kingZ : undefined;
      advancePenaltyAfterShot(pen, Boolean(msg.scored), kx, kz, msg.pawns);
      broadcast(boundRoom, {
        type: 'penalty_shot_scored',
        shooter: boundColor,
        scored: Boolean(msg.scored),
        penalty: pen,
      });
      if (pen.phase === 'done') {
        setTimeout(() => {
          if (boundRoom.penalty === pen) {
            void finalizePenaltyOnRoom(boundRoom);
          }
        }, 1600);
      } else {
        broadcast(boundRoom, getRoomPayload(boundRoom));
      }
      return;
    }

    if (msg.type === 'resign') {
      if (boundRoom.state.winner) return;
      clearDisconnectGrace(boundRoom);
      boundRoom.state.status = 'resigned';
      boundRoom.state.winner = oppositeColor(boundColor);
      boundRoom.state.winReason = 'resign';
      boundRoom.penalty = null;
      broadcast(boundRoom, getRoomPayload(boundRoom));
      await maybeRecordRoomOutcome(boundRoom);
      return;
    }

    if (msg.type === 'rematch') {
      clearDisconnectGrace(boundRoom);
      boundRoom.state = createInitialState();
      boundRoom.penalty = null;
      boundRoom.penaltyOffer = null;
      boundRoom.currentMatchId = crypto.randomUUID();
      boundRoom.recordedMatchId = null;
      boundRoom.matchSummary = null;
      broadcast(boundRoom, { type: 'rematch_started' });
      broadcast(boundRoom, getRoomPayload(boundRoom));
    }
  });

  ws.on('close', () => {
    lobby.handleDisconnect(ws);
    socketIdentities.delete(ws);
    const binding = socketBindings.get(ws);
    socketBindings.delete(ws);
    if (binding && store.handleDisconnect(binding.room, binding.color, ws)) {
      scheduleDisconnectGrace(binding.room, binding.color);
      broadcast(binding.room, getRoomPayload(binding.room));
      lobby.broadcastStatus();
    }
  });
});

// 15s ping/pong keepalive so closed mobile/Telegram tabs release seats promptly
const pingTimer = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 15000);

wss.on('close', () => clearInterval(pingTimer));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    store.persistNow();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

server.listen(PORT, HOST, () => {
  console.log(`PokéChess Arena listening at http://localhost:${PORT} (accounts=${accountStore.backend})`);
});
