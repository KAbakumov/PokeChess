/**
 * Playwright 2-Browser E2E Test Suite for PokéChess Arena Time Controls & Clocks.
 * Verifies:
 *   1. All 4 time controls (1m Speedrun, 3m Blitz, 5m Rapid, 10m Normal) on both Solo & Friend cards
 *   2. Solo mode clock ticks while thinking and stays visible in Russian (RU) too
 *   3. Multiplayer Blitz (3m) room clock waits paused until friend joins, starts ticking for White,
 *      switches cleanly after e2->e4 (paused during move animation), and shows clocks inside 3D Penalty HUD
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PORT = Number(process.env.E2E_TIMER_PORT || 8093);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const log = (msg) => console.log(`[E2E-TIMER] ${msg}`);
const sqCoord = (alg) => ({ r: 8 - Number(alg[1]), c: 'abcdefgh'.indexOf(alg[0]) });
const sqSel = (alg) => {
  const p = sqCoord(alg);
  return `.sq[data-r="${p.r}"][data-c="${p.c}"]`;
};

function parseClockSec(text) {
  const m = String(text || '').match(/(\d+):(\d{2})(?:\.(\d))?/);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0);
}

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

function attachErrorGuards(page, label, errors) {
  page.on('pageerror', (err) => errors.push(`${label} pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.includes('fonts.googleapis.com') || text.includes('fonts.gstatic.com')) return;
    if (text.includes('ERR_TUNNEL_CONNECTION_FAILED') || text.includes('ERR_INTERNET_DISCONNECTED')) return;
    if (text.includes('THREE.WebGLRenderer') && text.includes('WebGL context')) return;
    errors.push(`${label} console.error: ${text}`);
  });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pokechess-e2e-timer-'));
  const roomsFile = path.join(tmpDir, 'rooms.json');

  const serverProc = spawn('node', ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), ROOMS_FILE: roomsFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[srv-err] ${d}`));

  const errors = [];
  let browser = null;

  try {
    await waitForHealth(BASE_URL);
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    const wCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const bCtx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const wPage = await wCtx.newPage();
    const bPage = await bCtx.newPage();
    attachErrorGuards(wPage, 'White', errors);
    attachErrorGuards(bPage, 'Black', errors);

    // 1. Verify all 4 time control chips exist on both Single Player and Play with a Friend cards
    await wPage.goto(BASE_URL);
    const tcCounts = await wPage.locator('.tc-row').count();
    assert.equal(tcCounts, 2, 'Expected Time Control selector on both Single Player and Friend cards');
    for (const id of ['speedrun', 'blitz', 'five', 'normal']) {
      assert.equal(await wPage.locator(`.tc-chip[data-tc="${id}"]`).count(), 2, `Expected ${id} chip on both cards`);
    }

    // 2. Test Solo Speedrun (1m) clock ticks while thinking
    await wPage.locator('.tc-chip[data-tc="speedrun"]').first().click();
    await wPage.locator('#btn-start-solo').click();
    await wPage.locator('[data-clock-color="w"]').waitFor({ state: 'visible', timeout: 6000 });
    const soloT1 = parseClockSec(await wPage.locator('[data-clock-color="w"]').textContent());
    await wPage.waitForTimeout(1600);
    const soloT2 = parseClockSec(await wPage.locator('[data-clock-color="w"]').textContent());
    assert.ok(soloT1 <= 60 && soloT2 < soloT1, `Expected solo Speedrun clock to tick down (${soloT1} -> ${soloT2})`);
    log(`Solo Speedrun clock ticked: ${soloT1}s -> ${soloT2}s`);

    // Verify RU translation renders cleanly
    await wPage.locator('button[data-lang="ru"]').click();
    await wPage.locator('#btn-menu').click();
    await wPage.waitForFunction(() => document.body.textContent?.includes('Контроль времени'), null, { timeout: 5000 });
    await wPage.locator('button[data-lang="en"]').click();

    // 3. Test Multiplayer Blitz (3m) room clock lifecycle
    await wPage.locator('.tc-chip[data-tc="blitz"]').last().click();
    await wPage.locator('#btn-create-room').click();
    await wPage.locator('.room-code-tag').waitFor({ state: 'visible', timeout: 8000 });
    const roomCode = (await wPage.locator('.room-code-tag').textContent()).trim();
    assert.ok((await wPage.locator('.tc-room-pill').textContent()).includes('Blitz'));

    // While waiting for friend, White's clock must remain completely frozen at 3:00
    await wPage.waitForTimeout(1200);
    const waitingText = await wPage.locator('[data-clock-color="w"]').textContent();
    assert.equal(parseClockSec(waitingText), 180, `Clock must not tick while waiting for friend, got "${waitingText}"`);
    log('Room clock stayed paused at 3:00 while waiting for friend');

    // Black joins -> clock starts for White
    await bPage.goto(`${BASE_URL}/?room=${roomCode}`);
    await bPage.locator('[data-clock-color="w"]').waitFor({ state: 'visible', timeout: 8000 });
    await wPage.waitForTimeout(1500);
    const wAfterJoin = parseClockSec(await wPage.locator('[data-clock-color="w"]').textContent());
    const bAfterJoin = parseClockSec(await bPage.locator('[data-clock-color="b"]').textContent());
    assert.ok(wAfterJoin < 180, `Expected White clock to tick after Black joined, got ${wAfterJoin}`);
    assert.equal(bAfterJoin, 180, `Expected Black clock untouched on White's turn, got ${bAfterJoin}`);
    log(`After join: White=${wAfterJoin}s, Black=${bAfterJoin}s`);

    // White plays e2->e4 -> Black's clock pauses briefly during move animation, then ticks
    await wPage.locator(sqSel('e2')).click();
    await wPage.locator(sqSel('e4')).click();
    await bPage.waitForFunction(() => document.querySelectorAll('.move-log .move-chip').length === 1, null, { timeout: 6000 });
    // Right after move, Black should still be ~3:00 (animation pause window!)
    const bImmediate = parseClockSec(await bPage.locator('[data-clock-color="b"]').textContent());
    assert.ok(bImmediate >= 179, `Expected Black clock paused during move animation, got ${bImmediate}`);
    await bPage.waitForTimeout(1800);
    const bTicked = parseClockSec(await bPage.locator('[data-clock-color="b"]').textContent());
    assert.ok(bTicked < 180, `Expected Black clock to tick after animation ended, got ${bTicked}`);
    log(`After e2->e4: Black immediate=${bImmediate}s, after wait=${bTicked}s`);

    // White uses Contest Move? First let Black play e7->e5, then White contests to verify Penalty HUD clocks!
    await bPage.locator(sqSel('e7')).click();
    await bPage.locator(sqSel('e5')).click();
    await wPage.waitForFunction(() => document.querySelectorAll('.move-log .move-chip').length === 2, null, { timeout: 6000 });
    await wPage.locator('[data-lifeline="contest"]').click();
    await wPage.locator('#btn-confirm-lifeline').click();
    await wPage.locator('[data-penalty-clock="w"]').waitFor({ state: 'visible', timeout: 8000 });
    await bPage.locator('[data-penalty-clock="w"]').waitFor({ state: 'visible', timeout: 8000 });
    const penT1 = parseClockSec(await wPage.locator('[data-penalty-clock="w"]').textContent());
    await wPage.waitForTimeout(1600);
    const penT2 = parseClockSec(await wPage.locator('[data-penalty-clock="w"]').textContent());
    assert.ok(penT2 < penT1, `Expected White penalty aiming clock to tick down (${penT1} -> ${penT2})`);
    log(`Penalty HUD aiming clock ticked: ${penT1}s -> ${penT2}s`);

    assert.equal(errors.length, 0, `Unexpected runtime errors:\n${errors.join('\n')}`);
    log('ALL TIMER E2E ASSERTIONS PASSED — 0 errors!');
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[E2E-TIMER] FAILED:', err);
  process.exit(1);
});
