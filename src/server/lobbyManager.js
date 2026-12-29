import crypto from 'crypto';

function publicIdentity(identity) {
  return {
    uid: identity?.uid || null,
    displayName: identity?.displayName || 'Guest',
    rating: Number.isFinite(Number(identity?.rating)) ? Math.round(Number(identity.rating)) : null,
    isGuest: Boolean(identity?.isGuest ?? !identity?.uid),
  };
}

function isSameActor(a, b) {
  if (!a || !b) return false;
  if (a.ws && b.ws && a.ws === b.ws) return true;
  if (a.identity?.uid && b.identity?.uid && a.identity.uid === b.identity.uid) return true;
  if (!a.identity?.uid && !b.identity?.uid && a.identity?.guestId && b.identity?.guestId && a.identity.guestId === b.identity.guestId) {
    return true;
  }
  return false;
}

/**
 * Online Lobby & Matchmaking queue manager with support for:
 * - Immediate pairing between waiting humans (logged-in accounts & guests)
 * - Empty-lobby fallback ("Play vs. AI while waiting") with non-intrusive ready prompt
 * - Graceful recovery if waiting opponent cancels/disconnects or AI player keeps playing AI
 * - Self-match prevention across multiple tabs of the same account/guest
 */
export function createLobbyManager({
  send = (ws, msg) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  },
  isOpenWs = (ws) => Boolean(ws && ws.readyState === 1),
  onMatchPaired = () => {},
  getActiveMatchesCount = () => 0,
  reservationTimeoutMs = 30_000,
} = {}) {
  const queue = []; // ordered FIFO array of { ws, identity, mode: 'waiting'|'ai_fallback', joinedAt }
  const reservations = new Map(); // reservationId -> { id, aiEntry, waiterEntry, timer, createdAt }
  const subscribers = new Set(); // ws watching lobby status

  function findReservationForWs(ws) {
    for (const res of reservations.values()) {
      if (res.aiEntry.ws === ws || res.waiterEntry.ws === ws) return res;
    }
    return null;
  }

  function isReserved(entry) {
    for (const res of reservations.values()) {
      if (res.aiEntry === entry || res.waiterEntry === entry) return true;
    }
    return false;
  }

  function removeFromQueueByEntry(entry) {
    const idx = queue.indexOf(entry);
    if (idx !== -1) queue.splice(idx, 1);
  }

  function pruneClosedSockets() {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (!isOpenWs(queue[i].ws)) queue.splice(i, 1);
    }
    for (const ws of subscribers) {
      if (!isOpenWs(ws)) subscribers.delete(ws);
    }
  }

  function getLobbyStatus() {
    pruneClosedSockets();
    let waitingCount = 0;
    for (const entry of queue) {
      if (isOpenWs(entry.ws)) waitingCount += 1;
    }
    return {
      type: 'lobby_status',
      queueCount: waitingCount,
      activeMatchesCount: getActiveMatchesCount(),
    };
  }

  function broadcastStatus() {
    const status = getLobbyStatus();
    const sent = new Set();
    for (const ws of subscribers) {
      if (isOpenWs(ws) && !sent.has(ws)) {
        sent.add(ws);
        send(ws, status);
      }
    }
    for (const entry of queue) {
      if (isOpenWs(entry.ws) && !sent.has(entry.ws)) {
        sent.add(entry.ws);
        send(entry.ws, status);
      }
    }
  }

  function clearReservation(res) {
    if (!res) return;
    if (res.timer) clearTimeout(res.timer);
    reservations.delete(res.id);
  }

  function createReservation(aiEntry, waiterEntry) {
    const id = crypto.randomUUID();
    const ranked = Boolean(!aiEntry.identity.isGuest && !waiterEntry.identity.isGuest);
    const res = {
      id,
      aiEntry,
      waiterEntry,
      ranked,
      createdAt: Date.now(),
      timer: setTimeout(() => {
        if (!reservations.has(id)) return;
        clearReservation(res);
        // Timeout behaves like declining: keep waiter queued for next match, drop unresponsive AI entry from queue
        removeFromQueueByEntry(aiEntry);
        if (isOpenWs(aiEntry.ws)) {
          send(aiEntry.ws, { type: 'lobby_match_cancelled', reservationId: id, reason: 'expired' });
          send(aiEntry.ws, { type: 'queue_left', reason: 'expired' });
        }
        if (isOpenWs(waiterEntry.ws) && queue.includes(waiterEntry)) {
          attemptPairWaiter(waiterEntry);
        }
        broadcastStatus();
      }, reservationTimeoutMs),
    };
    if (typeof res.timer.unref === 'function') res.timer.unref();
    reservations.set(id, res);

    send(aiEntry.ws, {
      type: 'lobby_match_ready',
      reservationId: id,
      opponent: publicIdentity(waiterEntry.identity),
      ranked,
      expiresInMs: reservationTimeoutMs,
    });
    send(waiterEntry.ws, {
      type: 'queue_joined',
      mode: 'waiting',
      waitingForAccept: true,
      emptyLobby: false,
      queueCount: queue.length,
    });
  }

  function findCandidateFor(entry, preferredMode = null) {
    for (const other of queue) {
      if (other === entry) continue;
      if (!isOpenWs(other.ws)) continue;
      if (isReserved(other)) continue;
      if (isSameActor(entry, other)) continue;
      if (preferredMode && other.mode !== preferredMode) continue;
      return other;
    }
    return null;
  }

  function attemptPairWaiter(waiterEntry) {
    if (!isOpenWs(waiterEntry.ws)) {
      removeFromQueueByEntry(waiterEntry);
      return false;
    }
    // 1. Prefer an immediately ready waiting opponent
    const readyWaiter = findCandidateFor(waiterEntry, 'waiting');
    if (readyWaiter) {
      removeFromQueueByEntry(readyWaiter);
      removeFromQueueByEntry(waiterEntry);
      onMatchPaired(readyWaiter, waiterEntry);
      broadcastStatus();
      return true;
    }
    // 2. Next offer the match to someone playing fallback AI while queued
    const aiWaiter = findCandidateFor(waiterEntry, 'ai_fallback');
    if (aiWaiter) {
      createReservation(aiWaiter, waiterEntry);
      broadcastStatus();
      return true;
    }
    // 3. No human opponent available -> empty lobby fallback
    send(waiterEntry.ws, {
      type: 'queue_joined',
      mode: 'waiting',
      waitingForAccept: false,
      emptyLobby: true,
      queueCount: queue.length,
    });
    broadcastStatus();
    return false;
  }

  function cancelReservationForWaiter(res) {
    clearReservation(res);
    removeFromQueueByEntry(res.waiterEntry);
    if (isOpenWs(res.aiEntry.ws) && queue.includes(res.aiEntry)) {
      send(res.aiEntry.ws, {
        type: 'lobby_match_cancelled',
        reservationId: res.id,
        reason: 'opponent_left',
      });
    }
  }

  function cancelReservationForAiPlayer(res, reason = 'declined') {
    clearReservation(res);
    removeFromQueueByEntry(res.aiEntry);
    if (isOpenWs(res.aiEntry.ws)) {
      send(res.aiEntry.ws, { type: 'queue_left', reason });
    }
    if (isOpenWs(res.waiterEntry.ws) && queue.includes(res.waiterEntry)) {
      attemptPairWaiter(res.waiterEntry);
    }
  }

  function subscribe(ws) {
    subscribers.add(ws);
    send(ws, getLobbyStatus());
  }

  function unsubscribe(ws) {
    subscribers.delete(ws);
  }

  function joinQueue(ws, identity, mode = 'waiting') {
    pruneClosedSockets();
    const safeMode = mode === 'ai_fallback' ? 'ai_fallback' : 'waiting';
    const candidate = { ws, identity: { ...identity }, mode: safeMode, joinedAt: Date.now() };

    // Remove/replace any prior entry belonging to the same user/guest/socket (prevents self-matching)
    for (const existing of [...queue]) {
      if (isSameActor(existing, candidate)) {
        const res = findReservationForWs(existing.ws);
        if (res) {
          if (res.waiterEntry === existing) cancelReservationForWaiter(res);
          else cancelReservationForAiPlayer(res, 'replaced');
        }
        removeFromQueueByEntry(existing);
        if (existing.ws !== ws && isOpenWs(existing.ws)) {
          send(existing.ws, { type: 'queue_left', reason: 'replaced' });
        }
      }
    }

    queue.push(candidate);

    if (safeMode === 'waiting') {
      attemptPairWaiter(candidate);
      return;
    }

    // Entered directly as ai_fallback: check if a waiting human is already queued
    const waiter = findCandidateFor(candidate, 'waiting');
    if (waiter) {
      createReservation(candidate, waiter);
    } else {
      send(ws, {
        type: 'queue_joined',
        mode: 'ai_fallback',
        waitingForAccept: false,
        emptyLobby: true,
        queueCount: queue.length,
      });
    }
    broadcastStatus();
  }

  function setQueueMode(ws, mode) {
    const entry = queue.find((e) => e.ws === ws);
    if (!entry) return false;
    const nextMode = mode === 'ai_fallback' ? 'ai_fallback' : 'waiting';
    entry.mode = nextMode;

    if (nextMode === 'ai_fallback') {
      send(ws, {
        type: 'queue_joined',
        mode: 'ai_fallback',
        waitingForAccept: isReserved(entry),
        emptyLobby: !isReserved(entry),
        queueCount: queue.length,
      });
      broadcastStatus();
      return true;
    }

    // Switching back to waiting cancels any pending fallback reservation and attempts direct match
    const res = findReservationForWs(ws);
    if (res && res.aiEntry === entry) {
      clearReservation(res);
      if (isOpenWs(res.waiterEntry.ws) && queue.includes(res.waiterEntry)) {
        removeFromQueueByEntry(entry);
        removeFromQueueByEntry(res.waiterEntry);
        onMatchPaired(entry, res.waiterEntry);
        broadcastStatus();
        return true;
      }
    }
    attemptPairWaiter(entry);
    return true;
  }

  function respondMatchReady(ws, reservationId, accept) {
    const res = reservations.get(reservationId);
    if (!res) {
      if (isOpenWs(ws)) {
        send(ws, { type: 'lobby_match_cancelled', reservationId, reason: 'opponent_left' });
      }
      return false;
    }
    if (res.aiEntry.ws !== ws) return false;

    if (!accept) {
      cancelReservationForAiPlayer(res, 'declined_match');
      broadcastStatus();
      return true;
    }

    // Accepting match: verify waiting opponent is still connected
    if (!isOpenWs(res.waiterEntry.ws) || !queue.includes(res.waiterEntry)) {
      cancelReservationForWaiter(res);
      broadcastStatus();
      return false;
    }

    clearReservation(res);
    removeFromQueueByEntry(res.aiEntry);
    removeFromQueueByEntry(res.waiterEntry);
    onMatchPaired(res.aiEntry, res.waiterEntry);
    broadcastStatus();
    return true;
  }

  function leaveQueue(ws, reason = 'cancelled') {
    const entry = queue.find((e) => e.ws === ws);
    const res = findReservationForWs(ws);
    if (res) {
      if (res.waiterEntry.ws === ws) cancelReservationForWaiter(res);
      else cancelReservationForAiPlayer(res, reason);
    }
    if (entry) {
      removeFromQueueByEntry(entry);
      if (isOpenWs(ws)) send(ws, { type: 'queue_left', reason });
    }
    broadcastStatus();
    return Boolean(entry || res);
  }

  function updateIdentity(uid, updates = {}) {
    if (!uid) return;
    for (const entry of queue) {
      if (entry.identity?.uid === uid) {
        if (typeof updates.displayName === 'string') entry.identity.displayName = updates.displayName;
        if (Number.isFinite(Number(updates.rating))) entry.identity.rating = Math.round(Number(updates.rating));
      }
    }
  }

  function handleDisconnect(ws) {
    subscribers.delete(ws);
    const res = findReservationForWs(ws);
    if (res) {
      if (res.waiterEntry.ws === ws) {
        cancelReservationForWaiter(res);
      } else {
        cancelReservationForAiPlayer(res, 'disconnected');
      }
    }
    const entry = queue.find((e) => e.ws === ws);
    if (entry) removeFromQueueByEntry(entry);
    broadcastStatus();
  }

  return {
    subscribe,
    unsubscribe,
    joinQueue,
    setQueueMode,
    respondMatchReady,
    leaveQueue,
    updateIdentity,
    handleDisconnect,
    getLobbyStatus,
    broadcastStatus,
    getQueueCount: () => {
      pruneClosedSockets();
      return queue.length;
    },
  };
}
