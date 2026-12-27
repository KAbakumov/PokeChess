import express from 'express';
import http from 'http';
import crypto from 'crypto';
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
  serializeStatePublic,
} from './src/engine/gameEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const SIGN_SECRET = process.env.ROOM_SECRET || crypto.randomBytes(32).toString('hex');

const app = express();
app.use(express.json({ limit: '1mb' }));

// Health endpoint for probes
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) });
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

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

/**
 * Room store. Games have no time limit; snapshots are also HMAC-signed and sent to
 * clients so even if the server restarts, a returning pair can seamlessly rehydrate.
 */
const rooms = new Map();

function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function signSnapshot(payload) {
  const json = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', SIGN_SECRET).update(json).digest('hex');
  return { json, sig };
}

function verifySnapshot(snapshot) {
  if (!snapshot || typeof snapshot.json !== 'string' || typeof snapshot.sig !== 'string') return null;
  const expected = crypto.createHmac('sha256', SIGN_SECRET).update(snapshot.json).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(snapshot.sig))) return null;
  try {
    return JSON.parse(snapshot.json);
  } catch {
    return null;
  }
}

function send(ws, msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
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
  const statePublic = serializeStatePublic(room.state);
  const presence = {
    w: Boolean(room.players.w && room.players.w.ws && room.players.w.ws.readyState === WebSocket.OPEN),
    b: Boolean(room.players.b && room.players.b.ws && room.players.b.ws.readyState === WebSocket.OPEN),
    wJoined: Boolean(room.players.w),
    bJoined: Boolean(room.players.b),
  };
  const snapshot = signSnapshot({
    code: room.code,
    state: statePublic,
    hasPreSnap: Boolean(room.state.preLastMoveSnapshot),
  });
  return {
    type: 'room_state',
    roomCode: room.code,
    state: statePublic,
    presence,
    penalty: room.penalty,
    penaltyOffer: room.penaltyOffer,
    canOfferSettlement: canOfferPenaltySettlement(room.state),
    snapshot,
  };
}

function randomKingX() {
  // Normalized board X in [-3.1, 3.1] matching 3D Chapayev board width
  return Math.round(((Math.random() * 2 - 1) * 3.0) * 100) / 100;
}

function createPenaltySession(reason, initiatedBy, firstShooter) {
  return {
    active: true,
    reason, // 'contest' | 'settlement'
    initiatedBy, // color who requested contest or settlement
    phase: 'shoot', // 'shoot' | 'done'
    firstShooter,
    currentShooter: firstShooter,
    turnStage: 'first', // 'first' (5 shots) | 'second' (5 shots) | 'ot_first' (1 shot) | 'ot_second' (1 shot)
    round: 1,
    shotsRemaining: { w: 5, b: 5 },
    shotsTaken: { w: 0, b: 0 },
    scores: { w: 0, b: 0 },
    kingX: randomKingX(),
    kingZ: -3.2,
    winner: null,
    overtime: false,
    shotSeq: 0,
  };
}

function advancePenaltyAfterShot(penalty, scored, nextKingX, nextKingZ) {
  const shooter = penalty.currentShooter;
  const opp = oppositeColor(shooter);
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

  // Current shooter finished their batch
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
    // Tied! Sudden-death overtime: 1 pawn each
    penalty.overtime = true;
    penalty.round += 1;
    penalty.turnStage = 'ot_first';
    penalty.currentShooter = penalty.firstShooter;
    penalty.shotsRemaining = { w: 1, b: 1 };
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  if (penalty.turnStage === 'ot_first') {
    penalty.turnStage = 'ot_second';
    penalty.currentShooter = opp;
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
    // Still tied! Another sudden death pair
    penalty.round += 1;
    penalty.turnStage = 'ot_first';
    penalty.currentShooter = penalty.firstShooter;
    penalty.shotsRemaining = { w: 1, b: 1 };
    penalty.kingX = randomKingX();
    penalty.kingZ = -3.2;
    return penalty;
  }

  return penalty;
}

function finalizePenaltyOnRoom(room) {
  const pen = room.penalty;
  if (!pen || !pen.winner) return;

  if (pen.reason === 'contest') {
    const challenger = pen.initiatedBy;
    const challengerWon = pen.winner === challenger;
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
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let boundRoom = null;
  let boundColor = null;

  ws.on('message', (raw) => {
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

    if (msg.type === 'create_room') {
      const code = generateRoomCode();
      const token = generateToken();
      const room = {
        code,
        state: createInitialState(),
        players: {
          w: { token, ws },
          b: null,
        },
        penalty: null,
        penaltyOffer: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      rooms.set(code, room);
      boundRoom = room;
      boundColor = 'w';
      send(ws, { type: 'room_joined', roomCode: code, color: 'w', playerToken: token });
      broadcast(room, getRoomPayload(room));
      return;
    }

    if (msg.type === 'join_room') {
      const code = String(msg.roomCode || '').trim().toUpperCase();
      if (!code || code.length < 4) {
        send(ws, { type: 'error', code: 'ROOM_NOT_FOUND' });
        return;
      }

      let room = rooms.get(code);
      if (!room && msg.snapshot) {
        const verified = verifySnapshot(msg.snapshot);
        if (verified && verified.code === code && verified.state) {
          room = {
            code,
            state: verified.state,
            players: { w: null, b: null },
            penalty: null,
            penaltyOffer: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          rooms.set(code, room);
        }
      }

      if (!room) {
        send(ws, { type: 'error', code: 'ROOM_NOT_FOUND' });
        return;
      }

      const providedToken = msg.playerToken;
      if (providedToken && room.players.w && room.players.w.token === providedToken) {
        room.players.w.ws = ws;
        boundRoom = room;
        boundColor = 'w';
        send(ws, { type: 'room_joined', roomCode: code, color: 'w', playerToken: providedToken });
        broadcast(room, getRoomPayload(room));
        return;
      }
      if (providedToken && room.players.b && room.players.b.token === providedToken) {
        room.players.b.ws = ws;
        boundRoom = room;
        boundColor = 'b';
        send(ws, { type: 'room_joined', roomCode: code, color: 'b', playerToken: providedToken });
        broadcast(room, getRoomPayload(room));
        return;
      }

      // Join open seat
      if (!room.players.w) {
        const token = generateToken();
        room.players.w = { token, ws };
        boundRoom = room;
        boundColor = 'w';
        send(ws, { type: 'room_joined', roomCode: code, color: 'w', playerToken: token });
        broadcast(room, getRoomPayload(room));
        return;
      }
      if (!room.players.b) {
        const token = generateToken();
        room.players.b = { token, ws };
        boundRoom = room;
        boundColor = 'b';
        send(ws, { type: 'room_joined', roomCode: code, color: 'b', playerToken: token });
        broadcast(room, getRoomPayload(room));
        return;
      }

      send(ws, { type: 'error', code: 'ROOM_FULL' });
      return;
    }

    if (!boundRoom || !boundColor) return;
    boundRoom.updatedAt = Date.now();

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
      advancePenaltyAfterShot(pen, Boolean(msg.scored), kx, kz);
      broadcast(boundRoom, {
        type: 'penalty_shot_scored',
        shooter: boundColor,
        scored: Boolean(msg.scored),
        penalty: pen,
      });
      if (pen.phase === 'done') {
        setTimeout(() => {
          if (boundRoom.penalty === pen) {
            finalizePenaltyOnRoom(boundRoom);
          }
        }, 1600);
      } else {
        broadcast(boundRoom, getRoomPayload(boundRoom));
      }
      return;
    }

    if (msg.type === 'resign') {
      if (boundRoom.state.winner) return;
      boundRoom.state.status = 'resigned';
      boundRoom.state.winner = oppositeColor(boundColor);
      boundRoom.state.winReason = 'resign';
      boundRoom.penalty = null;
      broadcast(boundRoom, getRoomPayload(boundRoom));
      return;
    }

    if (msg.type === 'rematch') {
      boundRoom.state = createInitialState();
      boundRoom.penalty = null;
      boundRoom.penaltyOffer = null;
      broadcast(boundRoom, { type: 'rematch_started' });
      broadcast(boundRoom, getRoomPayload(boundRoom));
    }
  });

  ws.on('close', () => {
    if (boundRoom && boundColor && boundRoom.players[boundColor]?.ws === ws) {
      boundRoom.players[boundColor].ws = null;
      broadcast(boundRoom, getRoomPayload(boundRoom));
    }
  });
});

// 25s ping/pong keepalive for Cloud Run WebSockets
const pingTimer = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

wss.on('close', () => clearInterval(pingTimer));

server.listen(PORT, HOST, () => {
  console.log(`PokéChess Arena listening at http://localhost:${PORT}`);
});
