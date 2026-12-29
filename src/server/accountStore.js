import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  BASELINE_RATING,
  MIN_RATING,
  applyOutcomeToStats,
  calculateEloChange,
  computeWinRate,
  createEmptyStats,
  normalizeStats,
  sanitizeInitialNickname,
  validateNickname,
} from '../shared/accountRules.js';

function getOrInitAdminApp(projectId) {
  if (getApps().length > 0) return getApp();
  return initializeApp(projectId ? { projectId } : undefined);
}

function toPublicUser(raw) {
  if (!raw) return null;
  const stats = normalizeStats(raw.stats);
  return {
    uid: raw.uid,
    nickname: raw.nickname,
    nicknameLower: raw.nicknameLower || String(raw.nickname || '').toLowerCase(),
    photoURL: raw.photoURL || '',
    rating: Number.isFinite(Number(raw.rating)) ? Math.max(MIN_RATING, Math.round(Number(raw.rating))) : BASELINE_RATING,
    rankedGames: Number.isFinite(Number(raw.rankedGames)) ? Math.max(0, Math.floor(Number(raw.rankedGames))) : 0,
    stats,
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
  };
}

function buildSortedLeaderboard(usersList, limit = 50, viewerUid = null) {
  const sorted = usersList
    .map(toPublicUser)
    .filter(Boolean)
    .sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      if (b.stats.online.wins !== a.stats.online.wins) return b.stats.online.wins - a.stats.online.wins;
      if (b.stats.online.games !== a.stats.online.games) return b.stats.online.games - a.stats.online.games;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });

  const ranked = sorted.map((u, idx) => ({
    rank: idx + 1,
    uid: u.uid,
    nickname: u.nickname,
    photoURL: u.photoURL,
    rating: u.rating,
    rankedGames: u.rankedGames,
    onlineGames: u.stats.online.games,
    onlineWins: u.stats.online.wins,
    onlineLosses: u.stats.online.losses,
    onlineDraws: u.stats.online.draws,
    onlineWinRate: computeWinRate(u.stats.online.wins, u.stats.online.games),
  }));

  const viewerStanding = viewerUid ? ranked.find((entry) => entry.uid === viewerUid) || null : null;
  const maxItems = Math.max(1, Math.min(200, Math.floor(Number(limit) || 50)));
  return {
    topPlayers: ranked.slice(0, maxItems),
    viewerStanding,
    totalPlayers: ranked.length,
  };
}

function createEmptyFileData() {
  return {
    version: 1,
    users: {},
    usersPrivate: {},
    nicknames: {},
    matches: {},
  };
}

function parseTestToken(idToken) {
  if (typeof idToken !== 'string' || !idToken.startsWith('test-token:')) return null;
  const parts = idToken.slice('test-token:'.length).split(':');
  const uid = decodeURIComponent(parts[0] || '').trim();
  if (!uid) return null;
  const email = decodeURIComponent(parts[1] || `${uid}@test.local`);
  const displayName = decodeURIComponent(parts[2] || uid);
  return { uid, email, displayName, photoURL: '' };
}

function createFileBackend({ filePath, inMemory = false }) {
  let data = createEmptyFileData();
  let lock = Promise.resolve();

  if (!inMemory && filePath) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        data = {
          version: 1,
          users: parsed?.users && typeof parsed.users === 'object' ? parsed.users : {},
          usersPrivate: parsed?.usersPrivate && typeof parsed.usersPrivate === 'object' ? parsed.usersPrivate : {},
          nicknames: parsed?.nicknames && typeof parsed.nicknames === 'object' ? parsed.nicknames : {},
          matches: parsed?.matches && typeof parsed.matches === 'object' ? parsed.matches : {},
        };
      }
    } catch {
      data = createEmptyFileData();
    }
  }

  function flushToDisk() {
    if (inMemory || !filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
      fs.renameSync(tmp, filePath);
    } catch {
      // Best-effort atomic write
    }
  }

  function withTx(fn) {
    const run = lock.then(async () => {
      const tx = {
        getUser: async (uid) => (data.users[uid] ? structuredClone(data.users[uid]) : null),
        setUser: (uid, doc) => { data.users[uid] = structuredClone(doc); },
        getUserPrivate: async (uid) => (data.usersPrivate[uid] ? structuredClone(data.usersPrivate[uid]) : null),
        setUserPrivate: (uid, doc) => { data.usersPrivate[uid] = structuredClone(doc); },
        getNickname: async (lower) => (data.nicknames[lower] ? structuredClone(data.nicknames[lower]) : null),
        setNickname: (lower, doc) => { data.nicknames[lower] = structuredClone(doc); },
        deleteNickname: (lower) => { delete data.nicknames[lower]; },
        getMatch: async (matchId) => (data.matches[matchId] ? structuredClone(data.matches[matchId]) : null),
        setMatch: (matchId, doc) => { data.matches[matchId] = structuredClone(doc); },
        deleteMatch: (matchId) => { delete data.matches[matchId]; },
      };
      const result = await fn(tx);
      flushToDisk();
      return result;
    });
    lock = run.catch(() => {});
    return run;
  }

  async function listUsers() {
    await lock;
    return Object.values(data.users).map((u) => structuredClone(u));
  }

  return {
    backend: inMemory ? 'memory' : 'file',
    withTx,
    listUsers,
    getUser: async (uid) => {
      await lock;
      return data.users[uid] ? structuredClone(data.users[uid]) : null;
    },
  };
}

function createFirestoreBackend({ projectId, databaseId }) {
  const adminApp = getOrInitAdminApp(projectId);
  const db = getFirestore(adminApp, databaseId);

  function withTx(fn) {
    return db.runTransaction(async (fTx) => {
      const pendingWrites = [];
      const tx = {
        getUser: async (uid) => {
          const snap = await fTx.get(db.collection('users').doc(uid));
          return snap.exists ? snap.data() : null;
        },
        setUser: (uid, doc) => {
          pendingWrites.push(() => fTx.set(db.collection('users').doc(uid), doc));
        },
        getUserPrivate: async (uid) => {
          const snap = await fTx.get(db.collection('users_private').doc(uid));
          return snap.exists ? snap.data() : null;
        },
        setUserPrivate: (uid, doc) => {
          pendingWrites.push(() => fTx.set(db.collection('users_private').doc(uid), doc));
        },
        getNickname: async (lower) => {
          const snap = await fTx.get(db.collection('nicknames').doc(lower));
          return snap.exists ? snap.data() : null;
        },
        setNickname: (lower, doc) => {
          pendingWrites.push(() => fTx.set(db.collection('nicknames').doc(lower), doc));
        },
        deleteNickname: (lower) => {
          pendingWrites.push(() => fTx.delete(db.collection('nicknames').doc(lower)));
        },
        getMatch: async (matchId) => {
          const snap = await fTx.get(db.collection('matches').doc(matchId));
          return snap.exists ? snap.data() : null;
        },
        setMatch: (matchId, doc) => {
          pendingWrites.push(() => fTx.set(db.collection('matches').doc(matchId), doc));
        },
        deleteMatch: (matchId) => {
          pendingWrites.push(() => fTx.delete(db.collection('matches').doc(matchId)));
        },
      };
      const result = await fn(tx);
      // Execute all queued writes strictly after all transaction reads complete
      for (const write of pendingWrites) write();
      return result;
    });
  }

  async function listUsers() {
    const snap = await db.collection('users').get();
    return snap.docs.map((d) => d.data());
  }

  async function getUser(uid) {
    const snap = await db.collection('users').doc(uid).get();
    return snap.exists ? snap.data() : null;
  }

  return {
    backend: 'firestore',
    adminApp,
    db,
    withTx,
    listUsers,
    getUser,
  };
}

/**
 * Unified persistent account, statistics, Elo rating, and leaderboard store.
 * Automatically uses Firestore Enterprise on Cloud Run (or when configured) and
 * atomic JSON file persistence in local dev / automated unit & E2E tests.
 */
export function createAccountStore(options = {}) {
  const projectId = options.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '';
  const databaseId = options.databaseId || process.env.FIRESTORE_DATABASE_ID || 'pokechess-arena-db';
  const envBackend = (process.env.ACCOUNT_STORE || '').toLowerCase();
  const useFirestore = options.backend === 'firestore'
    || (options.backend !== 'file' && envBackend !== 'file' && (
      envBackend === 'firestore'
      || Boolean(process.env.K_SERVICE || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIRESTORE_EMULATOR_HOST)
    ));

  const driver = useFirestore
    ? createFirestoreBackend({ projectId, databaseId })
    : createFileBackend({
      filePath: options.filePath || process.env.ACCOUNTS_FILE || path.join(os.tmpdir(), 'pokechess-accounts.json'),
      inMemory: Boolean(options.inMemory),
    });

  async function verifyAuthToken(idToken) {
    if (!idToken || typeof idToken !== 'string') return null;
    if (process.env.ALLOW_TEST_AUTH === '1' && !process.env.K_SERVICE && idToken.startsWith('test-token:')) {
      return parseTestToken(idToken);
    }
    try {
      const adminApp = driver.adminApp || getOrInitAdminApp(projectId);
      const decoded = await getAuth(adminApp).verifyIdToken(idToken);
      return {
        uid: decoded.uid,
        email: decoded.email || '',
        displayName: decoded.name || '',
        photoURL: decoded.picture || '',
      };
    } catch {
      return null;
    }
  }

  async function ensureUser({ uid, email = '', displayName = '', photoURL = '' }) {
    if (!uid || typeof uid !== 'string') throw new Error('INVALID_UID');
    return driver.withTx(async (tx) => {
      const existing = await tx.getUser(uid);
      const now = Date.now();
      if (existing) {
        const existingPriv = await tx.getUserPrivate(uid);
        const updated = {
          ...toPublicUser(existing),
          photoURL: String(photoURL || existing.photoURL || '').slice(0, 2048),
          updatedAt: now,
        };
        tx.setUser(uid, updated);
        if (email && (!existingPriv || existingPriv.email !== email)) {
          tx.setUserPrivate(uid, {
            uid,
            email: String(email).slice(0, 320),
            createdAt: existingPriv?.createdAt || existing.createdAt || now,
            updatedAt: now,
          });
        }
        return updated;
      }

      // Generate a unique initial nickname (check base, then random 3-4 digit suffixes)
      let chosen = sanitizeInitialNickname(displayName, email, '');
      let chosenLower = chosen.toLowerCase();
      let existingLock = await tx.getNickname(chosenLower);

      if (existingLock && existingLock.uid !== uid) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const digits = attempt < 5
            ? String(100 + crypto.randomInt(0, 900))
            : String(1000 + crypto.randomInt(0, 9000));
          const candidate = sanitizeInitialNickname(displayName, email, digits);
          const candidateLower = candidate.toLowerCase();
          const lockCheck = await tx.getNickname(candidateLower);
          if (!lockCheck || lockCheck.uid === uid) {
            chosen = candidate;
            chosenLower = candidateLower;
            existingLock = null;
            break;
          }
        }
      }
      if (existingLock && existingLock.uid !== uid) {
        const fallback = `Trainer${String(crypto.randomInt(10000, 99999))}`.slice(0, 20);
        chosen = fallback;
        chosenLower = fallback.toLowerCase();
      }

      const newUser = {
        uid,
        nickname: chosen,
        nicknameLower: chosenLower,
        photoURL: String(photoURL || '').slice(0, 2048),
        rating: BASELINE_RATING,
        rankedGames: 0,
        stats: createEmptyStats(),
        createdAt: now,
        updatedAt: now,
      };
      tx.setUser(uid, newUser);
      tx.setUserPrivate(uid, {
        uid,
        email: String(email || '').slice(0, 320),
        createdAt: now,
        updatedAt: now,
      });
      tx.setNickname(chosenLower, { uid, nickname: chosen, updatedAt: now });
      return newUser;
    });
  }

  async function updateNickname(uid, rawNickname) {
    const valid = validateNickname(rawNickname);
    if (!valid.ok) {
      return { ok: false, code: valid.error };
    }
    return driver.withTx(async (tx) => {
      const userRaw = await tx.getUser(uid);
      if (!userRaw) return { ok: false, code: 'USER_NOT_FOUND' };
      const user = toPublicUser(userRaw);
      const oldLower = user.nicknameLower;
      const newLower = valid.nicknameLower;

      const lockDoc = await tx.getNickname(newLower);
      if (lockDoc && lockDoc.uid !== uid) {
        return { ok: false, code: 'NICKNAME_TAKEN' };
      }

      const now = Date.now();
      if (oldLower && oldLower !== newLower) {
        const oldLock = await tx.getNickname(oldLower);
        if (oldLock && oldLock.uid === uid) {
          tx.deleteNickname(oldLower);
        }
      }
      tx.setNickname(newLower, { uid, nickname: valid.nickname, updatedAt: now });
      const updated = {
        ...user,
        nickname: valid.nickname,
        nicknameLower: newLower,
        updatedAt: now,
      };
      tx.setUser(uid, updated);
      return { ok: true, user: updated };
    });
  }

  async function recordCompletedMatch({
    matchId,
    category,
    ranked = false,
    white = null,
    black = null,
    winnerColor = 'draw',
    reason = 'checkmate',
  }) {
    if (!matchId || typeof matchId !== 'string') {
      return { recorded: false, reason: 'invalid_match_id' };
    }
    if (!['online', 'vsFriends', 'vsAi'].includes(category)) {
      return { recorded: false, reason: 'invalid_category' };
    }
    if (white?.uid && black?.uid && white.uid === black.uid) {
      return { recorded: false, reason: 'self_play' };
    }
    if (!white?.uid && !black?.uid) {
      return { recorded: false, reason: 'guests_only' };
    }

    const safeWinner = winnerColor === 'w' || winnerColor === 'b' ? winnerColor : 'draw';
    const outcomes = {
      w: safeWinner === 'draw' ? 'draw' : safeWinner === 'w' ? 'win' : 'loss',
      b: safeWinner === 'draw' ? 'draw' : safeWinner === 'b' ? 'win' : 'loss',
    };

    const safeMatchId = matchId.slice(0, 160);
    return driver.withTx(async (tx) => {
      const existing = await tx.getMatch(safeMatchId);
      if (existing) {
        return {
          recorded: true,
          duplicate: true,
          matchId: existing.matchId,
          category: existing.category,
          ranked: Boolean(existing.ranked),
          ratingChanges: existing.ratingChanges || { w: null, b: null },
          outcomes: existing.outcomes || outcomes,
        };
      }

      const wUserRaw = white?.uid ? await tx.getUser(white.uid) : null;
      const bUserRaw = black?.uid ? await tx.getUser(black.uid) : null;
      if (!wUserRaw && !bUserRaw) {
        return { recorded: false, reason: 'users_not_found' };
      }

      const wUser = wUserRaw ? toPublicUser(wUserRaw) : null;
      const bUser = bUserRaw ? toPublicUser(bUserRaw) : null;
      const isRanked = Boolean(ranked && category === 'online' && wUser && bUser);
      const ratingChanges = { w: null, b: null };
      const now = Date.now();

      if (wUser) {
        wUser.stats = applyOutcomeToStats(wUser.stats, category, outcomes.w, 1);
        wUser.updatedAt = now;
      }
      if (bUser) {
        bUser.stats = applyOutcomeToStats(bUser.stats, category, outcomes.b, 1);
        bUser.updatedAt = now;
      }

      if (isRanked && wUser && bUser) {
        const scoreW = outcomes.w === 'win' ? 1 : outcomes.w === 'loss' ? 0 : 0.5;
        const elo = calculateEloChange(wUser.rating, bUser.rating, scoreW);
        wUser.rating = elo.afterA;
        wUser.rankedGames += 1;
        bUser.rating = elo.afterB;
        bUser.rankedGames += 1;
        ratingChanges.w = { before: elo.beforeA, after: elo.afterA, delta: elo.deltaA };
        ratingChanges.b = { before: elo.beforeB, after: elo.afterB, delta: elo.deltaB };
      }

      if (wUser) tx.setUser(wUser.uid, wUser);
      if (bUser) tx.setUser(bUser.uid, bUser);

      const matchDoc = {
        matchId: matchId.slice(0, 160),
        category,
        ranked: isRanked,
        whiteUid: wUser ? wUser.uid : '',
        blackUid: bUser ? bUser.uid : '',
        whiteName: String(white?.displayName || wUser?.nickname || 'Guest').slice(0, 64),
        blackName: String(black?.displayName || bUser?.nickname || 'Guest').slice(0, 64),
        winnerColor: safeWinner,
        reason: String(reason || 'checkmate').slice(0, 64),
        outcomes,
        ratingChanges,
        createdAt: now,
      };
      tx.setMatch(matchDoc.matchId, matchDoc);

      return {
        recorded: true,
        duplicate: false,
        matchId: matchDoc.matchId,
        category,
        ranked: isRanked,
        ratingChanges,
        outcomes,
      };
    });
  }

  /**
   * Reverts a tentatively recorded checkmate when overturned by winning Contest Move.
   */
  async function revertRecordedMatch(matchId) {
    if (!matchId || typeof matchId !== 'string') return { reverted: false };
    return driver.withTx(async (tx) => {
      const existing = await tx.getMatch(matchId);
      if (!existing) return { reverted: false };

      const wUserRaw = existing.whiteUid ? await tx.getUser(existing.whiteUid) : null;
      const bUserRaw = existing.blackUid ? await tx.getUser(existing.blackUid) : null;
      const now = Date.now();

      if (wUserRaw) {
        const wUser = toPublicUser(wUserRaw);
        if (existing.outcomes?.w) {
          wUser.stats = applyOutcomeToStats(wUser.stats, existing.category, existing.outcomes.w, -1);
        }
        if (existing.ranked && existing.ratingChanges?.w) {
          wUser.rating = Number.isFinite(existing.ratingChanges.w.before)
            ? existing.ratingChanges.w.before
            : Math.max(MIN_RATING, wUser.rating - (existing.ratingChanges.w.delta || 0));
          wUser.rankedGames = Math.max(0, wUser.rankedGames - 1);
        }
        wUser.updatedAt = now;
        tx.setUser(wUser.uid, wUser);
      }

      if (bUserRaw) {
        const bUser = toPublicUser(bUserRaw);
        if (existing.outcomes?.b) {
          bUser.stats = applyOutcomeToStats(bUser.stats, existing.category, existing.outcomes.b, -1);
        }
        if (existing.ranked && existing.ratingChanges?.b) {
          bUser.rating = Number.isFinite(existing.ratingChanges.b.before)
            ? existing.ratingChanges.b.before
            : Math.max(MIN_RATING, bUser.rating - (existing.ratingChanges.b.delta || 0));
          bUser.rankedGames = Math.max(0, bUser.rankedGames - 1);
        }
        bUser.updatedAt = now;
        tx.setUser(bUser.uid, bUser);
      }

      tx.deleteMatch(matchId);
      return {
        reverted: true,
        ratingChanges: existing.ratingChanges || { w: null, b: null },
      };
    });
  }

  async function getLeaderboard({ limit = 50, viewerUid = null } = {}) {
    const users = await driver.listUsers();
    return buildSortedLeaderboard(users, limit, viewerUid);
  }

  async function getUserWithRank(uid) {
    if (!uid) return null;
    const users = await driver.listUsers();
    const raw = users.find((u) => u?.uid === uid);
    if (!raw) return null;
    const lb = buildSortedLeaderboard(users, users.length || 1, uid);
    return {
      user: toPublicUser(raw),
      rank: lb.viewerStanding ? lb.viewerStanding.rank : null,
      totalPlayers: lb.totalPlayers,
    };
  }

  return {
    backend: driver.backend,
    verifyAuthToken,
    ensureUser,
    updateNickname,
    recordCompletedMatch,
    revertRecordedMatch,
    getLeaderboard,
    getUserWithRank,
    getUser: async (uid) => toPublicUser(await driver.getUser(uid)),
  };
}
