/**
 * PokéChess Arena — Main Application Entry
 * Handles Landing, Single Player (Depth-10+ Web Worker AI), Link-based Online Multiplayer,
 * Interactive 6-Stage Tutorial, 3D Chapayev Penalty Shootout, EN/RU Localization, VFX, & Help Codex.
 */

import './styles/index.css';
import {
  ALL_TYPES,
  POKEMON_TYPES,
  applyFiftyFifty,
  canContestLastMove,
  canOfferPenaltySettlement,
  cloneState,
  commitMove,
  computeMudGrid,
  createInitialState,
  formatMoveShort,
  getLegalDeployMovesForCard,
  getLegalMovesForSquare,
  getMoveKey,
  getPikachuAffectedSquares,
  oppositeColor,
  resolveContestResult,
} from './engine/gameEngine.js';
import { AI_AVAILABLE_LIFELINES } from './engine/aiPlayer.js';
import AIWorker from './engine/aiWorker.js?worker&inline';
import { handleWorkerTask } from './engine/aiWorker.js';
import { computeMoveAnimation } from './engine/moveAnimation.js';
import { renderLifelineIcon, renderPieceSvg } from './assets/piecesSvg.js';
import { getSavedLanguage, makeTranslator, saveLanguage } from './i18n/translations.js';
import { Penalty3D } from './penalty/penalty3d.js';
import {
  appendExtraPawnSnapshot,
  createInitialPawnsSnapshot,
} from './penalty/suddenDeath.js';
import { TUTORIAL_TOTAL_STAGES, buildTutorialStage } from './tutorial/tutorialController.js';
import {
  isMuted,
  playCapture,
  playDeploy,
  playElectric,
  playFire,
  playFreeze,
  playGavel,
  playLifeline,
  playMove,
  playPush,
  setMuted,
} from './audio/sfx.js';
import {
  getFreshIdToken,
  observeAuth,
  signInWithGoogle,
  signOutGoogle,
} from './auth/firebaseClient.js';
import { generateGuestName, validateGuestName } from './shared/accountRules.js';
import {
  GOOGLE_ICON_SVG,
  formatDelta,
  renderLeaderboardScreen,
  renderLobbyScreen,
  renderProfileModal,
} from './ui/communityViews.js';

const POKEMON_CARD_ART = {
  jigglypuff: '/assets/card_jigglypuff.jpg',
  graveler: '/assets/card_graveler.jpg',
  grimer: '/assets/card_grimer.jpg',
  pikachu: '/assets/card_pikachu.jpg',
  charmander: '/assets/card_charmander.jpg',
};

// Movement diagrams for the Help Encyclopedia (5x5 centered on [2,2])
const DIAGRAMS = {
  charmander: [
    ['', 'H', '', 'H', ''],
    ['H', '', 'W', '', 'H'],
    ['', 'W', 'C', 'W', ''],
    ['H', '', 'W', '', 'H'],
    ['', 'H', '', 'H', ''],
  ],
  pikachu: [
    ['W', '', 'W', '', 'W'],
    ['', 'H', 'H', 'H', ''],
    ['W', 'H', 'C', 'H', 'W'],
    ['', 'H', 'H', 'H', ''],
    ['W', '', 'W', '', 'W'],
  ],
  grimer: [
    ['', '', '', '', ''],
    ['', 'M', 'M', 'M', ''],
    ['', 'M', 'C', 'M', ''],
    ['', 'M', 'M', 'M', ''],
    ['', '', '', '', ''],
  ],
  graveler: [
    ['', '', '', '', ''],
    ['', 'P', 'P', 'P', ''],
    ['', 'P', 'C', 'P', ''],
    ['', 'P', 'P', 'P', ''],
    ['', '', '', '', ''],
  ],
  jigglypuff: [
    ['W', '', 'W', '', 'W'],
    ['', 'W', 'W', 'W', ''],
    ['W', 'W', 'C', 'W', 'W'],
    ['', 'W', 'W', 'W', ''],
    ['W', '', 'W', '', 'W'],
  ],
};

// App State
const app = {
  lang: getSavedLanguage(),
  t: null,
  muted: isMuted(),
  screen: 'menu', // 'menu' | 'game'
  mode: null, // 'solo' | 'aivsai' | 'multiplayer' | 'tutorial'
  difficulty: 'standard', // 'standard' | 'master'
  localColor: 'w',
  state: createInitialState(),
  selectedSquare: null, // { r, c }
  selectedCard: null, // pokemonType
  pushPhase: null, // { from, target, destMoves }
  legalMovesForSelection: [],

  // Separate worker channel 1: Autonomous AI Player (no Call a Friend)
  aiPlayerWorker: null,
  aiPlayerFallback: false,
  lastAIPlayerPayload: null,
  aiPlayerBusy: false,
  aiPlayerReqId: 0,
  aiPlayerColor: null,
  aiSearchStartedAt: 0,
  aiTimers: [],

  // Separate worker channel 2: Human "Call a Friend" Advisor (Depth 10+)
  advisorWorker: null,
  advisorFallback: false,
  lastAdvisorPayload: null,
  advisorBusy: false,
  advisorReqId: 0,
  advisorProgress: null, // { depth }
  aiSuggestion: null, // { move, depth, score, label }

  lifelineModal: null, // 'callFriend' | 'fiftyFifty' | 'contest' | null
  helpModalOpen: false,
  helpTab: 'overview',
  toasts: [],
  floatingDamages: [], // { id, r, c, text }
  vfxBeam: null, // { type: 'electric'|'fire'|'push', from, target, to?, splash? }
  moveAnim: null, // active piece flight animation descriptor
  moveAnimTimer: null,
  statusNotice: null, // { text, tone }

  // Watch AI vs AI spectator settings
  aivsaiPaused: false,
  aivsaiDelayMs: 2500,
  aivsaiStepOnce: false,

  // Tutorial
  tutorialStage: 0,
  tutorialSpec: null,
  tutorialCompleted: false,

  // Multiplayer WebSocket
  ws: null,
  wsQueue: [],
  wsReconnectTimer: null,
  roomCode: null,
  playerToken: null,
  presence: { w: false, b: false, wJoined: false, bJoined: false },
  signedSnapshot: null,
  penaltyOffer: null,
  linkCopied: false,

  // 3D Chapayev Penalty state
  penaltyOpen: false,
  penaltySession: null,
  penaltyController: null,
  penaltyMessage: '',

  // Accounts, Guest Session & Profile
  authUser: null,
  authError: null,
  accountProfile: null,
  accountRank: null,
  guestId: loadOrCreateGuestId(),
  guestName: loadSavedGuestName(),
  guestNameError: null,
  profileModalOpen: false,
  nicknameDraft: '',
  nicknameError: null,
  nicknameSaving: false,

  // Solo match tracking for vsAi stats & rollback on Contest checkmate win
  soloMatchId: null,
  soloReportedMatchId: null,

  // Online Lobby, Matchmaking & Ranked/Disconnect Metadata
  lobbyStatus: { queueCount: 0, activeMatchesCount: 0 },
  queueState: 'idle', // 'idle' | 'searching' | 'ai_fallback'
  queueEmptyOffer: false,
  queueWaitingAccept: false,
  inQueueWhileSolo: false,
  pendingMatchReady: null, // { reservationId, opponent, ranked, expiresInMs }
  matchType: 'friend', // 'friend' | 'lobby'
  matchRanked: false,
  playerMeta: { w: null, b: null },
  matchSummary: null,
  disconnectGrace: null,
  disconnectTickTimer: null,

  // Leaderboard
  leaderboardData: { topPlayers: [], viewerStanding: null, totalPlayers: 0 },
  leaderboardLoading: false,
};
app.t = makeTranslator(app.lang);

function loadOrCreateGuestId() {
  try {
    let id = sessionStorage.getItem('pokechess_guest_id');
    if (!id) {
      id = `g_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      sessionStorage.setItem('pokechess_guest_id', id);
    }
    return id;
  } catch {
    return `g_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function loadSavedGuestName() {
  try {
    const saved = sessionStorage.getItem('pokechess_guest_name');
    if (saved) return saved;
    const generated = generateGuestName();
    sessionStorage.setItem('pokechess_guest_name', generated);
    return generated;
  } catch {
    return generateGuestName();
  }
}

function saveGuestName(name) {
  app.guestName = name;
  try { sessionStorage.setItem('pokechess_guest_name', name); } catch {}
}

function newSoloMatchId() {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function apiFetch(url, { method = 'GET', body = null, authRequired = false } = {}) {
  const headers = {};
  const token = await getFreshIdToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (authRequired) return { ok: false, status: 401, code: 'UNAUTHORIZED' };
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { ...data, ok: res.ok && data.ok !== false, status: res.status };
}

async function syncAccountSession() {
  if (!app.authUser) {
    app.accountProfile = null;
    app.accountRank = null;
    return;
  }
  const res = await apiFetch('/api/auth/session', { method: 'POST', authRequired: true });
  if (res.ok && res.user) {
    app.accountProfile = res.user;
    app.accountRank = res.rank ?? null;
    app.nicknameDraft = res.user.nickname;
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      await sendIdentifyOverWs();
    }
    render();
  }
}

async function sendIdentifyOverWs() {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  const idToken = await getFreshIdToken();
  app.ws.send(JSON.stringify({
    type: 'identify',
    idToken: idToken || undefined,
    guestId: app.guestId,
    guestName: app.guestName,
  }));
}

async function refreshLeaderboard() {
  app.leaderboardLoading = true;
  render();
  const res = await apiFetch('/api/leaderboard?limit=50');
  app.leaderboardLoading = false;
  if (res.ok) {
    app.leaderboardData = {
      topPlayers: res.topPlayers || [],
      viewerStanding: res.viewerStanding || null,
      totalPlayers: res.totalPlayers || 0,
    };
  }
  render();
}

async function openLeaderboardScreen() {
  app.screen = 'leaderboard';
  render();
  await refreshLeaderboard();
}

async function openLobbyScreen() {
  app.screen = 'lobby';
  app.authError = null;
  if (app.authUser) await syncAccountSession();
  connectWs(async () => {
    await sendIdentifyOverWs();
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({ type: 'lobby_subscribe' }));
    }
  });
  render();
}

async function handleGoogleSignIn() {
  app.authError = null;
  const res = await signInWithGoogle();
  if (!res.ok && res.errorCode !== 'redirecting_localhost') {
    app.authError = { code: res.errorCode, standaloneUrl: res.standaloneUrl };
    showToast(app.t(res.errorCode === 'auth/unauthorized-domain' ? 'authUnauthorizedDomain' : 'authPopupBlocked'), 4200);
    render();
  }
}

async function reportSoloGameIfNeeded() {
  if (app.mode !== 'solo' || !app.authUser || !app.soloMatchId) return;
  const s = app.state;
  if (!['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(s.status)) return;
  if (app.soloReportedMatchId === app.soloMatchId) return;
  app.soloReportedMatchId = app.soloMatchId;
  const outcome = s.winner === 'draw' ? 'draw' : s.winner === app.localColor ? 'win' : 'loss';
  const res = await apiFetch('/api/stats/solo-result', {
    method: 'POST',
    authRequired: true,
    body: {
      matchId: app.soloMatchId,
      outcome,
      reason: s.winReason || s.status,
    },
  });
  if (res.ok && res.user) {
    app.accountProfile = res.user;
    app.accountRank = res.rank ?? null;
    showToast(app.t('statsSavedToast'), 2400);
    render();
  } else {
    app.soloReportedMatchId = null;
  }
}

async function revertSoloGameIfNeeded() {
  if (app.mode !== 'solo' || !app.authUser || !app.soloMatchId) return;
  if (app.soloReportedMatchId !== app.soloMatchId) return;
  const oldId = app.soloMatchId;
  app.soloReportedMatchId = null;
  app.soloMatchId = newSoloMatchId();
  const res = await apiFetch('/api/stats/solo-result', {
    method: 'POST',
    authRequired: true,
    body: { matchId: oldId, revert: true },
  });
  if (res.ok && res.user) {
    app.accountProfile = res.user;
    app.accountRank = res.rank ?? null;
  }
}

function updateDisconnectCountdownTimer() {
  if (app.disconnectTickTimer) {
    clearInterval(app.disconnectTickTimer);
    app.disconnectTickTimer = null;
  }
  if (!app.disconnectGrace) return;
  app.disconnectTickTimer = setInterval(() => {
    if (!app.disconnectGrace || Date.now() >= app.disconnectGrace.expiresAt) {
      clearInterval(app.disconnectTickTimer);
      app.disconnectTickTimer = null;
    }
    if (app.screen === 'game' && app.mode === 'multiplayer') {
      const el = document.getElementById('disconnect-grace-text');
      if (el && app.disconnectGrace) {
        const sec = Math.max(0, Math.ceil((app.disconnectGrace.expiresAt - Date.now()) / 1000));
        const sideLabel = app.playerMeta?.[app.disconnectGrace.color]?.displayName
          || app.t(app.disconnectGrace.color === 'w' ? 'white' : 'black');
        el.textContent = `⚠️ ${app.t('disconnectGraceBanner', { side: sideLabel, sec })}`;
      }
    }
  }, 500);
}

function isColorControlledByAI(color) {
  return app.mode === 'aivsai' || (app.mode === 'solo' && color !== app.localColor);
}

function sideDisplayName(color) {
  if (app.mode === 'aivsai') {
    return app.t(color === 'w' ? 'aiWhiteLabel' : 'aiBlackLabel');
  }
  if (app.mode === 'solo') {
    return color === app.localColor
      ? app.t('you')
      : `${app.t('aiLabel')} (${app.t(color === 'w' ? 'white' : 'black')})`;
  }
  return app.t(color === 'w' ? 'white' : 'black');
}

function scheduleAITimer(fn, ms) {
  let id = null;
  id = setTimeout(() => {
    app.aiTimers = app.aiTimers.filter((t) => t !== id);
    fn();
  }, ms);
  app.aiTimers.push(id);
  return id;
}

function cancelPendingAI() {
  for (const id of app.aiTimers) clearTimeout(id);
  app.aiTimers = [];
  app.aiPlayerReqId += 1;
  app.aiPlayerBusy = false;
  app.aiPlayerColor = null;
  app.advisorReqId += 1;
  app.advisorBusy = false;
  app.advisorProgress = null;
  app.aivsaiStepOnce = false;
}

function clearMoveAnimationStateOnly() {
  if (app.moveAnimTimer) {
    clearTimeout(app.moveAnimTimer);
    app.moveAnimTimer = null;
  }
  app.moveAnim = null;
}

function clearMoveAnimation() {
  clearMoveAnimationStateOnly();
  document.querySelectorAll('.board-anim-layer').forEach((el) => el.remove());
  document.querySelectorAll('.piece-wrap.anim-hidden').forEach((el) => el.classList.remove('anim-hidden'));
}

function startMoveAnimation(preBoard, move, events, { dramatic = false } = {}) {
  if (!preBoard || !move) return;
  clearMoveAnimation();

  const desc = computeMoveAnimation(preBoard, move, events, {
    dramatic,
    turnColor: app.state?.turn,
  });
  if (!desc) return;

  app.moveAnim = {
    startTime: performance.now(),
    ...desc,
  };
  app.moveAnimTimer = setTimeout(() => {
    clearMoveAnimation();
  }, desc.duration + 25);
}

/* ---------- Separate Web Worker Channels (Inline Blob + Fallback) ---------- */
function dispatchAIPlayerTask(payload) {
  app.lastAIPlayerPayload = payload;
  if (!app.aiPlayerFallback && typeof Worker !== 'undefined') {
    try {
      if (!app.aiPlayerWorker) {
        app.aiPlayerWorker = new AIWorker();
        app.aiPlayerWorker.onmessage = handleAIPlayerWorkerMessage;
        app.aiPlayerWorker.onerror = handleAIPlayerWorkerError;
        app.aiPlayerWorker.onmessageerror = handleAIPlayerWorkerError;
      }
      app.aiPlayerWorker.postMessage(payload);
      return;
    } catch {
      handleAIPlayerWorkerError();
      return;
    }
  }
  setTimeout(() => {
    handleWorkerTask(payload, (msg) => handleAIPlayerWorkerMessage({ data: msg }));
  }, 20);
}

function dispatchAdvisorTask(payload) {
  app.lastAdvisorPayload = payload;
  if (!app.advisorFallback && typeof Worker !== 'undefined') {
    try {
      if (!app.advisorWorker) {
        app.advisorWorker = new AIWorker();
        app.advisorWorker.onmessage = handleAdvisorWorkerMessage;
        app.advisorWorker.onerror = handleAdvisorWorkerError;
        app.advisorWorker.onmessageerror = handleAdvisorWorkerError;
      }
      app.advisorWorker.postMessage(payload);
      return;
    } catch {
      handleAdvisorWorkerError();
      return;
    }
  }
  setTimeout(() => {
    handleWorkerTask(payload, (msg) => handleAdvisorWorkerMessage({ data: msg }));
  }, 20);
}

function handleAIPlayerWorkerError() {
  try { app.aiPlayerWorker?.terminate(); } catch {}
  app.aiPlayerWorker = null;
  app.aiPlayerFallback = true;
  if (app.aiPlayerBusy && app.lastAIPlayerPayload && app.lastAIPlayerPayload.requestId === app.aiPlayerReqId) {
    const retryPayload = app.lastAIPlayerPayload;
    setTimeout(() => {
      handleWorkerTask(retryPayload, (msg) => handleAIPlayerWorkerMessage({ data: msg }));
    }, 20);
    return;
  }
  app.aiPlayerBusy = false;
  app.aiPlayerColor = null;
  render();
}

function handleAdvisorWorkerError() {
  try { app.advisorWorker?.terminate(); } catch {}
  app.advisorWorker = null;
  app.advisorFallback = true;
  if (app.advisorBusy && app.lastAdvisorPayload && app.lastAdvisorPayload.requestId === app.advisorReqId) {
    const retryPayload = app.lastAdvisorPayload;
    setTimeout(() => {
      handleWorkerTask(retryPayload, (msg) => handleAdvisorWorkerMessage({ data: msg }));
    }, 20);
    return;
  }
  app.advisorBusy = false;
  app.advisorProgress = null;
  render();
}

function handleAdvisorWorkerMessage(e) {
  const data = e.data;
  if (!data || data.requestId !== app.advisorReqId) return;

  if (data.type === 'progress') {
    app.advisorProgress = { depth: data.depth };
    render();
    return;
  }

  if (data.type === 'error') {
    app.advisorBusy = false;
    app.advisorProgress = null;
    if (app.mode !== 'multiplayer' && app.state?.lifelines?.[app.localColor]) {
      app.state.lifelines[app.localColor].callFriend = false;
    }
    showToast(app.t('errorIllegal'));
    render();
    return;
  }

  if (data.type === 'done') {
    app.advisorBusy = false;
    app.advisorProgress = null;
    if (data.move) {
      app.aiSuggestion = {
        move: data.move,
        depth: Math.max(10, data.depth || 10),
        score: data.score,
        label: formatMoveShort(app.state, data.move),
      };
      playLifeline();
    }
    render();
  }
}

function handleAIPlayerWorkerMessage(e) {
  const data = e.data;
  if (!data || data.requestId !== app.aiPlayerReqId) return;
  if (data.type === 'progress') return;

  if (data.type === 'error') {
    app.aiPlayerBusy = false;
    app.aiPlayerColor = null;
    showToast(app.t('aiWorkerError'));
    render();
    return;
  }

  if (data.type !== 'done') return;

  const aiColor = app.aiPlayerColor || app.state.turn;
  app.aiPlayerBusy = false;
  app.aiPlayerColor = null;

  if (app.penaltyOpen || (app.mode !== 'solo' && app.mode !== 'aivsai')) {
    render();
    return;
  }
  if (app.state.turn !== aiColor || !isColorControlledByAI(aiColor)) {
    render();
    return;
  }

  if (data.action === 'contest') {
    playGavel();
    const msg = app.t('aiUsedContest', { side: sideDisplayName(aiColor) });
    showToast(msg, 3800);
    app.statusNotice = { text: msg, tone: 'danger' };
    openLocalPenalty('contest', aiColor, false);
    return;
  }

  if (data.action === 'settle') {
    showToast(app.t('aiSettleDeadlock'), 3800);
    openLocalPenalty('settlement', aiColor, false);
    return;
  }

  if (data.action === 'fiftyFifty') {
    const res = applyFiftyFifty(app.state, aiColor);
    if (res.ok) {
      app.state = res.state;
      playFreeze();
      const msg = app.t('aiUsedFiftyFifty', {
        side: sideDisplayName(aiColor),
        count: res.frozenSquares.length,
      });
      showToast(msg, 3600);
      app.statusNotice = { text: msg, tone: 'ice' };
      render();
      scheduleAITimer(() => requestAITurn(), 900);
      return;
    }
    // If 50:50 could not apply, proceed straight to choosing a move
    scheduleAITimer(() => requestAITurn({ skipFiftyFifty: true }), 120);
    return;
  }

  if (data.action === 'move' && data.move) {
    const elapsed = performance.now() - (app.aiSearchStartedAt || 0);
    const waitMs = Math.max(0, 240 - elapsed);
    if (waitMs > 16) {
      scheduleAITimer(() => {
        if ((app.mode === 'solo' || app.mode === 'aivsai') && app.state.turn === aiColor && !app.penaltyOpen) {
          executeLocalMove(data.move, true);
        }
      }, waitMs);
    } else {
      executeLocalMove(data.move, true);
    }
    return;
  }

  render();
}

function showToast(text, ms = 2800) {
  const id = Date.now() + Math.random();
  app.toasts.push({ id, text });
  renderToasts();
  setTimeout(() => {
    app.toasts = app.toasts.filter((t) => t.id !== id);
    renderToasts();
  }, ms);
}

function triggerMoveVfx(move, events) {
  if (events?.kind === 'pikachu_attack') {
    playElectric();
    app.vfxBeam = {
      type: 'electric',
      from: move.from,
      target: move.target,
      splash: events.damaged || [],
    };
    (events.damaged || []).forEach((d) => spawnFloatingDamage(d.r, d.c, d.killed ? 'KO!' : '-1 HP'));
  } else if (events?.kind === 'charmander_attack') {
    playFire();
    app.vfxBeam = {
      type: 'fire',
      from: move.from,
      target: move.target,
    };
    (events.damaged || []).forEach((d) => spawnFloatingDamage(d.r, d.c, d.killed ? 'KO!' : '-1 HP'));
  } else if (events?.kind === 'graveler_push') {
    playPush();
    app.vfxBeam = {
      type: 'push',
      from: move.from,
      target: move.target,
      to: move.to,
    };
  } else if (events?.kind === 'deploy') {
    playDeploy();
  } else if (events?.captured?.length > 0) {
    playCapture();
  } else {
    playMove();
  }

  if (app.vfxBeam) {
    const duration = app.vfxBeam.type === 'electric' ? 950 : 700;
    setTimeout(() => {
      app.vfxBeam = null;
      render();
    }, duration);
  }
}

function spawnFloatingDamage(r, c, text) {
  const id = Date.now() + Math.random();
  app.floatingDamages.push({ id, r, c, text });
  setTimeout(() => {
    app.floatingDamages = app.floatingDamages.filter((f) => f.id !== id);
    render();
  }, 1150);
}

/* ---------- Game Lifecycle ---------- */
function startSoloGame({ keepQueue = false } = {}) {
  if (!keepQueue) {
    if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
    disconnectWs();
    app.inQueueWhileSolo = false;
    app.pendingMatchReady = null;
  }
  cancelPendingAI();
  clearMoveAnimation();
  app.mode = 'solo';
  app.screen = 'game';
  app.localColor = 'w';
  app.soloMatchId = newSoloMatchId();
  app.soloReportedMatchId = null;
  app.state = createInitialState();
  app.selectedSquare = null;
  app.selectedCard = null;
  app.pushPhase = null;
  app.legalMovesForSelection = [];
  app.aiSuggestion = null;
  app.statusNotice = null;
  app.tutorialSpec = null;
  app.penaltyOffer = null;
  render();
}

function startSoloWhileQueued() {
  app.inQueueWhileSolo = true;
  app.queueState = 'ai_fallback';
  app.queueEmptyOffer = false;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(JSON.stringify({ type: 'queue_set_mode', mode: 'ai_fallback' }));
  }
  startSoloGame({ keepQueue: true });
}

function leaveLobbyQueue() {
  app.queueState = 'idle';
  app.queueEmptyOffer = false;
  app.queueWaitingAccept = false;
  app.inQueueWhileSolo = false;
  app.pendingMatchReady = null;
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(JSON.stringify({ type: 'queue_leave' }));
  }
}

async function joinLobbyQueue() {
  app.queueState = 'searching';
  app.queueEmptyOffer = false;
  app.queueWaitingAccept = false;
  app.pendingMatchReady = null;
  render();
  connectWs(async () => {
    const idToken = await getFreshIdToken();
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({
        type: 'queue_join',
        mode: 'waiting',
        idToken: idToken || undefined,
        guestId: app.guestId,
        guestName: app.guestName,
      }));
    }
  });
}

function startAiVsAiGame() {
  if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
  disconnectWs();
  cancelPendingAI();
  clearMoveAnimation();
  app.mode = 'aivsai';
  app.screen = 'game';
  app.localColor = 'w';
  app.aivsaiPaused = false;
  app.aivsaiStepOnce = false;
  app.state = createInitialState();
  app.selectedSquare = null;
  app.selectedCard = null;
  app.pushPhase = null;
  app.legalMovesForSelection = [];
  app.aiSuggestion = null;
  app.statusNotice = null;
  app.tutorialSpec = null;
  app.penaltyOffer = null;
  render();
  maybeScheduleNextAI(900);
}

function startTutorial(stageIdx = 0) {
  if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
  disconnectWs();
  cancelPendingAI();
  clearMoveAnimation();
  app.mode = 'tutorial';
  app.screen = 'game';
  app.localColor = 'w';
  app.tutorialStage = stageIdx;
  app.tutorialCompleted = false;
  app.tutorialSpec = buildTutorialStage(stageIdx);
  app.state = app.tutorialSpec.state;
  app.selectedSquare = null;
  app.selectedCard = null;
  app.pushPhase = null;
  app.legalMovesForSelection = [];
  app.aiSuggestion = null;
  app.statusNotice = null;
  if (app.tutorialSpec.launchPenalty) {
    openLocalPenalty('practice', 'w', true);
  }
  render();
}

function executeLocalMove(move, isAI = false) {
  const preBoard = app.state.board;
  const res = commitMove(app.state, move);
  if (!res.ok) {
    showToast(app.t('errorIllegal'));
    return;
  }

  startMoveAnimation(preBoard, res.move, res.events, { dramatic: isAI || app.mode === 'aivsai' });
  app.state = res.state;
  app.selectedSquare = null;
  app.selectedCard = null;
  app.pushPhase = null;
  app.legalMovesForSelection = [];
  if (!isAI) app.aiSuggestion = null;
  app.statusNotice = null;

  triggerMoveVfx(res.move, res.events);
  render();

  if (app.mode === 'tutorial') {
    if (app.tutorialSpec && app.tutorialSpec.expectedCheck(res.move)) {
      setTimeout(() => advanceTutorial(), 950);
    }
    return;
  }

  if (['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(app.state.status)) {
    void reportSoloGameIfNeeded();
  }

  maybeScheduleNextAI();
}

/**
 * Fast O(1) scheduler on the main UI thread — never runs search synchronously on UI thread.
 */
function maybeScheduleNextAI(customDelayMs = null) {
  if (app.penaltyOpen || (app.mode !== 'solo' && app.mode !== 'aivsai')) return;
  if (app.mode === 'aivsai' && app.aivsaiPaused && !app.aivsaiStepOnce) return;

  const turnColor = app.state.turn;
  if (!isColorControlledByAI(turnColor)) return;

  const canAct =
    app.state.status === 'active' ||
    app.state.status === 'check' ||
    (app.state.status === 'checkmate' && canContestLastMove(app.state, turnColor)) ||
    (app.mode === 'aivsai' && app.state.status === 'stalemate');
  if (!canAct) return;

  let delay;
  if (customDelayMs !== null) {
    delay = customDelayMs;
  } else if (app.state.status === 'checkmate') {
    delay = 1250;
  } else if (app.mode === 'aivsai') {
    delay = app.aivsaiStepOnce ? 200 : app.aivsaiDelayMs;
  } else {
    delay = 520;
  }

  scheduleAITimer(() => requestAITurn(), delay);
}

function requestAITurn({ skipFiftyFifty = false } = {}) {
  if (app.penaltyOpen || (app.mode !== 'solo' && app.mode !== 'aivsai')) return;
  if (app.mode === 'aivsai' && app.aivsaiPaused && !app.aivsaiStepOnce) return;
  if (app.aivsaiStepOnce) app.aivsaiStepOnce = false;
  if (app.aiPlayerBusy) return;

  const aiColor = app.state.turn;
  if (!isColorControlledByAI(aiColor)) return;

  const payloadState = cloneState(app.state, true);
  if (skipFiftyFifty) payloadState.fiftyFiftyUsedThisTurn = true;

  app.aiPlayerBusy = true;
  app.aiPlayerColor = aiColor;
  app.aiSearchStartedAt = performance.now();
  const reqId = ++app.aiPlayerReqId;
  render();

  dispatchAIPlayerTask({
    task: 'ai_turn',
    requestId: reqId,
    state: payloadState,
    options: {
      aiColor,
      difficulty: app.difficulty,
      allowSettlement: app.mode === 'aivsai',
    },
  });
}

function advanceTutorial() {
  if (app.tutorialStage + 1 < TUTORIAL_TOTAL_STAGES) {
    startTutorial(app.tutorialStage + 1);
  } else {
    app.tutorialCompleted = true;
    showToast(app.t('tutorialDone'), 3600);
    render();
  }
}

/* ---------- Multiplayer WebSocket ---------- */
function disconnectWs() {
  if (app.wsReconnectTimer) {
    clearTimeout(app.wsReconnectTimer);
    app.wsReconnectTimer = null;
  }
  app.wsQueue = [];
  if (app.ws) {
    const oldWs = app.ws;
    app.ws = null;
    try { oldWs.close(); } catch {}
  }
  if (app.disconnectTickTimer) {
    clearInterval(app.disconnectTickTimer);
    app.disconnectTickTimer = null;
  }
  app.disconnectGrace = null;
  app.roomCode = null;
  app.playerToken = null;
  app.signedSnapshot = null;
  app.penaltyOffer = null;
  app.matchSummary = null;
}

function flushWsQueue() {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return;
  while (app.wsQueue.length > 0) {
    const item = app.wsQueue.shift();
    try { app.ws.send(JSON.stringify(item)); } catch {}
  }
}

function sendWs(payload) {
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    app.ws.send(JSON.stringify(payload));
    return true;
  }
  if (app.mode === 'multiplayer' && app.roomCode) {
    app.wsQueue.push(payload);
    if (!app.ws || app.ws.readyState === WebSocket.CLOSED || app.ws.readyState === WebSocket.CLOSING) {
      joinOnlineRoom(app.roomCode);
    }
    return true;
  }
  return false;
}

function saveRoomToken(code, token) {
  if (!code || !token) return;
  try { localStorage.setItem(`pokechess_tok_${code}`, token); } catch {}
  try {
    document.cookie = `pokechess_tok_${code}=${encodeURIComponent(token)}; path=/; max-age=2592000; SameSite=Lax`;
  } catch {}
}

function readRoomToken(code) {
  if (!code) return null;
  try {
    const ls = localStorage.getItem(`pokechess_tok_${code}`);
    if (ls) return ls;
  } catch {}
  try {
    const prefix = `pokechess_tok_${code}=`;
    const part = document.cookie.split('; ').find((row) => row.startsWith(prefix));
    if (part) return decodeURIComponent(part.slice(prefix.length));
  } catch {}
  return null;
}

let wsReconnectAttempts = 0;
let wsReconnectBlocked = false;
let wsPingTimeout = null;

function connectWs(onOpen) {
  if (app.ws && app.ws.readyState === WebSocket.OPEN) {
    onOpen();
    flushWsQueue();
    return;
  }
  if (app.ws && app.ws.readyState === WebSocket.CONNECTING) {
    app.wsPendingOnOpen = onOpen;
    return;
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  app.ws = ws;
  app.wsPendingOnOpen = onOpen;
  ws.onopen = () => {
    if (app.ws !== ws) return;
    wsReconnectAttempts = 0;
    if (app.wsReconnectTimer) {
      clearTimeout(app.wsReconnectTimer);
      app.wsReconnectTimer = null;
    }
    const cb = app.wsPendingOnOpen;
    app.wsPendingOnOpen = null;
    if (cb) cb();
    flushWsQueue();
  };
  ws.onmessage = (ev) => {
    if (app.ws !== ws) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'pong') {
      if (wsPingTimeout) {
        clearTimeout(wsPingTimeout);
        wsPingTimeout = null;
      }
      return;
    }
    handleWsMessage(msg);
  };
  ws.onclose = () => {
    if (wsPingTimeout) {
      clearTimeout(wsPingTimeout);
      wsPingTimeout = null;
    }
    if (app.ws === ws && !wsReconnectBlocked && (
      (app.mode === 'multiplayer' && app.roomCode)
      || app.screen === 'lobby'
      || app.queueState !== 'idle'
    )) {
      app.ws = null;
      if (!app.wsReconnectTimer) {
        const delays = [1000, 1500, 2500, 4000];
        const delay = delays[Math.min(wsReconnectAttempts, delays.length - 1)];
        wsReconnectAttempts += 1;
        app.wsReconnectTimer = setTimeout(() => {
          app.wsReconnectTimer = null;
          if (!app.ws && !wsReconnectBlocked) {
            if (app.mode === 'multiplayer' && app.roomCode) {
              joinOnlineRoom(app.roomCode);
            } else if (app.queueState !== 'idle') {
              const targetMode = app.inQueueWhileSolo ? 'ai_fallback' : 'waiting';
              connectWs(async () => {
                const idToken = await getFreshIdToken();
                if (app.ws && app.ws.readyState === WebSocket.OPEN) {
                  app.ws.send(JSON.stringify({
                    type: 'queue_join',
                    mode: targetMode,
                    idToken: idToken || undefined,
                    guestId: app.guestId,
                    guestName: app.guestName,
                  }));
                }
              });
            } else if (app.screen === 'lobby') {
              void openLobbyScreen();
            }
          }
        }, delay);
      }
    }
  };
}

function resumeMultiplayerConnection() {
  if (app.mode !== 'multiplayer' || !app.roomCode || wsReconnectBlocked) return;
  if (!app.ws || app.ws.readyState === WebSocket.CLOSED || app.ws.readyState === WebSocket.CLOSING) {
    joinOnlineRoom(app.roomCode);
    return;
  }
  if (app.ws.readyState === WebSocket.OPEN) {
    try { app.ws.send(JSON.stringify({ type: 'ping' })); } catch {}
    if (wsPingTimeout) clearTimeout(wsPingTimeout);
    const activeWs = app.ws;
    wsPingTimeout = setTimeout(() => {
      wsPingTimeout = null;
      if (app.ws === activeWs) {
        try { activeWs.close(); } catch {}
      }
    }, 3500);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumeMultiplayerConnection();
});
window.addEventListener('online', resumeMultiplayerConnection);

function createOnlineRoom() {
  if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
  cancelPendingAI();
  clearMoveAnimation();
  app.wsQueue = [];
  wsReconnectBlocked = false;
  connectWs(async () => {
    app.mode = 'multiplayer';
    const idToken = await getFreshIdToken();
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({
        type: 'create_room',
        idToken: idToken || undefined,
        guestId: app.guestId,
        guestName: app.guestName,
      }));
    }
  });
}

function joinOnlineRoom(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return;
  if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
  cancelPendingAI();
  clearMoveAnimation();
  wsReconnectBlocked = false;
  const savedToken = readRoomToken(code);
  let savedSnap = null;
  try {
    const s = localStorage.getItem(`pokechess_snap_${code}`);
    if (s) savedSnap = JSON.parse(s);
  } catch {}
  connectWs(async () => {
    app.mode = 'multiplayer';
    const idToken = await getFreshIdToken();
    if (app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({
        type: 'join_room',
        roomCode: code,
        playerToken: savedToken,
        snapshot: savedSnap,
        idToken: idToken || undefined,
        guestId: app.guestId,
        guestName: app.guestName,
      }));
    }
  });
}

function handleWsMessage(msg) {
  if (msg.type === 'identified') {
    return;
  }

  if (msg.type === 'lobby_status') {
    app.lobbyStatus = {
      queueCount: msg.queueCount || 0,
      activeMatchesCount: msg.activeMatchesCount || 0,
    };
    if (app.screen === 'lobby' || app.inQueueWhileSolo) render();
    return;
  }

  if (msg.type === 'queue_joined') {
    app.queueState = msg.mode === 'ai_fallback' ? 'ai_fallback' : 'searching';
    app.queueEmptyOffer = Boolean(msg.emptyLobby);
    app.queueWaitingAccept = Boolean(msg.waitingForAccept);
    if (typeof msg.queueCount === 'number') {
      app.lobbyStatus.queueCount = msg.queueCount;
    }
    render();
    return;
  }

  if (msg.type === 'queue_left') {
    app.queueState = 'idle';
    app.queueEmptyOffer = false;
    app.queueWaitingAccept = false;
    app.inQueueWhileSolo = false;
    app.pendingMatchReady = null;
    if (msg.reason === 'declined_match') {
      showToast(app.t('declinedMatchToast'), 2800);
    }
    render();
    return;
  }

  if (msg.type === 'lobby_match_ready') {
    app.pendingMatchReady = {
      reservationId: msg.reservationId,
      opponent: msg.opponent,
      ranked: Boolean(msg.ranked),
      expiresInMs: msg.expiresInMs || 30000,
    };
    playLifeline();
    render();
    return;
  }

  if (msg.type === 'lobby_match_cancelled') {
    app.pendingMatchReady = null;
    app.queueWaitingAccept = false;
    if (msg.reason === 'opponent_left') {
      showToast(app.t('waitingOpponentLeftToast'), 3400);
    } else if (msg.reason === 'expired') {
      showToast(app.t('matchReadyExpiredToast'), 3400);
    }
    render();
    return;
  }

  if (msg.type === 'lobby_match_started') {
    cancelPendingAI();
    clearMoveAnimation();
    closePenaltyModal();
    app.queueState = 'idle';
    app.queueEmptyOffer = false;
    app.queueWaitingAccept = false;
    app.inQueueWhileSolo = false;
    app.pendingMatchReady = null;
    app.soloMatchId = null;
    app.soloReportedMatchId = null;
    app.mode = 'multiplayer';
    app.matchType = 'lobby';
    app.matchRanked = Boolean(msg.ranked);
    showToast(app.t('switchedToOnlineToast'), 2600);
    return;
  }

  if (msg.type === 'room_joined') {
    const wasAlreadyInRoom = app.roomCode === msg.roomCode;
    app.mode = 'multiplayer';
    app.roomCode = msg.roomCode;
    app.localColor = msg.color;
    app.playerToken = msg.playerToken;
    app.matchType = msg.matchType || app.matchType || 'friend';
    app.matchRanked = Boolean(msg.ranked);
    app.queueState = 'idle';
    app.queueEmptyOffer = false;
    app.queueWaitingAccept = false;
    app.inQueueWhileSolo = false;
    app.pendingMatchReady = null;
    app.selectedSquare = null;
    app.selectedCard = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    app.aiSuggestion = null;
    app.statusNotice = null;
    app.screen = 'game';
    wsReconnectBlocked = false;
    saveRoomToken(msg.roomCode, msg.playerToken);
    try {
      const url = new URL(location.href);
      url.searchParams.set('room', msg.roomCode);
      history.replaceState({}, '', url);
    } catch {}
    if (msg.reclaimed && !wasAlreadyInRoom) {
      showToast(app.t('rejoinedMatch'), 2600);
    }
    render();
    return;
  }

  if (msg.type === 'room_state') {
    const prevSummaryMatchId = app.matchSummary?.matchId || null;
    app.state = msg.state;
    app.presence = msg.presence || app.presence;
    app.penaltyOffer = msg.penaltyOffer;
    app.signedSnapshot = msg.snapshot;
    app.matchType = msg.matchType || app.matchType || 'friend';
    app.matchRanked = Boolean(msg.ranked);
    app.playerMeta = msg.playerMeta || app.playerMeta;
    app.matchSummary = msg.matchSummary || null;
    app.disconnectGrace = msg.disconnectGrace || null;
    updateDisconnectCountdownTimer();

    if (app.matchSummary?.recorded && app.matchSummary.matchId !== prevSummaryMatchId && app.authUser) {
      void syncAccountSession();
    }

    try {
      if (msg.roomCode && msg.snapshot) {
        localStorage.setItem(`pokechess_snap_${msg.roomCode}`, JSON.stringify(msg.snapshot));
      }
    } catch {}
    if (msg.penalty && (msg.penalty.active || msg.penalty.phase === 'done')) {
      syncRemotePenalty(msg.penalty);
      return;
    }
    if (app.penaltyOpen && app.penaltySession?.mode === 'multiplayer' && !msg.penalty) {
      closePenaltyModal();
      return;
    }
    if (app.penaltyOpen) {
      renderPenaltyHud();
      return;
    }
    // Recompute active selection legality (e.g., after 50:50 freezes a checking enemy piece)
    if (app.selectedSquare) {
      const selPiece = app.state.board[app.selectedSquare.r]?.[app.selectedSquare.c];
      if (selPiece && selPiece.color === app.localColor && !selPiece.frozenTurns && app.state.turn === app.localColor) {
        app.legalMovesForSelection = getLegalMovesForSquare(app.state, app.selectedSquare.r, app.selectedSquare.c);
      } else {
        app.selectedSquare = null;
        app.legalMovesForSelection = [];
      }
    } else if (app.selectedCard) {
      if (app.state.turn === app.localColor && app.state.hands[app.localColor]?.includes(app.selectedCard)) {
        app.legalMovesForSelection = getLegalDeployMovesForCard(app.state, app.selectedCard);
      } else {
        app.selectedCard = null;
        app.legalMovesForSelection = [];
      }
    }
    render();
    return;
  }

  if (msg.type === 'move_applied') {
    startMoveAnimation(app.state.board, msg.move, msg.events, { dramatic: msg.by !== app.localColor });
    triggerMoveVfx(msg.move, msg.events);
    app.selectedSquare = null;
    app.selectedCard = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    app.aiSuggestion = null;
    app.statusNotice = null;
    render();
    return;
  }

  if (msg.type === 'lifeline_event') {
    if (msg.lifeline === 'fiftyFifty') {
      playFreeze();
      const text = app.t('fiftyFiftyDone', { count: msg.frozenSquares?.length || 0 });
      showToast(text, 3500);
      app.statusNotice = { text, tone: 'ice' };
    } else if (msg.lifeline === 'contest') {
      playGavel();
    }
    return;
  }

  if (msg.type === 'contest_resolved') {
    app.selectedSquare = null;
    app.selectedCard = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    app.aiSuggestion = null;
    showToast(app.t(msg.challengerWon ? 'contestWon' : 'contestLost'), 3800);
    if (msg.challengerWon) {
      app.statusNotice = { text: app.t('bannedMoveNotice'), tone: 'normal' };
    }
    if (!app.penaltyOpen) {
      render();
    }
    return;
  }

  if (msg.type === 'penalty_shot_replay') {
    if (msg.shooter !== app.localColor && app.penaltyController) {
      app.penaltyController.firePawn(msg.pawnIndex, msg.vx, msg.vz, {
        isRemote: true,
        spin: Number(msg.spin) || 0,
        hitY: Number.isFinite(Number(msg.hitY)) ? Number(msg.hitY) : undefined,
        hitOffsetX: Number.isFinite(Number(msg.hitOffsetX)) ? Number(msg.hitOffsetX) : 0,
        hitOffsetZ: Number.isFinite(Number(msg.hitOffsetZ)) ? Number(msg.hitOffsetZ) : 0,
      });
    }
    return;
  }

  if (msg.type === 'penalty_shot_scored') {
    app.penaltyMessage = msg.scored ? app.t('penalty.hitKing') : app.t('penalty.missKing');
    if (msg.penalty) {
      syncRemotePenalty(msg.penalty);
    }
    renderPenaltyHud();
    return;
  }

  if (msg.type === 'error') {
    if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL') {
      wsReconnectBlocked = true;
    }
    if (msg.code === 'LIFELINE_UNAVAILABLE' && app.advisorBusy) {
      app.advisorBusy = false;
      app.advisorProgress = null;
      render();
    }
    const map = {
      ROOM_NOT_FOUND: 'errorRoomNotFound',
      ROOM_FULL: 'errorRoomFull',
      ILLEGAL_MOVE: 'errorIllegal',
      NOT_YOUR_TURN: 'errorNotTurn',
      LIFELINE_UNAVAILABLE: 'errorLifelineUnavailable',
      CONTEST_UNAVAILABLE: 'errorContestUnavailable',
      SETTLEMENT_UNAVAILABLE: 'errorSettlementUnavailable',
      PENALTY_ACTIVE: 'errorPenaltyActive',
    };
    showToast(app.t(map[msg.code] || 'errorIllegal'));
  }
}

/* ---------- Lifelines ---------- */
function openLifelineModal(kind) {
  if (app.mode === 'aivsai') return;
  app.lifelineModal = kind;
  render();
}

function activateLifeline(kind) {
  app.lifelineModal = null;
  if (app.mode === 'aivsai') return;
  const color = app.localColor;
  if (app.state.lifelines[color][kind]) return;

  if (kind === 'callFriend') {
    if (app.state.turn !== color || app.advisorBusy) return;
    if (app.mode === 'multiplayer') {
      sendWs({ type: 'use_lifeline', lifeline: 'callFriend' });
    } else {
      app.state.lifelines[color].callFriend = true;
    }
    app.advisorBusy = true;
    app.advisorProgress = { depth: 1 };
    const reqId = ++app.advisorReqId;
    render();
    dispatchAdvisorTask({
      task: 'call_friend',
      requestId: reqId,
      state: cloneState(app.state, false),
      options: { minDepth: 10, maxDepth: 11, maxTimeMs: 4200 },
    });
    return;
  }

  if (kind === 'fiftyFifty') {
    if (app.mode === 'multiplayer') {
      sendWs({ type: 'use_lifeline', lifeline: 'fiftyFifty' });
      return;
    }
    const res = applyFiftyFifty(app.state, color);
    if (res.ok) {
      app.state = res.state;
      if (app.selectedSquare) {
        const selPiece = app.state.board[app.selectedSquare.r]?.[app.selectedSquare.c];
        if (selPiece && selPiece.color === app.localColor && !selPiece.frozenTurns) {
          app.legalMovesForSelection = getLegalMovesForSquare(app.state, app.selectedSquare.r, app.selectedSquare.c);
        } else {
          app.selectedSquare = null;
          app.legalMovesForSelection = [];
        }
      } else if (app.selectedCard) {
        app.legalMovesForSelection = getLegalDeployMovesForCard(app.state, app.selectedCard);
      }
      playFreeze();
      showToast(app.t('fiftyFiftyDone', { count: res.frozenSquares.length }), 3500);
      app.statusNotice = { text: app.t('fiftyFiftyDone', { count: res.frozenSquares.length }), tone: 'ice' };
      render();
      if (app.mode === 'tutorial' && app.tutorialStage === 4) {
        setTimeout(() => advanceTutorial(), 1100);
      }
    }
    return;
  }

  if (kind === 'contest') {
    if (!canContestLastMove(app.state, color)) {
      showToast(app.t('errorContestUnavailable'));
      return;
    }
    playGavel();
    if (app.mode === 'multiplayer') {
      sendWs({ type: 'use_lifeline', lifeline: 'contest' });
      return;
    }
    openLocalPenalty('contest', color, false);
  }
}

/* ---------- 3D Chapayev Penalty Management ---------- */
function randomKingX() {
  return Math.round(((Math.random() * 2 - 1) * 3.0) * 100) / 100;
}

function openLocalPenalty(reason, initiatedBy, isPractice = false) {
  app.penaltyOpen = true;
  const penaltyMode = isPractice ? 'practice' : app.mode === 'aivsai' ? 'aivsai' : 'solo';
  const shooterIsAI = penaltyMode !== 'practice' && isColorControlledByAI(initiatedBy);
  app.penaltyMessage = shooterIsAI ? app.t('penalty.aiAiming') : app.t('penalty.dragHint');
  app.penaltySession = {
    mode: penaltyMode,
    reason,
    initiatedBy,
    firstShooter: initiatedBy,
    currentShooter: initiatedBy,
    turnStage: 'first',
    round: 1,
    shotsRemaining: { w: 5, b: 5 },
    scores: { w: 0, b: 0 },
    pawnsByColor: { w: null, b: null },
    kingX: randomKingX(),
    kingZ: -3.2,
    winner: null,
    overtime: false,
    batchKey: `${initiatedBy}_first_1`,
  };
  render();
  mountPenalty3D();
}

function syncRemotePenalty(pen) {
  const wasOpen = app.penaltyOpen;
  const prevBatch = app.penaltySession?.batchKey;
  const prevScoreTotal = (app.penaltySession?.scores?.w || 0) + (app.penaltySession?.scores?.b || 0);
  const newScoreTotal = (pen.scores?.w || 0) + (pen.scores?.b || 0);
  const batchKey = `${pen.currentShooter}_${pen.turnStage}_${pen.round}`;
  app.penaltyOpen = true;
  app.penaltySession = {
    mode: 'multiplayer',
    ...pen,
    pawnsByColor: pen.pawnsByColor || { w: null, b: null },
    kingZ: pen.kingZ ?? -3.2,
    batchKey,
  };
  if (!wasOpen) {
    app.penaltyMessage = pen.currentShooter === app.localColor ? app.t('penalty.dragHint') : app.t('penalty.waitingShooter');
    render();
    mountPenalty3D();
  } else if (pen.phase === 'done') {
    app.penaltyController?.setInteractive(false);
    renderPenaltyHud();
  } else if (prevBatch !== batchKey && app.penaltyController) {
    const savedPawns = pen.pawnsByColor?.[pen.currentShooter] || null;
    app.penaltyMessage = pen.currentShooter === app.localColor ? app.t('penalty.dragHint') : app.t('penalty.waitingShooter');
    app.penaltyController.setupBatch({
      shooterColor: pen.currentShooter,
      pawnCount: 5,
      existingPawns: savedPawns,
      kingX: pen.kingX,
      kingZ: pen.kingZ ?? -3.2,
      interactive: pen.currentShooter === app.localColor,
    });
    renderPenaltyHud();
  } else if (app.penaltyController) {
    if (newScoreTotal > prevScoreTotal) {
      app.penaltyController.respawnKing(pen.kingX, pen.kingZ ?? -3.2);
    }
    app.penaltyController.setInteractive(pen.currentShooter === app.localColor && pen.phase === 'shoot');
    renderPenaltyHud();
  }
}

function mountPenalty3D() {
  const container = document.getElementById('penalty-viewport');
  if (!container) return;
  if (app.penaltyController) {
    app.penaltyController.dispose();
    app.penaltyController = null;
  }
  const s = app.penaltySession;
  const shooterIsAI = s.mode !== 'practice' && s.mode !== 'multiplayer' && isColorControlledByAI(s.currentShooter);
  const isMyShot = s.mode === 'practice' || (!shooterIsAI && s.currentShooter === app.localColor);
  app.penaltyController = new Penalty3D(container, {
    onShotLaunch: (payload) => {
      if (s.mode === 'multiplayer') {
        sendWs({ type: 'penalty_shot_launch', ...payload });
      }
    },
    onShotResult: (result) => {
      if (s.mode === 'multiplayer') {
        sendWs({ type: 'penalty_shot_result', ...result });
      } else {
        advanceLocalPenalty(result);
      }
    },
  });
  app.penaltyController.setupBatch({
    shooterColor: s.currentShooter,
    pawnCount: 5,
    existingPawns: s.pawnsByColor?.[s.currentShooter] || null,
    kingX: s.kingX,
    kingZ: s.kingZ ?? -3.2,
    interactive: isMyShot,
  });
  renderPenaltyHud();
  if (shooterIsAI) {
    app.penaltyController.scheduleAIShot();
  }
}

function advanceLocalPenalty(result) {
  const s = app.penaltySession;
  if (!s) return;
  const scored = typeof result === 'object' ? Boolean(result.scored) : Boolean(result);
  const shooter = s.currentShooter;
  const opp = oppositeColor(shooter);
  const shotsLeftBefore = s.shotsRemaining[shooter];
  s.shotsRemaining[shooter] = Math.max(0, shotsLeftBefore - 1);

  if (!s.pawnsByColor) s.pawnsByColor = { w: null, b: null };
  if (result && typeof result === 'object' && Array.isArray(result.pawns)) {
    s.pawnsByColor[shooter] = result.pawns;
  } else if (app.penaltyController) {
    s.pawnsByColor[shooter] = app.penaltyController.getPawnsSnapshot();
  }

  if (scored) {
    s.scores[shooter] += 1;
    s.kingX = randomKingX();
    s.kingZ = -3.2;
    app.penaltyMessage = app.t('penalty.hitKing');
    if (shotsLeftBefore > 1 && app.penaltyController) {
      app.penaltyController.respawnKing(s.kingX, -3.2);
    }
  } else {
    if (result && typeof result === 'object' && typeof result.kingX === 'number') {
      s.kingX = result.kingX;
      s.kingZ = result.kingZ;
    }
    app.penaltyMessage = app.t('penalty.missKing');
  }

  // Practice mode single-player loop
  if (s.mode === 'practice') {
    if (s.shotsRemaining[shooter] === 0) {
      s.winner = shooter;
      renderPenaltyHud();
    } else {
      app.penaltyController?.setInteractive(true);
      renderPenaltyHud();
    }
    return;
  }

  if (s.shotsRemaining[shooter] > 0) {
    const shooterIsAI = s.mode !== 'practice' && s.mode !== 'multiplayer' && isColorControlledByAI(shooter);
    renderPenaltyHud();
    if (!shooterIsAI && shooter === app.localColor) {
      app.penaltyController?.setInteractive(true);
    } else {
      app.penaltyController?.scheduleAIShot();
    }
    return;
  }

  // Batch finished — transition stage
  const nextStage = () => {
    if (s.turnStage === 'first') {
      s.turnStage = 'second';
      s.currentShooter = opp;
    } else if (s.turnStage === 'second') {
      if (s.scores.w !== s.scores.b) {
        s.winner = s.scores.w > s.scores.b ? 'w' : 'b';
        return true;
      }
      s.overtime = true;
      s.round += 1;
      s.turnStage = 'ot_first';
      s.currentShooter = s.firstShooter;
      s.shotsRemaining = { w: 1, b: 1 };
      s.pawnsByColor[s.currentShooter] = appendExtraPawnSnapshot(
        s.pawnsByColor[s.currentShooter] || createInitialPawnsSnapshot(5)
      );
      showToast(app.t('penalty.suddenDeathToast'), 3200);
    } else if (s.turnStage === 'ot_first') {
      s.turnStage = 'ot_second';
      s.currentShooter = opp;
      s.pawnsByColor[opp] = appendExtraPawnSnapshot(
        s.pawnsByColor[opp] || createInitialPawnsSnapshot(5)
      );
    } else if (s.turnStage === 'ot_second') {
      if (s.scores.w !== s.scores.b) {
        s.winner = s.scores.w > s.scores.b ? 'w' : 'b';
        return true;
      }
      s.round += 1;
      s.turnStage = 'ot_first';
      s.currentShooter = s.firstShooter;
      s.shotsRemaining = { w: 1, b: 1 };
      s.pawnsByColor[s.currentShooter] = appendExtraPawnSnapshot(
        s.pawnsByColor[s.currentShooter] || createInitialPawnsSnapshot(5)
      );
      showToast(app.t('penalty.suddenDeathToast'), 3200);
    }
    return false;
  };

  const done = nextStage();
  if (done) {
    renderPenaltyHud();
    if (s.mode === 'aivsai') {
      scheduleAITimer(() => {
        if (app.penaltyOpen && app.penaltySession === s) finishLocalPenalty();
      }, 2200);
    }
    return;
  }

  setTimeout(() => {
    if (!app.penaltyController || !app.penaltySession) return;
    s.kingX = randomKingX();
    const nextIsAI = s.mode !== 'practice' && s.mode !== 'multiplayer' && isColorControlledByAI(s.currentShooter);
    const isMy = !nextIsAI && s.currentShooter === app.localColor;
    app.penaltyController.setupBatch({
      shooterColor: s.currentShooter,
      pawnCount: 5,
      existingPawns: s.pawnsByColor?.[s.currentShooter] || null,
      kingX: s.kingX,
      kingZ: -3.2,
      interactive: isMy,
    });
    app.penaltyMessage = isMy ? app.t('penalty.dragHint') : app.t('penalty.aiAiming');
    renderPenaltyHud();
    if (nextIsAI) {
      app.penaltyController.scheduleAIShot();
    }
  }, 900);
}

function finishLocalPenalty() {
  const s = app.penaltySession;
  closePenaltyModal();
  if (!s || s.mode === 'practice') return;

  if (s.reason === 'contest') {
    const won = s.winner === s.initiatedBy;
    if (won && app.mode === 'solo') {
      void revertSoloGameIfNeeded();
    }
    app.state = resolveContestResult(app.state, s.initiatedBy, won);
    showToast(app.t(won ? 'contestWon' : 'contestLost'), 3600);
    if (won) {
      app.statusNotice = { text: app.t('bannedMoveNotice'), tone: 'normal' };
    }
    render();
    maybeScheduleNextAI();
    return;
  } else if (s.reason === 'settlement') {
    app.state.status = 'penalty_win';
    app.state.winner = s.winner;
    app.state.winReason = 'penalty';
    if (app.mode === 'solo') {
      void reportSoloGameIfNeeded();
    }
  }
  render();
}

function closePenaltyModal() {
  if (app.penaltyController) {
    app.penaltyController.dispose();
    app.penaltyController = null;
  }
  app.penaltyOpen = false;
  app.penaltySession = null;
  render();
}

/* ---------- Board Interaction ---------- */
function handleCardClick(pokemonType) {
  if (app.mode === 'aivsai' || app.state.turn !== app.localColor || app.aiPlayerBusy || app.advisorBusy || app.penaltyOpen) return;
  if (app.state.status !== 'active' && app.state.status !== 'check') return;

  if (app.selectedCard === pokemonType) {
    app.selectedCard = null;
    app.legalMovesForSelection = [];
  } else {
    app.selectedSquare = null;
    app.pushPhase = null;
    app.selectedCard = pokemonType;
    app.legalMovesForSelection = getLegalDeployMovesForCard(app.state, pokemonType);
  }
  render();
}

function handleSquareClick(r, c) {
  if (app.mode === 'aivsai' || app.state.turn !== app.localColor || app.aiPlayerBusy || app.advisorBusy || app.penaltyOpen) return;
  if (app.state.status !== 'active' && app.state.status !== 'check') return;

  // 1) Deploying a Pokémon card
  if (app.selectedCard) {
    const deployMove = app.legalMovesForSelection.find((m) => m.to.r === r && m.to.c === c);
    if (deployMove) {
      sendOrApplyMove(deployMove);
      return;
    }
  }

  // 2) Graveler Push phase 2: pick empty destination for pushed piece
  if (app.pushPhase) {
    const destMove = app.pushPhase.destMoves.find((m) => m.to.r === r && m.to.c === c);
    if (destMove) {
      sendOrApplyMove(destMove);
      return;
    }
    app.pushPhase = null;
    app.selectedSquare = null;
    app.legalMovesForSelection = [];
    render();
    return;
  }

  // 3) Check if clicked square executes a move from current selected piece
  if (app.selectedSquare) {
    const matching = app.legalMovesForSelection.filter((m) => {
      if (m.kind === 'graveler_push') return m.target.r === r && m.target.c === c;
      if (m.kind === 'pikachu_attack' || m.kind === 'charmander_attack') return m.target.r === r && m.target.c === c;
      return m.to && m.to.r === r && m.to.c === c;
    });

    if (matching.length > 0) {
      if (matching[0].kind === 'graveler_push') {
        app.pushPhase = {
          from: app.selectedSquare,
          target: { r, c },
          destMoves: matching,
        };
        render();
        return;
      }
      // Prefer Queen promotion automatically for smooth mobile UX
      const promoQ = matching.find((m) => m.promotion === 'q');
      sendOrApplyMove(promoQ || matching[0]);
      return;
    }
  }

  // 4) Select own piece
  const piece = app.state.board[r][c];
  if (piece && piece.color === app.localColor) {
    if (piece.frozenTurns > 0) {
      showToast(app.t('frozenBadge'));
      return;
    }
    app.selectedCard = null;
    app.pushPhase = null;
    app.selectedSquare = { r, c };
    app.legalMovesForSelection = getLegalMovesForSquare(app.state, r, c);
    render();
  } else {
    app.selectedSquare = null;
    app.selectedCard = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    render();
  }
}

function sendOrApplyMove(move) {
  if (app.mode === 'multiplayer') {
    sendWs({ type: 'make_move', move });
    app.selectedSquare = null;
    app.selectedCard = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    render();
  } else {
    executeLocalMove(move, false);
  }
}

/* ---------- Rendering ---------- */
function render() {
  const root = document.getElementById('app');
  if (!root) return;

  if (app.moveAnim && performance.now() - app.moveAnim.startTime >= app.moveAnim.duration) {
    clearMoveAnimationStateOnly();
  }

  const mainView =
    app.screen === 'menu' ? renderLanding() :
    app.screen === 'lobby' ? renderLobbyScreen(app, escapeHtml) :
    app.screen === 'leaderboard' ? renderLeaderboardScreen(app, escapeHtml) :
    renderGameWorkspace();

  root.innerHTML = `
    ${renderTopbar()}
    ${mainView}
    ${app.lifelineModal ? renderLifelineModal() : ''}
    ${app.profileModalOpen ? renderProfileModal(app, escapeHtml) : ''}
    ${app.helpModalOpen ? renderHelpModal() : ''}
    ${app.penaltyOpen ? renderPenaltyModal() : ''}
    <div id="toast-root" class="toast-container"></div>
  `;

  bindDomEvents();
  renderToasts();
  if (app.penaltyOpen && app.penaltySession) {
    renderPenaltyHud();
  }
}

function renderToasts() {
  const el = document.getElementById('toast-root');
  if (!el) return;
  el.innerHTML = app.toasts.map((t) => `<div class="toast">${escapeHtml(t.text)}</div>`).join('');
}

function renderTopbar() {
  const isSignedIn = Boolean(app.authUser && app.accountProfile);
  return `
    <header class="topbar">
      <div class="topbar-brand" id="brand-home" style="cursor:pointer;">
        <div class="brand-mark" aria-hidden="true">♛</div>
        <div class="brand-title">${escapeHtml(app.t('appTitle'))}</div>
      </div>
      <div class="topbar-actions">
        ${app.screen !== 'menu' ? `<button id="btn-menu" class="pill-btn">← ${escapeHtml(app.t('backToMenu'))}</button>` : ''}
        <button id="btn-nav-lobby" class="pill-btn ${app.screen === 'lobby' ? 'active' : ''}">🌐 ${escapeHtml(app.t('onlineLobbyBtn'))}</button>
        <button id="btn-nav-leaderboard" class="pill-btn ${app.screen === 'leaderboard' ? 'active' : ''}">🏆 ${escapeHtml(app.t('leaderboardBtn'))}</button>
        ${isSignedIn ? `
          <button id="btn-open-profile" class="account-pill">
            <span>👤 ${escapeHtml(app.accountProfile.nickname)}</span>
            <span class="rating-chip">${app.accountProfile.rating}</span>
          </button>
        ` : `
          <button id="btn-topbar-signin" class="google-btn">
            ${GOOGLE_ICON_SVG}
            <span>${escapeHtml(app.t('signInGoogle'))}</span>
          </button>
        `}
        <button id="btn-help" class="pill-btn">❓ ${escapeHtml(app.t('helpBtn'))}</button>
        <button id="btn-mute" class="pill-btn">${app.muted ? '🔇' : '🔊'} ${escapeHtml(app.t(app.muted ? 'soundOff' : 'soundOn'))}</button>
        <div class="lang-switch" role="group" aria-label="Language">
          <button class="lang-opt ${app.lang === 'en' ? 'active' : ''}" data-lang="en">EN</button>
          <button class="lang-opt ${app.lang === 'ru' ? 'active' : ''}" data-lang="ru">RU</button>
        </div>
      </div>
    </header>
  `;
}

function renderLanding() {
  return `
    <main class="landing">
      <section class="hero">
        <h1>${escapeHtml(app.t('appTitle'))}</h1>
        <p>${escapeHtml(app.t('appSubtitle'))}</p>
        <span class="hero-badge">♾ ${escapeHtml(app.t('heroBadge'))}</span>
      </section>

      <div class="card-fan">
        ${POKEMON_TYPES.map((pt) => `
          <button class="fan-card" data-open-help-pokemon="${pt}">
            <img src="${POKEMON_CARD_ART[pt]}" alt="${escapeHtml(app.t(`pieces.${pt}.name`))}" />
            <div class="fan-card-label">
              <div class="fan-card-name">${escapeHtml(app.t(`pieces.${pt}.name`))}</div>
              <div class="fan-card-role">${escapeHtml(app.t(`pieces.${pt}.role`))}</div>
            </div>
          </button>
        `).join('')}
      </div>

      <section class="mode-grid">
        <article class="mode-card featured">
          <div class="mode-icon">🌐</div>
          <h2>${escapeHtml(app.t('onlineLobby'))}</h2>
          <p>${escapeHtml(app.t('onlineLobbyDesc'))}</p>
          <button id="btn-enter-lobby" class="primary-btn">${escapeHtml(app.t('enterLobbyBtn'))}</button>
          <button id="btn-landing-leaderboard" class="secondary-btn">🏆 ${escapeHtml(app.t('viewLeaderboardBtn'))}</button>
        </article>

        <article class="mode-card">
          <div class="mode-icon">🤖</div>
          <h2>${escapeHtml(app.t('singlePlayer'))}</h2>
          <p>${escapeHtml(app.t('singlePlayerDesc'))}</p>
          <div class="diff-row">
            <button class="diff-chip ${app.difficulty === 'standard' ? 'active' : ''}" data-diff="standard">${escapeHtml(app.t('diffStandard'))}</button>
            <button class="diff-chip ${app.difficulty === 'master' ? 'active' : ''}" data-diff="master">${escapeHtml(app.t('diffMaster'))}</button>
          </div>
          <button id="btn-start-solo" class="primary-btn">${escapeHtml(app.t('singlePlayer'))}</button>
        </article>

        <article class="mode-card">
          <div class="mode-icon">🎬</div>
          <h2>${escapeHtml(app.t('aiVsAi'))}</h2>
          <p>${escapeHtml(app.t('aiVsAiDesc'))}</p>
          <div class="diff-row">
            <button class="diff-chip ${app.difficulty === 'standard' ? 'active' : ''}" data-diff="standard">${escapeHtml(app.t('diffStandard'))}</button>
            <button class="diff-chip ${app.difficulty === 'master' ? 'active' : ''}" data-diff="master">${escapeHtml(app.t('diffMaster'))}</button>
          </div>
          <button id="btn-start-aivsai" class="primary-btn">${escapeHtml(app.t('watchMatchBtn'))}</button>
        </article>

        <article class="mode-card">
          <div class="mode-icon">🔗</div>
          <h2>${escapeHtml(app.t('multiplayer'))}</h2>
          <p>${escapeHtml(app.t('multiplayerDesc'))}</p>
          <button id="btn-create-room" class="primary-btn">${escapeHtml(app.t('createRoomBtn'))}</button>
          <div class="join-row">
            <input id="input-room-code" class="join-input" maxlength="8" placeholder="${escapeHtml(app.t('joinRoomPlaceholder'))}" />
            <button id="btn-join-room" class="secondary-btn">${escapeHtml(app.t('joinRoomBtn'))}</button>
          </div>
        </article>

        <article class="mode-card">
          <div class="mode-icon">🎓</div>
          <h2>${escapeHtml(app.t('tutorial'))}</h2>
          <p>${escapeHtml(app.t('tutorialDesc'))}</p>
          <button id="btn-start-tutorial" class="secondary-btn">${escapeHtml(app.t('tutorial'))}</button>
        </article>

        <article class="mode-card">
          <div class="mode-icon">🎯</div>
          <h2>${escapeHtml(app.t('practicePenalty'))}</h2>
          <p>${escapeHtml(app.t('practicePenaltyDesc'))}</p>
          <button id="btn-practice-penalty" class="secondary-btn">${escapeHtml(app.t('practicePenalty'))}</button>
        </article>
      </section>
    </main>
  `;
}

function renderSpectatorBar() {
  const isGameOver = ['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(app.state.status);
  const delays = [1500, 2500, 4000];
  return `
    <div class="spectator-bar">
      <div class="spectator-title">
        <span>🎬 ${escapeHtml(app.t('spectatorBarTitle'))}</span>
        ${app.aivsaiPaused ? `<span class="spectator-paused-pill">${escapeHtml(app.t('pausedBadge'))}</span>` : ''}
      </div>
      <div class="spectator-controls">
        <div class="delay-group">
          <span class="delay-label">${escapeHtml(app.t('moveDelayLabel'))}</span>
          ${delays.map((ms) => `
            <button class="delay-chip ${app.aivsaiDelayMs === ms ? 'active' : ''}" data-aivsai-delay="${ms}">${(ms / 1000).toFixed(1)}s</button>
          `).join('')}
        </div>
        <button id="btn-aivsai-toggle" class="pill-btn">
          ${app.aivsaiPaused ? '▶ ' + escapeHtml(app.t('resumeBtn')) : '⏸ ' + escapeHtml(app.t('pauseBtn'))}
        </button>
        <button id="btn-aivsai-step" class="pill-btn" ${(!app.aivsaiPaused || app.aiPlayerBusy || isGameOver) ? 'disabled' : ''}>
          ⏭ ${escapeHtml(app.t('stepMoveBtn'))}
        </button>
      </div>
    </div>
  `;
}

function renderMiniLifelines(color) {
  const icons = { fiftyFifty: '50:50', contest: '🔨' };
  const ll = app.state.lifelines[color];
  // Strictly iterate AI_AVAILABLE_LIFELINES (never Call a Friend)
  return `
    <div class="mini-lifelines">
      ${AI_AVAILABLE_LIFELINES.map((k) => `
        <span class="mini-ll-pip ${ll[k] ? 'spent' : ''}" title="${escapeHtml(app.t(`lifelines.${k}.name`))}${ll[k] ? ' — ' + escapeHtml(app.t('lifelineUsed')) : ''}">${icons[k]}</span>
      `).join('')}
    </div>
  `;
}

function formatPlayerDisplay(color, fallbackLabel) {
  const meta = app.playerMeta?.[color];
  if (app.mode === 'multiplayer' && meta?.displayName) {
    return meta.displayName;
  }
  return fallbackLabel;
}

function renderGameWorkspace() {
  const s = app.state;
  const oppColor = oppositeColor(app.localColor);
  const flipped = app.localColor === 'b';
  const isWatch = app.mode === 'aivsai';
  const isActive = s.status === 'active' || s.status === 'check';
  const myTurn = s.turn === app.localColor && isActive;
  const oppTurn = s.turn === oppColor && isActive;
  const showSettlement = app.mode !== 'tutorial' && !isWatch && canOfferPenaltySettlement(s);
  const canContest = app.mode !== 'tutorial' && !isWatch && canContestLastMove(s, app.localColor);
  const isGameOver = ['checkmate', 'stalemate', 'penalty_win', 'resigned'].includes(s.status);
  const oppMeta = app.mode === 'multiplayer' ? app.playerMeta?.[oppColor] : null;
  const myMeta = app.mode === 'multiplayer' ? app.playerMeta?.[app.localColor] : null;

  const oppName = isWatch
    ? app.t('aiBlackLabel')
    : app.mode === 'solo'
      ? `${app.t('aiLabel')} (${app.t(oppColor === 'w' ? 'white' : 'black')})`
      : `${formatPlayerDisplay(oppColor, app.t('opponent'))} (${app.t(oppColor === 'w' ? 'white' : 'black')})`;
  const myName = isWatch
    ? app.t('aiWhiteLabel')
    : app.mode === 'multiplayer' && myMeta?.displayName
      ? `${myMeta.displayName} (${app.t(app.localColor === 'w' ? 'white' : 'black')})`
      : `${app.t('you')} (${app.t(app.localColor === 'w' ? 'white' : 'black')})`;

  const graceSec = app.disconnectGrace
    ? Math.max(0, Math.ceil((app.disconnectGrace.expiresAt - Date.now()) / 1000))
    : 0;
  const graceSide = app.disconnectGrace
    ? (app.playerMeta?.[app.disconnectGrace.color]?.displayName || app.t(app.disconnectGrace.color === 'w' ? 'white' : 'black'))
    : '';

  return `
    <main class="game-shell">
      <section class="board-column">
        ${app.mode === 'tutorial' ? renderTutorialBanner() : ''}
        ${isWatch ? renderSpectatorBar() : ''}

        ${app.inQueueWhileSolo && app.pendingMatchReady ? `
          <div class="opponent-ready-banner" role="alert">
            <div>
              <div style="font-weight:800;font-size:0.96rem;">⚔️ ${escapeHtml(app.t('opponentReadyTitle'))}</div>
              <div style="font-size:0.84rem;opacity:0.95;">
                ${escapeHtml(app.pendingMatchReady.opponent?.isGuest
                  ? app.t('opponentReadyBodyGuest', { name: app.pendingMatchReady.opponent.displayName })
                  : app.t('opponentReadyBody', { name: app.pendingMatchReady.opponent.displayName, rating: app.pendingMatchReady.opponent.rating ?? 1200 }))}
              </div>
            </div>
            <div class="ready-actions">
              <button id="btn-accept-ready-match" class="primary-btn" style="padding:7px 14px;font-size:0.84rem;">${escapeHtml(app.t('joinMatchBtn'))}</button>
              <button id="btn-decline-ready-match" class="secondary-btn" style="padding:7px 12px;font-size:0.84rem;">${escapeHtml(app.t('keepPlayingAiBtn'))}</button>
            </div>
          </div>
        ` : app.inQueueWhileSolo ? `
          <div class="queue-bg-bar">
            <span>🔎 ${escapeHtml(app.t('bgQueueActive', { count: app.lobbyStatus.queueCount || 1 }))}</span>
            <button id="btn-leave-bg-queue" class="pill-btn">${escapeHtml(app.t('leaveQueueBtn'))}</button>
          </div>
        ` : ''}

        ${app.mode === 'multiplayer' && app.roomCode && app.matchType === 'lobby' ? `
          <div class="lobby-match-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="match-badge ${app.matchRanked ? 'ranked' : 'unranked'}">
                ${app.matchRanked ? '🏆 ' + escapeHtml(app.t('rankedMatchBadge')) : '🎮 ' + escapeHtml(app.t('unrankedGuestBadge'))}
              </span>
              <span class="hint-text">${escapeHtml(app.t('roomLabel'))}: <span class="room-code-tag">${app.roomCode}</span></span>
            </div>
            <button id="btn-return-lobby-top" class="pill-btn">${escapeHtml(app.t('returnToLobbyBtn'))}</button>
          </div>
        ` : app.mode === 'multiplayer' && app.roomCode ? `
          <div class="room-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span>${escapeHtml(app.t('roomLabel'))}: <span class="room-code-tag">${app.roomCode}</span></span>
              <span class="match-badge unranked">${escapeHtml(app.t('friendMatchBadge'))}</span>
              ${!app.presence.bJoined ? `<span style="color:#93c5fd;">${escapeHtml(app.t('waitingFriend'))}</span>` : ''}
            </div>
            <button id="btn-copy-link" class="pill-btn">${app.linkCopied ? '✅ ' + escapeHtml(app.t('linkCopied')) : '📋 ' + escapeHtml(app.t('copyLink'))}</button>
          </div>
        ` : ''}

        ${app.mode === 'multiplayer' && app.disconnectGrace && !isGameOver ? `
          <div class="disconnect-grace-bar" id="disconnect-grace-text">
            ⚠️ ${escapeHtml(app.t('disconnectGraceBanner', { side: graceSide, sec: graceSec }))}
          </div>
        ` : ''}

        <div class="player-strip ${oppTurn ? 'active-turn' : ''}">
          <div class="player-identity">
            <span class="color-dot ${oppColor}"></span>
            <span>${escapeHtml(oppName)}</span>
            ${oppMeta && !oppMeta.isGuest && oppMeta.rating ? `<span class="rating-chip">${oppMeta.rating}</span>` : oppMeta?.isGuest ? `<span class="rating-chip">${escapeHtml(app.t('guestBadge'))}</span>` : ''}
            ${(app.mode === 'solo' || isWatch) ? renderMiniLifelines(oppColor) : ''}
            <div class="opp-cards-mini">
              ${s.hands[oppColor].map((c) => `<span class="opp-card-pip" title="${escapeHtml(app.t(`pieces.${c}.name`))}"><img src="${POKEMON_CARD_ART[c]}" alt="" /></span>`).join('')}
            </div>
          </div>
          <span class="turn-badge ${s.status === 'check' && oppTurn ? 'check' : oppTurn ? 'live' : ''}">
            ${s.status === 'check' && oppTurn ? escapeHtml(app.t('checkAlert')) : app.aiPlayerBusy && oppTurn ? escapeHtml(app.t('aiThinking')) : oppTurn ? escapeHtml(isWatch ? app.t('aiBlackLabel') : app.t('oppTurn')) : ''}
          </span>
        </div>

        ${renderContextualBanner()}

        <div class="board-frame">
          <div class="board-wrapper">
            ${renderBoardGrid(flipped)}
            ${renderBoardAnimLayer(flipped)}
            ${renderBoardVfxSvg(flipped)}
            ${renderFloatingDamages(flipped)}
          </div>
        </div>

        <div class="player-strip ${myTurn ? 'active-turn' : ''}">
          <div class="player-identity">
            <span class="color-dot ${app.localColor}"></span>
            <span>${escapeHtml(myName)}</span>
            ${myMeta && !myMeta.isGuest && myMeta.rating ? `<span class="rating-chip">${myMeta.rating}</span>` : app.mode === 'multiplayer' && myMeta?.isGuest ? `<span class="rating-chip">${escapeHtml(app.t('guestBadge'))}</span>` : ''}
            ${isWatch ? renderMiniLifelines(app.localColor) : ''}
            ${isWatch ? `
              <div class="opp-cards-mini">
                ${s.hands[app.localColor].map((c) => `<span class="opp-card-pip" title="${escapeHtml(app.t(`pieces.${c}.name`))}"><img src="${POKEMON_CARD_ART[c]}" alt="" /></span>`).join('')}
              </div>
            ` : ''}
          </div>
          <span class="turn-badge ${s.status === 'check' && myTurn ? 'check' : myTurn ? 'live' : ''}">
            ${s.status === 'check' && myTurn ? escapeHtml(app.t('checkAlert')) : isWatch && app.aiPlayerBusy && myTurn ? escapeHtml(app.t('aiThinking')) : myTurn ? escapeHtml(isWatch ? app.t('aiWhiteLabel') : app.t('yourTurn')) : ''}
          </span>
        </div>

        ${app.penaltyOffer && app.penaltyOffer.from !== app.localColor ? `
          <div class="status-banner ice">
            <span>${escapeHtml(app.t('settleProposed', { side: app.t(app.penaltyOffer.from === 'w' ? 'white' : 'black') }))}</span>
            <div style="display:flex;gap:8px;">
              <button id="btn-accept-penalty" class="primary-btn" style="padding:6px 12px;font-size:0.8rem;">${escapeHtml(app.t('acceptBtn'))}</button>
              <button id="btn-decline-penalty" class="secondary-btn" style="padding:6px 12px;font-size:0.8rem;">${escapeHtml(app.t('declineBtn'))}</button>
            </div>
          </div>
        ` : app.penaltyOffer ? `
          <div class="status-banner">${escapeHtml(app.t('waitingPenaltyResp'))}</div>
        ` : ''}

        ${isGameOver ? renderGameOverCard(canContest) : ''}
      </section>

      <aside class="control-rail">
        ${isWatch ? `
          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">${escapeHtml(app.t('bothLifelinesTitle'))}</h3>
            </div>
            <div class="dual-ai-status">
              <div class="dual-ai-row">
                <span class="dual-ai-label"><span class="color-dot w"></span> ${escapeHtml(app.t('aiWhiteLabel'))}</span>
                ${renderMiniLifelines('w')}
              </div>
              <div class="dual-ai-row">
                <span class="dual-ai-label"><span class="color-dot b"></span> ${escapeHtml(app.t('aiBlackLabel'))}</span>
                ${renderMiniLifelines('b')}
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">${escapeHtml(app.t('bothCardsTitle'))}</h3>
            </div>
            <div class="dual-ai-status">
              <div class="dual-ai-row">
                <span class="dual-ai-label"><span class="color-dot w"></span> ${escapeHtml(app.t('white'))}</span>
                <div class="opp-cards-mini">
                  ${s.hands.w.length === 0 ? `<span style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(app.t('noCardsLeft'))}</span>` : s.hands.w.map((c) => `<span class="opp-card-pip" title="${escapeHtml(app.t(`pieces.${c}.name`))}"><img src="${POKEMON_CARD_ART[c]}" alt="" /></span>`).join('')}
                </div>
              </div>
              <div class="dual-ai-row">
                <span class="dual-ai-label"><span class="color-dot b"></span> ${escapeHtml(app.t('black'))}</span>
                <div class="opp-cards-mini">
                  ${s.hands.b.length === 0 ? `<span style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(app.t('noCardsLeft'))}</span>` : s.hands.b.map((c) => `<span class="opp-card-pip" title="${escapeHtml(app.t(`pieces.${c}.name`))}"><img src="${POKEMON_CARD_ART[c]}" alt="" /></span>`).join('')}
                </div>
              </div>
            </div>
          </div>
        ` : `
          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">${escapeHtml(app.t('lifelinesTitle'))}</h3>
            </div>
            <div class="lifelines-grid">
              ${['callFriend', 'fiftyFifty', 'contest'].map((k) => {
                const spent = s.lifelines[app.localColor][k];
                const pulse = app.mode === 'tutorial' && app.tutorialSpec?.highlightLifeline === k;
                const disabled = spent || (k === 'contest' ? !canContest : !myTurn);
                return `
                  <button class="lifeline-btn ${spent ? 'spent' : ''} ${pulse ? 'highlight-pulse' : ''}" data-lifeline="${k}" ${disabled && !spent ? '' : ''}>
                    ${renderLifelineIcon(k)}
                    <span class="lifeline-label">${escapeHtml(app.t(`lifelines.${k}.short`))}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">${escapeHtml(app.t('cardsTitle'))}</h3>
              ${app.selectedCard ? `<button id="btn-cancel-sel" class="pill-btn" style="padding:3px 8px;font-size:0.72rem;">${escapeHtml(app.t('cancelSelection'))}</button>` : ''}
            </div>
            ${s.hands[app.localColor].length === 0
              ? `<div style="font-size:0.82rem;color:var(--text-muted);">${escapeHtml(app.t('noCardsLeft'))}</div>`
              : `<div class="hand-grid">
                  ${s.hands[app.localColor].map((pt) => {
                    const pulse = app.mode === 'tutorial' && app.tutorialSpec?.highlightCard === pt;
                    return `
                      <div class="poke-card ${app.selectedCard === pt ? 'selected' : ''} ${pulse ? 'highlight-pulse' : ''}" data-card="${pt}">
                        <img src="${POKEMON_CARD_ART[pt]}" alt="${escapeHtml(app.t(`pieces.${pt}.name`))}" />
                        <span class="poke-card-name">${escapeHtml(app.t(`pieces.${pt}.name`))}</span>
                        <button class="poke-card-info-btn" data-info="${pt}" title="Info">?</button>
                      </div>
                    `;
                  }).join('')}
                </div>`
            }
          </div>
        `}

        <div class="panel">
          <div class="legend-strip">
            <span>🟢 ${escapeHtml(app.t('moveToHint'))}</span>
            <span>🔴 ${escapeHtml(app.t('attackHint'))}</span>
            <span>🟫 ${escapeHtml(app.t('mudHint'))}</span>
            <span>🪨 ${escapeHtml(app.t('pushHint'))}</span>
            <span>✨ ${escapeHtml(app.t('aiAdviceHint'))}</span>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">${escapeHtml(app.t('moveLogTitle'))}</h3>
          </div>
          <div class="move-log">
            ${s.history.length === 0
              ? `<span style="color:var(--text-muted);">${escapeHtml(app.t('noMovesYet'))}</span>`
              : s.history.map((h, i) => `<span class="move-chip ${h.turn}">${i + 1}. ${escapeHtml(h.notation)}</span>`).join('')
            }
          </div>
        </div>

        ${showSettlement && !isGameOver ? `
          <button id="btn-settle-penalty" class="primary-btn">🎯 ${escapeHtml(app.t('settlePenaltyBtn'))}</button>
        ` : ''}

        <div class="rail-actions">
          ${app.mode !== 'tutorial' && !isWatch && !isGameOver ? `<button id="btn-resign" class="secondary-btn">🏳 ${escapeHtml(app.t('resignBtn'))}</button>` : ''}
          ${(app.mode === 'solo' || isWatch) ? `<button id="btn-new-game" class="secondary-btn">↻ ${escapeHtml(app.t('newGameBtn'))}</button>` : ''}
          ${app.mode === 'multiplayer' && isGameOver ? `<button id="btn-rematch" class="primary-btn">↻ ${escapeHtml(app.t('rematchBtn'))}</button>` : ''}
        </div>
      </aside>
    </main>
  `;
}

function renderTutorialBanner() {
  const step = app.t('tutorialSteps')[app.tutorialStage] || app.t('tutorialSteps')[0];
  return `
    <div class="tutorial-banner">
      <div class="tutorial-text">
        <h3>${escapeHtml(step.title)}</h3>
        <p>${escapeHtml(step.body)}</p>
      </div>
      <div class="tutorial-btns">
        ${app.tutorialStage + 1 < TUTORIAL_TOTAL_STAGES
          ? `<button id="btn-tut-next" class="primary-btn" style="padding:7px 12px;font-size:0.78rem;">${escapeHtml(app.t('tutorialNext'))}</button>`
          : ''
        }
        <button id="btn-tut-exit" class="secondary-btn" style="padding:7px 10px;font-size:0.78rem;">${escapeHtml(app.t('tutorialSkip'))}</button>
      </div>
    </div>
  `;
}

function renderContextualBanner() {
  if (app.advisorBusy && app.advisorProgress) {
    return `<div class="status-banner">⏳ ${escapeHtml(app.t('callFriendWorking', { depth: app.advisorProgress.depth }))}</div>`;
  }
  if (app.aiSuggestion && app.mode !== 'aivsai') {
    const canApply = app.state.turn === app.localColor && (app.state.status === 'active' || app.state.status === 'check');
    return `
      <div class="status-banner">
        <span>📞 ${escapeHtml(app.t('callFriendResult', { depth: app.aiSuggestion.depth, move: app.aiSuggestion.label }))}</span>
        ${canApply ? `<button id="btn-apply-advice" class="primary-btn" style="padding:6px 12px;font-size:0.78rem;">${escapeHtml(app.t('callFriendApply'))}</button>` : ''}
      </div>
    `;
  }
  if (app.selectedCard) {
    return `
      <div class="status-banner">
        <span>${escapeHtml(app.t('deployPrompt', { name: app.t(`pieces.${app.selectedCard}.name`) }))}</span>
        <button id="btn-cancel-sel-top" class="pill-btn">${escapeHtml(app.t('cancelSelection'))}</button>
      </div>
    `;
  }
  if (app.pushPhase) {
    const tp = app.state.board[app.pushPhase.target.r]?.[app.pushPhase.target.c];
    const tName = tp ? app.t(`pieces.${tp.type}.name`) : '';
    return `
      <div class="status-banner">
        <span>🪨 ${escapeHtml(app.t('pushPrompt', { name: tName }))}</span>
        <button id="btn-cancel-sel-top" class="pill-btn">${escapeHtml(app.t('cancelSelection'))}</button>
      </div>
    `;
  }
  if (app.statusNotice) {
    return `<div class="status-banner ${app.statusNotice.tone || ''}">${escapeHtml(app.statusNotice.text)}</div>`;
  }
  const lastLog = app.state.history[app.state.history.length - 1];
  if (lastLog && (app.mode === 'aivsai' || (app.mode === 'solo' && lastLog.turn !== app.localColor))) {
    return `
      <div class="status-banner last-move-banner">
        <span>🤖 ${escapeHtml(app.t('lastMoveBanner', { side: sideDisplayName(lastLog.turn), move: lastLog.notation }))}</span>
      </div>
    `;
  }
  return '';
}

function renderGameOverCard(canContest) {
  const s = app.state;
  const titleKey =
    s.winReason === 'disconnect' ? 'disconnectWinTitle' :
    s.status === 'checkmate' ? 'checkmateTitle' :
    s.status === 'stalemate' ? 'stalemateTitle' :
    s.status === 'penalty_win' ? 'penaltyWinTitle' : 'resignTitle';
  const resultText =
    s.winner === 'draw' ? app.t('drawText') :
    app.mode === 'aivsai' ? app.t(s.winner === 'w' ? 'aiWhiteWon' : 'aiBlackWon') :
    s.winner === app.localColor ? app.t('youWon') : app.t('youLost');

  const myRatingChange = app.mode === 'multiplayer' && app.matchSummary?.ratingChanges
    ? app.matchSummary.ratingChanges[app.localColor]
    : null;
  const isLobby = app.mode === 'multiplayer' && app.matchType === 'lobby';
  const showGuestPrompt = app.mode !== 'aivsai' && app.mode !== 'tutorial' && !app.authUser;

  return `
    <div class="status-banner ${app.mode === 'aivsai' || s.winner === app.localColor ? '' : 'danger'}" style="flex-direction:column;align-items:flex-start;">
      <div style="font-size:1.05rem;font-weight:800;">${escapeHtml(app.t(titleKey))} — ${escapeHtml(resultText)}</div>
      ${myRatingChange ? `
        <div style="font-size:0.9rem;">
          🏆 <span class="${myRatingChange.delta >= 0 ? 'rating-delta-pos' : 'rating-delta-neg'}">${escapeHtml(app.t('ratingChangeLabel', {
            before: myRatingChange.before,
            after: myRatingChange.after,
            delta: formatDelta(myRatingChange.delta),
          }))}</span>
        </div>
      ` : app.mode === 'multiplayer' && !app.matchRanked ? `
        <div style="font-size:0.82rem;opacity:0.9;">${escapeHtml(app.t('unrankedNoRatingChange'))}</div>
      ` : ''}
      ${showGuestPrompt ? `
        <div style="font-size:0.8rem;display:flex;align-items:center;gap:8px;flex-wrap:wrap;opacity:0.95;">
          <span>${escapeHtml(app.t('postGameGuestPrompt'))}</span>
          <button id="btn-postgame-signin" class="google-btn" style="padding:4px 10px;font-size:0.74rem;">
            ${GOOGLE_ICON_SVG}
            <span>${escapeHtml(app.t('signInGoogle'))}</span>
          </button>
        </div>
      ` : ''}
      ${canContest ? `
        <div style="font-size:0.84rem;">${escapeHtml(app.t('contestCheckmateHint'))}</div>
        <button id="btn-contest-mate" class="primary-btn">🔨 ${escapeHtml(app.t('lifelines.contest.name'))}</button>
      ` : ''}
      ${s.status === 'stalemate' && app.mode !== 'aivsai' ? `
        <button id="btn-settle-penalty" class="primary-btn">🎯 ${escapeHtml(app.t('settlePenaltyBtn'))}</button>
      ` : ''}
      ${isLobby ? `
        <div class="post-game-actions">
          <button id="btn-post-find-new" class="primary-btn">⚔️ ${escapeHtml(app.t('findNewMatchBtn'))}</button>
          <button id="btn-post-rematch" class="secondary-btn">↻ ${escapeHtml(app.t('rematchBtn'))}</button>
          <button id="btn-post-return-lobby" class="secondary-btn">🌐 ${escapeHtml(app.t('returnToLobbyBtn'))}</button>
        </div>
      ` : ''}
    </div>
  `;
}

function renderBoardGrid(flipped) {
  const board = app.state.board;
  const mud = computeMudGrid(board);
  const last = app.state.lastMove;
  const hidden = app.moveAnim?.hiddenSquares;
  const rows = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const cols = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const moveSet = new Map();
  const chainWarnSet = new Set();
  if (app.pushPhase) {
    for (const m of app.pushPhase.destMoves) {
      moveSet.set(`${m.to.r},${m.to.c}`, 'push_dest');
    }
  } else if (app.selectedCard) {
    for (const m of app.legalMovesForSelection) {
      moveSet.set(`${m.to.r},${m.to.c}`, 'deploy');
    }
  } else {
    for (const m of app.legalMovesForSelection) {
      if (m.kind === 'graveler_push') {
        moveSet.set(`${m.target.r},${m.target.c}`, 'push_target');
      } else if (m.kind === 'pikachu_attack') {
        moveSet.set(`${m.target.r},${m.target.c}`, 'electric');
        const chain = getPikachuAffectedSquares(board, m.target.r, m.target.c);
        for (const sq of chain) {
          if (!sq.direct) chainWarnSet.add(`${sq.r},${sq.c}`);
        }
      } else if (m.kind === 'charmander_attack') {
        moveSet.set(`${m.target.r},${m.target.c}`, 'fire');
      } else if (m.kind === 'capture' || m.kind === 'en_passant') {
        moveSet.set(`${m.to.r},${m.to.c}`, 'capture');
      } else if (m.to) {
        moveSet.set(`${m.to.r},${m.to.c}`, 'move');
      }
    }
  }

  let html = '<div class="board-grid" role="grid">';
  for (let ri = 0; ri < 8; ri++) {
    for (let ci = 0; ci < 8; ci++) {
      const r = rows[ri];
      const c = cols[ci];
      const isLight = (r + c) % 2 === 0;
      const piece = board[r][c];
      const isSel = app.selectedSquare && app.selectedSquare.r === r && app.selectedSquare.c === c;
      const isLastFrom = last && last.from && last.from.r === r && last.from.c === c;
      const isLastTo = last && ((last.to && last.to.r === r && last.to.c === c) || (last.target && last.target.r === r && last.target.c === c));
      const isMuddy = mud[r][c];
      const isFrozen = piece && piece.frozenTurns > 0;
      const isAnimHidden = Boolean(hidden && hidden.has(`${r},${c}`));
      const marker = moveSet.get(`${r},${c}`);
      const isChainWarn = chainWarnSet.has(`${r},${c}`) && marker !== 'electric';
      const tutPulse = app.mode === 'tutorial' && app.tutorialSpec?.highlightSquares?.some((s) => s.r === r && s.c === c);

      html += `
        <div class="sq ${isLight ? 'light' : 'dark'} ${isSel ? 'selected' : ''} ${isLastFrom ? 'last-move last-move-from' : ''} ${isLastTo ? 'last-move last-move-to' : ''} ${isMuddy ? 'muddy' : ''} ${isFrozen ? 'frozen-cell' : ''}" data-r="${r}" data-c="${c}" role="gridcell">
          ${ci === 0 ? `<span class="sq-coord-rank">${8 - r}</span>` : ''}
          ${ri === 7 ? `<span class="sq-coord-file">${'abcdefgh'[c]}</span>` : ''}
          ${isMuddy ? '<span class="mud-badge" title="Mud">💧</span>' : ''}
          ${piece ? `
            <div class="piece-wrap ${isFrozen ? 'frozen' : ''} ${isAnimHidden ? 'anim-hidden' : ''}" title="${escapeHtml(app.t(`pieces.${piece.type}.name`))} — ${piece.hp}/${piece.maxHp} HP${isMuddy ? ' · ' + app.t('muddyBadge') : ''}${isFrozen ? ' · ' + app.t('frozenBadge') : ''}">
              ${renderPieceSvg(piece.type, piece.color)}
              ${renderHpBar(piece.hp, piece.maxHp)}
            </div>
          ` : ''}
          ${marker === 'move' ? '<span class="sq-move-dot"></span>' : ''}
          ${marker === 'deploy' ? '<span class="sq-deploy-glow"></span>' : ''}
          ${marker === 'capture' ? '<span class="sq-attack-ring"></span>' : ''}
          ${marker === 'electric' ? '<span class="sq-attack-ring electric"></span>' : ''}
          ${isChainWarn ? '<span class="sq-chain-warn"></span>' : ''}
          ${marker === 'fire' ? '<span class="sq-attack-ring fire"></span>' : ''}
          ${marker === 'push_target' || marker === 'push_dest' ? '<span class="sq-push-ring"></span>' : ''}
          ${tutPulse ? '<span class="sq-tutorial-pulse"></span>' : ''}
        </div>
      `;
    }
  }
  html += '</div>';
  return html;
}

function renderBoardAnimLayer(flipped) {
  const anim = app.moveAnim;
  if (!anim) return '';
  const elapsed = Math.max(0, Math.round(performance.now() - anim.startTime));
  if (elapsed >= anim.duration) return '';

  const toGrid = (pos) => ({
    row: flipped ? 7 - pos.r : pos.r,
    col: flipped ? 7 - pos.c : pos.c,
  });

  let html = '';

  for (const v of anim.fadingVictims) {
    const g = toGrid(v.at);
    html += `
      <div class="anim-piece-cell anim-victim" style="left:${g.col * 12.5}%;top:${g.row * 12.5}%;--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
        <div class="piece-wrap">
          ${renderPieceSvg(v.piece.type, v.piece.color)}
        </div>
      </div>
    `;
  }

  for (const mv of anim.movers) {
    const toG = toGrid(mv.to);
    if (mv.isDeploy) {
      const dropY = flipped
        ? (mv.to.r === 0 ? 90 : -90)
        : (mv.to.r === 7 ? 90 : -90);
      html += `
        <div class="anim-piece-cell" style="left:${toG.col * 12.5}%;top:${toG.row * 12.5}%;">
          <span class="deploy-halo" style="--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;"></span>
          <div class="piece-wrap anim-deploy-drop" style="--drop-y:${dropY}%;--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
            ${renderPieceSvg(mv.piece.type, mv.piece.color)}
            ${renderHpBar(mv.piece.hp, mv.piece.maxHp)}
          </div>
        </div>
      `;
    } else {
      const fromG = toGrid(mv.from);
      const fx = (fromG.col - toG.col) * 100;
      const fy = (fromG.row - toG.row) * 100;
      html += `
        <div class="anim-piece-cell anim-glide" style="left:${toG.col * 12.5}%;top:${toG.row * 12.5}%;--from-x:${fx}%;--from-y:${fy}%;--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
          <div class="piece-wrap ${mv.isJump ? 'anim-jump-arc' : 'anim-lift'}" style="--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
            ${renderPieceSvg(mv.piece.type, mv.piece.color)}
            ${renderHpBar(mv.piece.hp, mv.piece.maxHp)}
          </div>
        </div>
      `;
    }
  }

  for (const bp of anim.bumpers) {
    const fromG = toGrid(bp.from);
    const tG = toGrid(bp.toward);
    const bx = (tG.col - fromG.col) * bp.ratio * 100;
    const by = (tG.row - fromG.row) * bp.ratio * 100;
    html += `
      <div class="anim-piece-cell anim-bump" style="left:${fromG.col * 12.5}%;top:${fromG.row * 12.5}%;--bump-x:${bx}%;--bump-y:${by}%;--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
        <div class="piece-wrap">
          ${renderPieceSvg(bp.piece.type, bp.piece.color)}
          ${renderHpBar(bp.piece.hp, bp.piece.maxHp)}
        </div>
      </div>
    `;
  }

  if (anim.projectile && anim.projectile.type === 'fire') {
    const fromG = toGrid(anim.projectile.from);
    const toG = toGrid(anim.projectile.to);
    const fx = (fromG.col - toG.col) * 100;
    const fy = (fromG.row - toG.row) * 100;
    html += `
      <div class="anim-piece-cell anim-glide" style="left:${toG.col * 12.5}%;top:${toG.row * 12.5}%;--from-x:${fx}%;--from-y:${fy}%;--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;">
        <div class="fireball-orb" style="--anim-dur:${anim.duration}ms;animation-delay:-${elapsed}ms;"></div>
      </div>
    `;
  }

  return `<div class="board-anim-layer" aria-hidden="true">${html}</div>`;
}

function renderHpBar(hp, maxHp) {
  let pips = '';
  const ratio = hp / Math.max(1, maxHp);
  const cls = ratio > 0.6 ? 'full' : ratio > 0.35 ? 'mid' : 'low';
  for (let i = 0; i < maxHp; i++) {
    pips += `<span class="hp-pip ${i < hp ? cls : ''}"></span>`;
  }
  return `<div class="hp-bar">${pips}</div>`;
}

function renderBoardVfxSvg(flipped) {
  const toXY = (pos) => {
    const x = ((flipped ? 7 - pos.c : pos.c) + 0.5) * 12.5;
    const y = ((flipped ? 7 - pos.r : pos.r) + 0.5) * 12.5;
    return { x, y };
  };

  const jaggedBolt = (p1, p2, stroke, width, jitter = 3.2) => {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const m1 = { x: p1.x + dx * 0.33 + nx * jitter * 0.7, y: p1.y + dy * 0.33 + ny * jitter * 0.7 };
    const m2 = { x: p1.x + dx * 0.67 - nx * jitter * 0.7, y: p1.y + dy * 0.67 - ny * jitter * 0.7 };
    return `<polyline points="${p1.x},${p1.y} ${m1.x},${m1.y} ${m2.x},${m2.y} ${p2.x},${p2.y}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  };

  let inner = '';

  // Subtle last-move trajectory indicator when no AI suggestion arrow or VFX beam is showing
  const last = app.state.lastMove;
  if (last && !app.aiSuggestion?.move && !app.vfxBeam) {
    if (last.kind === 'graveler_push' && last.target && last.to) {
      const a = toXY(last.target);
      const b = toXY(last.to);
      inner += `
        <defs>
          <marker id="lastMoveArrow" markerWidth="4.5" markerHeight="4.5" refX="3.2" refY="2.25" orient="auto">
            <polygon points="0,0 4.5,2.25 0,4.5" fill="rgba(250,204,21,0.72)"/>
          </marker>
        </defs>
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="rgba(245,158,11,0.62)" stroke-width="1.25" stroke-dasharray="2.2 1.4" marker-end="url(#lastMoveArrow)"/>
      `;
    } else if (last.from && (last.to || last.target)) {
      const a = toXY(last.from);
      const b = toXY(last.to || last.target);
      inner += `
        <defs>
          <marker id="lastMoveArrow" markerWidth="4.5" markerHeight="4.5" refX="3.2" refY="2.25" orient="auto">
            <polygon points="0,0 4.5,2.25 0,4.5" fill="rgba(250,204,21,0.65)"/>
          </marker>
        </defs>
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="rgba(250,204,21,0.52)" stroke-width="1.15" stroke-linecap="round" marker-end="url(#lastMoveArrow)"/>
      `;
    }
  }

  // AI suggestion gold arrow
  if (app.aiSuggestion?.move) {
    const m = app.aiSuggestion.move;
    if (m.kind === 'deploy' && m.to) {
      const p = toXY(m.to);
      inner += `<circle cx="${p.x}" cy="${p.y}" r="5.5" fill="none" stroke="#facc15" stroke-width="1.2" stroke-dasharray="2 1.2"/>`;
    } else if (m.from && (m.target || m.to)) {
      const a = toXY(m.from);
      const b = toXY(m.target || m.to);
      inner += `
        <defs>
          <marker id="aiArrow" markerWidth="5" markerHeight="5" refX="3.5" refY="2.5" orient="auto">
            <polygon points="0,0 5,2.5 0,5" fill="#facc15"/>
          </marker>
        </defs>
        <line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#facc15" stroke-width="1.6" stroke-linecap="round" marker-end="url(#aiArrow)" opacity="0.92"/>
      `;
    }
  }

  // Active lightning / fire / push VFX beam
  if (app.vfxBeam) {
    const a = toXY(app.vfxBeam.from);
    const b = toXY(app.vfxBeam.target);
    if (app.vfxBeam.type === 'electric') {
      // Primary bolt from Pikachu to direct target
      inner += jaggedBolt(a, b, '#ffffff', 2.4, 2.8);
      inner += jaggedBolt(a, b, '#fde047', 1.5, 2.8);
      inner += `<circle cx="${b.x}" cy="${b.y}" r="4.6" fill="rgba(253,224,71,0.35)" stroke="#fde047" stroke-width="1.1"/>`;
      // Recursive chain bolts along exact BFS parent edges
      for (const sp of app.vfxBeam.splash || []) {
        const spXY = toXY(sp);
        if (sp.parent) {
          const parXY = toXY(sp.parent);
          inner += jaggedBolt(parXY, spXY, '#38bdf8', 2.0, 2.4);
          inner += jaggedBolt(parXY, spXY, '#fde047', 1.0, 2.4);
        }
        inner += `<circle cx="${spXY.x}" cy="${spXY.y}" r="4.2" fill="rgba(56,189,248,0.28)" stroke="#fde047" stroke-width="0.95"/>`;
      }
    } else if (app.vfxBeam.type === 'fire') {
      const cx = (a.x + b.x) / 2;
      const cy = Math.min(a.y, b.y) - 10;
      inner += `<path d="M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}" fill="none" stroke="#f97316" stroke-width="2.1" stroke-linecap="round"/>`;
      inner += `<circle cx="${b.x}" cy="${b.y}" r="5.5" fill="rgba(249,115,22,0.45)" stroke="#fde047" stroke-width="1.1"/>`;
    } else if (app.vfxBeam.type === 'push' && app.vfxBeam.to) {
      const c = toXY(app.vfxBeam.to);
      inner += `
        <defs>
          <marker id="pushArrow" markerWidth="5" markerHeight="5" refX="3.5" refY="2.5" orient="auto">
            <polygon points="0,0 5,2.5 0,5" fill="#f59e0b"/>
          </marker>
        </defs>
        <circle cx="${b.x}" cy="${b.y}" r="4.2" fill="rgba(245,158,11,0.24)" stroke="#f59e0b" stroke-width="1.0"/>
        <line x1="${b.x}" y1="${b.y}" x2="${c.x}" y2="${c.y}" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round" marker-end="url(#pushArrow)"/>
      `;
    }
  }

  return `<svg class="board-vfx-layer" viewBox="0 0 100 100" preserveAspectRatio="none">${inner}</svg>`;
}

function renderFloatingDamages(flipped) {
  return app.floatingDamages.map((f) => {
    const left = ((flipped ? 7 - f.c : f.c) + 0.5) * 12.5;
    const top = ((flipped ? 7 - f.r : f.r) + 0.5) * 12.5;
    return `<div class="floating-dmg" style="left:${left}%;top:${top}%;">${escapeHtml(f.text)}</div>`;
  }).join('');
}

function renderLifelineModal() {
  const k = app.lifelineModal;
  const spent = app.state.lifelines[app.localColor][k];
  const myTurn = app.state.turn === app.localColor;
  const canUse = !spent && (
    k === 'contest'
      ? canContestLastMove(app.state, app.localColor)
      : myTurn && (app.state.status === 'active' || app.state.status === 'check')
  );

  return `
    <div class="modal-backdrop" data-close-modal="lifeline">
      <div class="modal-card compact">
        <div class="modal-header">
          <h2>${escapeHtml(app.t(`lifelines.${k}.name`))}</h2>
          <button class="close-icon-btn" data-close-modal="lifeline">✕</button>
        </div>
        <div style="text-align:center;margin:10px 0 14px;">
          ${renderLifelineIcon(k)}
        </div>
        <p style="font-size:0.93rem;color:var(--text-secondary);line-height:1.5;margin:0 0 18px;">
          ${escapeHtml(app.t(`lifelines.${k}.desc`))}
        </p>
        ${!spent && !canUse ? `
          <p style="font-size:0.82rem;color:var(--gold-soft);margin:-8px 0 14px;">
            ${escapeHtml(app.t(k === 'contest' ? 'lifelineNeedContest' : 'lifelineNeedTurn'))}
          </p>
        ` : ''}
        <div style="display:flex;gap:10px;justify-content:flex-end;">
          <button class="secondary-btn" data-close-modal="lifeline">${escapeHtml(app.t('closeBtn'))}</button>
          <button id="btn-confirm-lifeline" class="primary-btn" ${canUse ? '' : 'disabled'}>
            ${spent ? escapeHtml(app.t('lifelineUsed')) : escapeHtml(app.t('activateBtn'))}
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderHelpModal() {
  const tabs = ['overview', 'pokemon', 'chess', 'lifelines'];
  let body = '';

  if (app.helpTab === 'overview') {
    body = `
      <div class="codex-list">
        ${app.t('helpOverview').map((line) => `
          <div class="codex-item" style="grid-template-columns:1fr;">
            <p style="font-size:0.9rem;color:var(--text-primary);">${escapeHtml(line)}</p>
          </div>
        `).join('')}
      </div>
    `;
  } else if (app.helpTab === 'pokemon') {
    body = `<div class="codex-list">${POKEMON_TYPES.map((pt) => renderCodexItem(pt, true)).join('')}</div>`;
  } else if (app.helpTab === 'chess') {
    body = `<div class="codex-list">${['k', 'q', 'r', 'b', 'n', 'p'].map((ct) => renderCodexItem(ct, false)).join('')}</div>`;
  } else {
    body = `
      <div class="codex-list">
        ${['callFriend', 'fiftyFifty', 'contest'].map((k) => `
          <div class="codex-item" style="grid-template-columns:84px 1fr;">
            <div>${renderLifelineIcon(k)}</div>
            <div class="codex-info">
              <h3>${escapeHtml(app.t(`lifelines.${k}.name`))}</h3>
              <p>${escapeHtml(app.t(`lifelines.${k}.desc`))}</p>
            </div>
          </div>
        `).join('')}
        <div class="codex-item" style="grid-template-columns:1fr;">
          <div class="codex-info">
            <h3>🎯 ${escapeHtml(app.t('penalty.title'))}</h3>
            <p>${escapeHtml(app.t('penalty.dragHint'))}</p>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="modal-backdrop" data-close-modal="help">
      <div class="modal-card">
        <div class="modal-header">
          <h2>${escapeHtml(app.t('helpBtn'))}</h2>
          <button class="close-icon-btn" data-close-modal="help">✕</button>
        </div>
        <div class="tabs-row">
          ${tabs.map((tab) => `
            <button class="tab-btn ${app.helpTab === tab ? 'active' : ''}" data-help-tab="${tab}">
              ${escapeHtml(app.t(`helpTabs.${tab}`))}
            </button>
          `).join('')}
        </div>
        ${body}
      </div>
    </div>
  `;
}

function renderCodexItem(type, isPoke) {
  const info = app.t(`pieces.${type}`);
  const grid = DIAGRAMS[type];
  return `
    <div class="codex-item">
      <div class="codex-thumb">
        ${isPoke ? `<img src="${POKEMON_CARD_ART[type]}" alt="${escapeHtml(info.name)}" />` : renderPieceSvg(type, 'w')}
      </div>
      <div class="codex-info">
        <h3>
          ${escapeHtml(info.name)}
          <span class="hp-chip">${info.hp} ${escapeHtml(app.t('hpLabel'))}</span>
          <span style="font-size:0.72rem;color:var(--gold-soft);">${escapeHtml(info.role)}</span>
        </h3>
        <p>${escapeHtml(info.desc)}</p>
      </div>
      ${grid ? `
        <div class="diagram-5x5" aria-label="${escapeHtml(info.name)} diagram">
          ${grid.flat().map((cell) => {
            const cls = cell ? cell.toLowerCase() : '';
            return `<div class="dg-cell ${cls}">${cell}</div>`;
          }).join('')}
        </div>
      ` : '<div></div>'}
    </div>
  `;
}

function renderPenaltyModal() {
  return `
    <div class="modal-backdrop">
      <div class="modal-card penalty-modal">
        <div class="modal-header">
          <h2>🎯 ${escapeHtml(app.t('penalty.title'))}</h2>
          ${app.penaltySession?.mode === 'practice' ? `<button class="close-icon-btn" id="btn-close-practice">✕</button>` : ''}
        </div>
        <div id="penalty-hud-slot"></div>
        <div id="penalty-viewport" class="penalty-viewport"></div>
        <div id="penalty-footer-slot"></div>
      </div>
    </div>
  `;
}

function renderPenaltyHud() {
  const hud = document.getElementById('penalty-hud-slot');
  const foot = document.getElementById('penalty-footer-slot');
  const s = app.penaltySession;
  if (!hud || !foot || !s) return;

  const reasonKey = s.reason === 'contest' ? 'penalty.reasonContest' : s.reason === 'settlement' ? 'penalty.reasonSettlement' : 'penalty.reasonPractice';
  hud.innerHTML = `
    <div class="penalty-hud">
      <div>
        <strong style="color:var(--gold-soft);">${escapeHtml(app.t(reasonKey))}</strong>
        ${s.overtime ? `<span class="hp-chip" style="margin-left:8px;border-color:#ef4444;color:#fca5a5;">${escapeHtml(app.t('penalty.overtimeLabel'))}</span>` : ''}
      </div>
      <div class="penalty-score-box">
        <span class="score-pill ${s.currentShooter === 'w' ? 'active' : ''}">♔ ${escapeHtml(app.t('white'))}: ${s.scores.w}</span>
        ${s.mode !== 'practice' ? `<span class="score-pill ${s.currentShooter === 'b' ? 'active' : ''}">♚ ${escapeHtml(app.t('black'))}: ${s.scores.b}</span>` : ''}
      </div>
      <div style="font-size:0.84rem;">
        ${escapeHtml(app.t('penalty.shotsLeft'))}: <strong>${s.shotsRemaining[s.currentShooter]}</strong>
      </div>
    </div>
  `;

  if (s.winner) {
    const winLabel = s.mode === 'practice'
      ? `${s.scores.w}/5`
      : app.t('penalty.winBanner', { winner: app.t(s.winner === 'w' ? 'white' : 'black') });
    foot.innerHTML = `
      <div class="penalty-footer">
        <strong style="font-size:1rem;">🏆 ${escapeHtml(winLabel)}</strong>
        <div style="display:flex;gap:8px;">
          ${s.mode === 'practice'
            ? `<button id="btn-practice-again" class="primary-btn">${escapeHtml(app.t('penalty.practiceResetBtn'))}</button>
               <button id="btn-practice-close" class="secondary-btn">${escapeHtml(app.t('penalty.closePracticeBtn'))}</button>`
            : (s.mode === 'solo' || s.mode === 'aivsai')
              ? `<button id="btn-penalty-continue" class="primary-btn">${escapeHtml(app.t('penalty.continueBtn'))}</button>`
              : ''
          }
        </div>
      </div>
    `;
    document.getElementById('btn-penalty-continue')?.addEventListener('click', finishLocalPenalty);
    document.getElementById('btn-practice-again')?.addEventListener('click', () => openLocalPenalty('practice', 'w', true));
    document.getElementById('btn-practice-close')?.addEventListener('click', () => {
      closePenaltyModal();
      if (app.mode === 'tutorial') advanceTutorial();
    });
  } else {
    const shooterIsAI = s.mode !== 'practice' && s.mode !== 'multiplayer' && isColorControlledByAI(s.currentShooter);
    const isMy = s.mode === 'practice' || (!shooterIsAI && s.currentShooter === app.localColor);
    foot.innerHTML = `
      <div class="penalty-footer">
        <span>${escapeHtml(app.penaltyMessage || (isMy ? app.t('penalty.dragHint') : shooterIsAI ? app.t('penalty.aiAiming') : app.t('penalty.waitingShooter')))}</span>
      </div>
    `;
  }
}

function clearRoomUrlParam() {
  try {
    const url = new URL(location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      history.replaceState({}, '', url);
    }
  } catch {}
}

function detachCurrentRoomKeepWs() {
  if (app.ws && app.ws.readyState === WebSocket.OPEN && app.roomCode) {
    app.ws.send(JSON.stringify({ type: 'leave_room' }));
  }
  if (app.disconnectTickTimer) {
    clearInterval(app.disconnectTickTimer);
    app.disconnectTickTimer = null;
  }
  app.disconnectGrace = null;
  app.roomCode = null;
  app.playerToken = null;
  app.signedSnapshot = null;
  app.penaltyOffer = null;
  app.matchSummary = null;
  app.mode = null;
  clearRoomUrlParam();
}

function goToMainMenu() {
  if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
  if (app.ws && app.ws.readyState === WebSocket.OPEN && app.roomCode) {
    app.ws.send(JSON.stringify({ type: 'leave_room' }));
  }
  disconnectWs();
  clearRoomUrlParam();
  cancelPendingAI();
  clearMoveAnimation();
  closePenaltyModal();
  app.screen = 'menu';
  app.mode = null;
  render();
}

/* ---------- Event Binding ---------- */
function bindDomEvents() {
  document.querySelectorAll('[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.lang = saveLanguage(btn.dataset.lang);
      app.t = makeTranslator(app.lang);
      render();
    });
  });

  document.getElementById('btn-mute')?.addEventListener('click', () => {
    app.muted = !app.muted;
    setMuted(app.muted);
    render();
  });

  document.getElementById('btn-help')?.addEventListener('click', () => {
    app.helpModalOpen = true;
    render();
  });

  document.getElementById('brand-home')?.addEventListener('click', goToMainMenu);
  document.getElementById('btn-menu')?.addEventListener('click', goToMainMenu);

  const openLobbyFromUi = () => {
    if (app.mode === 'multiplayer' && app.roomCode) {
      detachCurrentRoomKeepWs();
    } else if (app.inQueueWhileSolo) {
      cancelPendingAI();
      clearMoveAnimation();
      closePenaltyModal();
      app.inQueueWhileSolo = false;
      app.mode = null;
      app.queueState = 'searching';
      if (app.ws?.readyState === WebSocket.OPEN) {
        app.ws.send(JSON.stringify({ type: 'queue_set_mode', mode: 'waiting' }));
      }
    } else {
      cancelPendingAI();
      clearMoveAnimation();
      closePenaltyModal();
      app.mode = null;
    }
    clearRoomUrlParam();
    void openLobbyScreen();
  };
  document.getElementById('btn-nav-lobby')?.addEventListener('click', openLobbyFromUi);
  document.getElementById('btn-enter-lobby')?.addEventListener('click', openLobbyFromUi);

  const openLeaderboardFromUi = () => {
    app.profileModalOpen = false;
    if (app.roomCode) detachCurrentRoomKeepWs();
    if (app.inQueueWhileSolo || app.queueState !== 'idle') leaveLobbyQueue();
    cancelPendingAI();
    clearMoveAnimation();
    closePenaltyModal();
    app.mode = null;
    clearRoomUrlParam();
    void openLeaderboardScreen();
  };
  document.getElementById('btn-nav-leaderboard')?.addEventListener('click', openLeaderboardFromUi);
  document.getElementById('btn-landing-leaderboard')?.addEventListener('click', openLeaderboardFromUi);
  document.getElementById('btn-lobby-to-leaderboard')?.addEventListener('click', openLeaderboardFromUi);
  document.getElementById('btn-profile-leaderboard')?.addEventListener('click', openLeaderboardFromUi);

  // Google Sign-In buttons
  ['btn-topbar-signin', 'btn-lobby-signin', 'btn-profile-signin', 'btn-lb-signin', 'btn-postgame-signin'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => {
      void handleGoogleSignIn();
    });
  });

  // Profile modal open buttons
  const openProfile = () => {
    app.profileModalOpen = true;
    app.nicknameDraft = app.accountProfile?.nickname || '';
    app.nicknameError = null;
    app.authError = null;
    render();
    if (app.authUser) void syncAccountSession();
  };
  document.getElementById('btn-open-profile')?.addEventListener('click', openProfile);
  document.getElementById('btn-lobby-open-profile')?.addEventListener('click', openProfile);

  // Guest name editing in lobby
  const saveGuestFromInput = () => {
    const val = document.getElementById('input-guest-name')?.value ?? '';
    const valid = validateGuestName(val);
    if (!valid.ok) {
      app.guestNameError = 'guestNameInvalid';
      render();
      return;
    }
    app.guestNameError = null;
    saveGuestName(valid.name);
    showToast(app.t('guestNameSaved'), 2200);
    void sendIdentifyOverWs();
    render();
  };
  document.getElementById('btn-save-guest-name')?.addEventListener('click', saveGuestFromInput);
  document.getElementById('input-guest-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveGuestFromInput();
  });

  // Lobby queue controls
  document.getElementById('btn-find-match')?.addEventListener('click', () => {
    void joinLobbyQueue();
  });
  document.getElementById('btn-cancel-queue')?.addEventListener('click', () => {
    leaveLobbyQueue();
    render();
  });
  document.getElementById('btn-play-ai-queued')?.addEventListener('click', () => {
    startSoloWhileQueued();
  });
  document.getElementById('btn-leave-bg-queue')?.addEventListener('click', () => {
    leaveLobbyQueue();
    render();
  });

  // Background queue match-ready prompt actions
  document.getElementById('btn-accept-ready-match')?.addEventListener('click', () => {
    const resId = app.pendingMatchReady?.reservationId;
    if (!resId || !app.ws || app.ws.readyState !== WebSocket.OPEN) return;
    app.ws.send(JSON.stringify({
      type: 'lobby_match_respond',
      reservationId: resId,
      accept: true,
    }));
  });
  document.getElementById('btn-decline-ready-match')?.addEventListener('click', () => {
    const resId = app.pendingMatchReady?.reservationId;
    if (resId && app.ws && app.ws.readyState === WebSocket.OPEN) {
      app.ws.send(JSON.stringify({
        type: 'lobby_match_respond',
        reservationId: resId,
        accept: false,
      }));
    }
    app.pendingMatchReady = null;
    app.inQueueWhileSolo = false;
    app.queueState = 'idle';
    render();
  });

  // In-match / post-game lobby actions
  const returnToLobbyFromMatch = () => {
    cancelPendingAI();
    clearMoveAnimation();
    closePenaltyModal();
    detachCurrentRoomKeepWs();
    void openLobbyScreen();
  };
  document.getElementById('btn-return-lobby-top')?.addEventListener('click', returnToLobbyFromMatch);
  document.getElementById('btn-post-return-lobby')?.addEventListener('click', returnToLobbyFromMatch);
  document.getElementById('btn-post-find-new')?.addEventListener('click', () => {
    cancelPendingAI();
    clearMoveAnimation();
    closePenaltyModal();
    detachCurrentRoomKeepWs();
    void openLobbyScreen().then(() => joinLobbyQueue());
  });
  document.getElementById('btn-post-rematch')?.addEventListener('click', () => {
    sendWs({ type: 'rematch' });
  });

  // Profile modal controls
  const submitNickname = async () => {
    const inputEl = document.getElementById('input-nickname');
    const nickname = inputEl ? inputEl.value : app.nicknameDraft;
    app.nicknameDraft = nickname;
    app.nicknameSaving = true;
    app.nicknameError = null;
    render();
    const res = await apiFetch('/api/profile/nickname', {
      method: 'POST',
      authRequired: true,
      body: { nickname },
    });
    app.nicknameSaving = false;
    if (res.ok && res.user) {
      app.accountProfile = res.user;
      app.accountRank = res.rank ?? app.accountRank;
      app.nicknameDraft = res.user.nickname;
      app.nicknameError = null;
      showToast(app.t('nicknameSavedToast'), 2400);
      void sendIdentifyOverWs();
      if (app.screen === 'leaderboard') void refreshLeaderboard();
      render();
      return;
    }
    const errMap = {
      NICKNAME_LENGTH: 'nicknameErrorLength',
      NICKNAME_CHARS: 'nicknameErrorChars',
      NICKNAME_RESERVED: 'nicknameErrorReserved',
      NICKNAME_TAKEN: 'nicknameErrorTaken',
    };
    app.nicknameError = errMap[res.code] || 'nicknameErrorChars';
    render();
  };
  document.getElementById('input-nickname')?.addEventListener('input', (e) => {
    app.nicknameDraft = e.target.value;
  });
  document.getElementById('input-nickname')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void submitNickname();
  });
  document.getElementById('btn-save-nickname')?.addEventListener('click', () => {
    void submitNickname();
  });
  document.getElementById('btn-sign-out')?.addEventListener('click', async () => {
    await signOutGoogle();
    app.authUser = null;
    app.accountProfile = null;
    app.accountRank = null;
    app.profileModalOpen = false;
    app.nicknameError = null;
    void sendIdentifyOverWs();
    if (app.screen === 'leaderboard') void refreshLeaderboard();
    render();
  });

  // Leaderboard buttons
  document.getElementById('btn-lb-refresh')?.addEventListener('click', () => {
    void refreshLeaderboard();
  });
  document.getElementById('btn-lb-to-lobby')?.addEventListener('click', () => {
    void openLobbyScreen();
  });

  // Landing actions
  document.querySelectorAll('[data-diff]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.difficulty = btn.dataset.diff;
      render();
    });
  });

  document.getElementById('btn-start-solo')?.addEventListener('click', () => startSoloGame());
  document.getElementById('btn-start-aivsai')?.addEventListener('click', startAiVsAiGame);
  document.getElementById('btn-start-tutorial')?.addEventListener('click', () => startTutorial(0));
  document.getElementById('btn-create-room')?.addEventListener('click', createOnlineRoom);
  document.getElementById('btn-join-room')?.addEventListener('click', () => {
    const val = document.getElementById('input-room-code')?.value;
    joinOnlineRoom(val);
  });
  document.getElementById('btn-practice-penalty')?.addEventListener('click', () => {
    openLocalPenalty('practice', 'w', true);
  });

  // Watch AI vs AI spectator controls
  document.getElementById('btn-aivsai-toggle')?.addEventListener('click', () => {
    app.aivsaiPaused = !app.aivsaiPaused;
    if (app.aivsaiPaused) {
      cancelPendingAI();
      render();
    } else {
      render();
      maybeScheduleNextAI(350);
    }
  });
  document.getElementById('btn-aivsai-step')?.addEventListener('click', () => {
    if (!app.aivsaiPaused || app.aiPlayerBusy) return;
    app.aivsaiStepOnce = true;
    maybeScheduleNextAI(60);
  });
  document.querySelectorAll('[data-aivsai-delay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.aivsaiDelayMs = Number(btn.dataset.aivsaiDelay) || 2500;
      render();
    });
  });

  document.querySelectorAll('[data-open-help-pokemon]').forEach((el) => {
    el.addEventListener('click', () => {
      app.helpTab = 'pokemon';
      app.helpModalOpen = true;
      render();
    });
  });

  // Board squares
  document.querySelectorAll('.sq').forEach((sq) => {
    sq.addEventListener('click', () => {
      handleSquareClick(Number(sq.dataset.r), Number(sq.dataset.c));
    });
  });

  // Cards
  document.querySelectorAll('.poke-card').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.poke-card-info-btn')) return;
      handleCardClick(el.dataset.card);
    });
  });

  document.querySelectorAll('.poke-card-info-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      app.helpTab = 'pokemon';
      app.helpModalOpen = true;
      render();
    });
  });

  document.getElementById('btn-cancel-sel')?.addEventListener('click', () => {
    app.selectedCard = null;
    app.selectedSquare = null;
    app.pushPhase = null;
    app.legalMovesForSelection = [];
    render();
  });
  document.querySelectorAll('#btn-cancel-sel-top').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.selectedCard = null;
      app.selectedSquare = null;
      app.pushPhase = null;
      app.legalMovesForSelection = [];
      render();
    });
  });

  // Lifelines
  document.querySelectorAll('[data-lifeline]').forEach((btn) => {
    btn.addEventListener('click', () => openLifelineModal(btn.dataset.lifeline));
  });
  document.getElementById('btn-confirm-lifeline')?.addEventListener('click', () => {
    if (app.lifelineModal) activateLifeline(app.lifelineModal);
  });

  document.getElementById('btn-apply-advice')?.addEventListener('click', () => {
    if (app.aiSuggestion?.move) sendOrApplyMove(app.aiSuggestion.move);
  });

  // Contest mate button
  document.getElementById('btn-contest-mate')?.addEventListener('click', () => {
    activateLifeline('contest');
  });

  // Penalty settlement
  document.querySelectorAll('#btn-settle-penalty').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (app.mode === 'multiplayer') {
        sendWs({ type: 'propose_penalty' });
      } else {
        openLocalPenalty('settlement', app.localColor, false);
      }
    });
  });
  document.getElementById('btn-accept-penalty')?.addEventListener('click', () => {
    sendWs({ type: 'respond_penalty', accept: true });
  });
  document.getElementById('btn-decline-penalty')?.addEventListener('click', () => {
    sendWs({ type: 'respond_penalty', accept: false });
  });

  // Room invite copy
  document.getElementById('btn-copy-link')?.addEventListener('click', async () => {
    const url = `${location.origin}/?room=${app.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const tmp = document.createElement('input');
      tmp.value = url;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
    }
    app.linkCopied = true;
    showToast(app.t('linkCopied'));
    render();
    setTimeout(() => { app.linkCopied = false; render(); }, 2200);
  });

  // Resign / New Game / Rematch
  document.getElementById('btn-resign')?.addEventListener('click', () => {
    cancelPendingAI();
    if (app.mode === 'multiplayer') {
      sendWs({ type: 'resign' });
    } else {
      app.state.status = 'resigned';
      app.state.winner = oppositeColor(app.localColor);
      app.state.winReason = 'resign';
      if (app.mode === 'solo') {
        void reportSoloGameIfNeeded();
      }
      render();
    }
  });
  document.getElementById('btn-new-game')?.addEventListener('click', () => {
    if (app.mode === 'aivsai') startAiVsAiGame();
    else startSoloGame();
  });
  document.getElementById('btn-rematch')?.addEventListener('click', () => {
    sendWs({ type: 'rematch' });
  });

  // Tutorial nav
  document.getElementById('btn-tut-next')?.addEventListener('click', () => advanceTutorial());
  document.getElementById('btn-tut-exit')?.addEventListener('click', () => {
    cancelPendingAI();
    clearMoveAnimation();
    closePenaltyModal();
    app.screen = 'menu';
    app.mode = null;
    render();
  });

  // Close practice modal
  document.getElementById('btn-close-practice')?.addEventListener('click', () => {
    closePenaltyModal();
  });

  // Help tabs & modal dismissal
  document.querySelectorAll('[data-help-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.helpTab = btn.dataset.helpTab;
      render();
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target !== el) return;
      const which = el.dataset.closeModal;
      if (which === 'help') app.helpModalOpen = false;
      if (which === 'lifeline') app.lifelineModal = null;
      if (which === 'profile') app.profileModalOpen = false;
      render();
    });
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Observe Firebase Auth (or localhost test hook) for persistent sessions
observeAuth(async (user) => {
  app.authUser = user;
  app.authError = null;
  if (user) {
    await syncAccountSession();
  } else {
    app.accountProfile = null;
    app.accountRank = null;
    void sendIdentifyOverWs();
  }
  if (app.screen === 'leaderboard') {
    void refreshLeaderboard();
  } else {
    render();
  }
});

// Auto-join room link if ?room=CODE is present on load
render();
const initialRoom = new URLSearchParams(location.search).get('room');
if (initialRoom) {
  joinOnlineRoom(initialRoom);
}
