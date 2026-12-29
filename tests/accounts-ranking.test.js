import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BASELINE_RATING,
  MIN_RATING,
  calculateEloChange,
  validateNickname,
} from '../src/shared/accountRules.js';
import { createAccountStore } from '../src/server/accountStore.js';

test('validateNickname accepts EN & RU names and enforces length/chars/reserved rules', () => {
  assert.equal(validateNickname('AshKetchum').ok, true);
  assert.equal(validateNickname('Пикачу Мастер').ok, true);
  assert.equal(validateNickname('Red_99-Pro').ok, true);

  const tooShort = validateNickname('ab');
  assert.equal(tooShort.ok, false);
  assert.equal(tooShort.error, 'NICKNAME_LENGTH');

  const tooLong = validateNickname('a'.repeat(21));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.error, 'NICKNAME_LENGTH');

  const badChars = validateNickname('ash@ketchum');
  assert.equal(badChars.ok, false);
  assert.equal(badChars.error, 'NICKNAME_CHARS');

  const htmlChars = validateNickname('<script>');
  assert.equal(htmlChars.ok, false);
  assert.equal(htmlChars.error, 'NICKNAME_CHARS');

  const reserved1 = validateNickname('Guest_1234');
  assert.equal(reserved1.ok, false);
  assert.equal(reserved1.error, 'NICKNAME_RESERVED');

  const reserved2 = validateNickname('guest_abc');
  assert.equal(reserved2.ok, false);
  assert.equal(reserved2.error, 'NICKNAME_RESERVED');
});

test('calculateEloChange computes balanced, upset, favorite, and floor updates', () => {
  const even = calculateEloChange(1200, 1200, 1);
  assert.equal(even.deltaA, 16);
  assert.equal(even.deltaB, -16);
  assert.equal(even.afterA, 1216);
  assert.equal(even.afterB, 1184);

  const upset = calculateEloChange(1100, 1400, 1);
  assert.ok(upset.deltaA > 24, `expected upset gain > 24, got ${upset.deltaA}`);
  assert.equal(upset.deltaB, -upset.deltaA);

  const fav = calculateEloChange(1400, 1100, 1);
  assert.ok(fav.deltaA < 8 && fav.deltaA >= 1, `expected favorite gain 1..7, got ${fav.deltaA}`);
  assert.equal(fav.deltaB, -fav.deltaA);

  const floor = calculateEloChange(105, 105, 0);
  assert.equal(floor.afterA, MIN_RATING);
  assert.equal(floor.deltaA, -5);
});

test('accountStore enforces case-insensitive uniqueness, rename release, and initial collision suffixes', async () => {
  const store = createAccountStore({ backend: 'file', inMemory: true });

  const u1 = await store.ensureUser({ uid: 'u1', email: 'ash1@example.com', displayName: 'Ash' });
  const u2 = await store.ensureUser({ uid: 'u2', email: 'ash2@example.com', displayName: 'Ash' });
  assert.equal(u1.rating, BASELINE_RATING);
  assert.equal(u2.rating, BASELINE_RATING);
  assert.notEqual(u1.nicknameLower, u2.nicknameLower);

  const set1 = await store.updateNickname('u1', 'AshKetchum');
  assert.equal(set1.ok, true);
  assert.equal(set1.user.nickname, 'AshKetchum');

  // Another user cannot take same name in different casing
  const dup = await store.updateNickname('u2', 'ashketchum');
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'NICKNAME_TAKEN');

  // Same user can update own casing
  const recase = await store.updateNickname('u1', 'ashKetchum');
  assert.equal(recase.ok, true);
  assert.equal(recase.user.nickname, 'ashKetchum');

  // Renaming u1 releases ashketchum for u2
  const rename = await store.updateNickname('u1', 'RedTrainer');
  assert.equal(rename.ok, true);
  const claimed = await store.updateNickname('u2', 'ashketchum');
  assert.equal(claimed.ok, true);
  assert.equal(claimed.user.nickname, 'ashketchum');
});

test('accountStore enforces ranked vs unranked integrity, idempotency, self-play guard, and Contest revert', async () => {
  const store = createAccountStore({ backend: 'file', inMemory: true });
  await store.ensureUser({ uid: 'w1', email: 'w@example.com', displayName: 'WhiteAce' });
  await store.ensureUser({ uid: 'b1', email: 'b@example.com', displayName: 'BlackAce' });

  // Self-play rejected
  const selfPlay = await store.recordCompletedMatch({
    matchId: 'm_self',
    category: 'online',
    ranked: true,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: { uid: 'w1', displayName: 'WhiteAce' },
    winnerColor: 'w',
  });
  assert.equal(selfPlay.recorded, false);
  assert.equal(selfPlay.reason, 'self_play');

  // Ranked online match updates Elo, rankedGames, online & overall
  const r1 = await store.recordCompletedMatch({
    matchId: 'm_ranked_1',
    category: 'online',
    ranked: true,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: { uid: 'b1', displayName: 'BlackAce' },
    winnerColor: 'w',
    reason: 'checkmate',
  });
  assert.equal(r1.recorded, true);
  assert.equal(r1.ranked, true);
  assert.equal(r1.ratingChanges.w.delta, 16);
  assert.equal(r1.ratingChanges.b.delta, -16);

  // Duplicate matchId is idempotent
  const r1Dup = await store.recordCompletedMatch({
    matchId: 'm_ranked_1',
    category: 'online',
    ranked: true,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: { uid: 'b1', displayName: 'BlackAce' },
    winnerColor: 'w',
    reason: 'checkmate',
  });
  assert.equal(r1Dup.duplicate, true);

  let w = await store.getUser('w1');
  let b = await store.getUser('b1');
  assert.equal(w.rating, 1216);
  assert.equal(b.rating, 1184);
  assert.equal(w.rankedGames, 1);
  assert.equal(w.stats.online.games, 1);
  assert.equal(w.stats.online.wins, 1);
  assert.equal(w.stats.overall.games, 1);

  // Contest Move overturning checkmate reverts rating & stats exactly
  const reverted = await store.revertRecordedMatch('m_ranked_1');
  assert.equal(reverted.reverted, true);
  w = await store.getUser('w1');
  b = await store.getUser('b1');
  assert.equal(w.rating, 1200);
  assert.equal(b.rating, 1200);
  assert.equal(w.rankedGames, 0);
  assert.equal(w.stats.online.games, 0);
  assert.equal(w.stats.overall.games, 0);

  // Unranked online match vs guest increments online & overall without changing Elo
  const vsGuest = await store.recordCompletedMatch({
    matchId: 'm_guest_1',
    category: 'online',
    ranked: true,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: { uid: null, displayName: 'Guest_1234' },
    winnerColor: 'w',
    reason: 'resign',
  });
  assert.equal(vsGuest.recorded, true);
  assert.equal(vsGuest.ranked, false);
  assert.equal(vsGuest.ratingChanges.w, null);

  // Friend & AI matches increment their respective buckets + overall without Elo change
  await store.recordCompletedMatch({
    matchId: 'm_friend_1',
    category: 'vsFriends',
    ranked: false,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: { uid: 'b1', displayName: 'BlackAce' },
    winnerColor: 'b',
    reason: 'resign',
  });
  await store.recordCompletedMatch({
    matchId: 'm_ai_1',
    category: 'vsAi',
    ranked: false,
    white: { uid: 'w1', displayName: 'WhiteAce' },
    black: null,
    winnerColor: 'w',
    reason: 'checkmate',
  });

  w = await store.getUser('w1');
  assert.equal(w.rating, 1200);
  assert.equal(w.rankedGames, 0);
  assert.equal(w.stats.online.games, 1);
  assert.equal(w.stats.online.wins, 1);
  assert.equal(w.stats.vsFriends.games, 1);
  assert.equal(w.stats.vsFriends.losses, 1);
  assert.equal(w.stats.vsAi.games, 1);
  assert.equal(w.stats.vsAi.wins, 1);
  assert.equal(w.stats.overall.games, 3);
  assert.equal(w.stats.overall.wins, 2);
  assert.equal(w.stats.overall.losses, 1);
});

test('getLeaderboard sorts by rating and reports viewerStanding outside limit', async () => {
  const store = createAccountStore({ backend: 'file', inMemory: true });
  for (let i = 1; i <= 6; i++) {
    await store.ensureUser({ uid: `p${i}`, email: `p${i}@example.com`, displayName: `Player${i}` });
  }
  // Create distinct ratings via sequential ranked wins:
  // p1 beats p6, p5, p4 -> highest
  // p2 beats p6, p5 -> #2
  // p3 beats p6 -> #3
  // p4 stays ~1184, p5 lower, p6 lowest
  await store.recordCompletedMatch({ matchId: 'l1', category: 'online', ranked: true, white: { uid: 'p1' }, black: { uid: 'p6' }, winnerColor: 'w' });
  await store.recordCompletedMatch({ matchId: 'l2', category: 'online', ranked: true, white: { uid: 'p1' }, black: { uid: 'p5' }, winnerColor: 'w' });
  await store.recordCompletedMatch({ matchId: 'l3', category: 'online', ranked: true, white: { uid: 'p1' }, black: { uid: 'p4' }, winnerColor: 'w' });
  await store.recordCompletedMatch({ matchId: 'l4', category: 'online', ranked: true, white: { uid: 'p2' }, black: { uid: 'p6' }, winnerColor: 'w' });
  await store.recordCompletedMatch({ matchId: 'l5', category: 'online', ranked: true, white: { uid: 'p2' }, black: { uid: 'p5' }, winnerColor: 'w' });
  await store.recordCompletedMatch({ matchId: 'l6', category: 'online', ranked: true, white: { uid: 'p3' }, black: { uid: 'p6' }, winnerColor: 'w' });

  const lb = await store.getLeaderboard({ limit: 3, viewerUid: 'p5' });
  assert.equal(lb.totalPlayers, 6);
  assert.equal(lb.topPlayers.length, 3);
  assert.equal(lb.topPlayers[0].uid, 'p1');
  assert.equal(lb.topPlayers[0].rank, 1);
  assert.equal(lb.topPlayers[1].uid, 'p2');
  assert.equal(lb.topPlayers[1].rank, 2);
  assert.equal(lb.topPlayers[2].uid, 'p3');
  assert.equal(lb.topPlayers[2].rank, 3);
  assert.ok(lb.topPlayers[0].rating > lb.topPlayers[1].rating);
  assert.ok(lb.topPlayers[1].rating > lb.topPlayers[2].rating);

  assert.ok(lb.viewerStanding);
  assert.equal(lb.viewerStanding.uid, 'p5');
  assert.equal(lb.viewerStanding.rank, 5);
});
