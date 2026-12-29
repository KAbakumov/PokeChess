/**
 * Playwright 2-Browser E2E Suite for Online Lobby, Guest Fallback vs AI,
 * Accounts (test auth hook), Custom Nicknames, Ranked Elo (+16/-16),
 * Mid-Game Disconnect Forfeit, 4-Bucket Stats, Leaderboard & Russian i18n.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PORT = Number(process.env.E2E_LOBBY_PORT || 8092);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const log = (msg) => console.log(`[E2E-LOBBY] ${msg}`);
const sqCoord = (alg) => ({ r: 8 - Number(alg[1]), c: 'abcdefgh'.indexOf(alg[0]) });
const sqSel = (pos) => {
  const p = typeof pos === 'string' ? sqCoord(pos) : pos;
  return `.sq[data-r="${p.r}"][data-c="${p.c}"]`;
};

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy at ${url} within ${timeoutMs}ms`);
}

function attachErrorGuards(page, label, errors, shouldIgnoreConsole = () => false) {
  page.on('pageerror', (err) => {
    errors.push(`${label} pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.includes('fonts.googleapis.com') || text.includes('fonts.gstatic.com')) return;
    if (text.includes('ERR_TUNNEL_CONNECTION_FAILED') || text.includes('ERR_INTERNET_DISCONNECTED')) return;
    if (text.includes('THREE.WebGLRenderer') && text.includes('WebGL context')) return;
    if (shouldIgnoreConsole(text)) return;
    errors.push(`${label} console.error: ${text}`);
  });
}

async function readStatBuckets(page) {
  return page.locator('.stats-grid-4 .stat-bucket-card').evaluateAll((cards) =>
    cards.map((card) => {
      const title = card.querySelector('.stat-bucket-title')?.textContent?.trim() || '';
      const vals = Array.from(card.querySelectorAll('.stat-metric-val')).map((el) => Number(el.textContent?.trim()));
      return { title, games: vals[0], wins: vals[1], losses: vals[2] };
    }),
  );
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokechess-e2e-lobby-'));
  const accountsFile = path.join(tmpDir, 'accounts.json');
  const roomsFile = path.join(tmpDir, 'rooms.json');

  const serverProc = spawn('node', ['server.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      ACCOUNT_STORE: 'file',
      ACCOUNTS_FILE: accountsFile,
      ROOMS_FILE: roomsFile,
      ALLOW_TEST_AUTH: '1',
      LOBBY_DISCONNECT_GRACE_MS: '2200',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[srv-err] ${d}`));

  const errors = [];
  let browser = null;

  try {
    await waitForHealth(BASE_URL);
    log(`Server ready at ${BASE_URL}`);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    // =========================================================================
    // Scenario 1: Guest Lobby + Play vs AI While Waiting + Opponent Leaves Recovery
    // =========================================================================
    log('Scenario 1: Guest Online Lobby + AI fallback + opponent-leave recovery + switch');
    const g1Ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const g2Ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const g1 = await g1Ctx.newPage();
    const g2 = await g2Ctx.newPage();
    attachErrorGuards(g1, 'G1', errors);
    attachErrorGuards(g2, 'G2', errors);

    await g1.goto(BASE_URL);
    await g1.locator('#btn-enter-lobby').click();
    await g1.locator('#input-guest-name').fill('MistyGuest');
    await g1.locator('#btn-save-guest-name').click();
    await g1.locator('#btn-find-match').click();
    await g1.locator('#btn-play-ai-queued').waitFor({ state: 'visible', timeout: 8000 });
    await g1.locator('#btn-play-ai-queued').click();

    await g1.locator('.queue-bg-bar').waitFor({ state: 'visible', timeout: 8000 });
    // Play opening move e2 -> e4 vs AI while waiting
    await g1.locator(sqSel('e2')).click();
    await g1.locator(sqSel('e4')).click();
    await g1.waitForFunction(() => document.querySelectorAll('.move-log .move-chip').length >= 1, null, { timeout: 6000 });

    // Second guest enters lobby and joins queue
    await g2.goto(BASE_URL);
    await g2.locator('#btn-enter-lobby').click();
    await g2.locator('#input-guest-name').fill('BrockGuest');
    await g2.locator('#btn-save-guest-name').click();
    await g2.locator('#btn-find-match').click();

    await g1.locator('.opponent-ready-banner').waitFor({ state: 'visible', timeout: 8000 });
    assert.ok((await g1.locator('.opponent-ready-banner').textContent()).includes('BrockGuest'));

    // Waiting opponent cancels before G1 accepts -> G1 recovers cleanly and stays in AI match & queue
    await g2.locator('#btn-cancel-queue').click();
    await g1.locator('.opponent-ready-banner').waitFor({ state: 'hidden', timeout: 8000 });
    await g1.locator('.queue-bg-bar').waitFor({ state: 'visible', timeout: 5000 });

    // Second guest joins again -> G1 accepts match
    await g2.locator('#btn-find-match').click();
    await g1.locator('#btn-accept-ready-match').waitFor({ state: 'visible', timeout: 8000 });
    await g1.locator('#btn-accept-ready-match').click();

    await g1.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    await g2.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await g1.locator('.lobby-match-bar').textContent()).includes('Unranked (Guest)'));
    assert.ok((await g1.textContent('main')).includes('MistyGuest'));
    assert.ok((await g1.textContent('main')).includes('BrockGuest'));

    // Let whichever player has White make e2->e4
    const g1HasTurn = (await g1.locator('.player-strip').last().getAttribute('class') || '').includes('active-turn');
    const whitePage = g1HasTurn ? g1 : g2;
    await whitePage.locator(sqSel('e2')).click();
    await whitePage.locator(sqSel('e4')).click();
    await g1.waitForFunction(() => document.querySelectorAll('.move-log .move-chip').length === 1, null, { timeout: 8000 });
    await g2.waitForFunction(() => document.querySelectorAll('.move-log .move-chip').length === 1, null, { timeout: 8000 });

    await g1.locator('#btn-resign').click();
    await g1.locator('.status-banner').waitFor({ state: 'visible', timeout: 8000 });
    assert.ok((await g1.locator('.status-banner').textContent()).includes('Unranked match'));
    await g1.locator('#btn-post-return-lobby').click();
    await g2.locator('#btn-post-return-lobby').click();
    await g1.locator('#btn-find-match').waitFor({ state: 'visible', timeout: 8000 });
    await g2.locator('#btn-find-match').waitFor({ state: 'visible', timeout: 8000 });

    await g1Ctx.close();
    await g2Ctx.close();
    log('Scenario 1 PASSED');

    // =========================================================================
    // Scenario 2: Auth, Nicknames, Ranked Elo (+16/-16), Disconnect Forfeit,
    //             4 Stat Buckets, Leaderboard (Account + Guest) & RU i18n
    // =========================================================================
    log('Scenario 2: Google auth hook, nicknames, ranked Elo, disconnect forfeit, 4 buckets, leaderboard & RU');
    const ashCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const garyCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const ash = await ashCtx.newPage();
    const gary = await garyCtx.newPage();
    let expectGary409 = false;
    attachErrorGuards(ash, 'Ash', errors);
    attachErrorGuards(gary, 'Gary', errors, (text) => {
      if (expectGary409 && text.includes('409 (Conflict)')) {
        expectGary409 = false;
        return true;
      }
      return false;
    });

    await ash.goto(BASE_URL);
    await gary.goto(BASE_URL);
    await ash.evaluate(() => window.__POKECHESS_TEST_AUTH__.setTestUser({ uid: 'uid_ash', email: 'ash@test.local', displayName: 'Ash' }));
    await gary.evaluate(() => window.__POKECHESS_TEST_AUTH__.setTestUser({ uid: 'uid_gary', email: 'gary@test.local', displayName: 'Gary' }));

    await ash.locator('#btn-open-profile').waitFor({ state: 'visible', timeout: 10000 });
    await gary.locator('#btn-open-profile').waitFor({ state: 'visible', timeout: 10000 });

    // Ash sets nickname AshKetchum
    await ash.locator('#btn-open-profile').click();
    await ash.locator('#input-nickname').fill('AshKetchum');
    await ash.locator('#btn-save-nickname').click();
    await ash.waitForFunction(() => document.getElementById('btn-open-profile')?.textContent?.includes('AshKetchum'), null, { timeout: 8000 });
    await ash.locator('.modal-backdrop .close-icon-btn').click();

    // Gary attempts ashketchum (case-insensitive duplicate rejected), then sets GaryOak
    await gary.locator('#btn-open-profile').click();
    await gary.locator('#input-nickname').fill('ashketchum');
    expectGary409 = true;
    await gary.locator('#btn-save-nickname').click();
    await gary.locator('.modal-card .error-text').waitFor({ state: 'visible', timeout: 8000 });
    expectGary409 = false;
    assert.ok((await gary.locator('.modal-card .error-text').textContent()).toLowerCase().includes('already taken'));
    await gary.locator('#input-nickname').fill('GaryOak');
    await gary.locator('#btn-save-nickname').click();
    await gary.waitForFunction(() => document.getElementById('btn-open-profile')?.textContent?.includes('GaryOak'), null, { timeout: 8000 });
    await gary.locator('.modal-backdrop .close-icon-btn').click();

    // Match #1: Ranked Online Lobby match (1200 vs 1200) -> Gary resigns -> Ash +16 (1216), Gary -16 (1184)
    await ash.locator('#btn-nav-lobby').click();
    await gary.locator('#btn-nav-lobby').click();
    await ash.locator('#btn-find-match').click();
    await gary.locator('#btn-find-match').click();

    await ash.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    await gary.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await ash.locator('.lobby-match-bar').textContent()).includes('Ranked Match'));
    assert.ok((await ash.textContent('main')).includes('1200'));

    await gary.locator('#btn-resign').click();
    await ash.waitForFunction(() => document.querySelector('.status-banner')?.textContent?.includes('1200 → 1216 (+16)'), null, { timeout: 8000 });
    await gary.waitForFunction(() => document.querySelector('.status-banner')?.textContent?.includes('1200 → 1184 (-16)'), null, { timeout: 8000 });

    // Match #2: Find New Match -> Gary disconnects mid-game -> grace bar -> forfeit win for Ash
    await ash.locator('#btn-post-find-new').click();
    await gary.locator('#btn-post-find-new').click();
    await ash.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    await gary.locator('.lobby-match-bar').waitFor({ state: 'visible', timeout: 10000 });
    await ash.waitForFunction(() => document.querySelector('main')?.textContent?.includes('1216'), null, { timeout: 8000 });

    await gary.close();
    await ash.locator('#disconnect-grace-text').waitFor({ state: 'visible', timeout: 6000 });
    await ash.waitForFunction(
      () => {
        const txt = document.querySelector('.status-banner')?.textContent || '';
        return txt.includes('Opponent Disconnected') && txt.includes('1216 →');
      },
      null,
      { timeout: 8000 },
    );
    const afterDisconnectText = await ash.locator('.status-banner').textContent();
    const ratingMatch = afterDisconnectText.match(/1216 → (\d+)/);
    assert.ok(ratingMatch, `Expected updated rating in "${afterDisconnectText}"`);
    const ashFinalRating = Number(ratingMatch[1]);
    assert.ok(ashFinalRating > 1216, `Expected Ash rating > 1216, got ${ashFinalRating}`);

    await garyCtx.close();

    // Friend-Link match (vsFriends): Ash creates room, Guest joins & resigns
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const guest = await guestCtx.newPage();
    attachErrorGuards(guest, 'GuestFriend', errors);

    await ash.locator('#btn-menu').click();
    await ash.locator('#btn-create-room').click();
    await ash.locator('.room-code-tag').waitFor({ state: 'visible', timeout: 8000 });
    const roomCode = (await ash.locator('.room-code-tag').textContent()).trim();
    await guest.goto(`${BASE_URL}/?room=${roomCode}`);
    await guest.locator('#btn-resign').waitFor({ state: 'visible', timeout: 10000 });
    await guest.locator('#btn-resign').click();
    await ash.waitForFunction(() => document.querySelector('.status-banner')?.textContent?.includes('You Won'), null, { timeout: 8000 });

    // Single Player vs AI match (vsAi): Ash starts solo & resigns
    await ash.locator('#btn-menu').click();
    await ash.locator('#btn-start-solo').click();
    await ash.locator('#btn-resign').waitFor({ state: 'visible', timeout: 8000 });
    await ash.locator('#btn-resign').click();
    await ash.waitForFunction(() => document.querySelector('.status-banner')?.textContent?.includes('You Lost'), null, { timeout: 8000 });
    await ash.waitForTimeout(400);

    // Verify all 4 stat buckets & unchanged Elo after Friend + AI games
    await ash.locator('#btn-open-profile').click();
    await ash.locator('.stats-grid-4').waitFor({ state: 'visible', timeout: 8000 });
    const buckets = await readStatBuckets(ash);
    assert.equal(buckets.length, 4);
    const byTitle = Object.fromEntries(buckets.map((b) => [b.title, b]));
    assert.equal(byTitle['Overall Totals'].games, 4);
    assert.equal(byTitle['Overall Totals'].wins, 3);
    assert.equal(byTitle['Overall Totals'].losses, 1);
    assert.equal(byTitle['Online Lobby'].games, 2);
    assert.equal(byTitle['Online Lobby'].wins, 2);
    assert.equal(byTitle['vs. AI'].games, 1);
    assert.equal(byTitle['vs. AI'].losses, 1);
    assert.equal(byTitle['vs. Friends (Invite)'].games, 1);
    assert.equal(byTitle['vs. Friends (Invite)'].wins, 1);
    const profileRating = Number((await ash.locator('.profile-rating-num').textContent()).trim());
    assert.equal(profileRating, ashFinalRating, 'Friend & AI matches must not alter Elo rating');
    await ash.locator('.modal-backdrop .close-icon-btn').click();

    // Leaderboard as logged-in user (Ash)
    await ash.locator('#btn-nav-leaderboard').click();
    await ash.locator('.pinned-standing').waitFor({ state: 'visible', timeout: 8000 });
    assert.ok((await ash.locator('.pinned-standing').textContent()).includes('#1 · AshKetchum'));
    assert.ok((await ash.locator('.lb-table tbody tr').first().textContent()).includes('YOU'));
    assert.ok((await ash.locator('.lb-table tbody tr').nth(1).textContent()).includes('GaryOak'));

    // Russian localization check on Leaderboard & Lobby
    await ash.locator('button[data-lang="ru"]').click();
    await ash.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('Таблица лидеров'), null, { timeout: 5000 });
    await ash.locator('#btn-nav-lobby').click();
    await ash.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('Онлайн-лобби'), null, { timeout: 5000 });

    // Leaderboard as Guest
    await guest.locator('#btn-nav-leaderboard').click();
    await guest.locator('.lb-table tbody tr').first().waitFor({ state: 'visible', timeout: 8000 });
    assert.ok((await guest.locator('.guest-perk-box').isVisible()));
    const guestLbText = await guest.locator('.lb-table').textContent();
    assert.ok(guestLbText.includes('AshKetchum') && guestLbText.includes('GaryOak'));

    await ashCtx.close();
    await guestCtx.close();

    assert.equal(errors.length, 0, `Encountered runtime errors:\n${errors.join('\n')}`);
    log('Scenario 2 PASSED — 0 console/page errors!');
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[E2E-LOBBY] FAILED:', err);
  process.exit(1);
});
