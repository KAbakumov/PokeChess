import { computeWinRate } from '../shared/accountRules.js';

export const GOOGLE_ICON_SVG = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.49 12.27c0-.85-.07-1.68-.22-2.48H12v4.69h6.45c-.28 1.5-1.13 2.77-2.4 3.62v3.01h3.88c2.27-2.09 3.56-5.17 3.56-8.84z"/>
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.88-3.01c-1.08.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.1-6.7-4.93H1.3v3.1C3.27 21.31 7.31 24 12 24z"/>
    <path fill="#FBBC05" d="M5.3 14.31A7.18 7.18 0 0 1 4.92 12c0-.8.14-1.58.38-2.31v-3.1H1.3A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.3 5.41l4-3.1z"/>
    <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.94 1.19 15.24 0 12 0 7.31 0 3.27 2.69 1.3 6.59l4 3.1c.94-2.83 3.58-4.92 6.7-4.92z"/>
  </svg>
`;

export function formatDelta(delta) {
  const d = Math.round(Number(delta) || 0);
  if (d > 0) return `+${d}`;
  return String(d);
}

function renderAuthFallbackNotice(app, escapeHtml) {
  if (!app.authError) return '';
  const msgKey = app.authError.code === 'auth/unauthorized-domain'
    ? 'authUnauthorizedDomain'
    : 'authPopupBlocked';
  return `
    <div class="error-text" role="alert" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <span>${escapeHtml(app.t(msgKey))}</span>
      ${app.authError.standaloneUrl ? `<a href="${escapeHtml(app.authError.standaloneUrl)}" target="_blank" rel="noopener noreferrer" class="pill-btn">${escapeHtml(app.t('openInBrowserSignIn'))}</a>` : ''}
    </div>
  `;
}

export function renderLobbyScreen(app, escapeHtml) {
  const t = app.t;
  const user = app.accountProfile;
  const isSignedIn = Boolean(app.authUser && user);
  const q = app.lobbyStatus || { queueCount: 0, activeMatchesCount: 0 };

  return `
    <main class="page-shell">
      <div class="page-header">
        <div>
          <h1>🌐 ${escapeHtml(t('lobbyTitle'))}</h1>
          <p>${escapeHtml(t('lobbySubtitle'))}</p>
        </div>
        <div class="lobby-stats-row">
          <span class="pill-btn">👥 ${escapeHtml(t('playersInQueue', { count: q.queueCount || 0 }))}</span>
          <span class="pill-btn">⚔️ ${escapeHtml(t('activeOnlineMatches', { count: q.activeMatchesCount || 0 }))}</span>
        </div>
      </div>

      ${renderAuthFallbackNotice(app, escapeHtml)}

      <div class="lobby-grid">
        <section class="surface-card brass">
          ${isSignedIn ? `
            <h2>${escapeHtml(user.nickname)}</h2>
            <div class="profile-hero">
              <div>
                <div class="hint-text">${escapeHtml(t('rankedRecordLabel'))}</div>
                <div style="font-weight:700;font-size:1rem;">
                  ${user.stats.online.wins}W / ${user.stats.online.losses}L
                  (${computeWinRate(user.stats.online.wins, user.stats.online.games)}%)
                </div>
                <div class="hint-text">${escapeHtml(t('globalRankLabel'))}: ${app.accountRank ? `#${app.accountRank}` : escapeHtml(t('unrankedYet'))}</div>
              </div>
              <div class="profile-rating-block">
                <div class="hint-text">${escapeHtml(t('yourRatingLabel'))}</div>
                <div class="profile-rating-num">${user.rating}</div>
              </div>
            </div>
            <button id="btn-lobby-open-profile" class="secondary-btn">👤 ${escapeHtml(t('editNicknameBtn'))}</button>
          ` : `
            <h2>${escapeHtml(t('playingAsGuest'))}</h2>
            <div>
              <label class="field-label" for="input-guest-name">${escapeHtml(t('guestNameLabel'))}</label>
              <div class="input-action-row">
                <input id="input-guest-name" class="text-input" maxlength="20" value="${escapeHtml(app.guestName)}" />
                <button id="btn-save-guest-name" class="secondary-btn">${escapeHtml(t('saveGuestNameBtn'))}</button>
              </div>
              ${app.guestNameError ? `<div class="error-text" style="margin-top:6px;">${escapeHtml(t(app.guestNameError))}</div>` : ''}
            </div>
            <div class="guest-perk-box">
              <span>${escapeHtml(t('guestSignInPerks'))}</span>
              <button id="btn-lobby-signin" class="google-btn" style="align-self:flex-start;">
                ${GOOGLE_ICON_SVG}
                <span>${escapeHtml(t('signInGoogle'))}</span>
              </button>
            </div>
          `}
          <div class="hint-text">ℹ️ ${escapeHtml(t('lobbyRulesNote'))}</div>
        </section>

        <section class="surface-card brass queue-panel">
          ${app.queueState === 'idle' ? `
            <div style="font-size:2.4rem;line-height:1;">⚔️</div>
            <h2>${escapeHtml(t('findMatchBtn'))}</h2>
            <p class="hint-text" style="margin:0;max-width:360px;">${escapeHtml(t('lobbySubtitle'))}</p>
            <button id="btn-find-match" class="primary-btn" style="width:100%;max-width:300px;padding:13px 18px;font-size:1rem;">
              ${escapeHtml(t('findMatchBtn'))}
            </button>
            <button id="btn-lobby-to-leaderboard" class="secondary-btn" style="width:100%;max-width:300px;">
              🏆 ${escapeHtml(t('viewLeaderboardBtn'))}
            </button>
          ` : `
            <div class="queue-spinner" aria-hidden="true"></div>
            <h2>${escapeHtml(app.queueWaitingAccept ? t('waitingOpponentAccept') : t('searchingOpponent'))}</h2>
            ${app.queueEmptyOffer ? `
              <div class="fallback-ai-box">
                <h3>🤖 ${escapeHtml(t('emptyLobbyTitle'))}</h3>
                <p class="hint-text" style="margin:0;color:#dcfce7;">${escapeHtml(t('emptyLobbyDesc'))}</p>
                <div class="diff-row">
                  <button class="diff-chip ${app.difficulty === 'standard' ? 'active' : ''}" data-diff="standard">${escapeHtml(t('diffStandard'))}</button>
                  <button class="diff-chip ${app.difficulty === 'master' ? 'active' : ''}" data-diff="master">${escapeHtml(t('diffMaster'))}</button>
                </div>
                <button id="btn-play-ai-queued" class="primary-btn">🤖 ${escapeHtml(t('playAiWhileWaitingBtn'))}</button>
              </div>
            ` : ''}
            <button id="btn-cancel-queue" class="secondary-btn" style="margin-top:6px;">
              ✕ ${escapeHtml(t('cancelQueueBtn'))}
            </button>
          `}
        </section>
      </div>
    </main>
  `;
}

function renderStatBucket(title, bucket, escapeHtml, t, isOverall = false) {
  const b = bucket || { games: 0, wins: 0, losses: 0, draws: 0 };
  const wr = computeWinRate(b.wins, b.games);
  return `
    <div class="stat-bucket-card ${isOverall ? 'overall' : ''}">
      <div class="stat-bucket-title">${escapeHtml(title)}</div>
      <div class="stat-numbers-row">
        <div class="stat-metric">
          <span class="stat-metric-val">${b.games}</span>
          <span class="stat-metric-lbl">${escapeHtml(t('gamesPlayed'))}</span>
        </div>
        <div class="stat-metric">
          <span class="stat-metric-val" style="color:#4ade80;">${b.wins}</span>
          <span class="stat-metric-lbl">${escapeHtml(t('winsLabel'))}</span>
        </div>
        <div class="stat-metric">
          <span class="stat-metric-val" style="color:#f87171;">${b.losses}</span>
          <span class="stat-metric-lbl">${escapeHtml(t('lossesLabel'))}</span>
        </div>
        <div class="stat-metric">
          <span class="stat-metric-val" style="color:var(--gold-soft);">${wr}%</span>
          <span class="stat-metric-lbl">${escapeHtml(t('winRateLabel'))}</span>
        </div>
      </div>
    </div>
  `;
}

export function renderProfileModal(app, escapeHtml) {
  const t = app.t;
  const user = app.accountProfile;

  return `
    <div class="modal-backdrop" data-close-modal="profile">
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h2>👤 ${escapeHtml(t('profileTitle'))}</h2>
          <button class="close-icon-btn" data-close-modal="profile">×</button>
        </div>

        ${renderAuthFallbackNotice(app, escapeHtml)}

        ${!app.authUser || !user ? `
          <div class="guest-perk-box">
            <strong>${escapeHtml(t('playingAsGuest'))}: ${escapeHtml(app.guestName)}</strong>
            <span>${escapeHtml(t('guestSignInPerks'))}</span>
            <button id="btn-profile-signin" class="google-btn" style="align-self:flex-start;">
              ${GOOGLE_ICON_SVG}
              <span>${escapeHtml(t('signInGoogle'))}</span>
            </button>
          </div>
        ` : `
          <div class="profile-hero" style="margin-bottom:14px;">
            <div>
              <div style="font-size:1.15rem;font-weight:800;color:var(--text-primary);">${escapeHtml(user.nickname)}</div>
              <div class="hint-text">${escapeHtml(app.authUser.email || '')}</div>
              <div class="hint-text" style="margin-top:4px;">
                ${escapeHtml(t('globalRankLabel'))}: <strong>${app.accountRank ? `#${app.accountRank}` : escapeHtml(t('unrankedYet'))}</strong>
              </div>
            </div>
            <div class="profile-rating-block">
              <div class="hint-text">${escapeHtml(t('yourRatingLabel'))}</div>
              <div class="profile-rating-num">${user.rating}</div>
            </div>
          </div>

          <div style="margin-bottom:16px;">
            <label class="field-label" for="input-nickname">${escapeHtml(t('nicknameLabel'))}</label>
            <div class="input-action-row">
              <input id="input-nickname" class="text-input" maxlength="20" value="${escapeHtml(app.nicknameDraft || user.nickname)}" />
              <button id="btn-save-nickname" class="primary-btn" ${app.nicknameSaving ? 'disabled' : ''}>
                ${escapeHtml(t('saveNicknameBtn'))}
              </button>
            </div>
            <div class="hint-text" style="margin-top:4px;">${escapeHtml(t('nicknameHint'))}</div>
            ${app.nicknameError ? `<div class="error-text" style="margin-top:6px;">${escapeHtml(t(app.nicknameError))}</div>` : ''}
          </div>

          <div class="stats-grid-4" style="margin-bottom:16px;">
            ${renderStatBucket(t('statsOverall'), user.stats.overall, escapeHtml, t, true)}
            ${renderStatBucket(t('statsOnline'), user.stats.online, escapeHtml, t, false)}
            ${renderStatBucket(t('statsVsAi'), user.stats.vsAi, escapeHtml, t, false)}
            ${renderStatBucket(t('statsVsFriends'), user.stats.vsFriends, escapeHtml, t, false)}
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <button id="btn-profile-leaderboard" class="secondary-btn">🏆 ${escapeHtml(t('viewLeaderboardBtn'))}</button>
            <button id="btn-sign-out" class="secondary-btn">${escapeHtml(t('signOutBtn'))}</button>
          </div>
        `}
      </div>
    </div>
  `;
}

export function renderLeaderboardScreen(app, escapeHtml) {
  const t = app.t;
  const lb = app.leaderboardData || { topPlayers: [], viewerStanding: null, totalPlayers: 0 };
  const viewerUid = app.authUser?.uid || null;

  return `
    <main class="page-shell">
      <div class="page-header">
        <div>
          <h1>🏆 ${escapeHtml(t('leaderboardTitle'))}</h1>
          <p>${escapeHtml(t('leaderboardSubtitle'))}</p>
        </div>
        <div class="lobby-stats-row">
          <button id="btn-lb-refresh" class="pill-btn">↻ ${escapeHtml(t('refreshBtn'))}</button>
          <button id="btn-lb-to-lobby" class="primary-btn" style="padding:7px 14px;font-size:0.84rem;">⚔️ ${escapeHtml(t('onlineLobbyBtn'))}</button>
        </div>
      </div>

      ${!viewerUid ? `
        <div class="guest-perk-box" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;">
          <span>${escapeHtml(t('guestLeaderboardBanner'))}</span>
          <button id="btn-lb-signin" class="google-btn">
            ${GOOGLE_ICON_SVG}
            <span>${escapeHtml(t('signInGoogle'))}</span>
          </button>
        </div>
      ` : lb.viewerStanding ? `
        <div class="pinned-standing">
          <div>
            <div class="hint-text" style="color:var(--gold-soft);">${escapeHtml(t('yourStandingTitle'))}</div>
            <div style="font-size:1.05rem;font-weight:800;">
              #${lb.viewerStanding.rank} · ${escapeHtml(lb.viewerStanding.nickname)}
            </div>
          </div>
          <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;font-size:0.9rem;">
            <span><strong>${lb.viewerStanding.rating}</strong> ${escapeHtml(t('ratingCol'))}</span>
            <span>${lb.viewerStanding.onlineWins}W / ${lb.viewerStanding.onlineLosses}L (${lb.viewerStanding.onlineWinRate}%)</span>
          </div>
        </div>
      ` : ''}

      <section class="surface-card brass" style="padding:10px 12px;">
        ${app.leaderboardLoading ? `
          <div style="padding:28px;text-align:center;" class="hint-text">⏳ …</div>
        ` : lb.topPlayers.length === 0 ? `
          <div style="padding:28px;text-align:center;" class="hint-text">${escapeHtml(t('noRankedPlayersYet'))}</div>
        ` : `
          <div class="leaderboard-scroll">
            <table class="lb-table">
              <thead>
                <tr>
                  <th>${escapeHtml(t('rankCol'))}</th>
                  <th>${escapeHtml(t('playerCol'))}</th>
                  <th>${escapeHtml(t('ratingCol'))}</th>
                  <th>${escapeHtml(t('onlineRecordCol'))}</th>
                  <th>${escapeHtml(t('winRateCol'))}</th>
                  <th>${escapeHtml(t('onlineGamesCol'))}</th>
                </tr>
              </thead>
              <tbody>
                ${lb.topPlayers.map((row) => {
                  const isYou = Boolean(viewerUid && row.uid === viewerUid);
                  const medalCls = row.rank === 1 ? 'r1' : row.rank === 2 ? 'r2' : row.rank === 3 ? 'r3' : '';
                  return `
                    <tr class="${isYou ? 'is-you' : ''}">
                      <td><span class="lb-rank-badge ${medalCls}">#${row.rank}</span></td>
                      <td>
                        ${escapeHtml(row.nickname)}
                        ${isYou ? `<span class="you-tag">${escapeHtml(t('youPill'))}</span>` : ''}
                      </td>
                      <td><strong>${row.rating}</strong></td>
                      <td>${row.onlineWins} / ${row.onlineLosses}</td>
                      <td>${row.onlineWinRate}%</td>
                      <td>${row.onlineGames}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>
    </main>
  `;
}
