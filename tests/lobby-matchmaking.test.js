import assert from 'node:assert/strict';
import test from 'node:test';
import { createLobbyManager } from '../src/server/lobbyManager.js';

function makeFakeWs(id) {
  return {
    id,
    readyState: 1,
    messages: [],
  };
}

function makeLobby() {
  const paired = [];
  const lobby = createLobbyManager({
    send: (ws, msg) => ws.messages.push(msg),
    isOpenWs: (ws) => ws.readyState === 1,
    onMatchPaired: (a, b) => {
      const ranked = Boolean(!a.identity.isGuest && !b.identity.isGuest);
      paired.push({ a, b, ranked });
    },
    getActiveMatchesCount: () => paired.length,
    reservationTimeoutMs: 5000,
  });
  return { lobby, paired };
}

test('empty lobby join returns emptyLobby: true and cancel removes from queue', () => {
  const { lobby } = makeLobby();
  const ws1 = makeFakeWs('ws1');

  lobby.joinQueue(ws1, { uid: 'u1', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  assert.equal(lobby.getQueueCount(), 1);
  const joinedMsg = ws1.messages.find((m) => m.type === 'queue_joined');
  assert.ok(joinedMsg);
  assert.equal(joinedMsg.emptyLobby, true);

  lobby.leaveQueue(ws1, 'cancelled');
  assert.equal(lobby.getQueueCount(), 0);
  const leftMsg = ws1.messages.find((m) => m.type === 'queue_left');
  assert.ok(leftMsg);
  assert.equal(leftMsg.reason, 'cancelled');
});

test('pairs distinct Account+Account as ranked and Account+Guest as unranked', () => {
  const { lobby, paired } = makeLobby();
  const a1 = makeFakeWs('a1');
  const a2 = makeFakeWs('a2');
  const g1 = makeFakeWs('g1');
  const a3 = makeFakeWs('a3');

  lobby.joinQueue(a1, { uid: 'u1', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  lobby.joinQueue(a2, { uid: 'u2', displayName: 'Gary', rating: 1200, isGuest: false }, 'waiting');
  assert.equal(paired.length, 1);
  assert.equal(paired[0].ranked, true);
  assert.equal(lobby.getQueueCount(), 0);

  lobby.joinQueue(a3, { uid: 'u3', displayName: 'Misty', rating: 1200, isGuest: false }, 'waiting');
  lobby.joinQueue(g1, { uid: null, guestId: 'g_1', displayName: 'Guest_1111', rating: null, isGuest: true }, 'waiting');
  assert.equal(paired.length, 2);
  assert.equal(paired[1].ranked, false);
  assert.equal(lobby.getQueueCount(), 0);
});

test('prevents self-matching across two tabs of the same account or guest', () => {
  const { lobby, paired } = makeLobby();
  const tab1 = makeFakeWs('tab1');
  const tab2 = makeFakeWs('tab2');

  lobby.joinQueue(tab1, { uid: 'u_same', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  lobby.joinQueue(tab2, { uid: 'u_same', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  assert.equal(paired.length, 0);
  assert.equal(lobby.getQueueCount(), 1);
  assert.ok(tab1.messages.some((m) => m.type === 'queue_left' && m.reason === 'replaced'));

  const gtab1 = makeFakeWs('gtab1');
  const gtab2 = makeFakeWs('gtab2');
  lobby.leaveQueue(tab2);
  lobby.joinQueue(gtab1, { uid: null, guestId: 'g_same', displayName: 'Guest_2222', isGuest: true }, 'waiting');
  lobby.joinQueue(gtab2, { uid: null, guestId: 'g_same', displayName: 'Guest_2222', isGuest: true }, 'waiting');
  assert.equal(paired.length, 0);
  assert.equal(lobby.getQueueCount(), 1);
});

test('ai_fallback accept flow pairs both players cleanly', () => {
  const { lobby, paired } = makeLobby();
  const aiPlayer = makeFakeWs('aiPlayer');
  const waiter = makeFakeWs('waiter');

  lobby.joinQueue(aiPlayer, { uid: 'u1', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  lobby.setQueueMode(aiPlayer, 'ai_fallback');

  lobby.joinQueue(waiter, { uid: 'u2', displayName: 'Brock', rating: 1200, isGuest: false }, 'waiting');
  const readyMsg = aiPlayer.messages.find((m) => m.type === 'lobby_match_ready');
  assert.ok(readyMsg);
  assert.equal(readyMsg.ranked, true);
  assert.ok(waiter.messages.some((m) => m.type === 'queue_joined' && m.waitingForAccept === true));

  const ok = lobby.respondMatchReady(aiPlayer, readyMsg.reservationId, true);
  assert.equal(ok, true);
  assert.equal(paired.length, 1);
  assert.equal(lobby.getQueueCount(), 0);
});

test('ai_fallback decline removes AI player and keeps waiting opponent queued', () => {
  const { lobby, paired } = makeLobby();
  const aiPlayer = makeFakeWs('aiPlayer');
  const waiter = makeFakeWs('waiter');

  lobby.joinQueue(aiPlayer, { uid: 'u1', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  lobby.setQueueMode(aiPlayer, 'ai_fallback');
  lobby.joinQueue(waiter, { uid: 'u2', displayName: 'Brock', rating: 1200, isGuest: false }, 'waiting');

  const readyMsg = aiPlayer.messages.find((m) => m.type === 'lobby_match_ready');
  waiter.messages.length = 0;

  const ok = lobby.respondMatchReady(aiPlayer, readyMsg.reservationId, false);
  assert.equal(ok, true);
  assert.equal(paired.length, 0);
  assert.ok(aiPlayer.messages.some((m) => m.type === 'queue_left' && m.reason === 'declined_match'));
  assert.ok(waiter.messages.some((m) => m.type === 'queue_joined' && m.emptyLobby === true && m.waitingForAccept === false));
  assert.equal(lobby.getQueueCount(), 1);
});

test('waiting opponent leaving before acceptance notifies AI player and keeps them queued', () => {
  const { lobby, paired } = makeLobby();
  const aiPlayer = makeFakeWs('aiPlayer');
  const waiter = makeFakeWs('waiter');

  lobby.joinQueue(aiPlayer, { uid: 'u1', displayName: 'Ash', rating: 1200, isGuest: false }, 'waiting');
  lobby.setQueueMode(aiPlayer, 'ai_fallback');
  lobby.joinQueue(waiter, { uid: 'u2', displayName: 'Brock', rating: 1200, isGuest: false }, 'waiting');

  const readyMsg = aiPlayer.messages.find((m) => m.type === 'lobby_match_ready');
  lobby.leaveQueue(waiter, 'cancelled');

  assert.equal(paired.length, 0);
  assert.ok(aiPlayer.messages.some(
    (m) => m.type === 'lobby_match_cancelled' && m.reservationId === readyMsg.reservationId && m.reason === 'opponent_left',
  ));
  assert.equal(lobby.getQueueCount(), 1);
  assert.equal(aiPlayer.messages.some((m) => m.type === 'queue_left'), false);
});
