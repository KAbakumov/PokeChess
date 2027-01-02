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
import { createRoomStore } from './src/server/roomStore.js';
import {
  appendExtraPawnSnapshot,
  createInitialPawnsSnapshot,
  sanitizePawnSnapshotList,
} from './src/penalty/suddenDeath.js';
import {
  DEFAULT_TIME_CONTROL,
  commitClock,
  createClock,
  pauseClock,
  startClockFor,
} from './src/engine/gameClock.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const store = createRoomStore({
  isOpenWs: (ws) => Boolean(ws && ws.readyState === WebSocket.OPEN),
});
const { rooms } = store;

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
  return store.getRoomPayload(room);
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
    turnStage: 'first', // 'first' (5 shots) | 'second' (5 shots) | 'ot_first' (1 extra pawn) | 'ot_second' (1 extra pawn)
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
    // Tied! Sudden-death overtime: ALL existing pawns stay on board, only King respawns & 1 extra pawn is added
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
    // Still tied! Another sudden death round: keep all pawns, respawn King & add 1 more extra pawn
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

function enforceRoomTimeout(room, now = Date.now()) {
  if (!room || !room.clock) return false;
  if (room.state.winner) return false;
  const { flaggedColor } = commitClock(room.clock, now);
  if (!flaggedColor) return false;
  room.penalty = null;
  room.penaltyOffer = null;
  room.state.status = 'timeout';
  room.state.winner = oppositeColor(flaggedColor);
  room.state.winReason = 'timeout';
  room.state.pendingContestOffer = false;
  room.updatedAt = now;
  store.schedulePersist();
  broadcast(room, {
    type: 'timeout_event',
    loser: flaggedColor,
    winner: room.state.winner,
  });
  broadcast(room, getRoomPayload(room));
  return true;
}

function finalizePenaltyOnRoom(room) {
  const pen = room.penalty;
  if (!pen || !pen.winner) return;
  const now = Date.now();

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
    if (room.clock && (room.state.status === 'active' || room.state.status === 'check')) {
      startClockFor(room.clock, room.state.turn, now, 350);
    } else if (room.clock) {
      pauseClock(room.clock, now, 'gameover');
    }
  } else {
    room.state.status = 'penalty_win';
    room.state.winner = pen.winner;
    room.state.winReason = 'penalty';
    room.state.pendingContestOffer = false;
    if (room.clock) {
      pauseClock(room.clock, now, 'gameover');
    }
    broadcast(room, {
      type: 'settlement_resolved',
      winner: pen.winner,
      scores: pen.scores,
    });
  }
  room.penalty = null;
  room.penaltyOffer = null;
  room.updatedAt = now;
  store.schedulePersist();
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
      const { room, color, token } = store.createRoom(ws, msg.timeControl);
      boundRoom = room;
      boundColor = color;
      send(ws, { type: 'room_joined', roomCode: room.code, color, playerToken: token, reclaimed: false });
      broadcast(room, getRoomPayload(room));
      return;
    }

    if (msg.type === 'join_room') {
      const joined = store.joinRoom({
        roomCode: msg.roomCode,
        playerToken: msg.playerToken,
        snapshot: msg.snapshot,
        ws,
      });
      if (!joined.ok) {
        send(ws, { type: 'error', code: joined.code });
        return;
      }
      if (joined.replacedWs && joined.replacedWs !== ws) {
        try { joined.replacedWs.close(4000, 'Reconnected from another tab'); } catch {}
      }
      boundRoom = joined.room;
      boundColor = joined.color;
      // Start the clock once both players are seated in an active game
      if (
        boundRoom.clock &&
        boundRoom.players.w &&
        boundRoom.players.b &&
        !boundRoom.clock.activeColor &&
        boundRoom.clock.pauseReason === 'waiting' &&
        (boundRoom.state.status === 'active' || boundRoom.state.status === 'check') &&
        !boundRoom.penalty
      ) {
        startClockFor(boundRoom.clock, boundRoom.state.turn, Date.now(), 0);
        store.schedulePersist();
      }
      send(ws, {
        type: 'room_joined',
        roomCode: joined.room.code,
        color: joined.color,
        playerToken: joined.token,
        reclaimed: Boolean(joined.reclaimed),
      });
      broadcast(joined.room, getRoomPayload(joined.room));
      return;
    }

    if (!boundRoom || !boundColor) return;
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
      if (enforceRoomTimeout(boundRoom)) {
        return;
      }
      const res = commitMove(boundRoom.state, msg.move);
      if (!res.ok) {
        send(ws, { type: 'error', code: res.error || 'ILLEGAL_MOVE' });
        return;
      }
      boundRoom.state = res.state;
      boundRoom.penaltyOffer = null;
      const now = Date.now();
      if (boundRoom.clock) {
        if (boundRoom.state.status === 'active' || boundRoom.state.status === 'check') {
          // Pause while piece flight animation plays (580ms dramatic + 25ms settle)
          startClockFor(boundRoom.clock, boundRoom.state.turn, now, 605);
        } else {
          pauseClock(boundRoom.clock, now, 'gameover');
        }
      }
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
        if (enforceRoomTimeout(boundRoom)) return;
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
        if (enforceRoomTimeout(boundRoom)) return;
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
        if (boundRoom.clock) {
          // Wait 450ms for 3D penalty modal mount before starting shooter's clock
          startClockFor(boundRoom.clock, boundColor, Date.now(), 450);
        }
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
        if (boundRoom.clock) {
          startClockFor(boundRoom.clock, initiator, Date.now(), 450);
        }
      } else {
        boundRoom.penaltyOffer = null;
      }
      broadcast(boundRoom, getRoomPayload(boundRoom));
      return;
    }

    if (msg.type === 'penalty_shot_launch') {
      const pen = boundRoom.penalty;
      if (!pen || !pen.active || pen.currentShooter !== boundColor) return;
      if (enforceRoomTimeout(boundRoom)) return;
      // Immediately pause clock while the 3D pawn shot physics animation plays
      if (boundRoom.clock) {
        const now = Date.now();
        pauseClock(boundRoom.clock, now, 'penalty_flight');
        broadcast(boundRoom, { type: 'clock_sync', clock: boundRoom.clock, serverNow: now });
      }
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
      const prevStage = pen.turnStage;
      const prevRound = pen.round;
      const kx = typeof msg.kingX === 'number' ? msg.kingX : undefined;
      const kz = typeof msg.kingZ === 'number' ? msg.kingZ : undefined;
      advancePenaltyAfterShot(pen, Boolean(msg.scored), kx, kz, msg.pawns);
      const now = Date.now();
      if (boundRoom.clock) {
        if (pen.phase === 'done') {
          pauseClock(boundRoom.clock, now, 'penalty_transition');
        } else {
          const switchedBatch = pen.turnStage !== prevStage || pen.round !== prevRound;
          startClockFor(boundRoom.clock, pen.currentShooter, now, switchedBatch ? 650 : 0);
        }
      }
      broadcast(boundRoom, {
        type: 'penalty_shot_scored',
        shooter: boundColor,
        scored: Boolean(msg.scored),
        penalty: pen,
        clock: boundRoom.clock,
        serverNow: now,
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
      if (boundRoom.clock) pauseClock(boundRoom.clock, Date.now(), 'gameover');
      broadcast(boundRoom, getRoomPayload(boundRoom));
      return;
    }

    if (msg.type === 'rematch') {
      boundRoom.state = createInitialState();
      boundRoom.penalty = null;
      boundRoom.penaltyOffer = null;
      boundRoom.clock = createClock(boundRoom.clock?.controlId || DEFAULT_TIME_CONTROL);
      if (boundRoom.players.w && boundRoom.players.b) {
        startClockFor(boundRoom.clock, 'w', Date.now(), 0);
      }
      broadcast(boundRoom, { type: 'rematch_started' });
      broadcast(boundRoom, getRoomPayload(boundRoom));
    }
  });

  ws.on('close', () => {
    if (store.handleDisconnect(boundRoom, boundColor, ws)) {
      broadcast(boundRoom, getRoomPayload(boundRoom));
    }
  });
});

// Check active room clocks every 250ms for authoritative timeout detection
const clockTimer = setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (
      room.clock &&
      room.clock.activeColor &&
      typeof room.clock.runningSince === 'number' &&
      now >= room.clock.runningSince &&
      !room.state.winner
    ) {
      enforceRoomTimeout(room, now);
    }
  }
}, 250);
if (typeof clockTimer.unref === 'function') clockTimer.unref();

// 15s ping/pong keepalive so closed mobile/Telegram tabs release seats promptly
const pingTimer = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 15000);

wss.on('close', () => {
  clearInterval(pingTimer);
  clearInterval(clockTimer);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    store.persistNow();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}

server.listen(PORT, HOST, () => {
  console.log(`PokéChess Arena listening at http://localhost:${PORT}`);
});
