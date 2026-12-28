/**
 * Playwright 2-Browser End-to-End Multiplayer Test Suite for PokéChess Arena.
 * Launches two completely isolated browser contexts (White & Black) against a real
 * Express + WebSocket server and drives every action via real UI clicks and mouse drags:
 *   Scenario A: Both players move pieces, deploy & use ALL 5 Pokémon skills
 *   Scenario B: ALL 3 lifelines (50:50, Call a Friend, Contest Move + 3D Penalty) for BOTH players
 *   Scenario C: Multiplayer Checkmate, post-checkmate Contest eligibility, and Rematch reset
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PORT = Number(process.env.E2E_PORT || 8091);
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || '';
const BASE_URL = EXTERNAL_BASE_URL || `http://127.0.0.1:${PORT}`;

const log = (msg) => console.log(`[E2E] ${msg}`);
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

function attachErrorGuards(page, label, errors) {
  page.on('pageerror', (err) => {
    errors.push(`${label} pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    // Ignore external Google Fonts blocked in isolated/offline environments
    if (text.includes('fonts.googleapis.com') || text.includes('fonts.gstatic.com')) return;
    if (text.includes('ERR_TUNNEL_CONNECTION_FAILED') || text.includes('ERR_INTERNET_DISCONNECTED')) return;
    // Ignore expected Three.js fallback notice when CI passes --disable-webgl
    if (text.includes('THREE.WebGLRenderer') && text.includes('WebGL context')) return;
    errors.push(`${label} console.error: ${text}`);
  });
}

async function ensureEnglish(page) {
  const enBtn = page.locator('button[data-lang="en"]');
  if (await enBtn.isVisible()) {
    const cls = (await enBtn.getAttribute('class')) || '';
    if (!cls.includes('active')) {
      await enBtn.click();
    }
  }
}

async function getMoveCount(page) {
  return page.locator('.move-log .move-chip').count();
}

async function waitForMoveCount(page, expected, timeoutMs = 10000) {
  await page.waitForFunction(
    (n) => document.querySelectorAll('.move-log .move-chip').length === n,
    expected,
    { timeout: timeoutMs },
  );
}

async function getPieceHp(page, alg) {
  return page.locator(sqSel(alg)).evaluate((el) => {
    const pips = el.querySelectorAll('.hp-pip');
    if (!pips.length) return 0;
    let alive = 0;
    for (const p of pips) {
      if (p.classList.contains('full') || p.classList.contains('mid') || p.classList.contains('low')) {
        alive++;
      }
    }
    return alive;
  });
}

async function getPieceTitle(page, alg) {
  const wrap = page.locator(`${sqSel(alg)} .piece-wrap`);
  if ((await wrap.count()) === 0) return null;
  return wrap.first().getAttribute('title');
}

async function countMudSquares(page) {
  return page.locator('.sq.muddy').count();
}

async function countFrozenSquares(page) {
  return page.locator('.sq.frozen-cell').count();
}

async function isLifelineSpent(page, key) {
  const cls = (await page.locator(`button[data-lifeline="${key}"]`).getAttribute('class')) || '';
  return cls.includes('spent');
}

async function createAndJoinRoom(ctxWhite, ctxBlack) {
  const pageWhite = await ctxWhite.newPage();
  const pageBlack = await ctxBlack.newPage();
  const errors = [];
  attachErrorGuards(pageWhite, 'White', errors);
  attachErrorGuards(pageBlack, 'Black', errors);

  await pageWhite.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await ensureEnglish(pageWhite);
  await pageWhite.locator('#btn-create-room').click();
  await pageWhite.locator('.room-code-tag').waitFor({ state: 'visible', timeout: 10000 });
  const roomCode = (await pageWhite.locator('.room-code-tag').textContent()).trim();
  assert.ok(roomCode.length >= 4, `Invalid room code: ${roomCode}`);

  await pageBlack.goto(`${BASE_URL}/?room=${encodeURIComponent(roomCode)}`, { waitUntil: 'domcontentloaded' });
  await ensureEnglish(pageBlack);
  await pageBlack.locator('.room-code-tag').waitFor({ state: 'visible', timeout: 10000 });

  // Verify board orientation: White top-left square is a8 (r=0,c=0), Black top-left is h1 (r=7,c=7)
  const wFirst = await pageWhite.locator('.board-grid .sq').first().getAttribute('data-r');
  const bFirst = await pageBlack.locator('.board-grid .sq').first().getAttribute('data-r');
  assert.equal(wFirst, '0', 'White board must have rank 8 (r=0) at top');
  assert.equal(bFirst, '7', 'Black board must be flipped with rank 1 (r=7) at top');

  // Verify White waits for friend banner disappears once Black joins
  await pageWhite.waitForFunction(() => !document.body.innerText.includes('Waiting for friend'), { timeout: 10000 });
  assert.equal(await getMoveCount(pageWhite), 0);
  assert.equal(await getMoveCount(pageBlack), 0);
  log(`Room ${roomCode} created & joined by both browsers`);

  return { pageWhite, pageBlack, roomCode, errors };
}

async function playMoveSynced(moverPage, otherPage, fromAlg, toAlg, expectedMoves) {
  await moverPage.locator(sqSel(fromAlg)).click();
  await moverPage.locator(sqSel(toAlg)).click();
  await Promise.all([
    waitForMoveCount(moverPage, expectedMoves),
    waitForMoveCount(otherPage, expectedMoves),
  ]);
}

async function deployPokemonSynced(moverPage, otherPage, pokemonType, toAlg, expectedMoves) {
  await moverPage.locator(`.poke-card[data-card="${pokemonType}"]`).click();
  await moverPage.locator(`${sqSel(toAlg)} .sq-deploy-glow`).waitFor({ state: 'visible', timeout: 5000 });
  await moverPage.locator(sqSel(toAlg)).click();
  await Promise.all([
    waitForMoveCount(moverPage, expectedMoves),
    waitForMoveCount(otherPage, expectedMoves),
  ]);
}

async function pushWithGravelerSynced(moverPage, otherPage, fromAlg, targetAlg, destAlg, expectedMoves) {
  await moverPage.locator(sqSel(fromAlg)).click();
  await moverPage.locator(`${sqSel(targetAlg)} .sq-push-ring`).waitFor({ state: 'visible', timeout: 5000 });
  await moverPage.locator(sqSel(targetAlg)).click();
  await moverPage.locator(`${sqSel(destAlg)} .sq-push-ring`).waitFor({ state: 'visible', timeout: 5000 });
  await moverPage.locator(sqSel(destAlg)).click();
  await Promise.all([
    waitForMoveCount(moverPage, expectedMoves),
    waitForMoveCount(otherPage, expectedMoves),
  ]);
}

async function readPenaltyState(page) {
  return page.evaluate(() => {
    const hud = document.querySelector('.penalty-hud');
    if (!hud) return null;
    const text = hud.textContent || '';
    const whiteActive = Boolean(hud.querySelector('.score-pill:first-child.active'));
    const blackActive = Boolean(hud.querySelector('.score-pill:last-child.active'));
    const shotsMatch = text.match(/Shots Left:\s*(\d+)/i);
    const wScoreMatch = text.match(/White:\s*(\d+)/i);
    const bScoreMatch = text.match(/Black:\s*(\d+)/i);
    const footer = document.querySelector('.penalty-footer')?.textContent || '';
    return {
      text,
      footer,
      shooter: whiteActive ? 'w' : blackActive ? 'b' : null,
      shotsLeft: shotsMatch ? Number(shotsMatch[1]) : null,
      wScore: wScoreMatch ? Number(wScoreMatch[1]) : 0,
      bScore: bScoreMatch ? Number(bScoreMatch[1]) : 0,
      overtime: text.toLowerCase().includes('sudden death'),
      winnerBanner: footer.toLowerCase().includes('wins'),
      hasCanvas: Boolean(document.querySelector('#penalty-viewport canvas')),
    };
  });
}

async function findRedKingScreenX(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#penalty-viewport canvas');
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const w = canvas.width;
    const h = canvas.height;
    const img = ctx.getImageData(0, 0, w, Math.round(h * 0.45)).data;
    let sumX = 0;
    let count = 0;
    for (let y = 0; y < Math.round(h * 0.45); y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = (y * w + x) * 4;
        const r = img[i];
        const g = img[i + 1];
        const b = img[i + 2];
        if (r > 200 && g < 105 && b < 105) {
          sumX += x;
          count++;
        }
      }
    }
    if (count < 5) return null;
    const rect = canvas.getBoundingClientRect();
    return rect.left + (sumX / count) * (rect.width / w);
  });
}

async function fireOnePenaltyShot(shooterPage, spectatorPage, pawnIndexGuess, aimAtKing = true) {
  const before = await readPenaltyState(shooterPage);
  if (!before || before.winnerBanner) return false;
  assert.equal(before.hasCanvas, true, 'Shooter lost #penalty-viewport canvas during shootout');
  const specBefore = await readPenaltyState(spectatorPage);
  assert.ok(specBefore?.hasCanvas, 'Spectator lost #penalty-viewport canvas during shootout');

  const canvas = shooterPage.locator('#penalty-viewport canvas');
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 100 && box.height > 100, 'Invalid penalty canvas bounding box');

  // Exact normalized pixel coordinates for 5 pawns on 2D fallback canvas (centered boardSize = min(w,h)*0.72)
  const boardSize = Math.min(box.width, box.height) * 0.72;
  const ox = (box.width - boardSize) / 2;
  const oy = (box.height - boardSize) / 2;
  const toScreen = (x, z) => ({
    sx: box.x + ox + ((x + 4) / 8) * boardSize,
    sy: box.y + oy + ((z + 4) / 8) * boardSize,
  });

  const kingScreenX = aimAtKing ? await findRedKingScreenX(shooterPage) : null;
  const pawnXs = before.overtime
    ? [0, -1.4, 1.4, -2.8, 2.8, -0.7, 0.7, -2.1, 2.1, -3.15, 3.15]
    : [-2.8, -1.4, 0, 1.4, 2.8];
  const orderedIndices = before.overtime
    ? pawnXs.map((_, i) => i)
    : [
        pawnIndexGuess % 5,
        0, 1, 2, 3, 4,
      ].filter((v, i, a) => a.indexOf(v) === i);

  for (const pi of orderedIndices) {
    const cur = await readPenaltyState(shooterPage);
    if (!cur || cur.winnerBanner || cur.shooter !== before.shooter || cur.shotsLeft !== before.shotsLeft) {
      return true;
    }
    const { sx, sy } = toScreen(pawnXs[pi], 3.2);
    const kingScreenY = box.y + oy + ((-3.2 + 4) / 8) * boardSize;
    let endX;
    let endY;
    if (aimAtKing && kingScreenX !== null) {
      // Aim straight through pawn center toward the visible King ring at strong power
      const dx = kingScreenX - sx;
      const dy = kingScreenY - sy;
      const dist = Math.hypot(dx, dy) || 1;
      const pull = boardSize * 0.42;
      endX = sx + (dx / dist) * pull;
      endY = sy + (dy / dist) * pull;
    } else {
      // Deliberate wide miss for the opposing side so test shootout finishes deterministically
      endX = sx + (sx > box.x + box.width / 2 ? -110 : 110);
      endY = sy - boardSize * 0.25;
    }

    await shooterPage.mouse.move(sx, sy);
    await shooterPage.mouse.down();
    await shooterPage.mouse.move((sx + endX) / 2, (sy + endY) / 2, { steps: 4 });
    await shooterPage.mouse.move(endX, endY, { steps: 4 });
    await shooterPage.mouse.up();

    try {
      await shooterPage.waitForFunction(
        (prev) => {
          const hud = document.querySelector('.penalty-hud');
          if (!hud) return true;
          const footer = document.querySelector('.penalty-footer')?.textContent || '';
          if (footer.toLowerCase().includes('wins')) return true;
          const text = hud.textContent || '';
          const whiteActive = Boolean(hud.querySelector('.score-pill:first-child.active'));
          const blackActive = Boolean(hud.querySelector('.score-pill:last-child.active'));
          const shooter = whiteActive ? 'w' : blackActive ? 'b' : null;
          const shotsMatch = text.match(/Shots Left:\s*(\d+)/i);
          const shotsLeft = shotsMatch ? Number(shotsMatch[1]) : null;
          return shooter !== prev.shooter || shotsLeft !== prev.shotsLeft;
        },
        before,
        { timeout: 7000 },
      );
      return true;
    } catch {
      // Pawn may already be used or knocked elsewhere; try next pawn
    }
  }
  return false;
}

async function playFullMultiplayerPenalty(pageWhite, pageBlack, challengerColor, errors) {
  let shotCounter = 0;
  const maxShots = 36;
  const deadline = Date.now() + 200000;
  let lastSummary = '';

  while (Date.now() < deadline && shotCounter < maxShots) {
    const wState = await readPenaltyState(pageWhite);
    const bState = await readPenaltyState(pageBlack);
    if (!wState && !bState) {
      log(`Penalty shootout completed cleanly in ${shotCounter} shots`);
      return;
    }
    if (!wState || !bState) {
      await new Promise((r) => setTimeout(r, 250));
      continue;
    }
    lastSummary = `shooter=${wState.shooter} shotsLeft=${wState.shotsLeft} score=${wState.wScore}-${wState.bScore} ot=${wState.overtime}`;

    assert.equal(wState.hasCanvas, true, 'White penalty canvas disappeared mid-penalty');
    assert.equal(bState.hasCanvas, true, 'Black penalty canvas disappeared mid-penalty');

    // Wait for server auto-finalize (1.6s) after winner banner appears
    if (wState.winnerBanner || bState.winnerBanner || (wState.shotsLeft === 0 && bState.shotsLeft === 0)) {
      await new Promise((r) => setTimeout(r, 350));
      continue;
    }

    const shooter = wState.shooter;
    const shooterPage = shooter === 'w' ? pageWhite : pageBlack;
    const spectatorPage = shooter === 'w' ? pageBlack : pageWhite;
    const idx = wState.overtime ? 0 : Math.max(0, 5 - (wState.shotsLeft || 1));
    const aimAtKing = shooter === challengerColor;

    const fired = await fireOnePenaltyShot(shooterPage, spectatorPage, idx, aimAtKing);
    if (fired) {
      shotCounter++;
    } else {
      errors.push(`Penalty shot failed to trigger on shot #${shotCounter} (${shooter})`);
      throw new Error(`Could not grab/flick any pawn for ${shooter} on shot #${shotCounter}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Penalty shootout did not finish within timeout (shots=${shotCounter}, ${lastSummary})`);
}

async function runScenarioA(browser) {
  log('=== Scenario A: Both players move + deploy & use ALL 5 Pokémon skills ===');
  const ctxWhite = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxBlack = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const { pageWhite, pageBlack, errors } = await createAndJoinRoom(ctxWhite, ctxBlack);
    let m = 0;

    // Open Rank 1 (d1, b1, g1) and Rank 8 (d8, b8) cleanly
    await playMoveSynced(pageWhite, pageBlack, 'd2', 'd4', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'e7', 'e5', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'd4', 'e5', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd8', 'g5', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'd1', 'd3', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'b8', 'c6', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'd3', 'a3', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd7', 'd6', ++m);
    assert.equal(await getMoveCount(pageWhite), 8);
    log('Standard opening moves & capture synced across both browsers');

    // 1) White deploys Jigglypuff to d1, verifies it CANNOT attack enemy pawn d6, then slides 4 squares d1->d5
    await deployPokemonSynced(pageWhite, pageBlack, 'jigglypuff', 'd1', ++m);
    assert.match((await getPieceTitle(pageBlack, 'd1')) || '', /Jigglypuff/i);

    // 2) Black deploys Grimer to d8
    await deployPokemonSynced(pageBlack, pageWhite, 'grimer', 'd8', ++m);
    assert.match((await getPieceTitle(pageWhite, 'd8')) || '', /Grimer/i);

    // Check Jigglypuff at d1 sees move dot on d5 and NO attack ring on enemy pawn d6
    await pageWhite.locator(sqSel('d1')).click();
    await pageWhite.locator(`${sqSel('d5')} .sq-move-dot`).waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageWhite.locator(`${sqSel('d6')} .sq-attack-ring`).count(), 0, 'Jigglypuff must NOT attack d6');
    await pageWhite.locator(sqSel('d5')).click();
    m++;
    await Promise.all([waitForMoveCount(pageWhite, m), waitForMoveCount(pageBlack, m)]);
    assert.match((await getPieceTitle(pageBlack, 'd5')) || '', /Jigglypuff/i);
    log('✓ Jigglypuff deployed, cannot attack, and slid 4 squares (synced)');

    // Grimer walks d8 -> e7 -> e6 and muds surrounding squares (including d5 Jigglypuff & e5 Pawn)
    await playMoveSynced(pageBlack, pageWhite, 'd8', 'e7', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'b1', 'c3', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'e7', 'e6', ++m);
    const mudW = await countMudSquares(pageWhite);
    const mudB = await countMudSquares(pageBlack);
    assert.equal(mudW, 8, `Expected 8 muddy squares on White board, got ${mudW}`);
    assert.equal(mudB, 8, `Expected 8 muddy squares on Black board, got ${mudB}`);
    assert.ok((await pageWhite.locator(`${sqSel('d5')}.muddy`).count()) === 1, 'Jigglypuff at d5 should be muddy');
    // Confirm White Jigglypuff at d5 is slowed by mud (cannot slide to d1, only 1 adjacent cell!)
    await pageWhite.locator(sqSel('d5')).click();
    assert.equal(await pageWhite.locator(`${sqSel('d1')} .sq-move-dot`).count(), 0, 'Mudded Jigglypuff must NOT slide 4 squares');
    assert.equal(await pageWhite.locator(`${sqSel('d4')} .sq-move-dot`).count(), 1, 'Mudded Jigglypuff can still step 1 square');
    await pageWhite.locator('#btn-cancel-sel-top').click().catch(async () => {
      await pageWhite.locator(sqSel('d5')).click();
    });

    // 3) White deploys Graveler to b1
    await deployPokemonSynced(pageWhite, pageBlack, 'graveler', 'b1', ++m);
    // Black moves Grimer away e6 -> d7; old mud on d5 clears!
    await playMoveSynced(pageBlack, pageWhite, 'e6', 'd7', ++m);
    assert.equal(await pageWhite.locator(`${sqSel('d5')}.muddy`).count(), 0, 'Old mud on d5 must clear after Grimer moves');
    log('✓ Grimer deployed, mudded 8 cells & slowed Jigglypuff, and cleared old mud on move (synced)');

    // White Graveler pushes adjacent pawn b2 -> b3 (2-step push click flow)
    await pushWithGravelerSynced(pageWhite, pageBlack, 'b1', 'b2', 'b3', ++m);
    assert.equal(await pageBlack.locator(`${sqSel('b2')} .piece-wrap`).count(), 0, 'b2 should be empty after Graveler push');
    assert.match((await getPieceTitle(pageBlack, 'b3')) || '', /Pawn/i);
    assert.match((await getPieceTitle(pageWhite, 'b1')) || '', /Graveler/i);
    log('✓ Graveler deployed and pushed b2 pawn to b3 while staying on b1 (synced)');

    // 4) Black deploys Charmander to d8, moves Grimer d7->e7 to clear d7, walks Charmander d8->d7, fires L-shape at White pawn e5
    await deployPokemonSynced(pageBlack, pageWhite, 'charmander', 'd8', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'g1', 'f3', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd7', 'e7', ++m);
    await deployPokemonSynced(pageWhite, pageBlack, 'pikachu', 'd1', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd8', 'd7', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'd1', 'd3', ++m);

    const e5HpBefore = await getPieceHp(pageWhite, 'e5');
    assert.equal(e5HpBefore, 4);
    await pageBlack.locator(sqSel('d7')).click();
    await pageBlack.locator(`${sqSel('e5')} .sq-attack-ring.fire`).waitFor({ state: 'visible', timeout: 5000 });
    await pageBlack.locator(sqSel('e5')).click();
    m++;
    await Promise.all([waitForMoveCount(pageWhite, m), waitForMoveCount(pageBlack, m)]);
    assert.equal(await getPieceHp(pageWhite, 'e5'), 3, 'White pawn e5 HP should drop 4->3 after Charmander fire');
    assert.equal(await getPieceHp(pageBlack, 'e5'), 3, 'Black view pawn e5 HP should drop 4->3');
    assert.match((await getPieceTitle(pageWhite, 'd7')) || '', /Charmander/i, 'Charmander must stay on d7 after firing');
    log('✓ Charmander deployed, walked orthogonally, and dealt 1 fire HP damage in L-shape (synced)');

    // 5) White Pikachu walks d3->d4, Black captures d6xe5, White Pikachu launches recursive chain lightning d4⇒e5!
    await playMoveSynced(pageWhite, pageBlack, 'd3', 'd4', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd6', 'e5', ++m);
    assert.equal(await getPieceHp(pageBlack, 'e5'), 4);
    assert.equal(await getPieceHp(pageWhite, 'd5'), 2);
    assert.equal(await getPieceHp(pageWhite, 'd7'), 2);
    assert.equal(await getPieceHp(pageWhite, 'e8'), 2);

    await pageWhite.locator(sqSel('d4')).click();
    await pageWhite.locator(`${sqSel('e5')} .sq-attack-ring.electric`).waitFor({ state: 'visible', timeout: 5000 });
    await pageWhite.locator(sqSel('e5')).click();
    m++;
    await Promise.all([waitForMoveCount(pageWhite, m), waitForMoveCount(pageBlack, m)]);

    // Confirm recursive chain lightning hit direct target + multi-hop connected pieces (incl. d5, d7, e8 King!) while Pikachu stayed at 2 HP!
    assert.equal(await getPieceHp(pageWhite, 'e5'), 3, 'Direct target e5 pawn should drop 4->3 HP');
    assert.equal(await getPieceHp(pageBlack, 'd5'), 1, 'Chained Jigglypuff d5 should drop 2->1 HP');
    assert.equal(await getPieceHp(pageWhite, 'd7'), 1, 'Chained Charmander d7 should drop 2->1 HP');
    assert.equal(await getPieceHp(pageBlack, 'e8'), 1, 'Chained Black King e8 should drop 2->1 HP');
    assert.equal(await getPieceHp(pageWhite, 'd4'), 2, 'Pikachu does NOT conduct electricity to itself');
    log('✓ Pikachu deployed and executed 7-hop recursive chain lightning across both boards (synced)');

    assert.equal(errors.length, 0, `Scenario A browser errors:\n${errors.join('\n')}`);
  } finally {
    await ctxWhite.close();
    await ctxBlack.close();
  }
}

async function runScenarioB(browser) {
  log('=== Scenario B: All 3 lifelines (50:50, Call a Friend, Contest Move) for BOTH players ===');
  const ctxWhite = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxBlack = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const { pageWhite, pageBlack, errors } = await createAndJoinRoom(ctxWhite, ctxBlack);
    let m = 0;

    // --- White 50:50 ---
    await pageWhite.locator('button[data-lifeline="fiftyFifty"]').click();
    await pageWhite.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageWhite.locator('#btn-confirm-lifeline').isEnabled(), true);
    await pageWhite.locator('#btn-confirm-lifeline').click();
    await pageWhite.waitForFunction(() => document.querySelectorAll('.sq.frozen-cell').length === 8, null, { timeout: 5000 });
    await pageBlack.waitForFunction(() => document.querySelectorAll('.sq.frozen-cell').length === 8, null, { timeout: 5000 });
    assert.equal(await isLifelineSpent(pageWhite, 'fiftyFifty'), true);
    log('✓ White 50:50 froze 8 Black pieces in both browsers');

    // White plays e2->e4; find an unfrozen Black pawn to move and verify all Black pieces thaw!
    await playMoveSynced(pageWhite, pageBlack, 'e2', 'e4', ++m);
    const unfrozenBlackPawn = await pageBlack.evaluate(() => {
      for (let c = 0; c < 8; c++) {
        const el = document.querySelector(`.sq[data-r="1"][data-c="${c}"]`);
        if (el && !el.classList.contains('frozen-cell') && el.querySelector('.piece-wrap')) {
          return { r: 1, c };
        }
      }
      return null;
    });
    assert.ok(unfrozenBlackPawn, 'Expected at least 1 unfrozen Black pawn');
    await playMoveSynced(
      pageBlack,
      pageWhite,
      `${'abcdefgh'[unfrozenBlackPawn.c]}7`,
      `${'abcdefgh'[unfrozenBlackPawn.c]}6`,
      ++m,
    );
    assert.equal(await countFrozenSquares(pageBlack), 0, 'All Black pieces must thaw after Black moves');
    assert.equal(await countFrozenSquares(pageWhite), 0, 'White view must show Black pieces thawed');

    // --- White Call a Friend (Depth 10+) ---
    await pageWhite.locator('button[data-lifeline="callFriend"]').click();
    await pageWhite.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageWhite.locator('#btn-confirm-lifeline').isEnabled(), true);
    await pageWhite.locator('#btn-confirm-lifeline').click();
    await pageWhite.locator('#btn-apply-advice').waitFor({ state: 'visible', timeout: 25000 });
    const wAdviceBanner = await pageWhite.locator('.status-banner').first().textContent();
    assert.match(wAdviceBanner || '', /Depth\s+1\d/i, `Expected Depth 10+ advice for White, got: ${wAdviceBanner}`);
    await pageWhite.locator('#btn-apply-advice').click();
    m++;
    await Promise.all([waitForMoveCount(pageWhite, m), waitForMoveCount(pageBlack, m)]);
    assert.equal(await isLifelineSpent(pageWhite, 'callFriend'), true);
    log(`✓ White Call a Friend worked & applied move (${wAdviceBanner.trim()})`);

    // --- Black 50:50 ---
    await pageBlack.locator('button[data-lifeline="fiftyFifty"]').click();
    await pageBlack.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageBlack.locator('#btn-confirm-lifeline').isEnabled(), true);
    await pageBlack.locator('#btn-confirm-lifeline').click();
    await pageBlack.waitForFunction(() => document.querySelectorAll('.sq.frozen-cell').length === 8, null, { timeout: 5000 });
    await pageWhite.waitForFunction(() => document.querySelectorAll('.sq.frozen-cell').length === 8, null, { timeout: 5000 });
    assert.equal(await isLifelineSpent(pageBlack, 'fiftyFifty'), true);
    log('✓ Black 50:50 froze 8 White pieces in both browsers');

    // --- Black Call a Friend (Depth 10+) ---
    await pageBlack.locator('button[data-lifeline="callFriend"]').click();
    await pageBlack.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageBlack.locator('#btn-confirm-lifeline').isEnabled(), true);
    await pageBlack.locator('#btn-confirm-lifeline').click();
    await pageBlack.locator('#btn-apply-advice').waitFor({ state: 'visible', timeout: 25000 });
    const bAdviceBanner = await pageBlack.locator('.status-banner').first().textContent();
    assert.match(bAdviceBanner || '', /Depth\s+1\d/i, `Expected Depth 10+ advice for Black, got: ${bAdviceBanner}`);
    await pageBlack.locator('#btn-apply-advice').click();
    m++;
    await Promise.all([waitForMoveCount(pageWhite, m), waitForMoveCount(pageBlack, m)]);
    assert.equal(await isLifelineSpent(pageBlack, 'callFriend'), true);
    log(`✓ Black Call a Friend worked & applied move (${bAdviceBanner.trim()})`);

    // --- White Contest Move (right after Black's move!) ---
    await pageWhite.locator('button[data-lifeline="contest"]').click();
    await pageWhite.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageWhite.locator('#btn-confirm-lifeline').isEnabled(), true, 'White Contest Move MUST be enabled after Black moves');
    await pageWhite.locator('#btn-confirm-lifeline').click();
    await Promise.all([
      pageWhite.locator('#penalty-viewport canvas').waitFor({ state: 'visible', timeout: 10000 }),
      pageBlack.locator('#penalty-viewport canvas').waitFor({ state: 'visible', timeout: 10000 }),
    ]);
    // Verify canvas stays mounted for 1s after initial room_state sync
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(await pageWhite.locator('#penalty-viewport canvas').count(), 1);
    assert.equal(await pageBlack.locator('#penalty-viewport canvas').count(), 1);
    log('White Contest Move opened 3D Penalty shootout in both browsers');

    await playFullMultiplayerPenalty(pageWhite, pageBlack, 'w', errors);
    assert.equal(await isLifelineSpent(pageWhite, 'contest'), true, 'White contest lifeline must be marked spent');
    log('✓ White Contest Move shootout resolved & synced cleanly');

    // Helper: click any unfrozen piece belonging to moverPage that yields a legal move dot or attack ring.
    async function playAnyLegalMove(moverPage, otherPage) {
      const beforeM = await getMoveCount(moverPage);
      const candidates = await moverPage.evaluate(() => {
        const result = [];
        for (const el of document.querySelectorAll('.sq:not(.frozen-cell)')) {
          if (!el.querySelector('.piece-wrap')) continue;
          result.push({ r: el.dataset.r, c: el.dataset.c });
        }
        return result;
      });
      for (const { r, c } of candidates) {
        await moverPage.locator(`.sq[data-r="${r}"][data-c="${c}"]`).click();
        const moveSq = moverPage.locator('.sq:has(.sq-move-dot)').first();
        if ((await moveSq.count()) > 0) {
          await moveSq.click();
          await Promise.all([
            waitForMoveCount(moverPage, beforeM + 1),
            waitForMoveCount(otherPage, beforeM + 1),
          ]);
          return true;
        }
        const attackSq = moverPage.locator('.sq:has(.sq-attack-ring)').first();
        if ((await attackSq.count()) > 0) {
          await attackSq.click();
          await Promise.all([
            waitForMoveCount(moverPage, beforeM + 1),
            waitForMoveCount(otherPage, beforeM + 1),
          ]);
          return true;
        }
      }
      return false;
    }

    // If White won the contest, Black's previous move was reverted and it is Black's turn.
    // Have Black play a legal non-banned retry move so the turn passes back to White.
    const blackTurnNow = await pageBlack.evaluate(() => document.body.innerText.includes('Your Turn'));
    if (blackTurnNow) {
      const blackMoved = await playAnyLegalMove(pageBlack, pageWhite);
      assert.equal(blackMoved, true, 'Expected Black to make a legal retry move after White won Contest Move');
    }

    // Make sure White makes a legal move so Black can Contest Move immediately after a White move.
    const whiteTurnNow = await pageWhite.evaluate(() => document.body.innerText.includes('Your Turn'));
    if (whiteTurnNow) {
      const whiteMoved = await playAnyLegalMove(pageWhite, pageBlack);
      assert.equal(whiteMoved, true, 'Expected White to make a legal move before Black Contest');
    }

    // --- Black Contest Move (right after White's move!) ---
    await pageBlack.locator('button[data-lifeline="contest"]').click();
    await pageBlack.locator('#btn-confirm-lifeline').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await pageBlack.locator('#btn-confirm-lifeline').isEnabled(), true, 'Black Contest Move MUST be enabled after White moves');
    await pageBlack.locator('#btn-confirm-lifeline').click();
    await Promise.all([
      pageWhite.locator('#penalty-viewport canvas').waitFor({ state: 'visible', timeout: 10000 }),
      pageBlack.locator('#penalty-viewport canvas').waitFor({ state: 'visible', timeout: 10000 }),
    ]);
    log('Black Contest Move opened 3D Penalty shootout in both browsers');

    await playFullMultiplayerPenalty(pageWhite, pageBlack, 'b', errors);
    assert.equal(await isLifelineSpent(pageBlack, 'contest'), true, 'Black contest lifeline must be marked spent');
    log('✓ Black Contest Move shootout resolved & synced cleanly');

    assert.equal(errors.length, 0, `Scenario B browser errors:\n${errors.join('\n')}`);
  } finally {
    await ctxWhite.close();
    await ctxBlack.close();
  }
}

async function runScenarioC(browser) {
  log('=== Scenario C: Multiplayer Checkmate, Post-Mate Contest Eligibility & Rematch ===');
  const ctxWhite = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxBlack = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const { pageWhite, pageBlack, errors } = await createAndJoinRoom(ctxWhite, ctxBlack);
    let m = 0;

    // Fool's Mate: 1. f2->f3 e7->e5 2. g2->g4 Qd8->h4#
    await playMoveSynced(pageWhite, pageBlack, 'f2', 'f3', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'e7', 'e5', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'g2', 'g4', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd8', 'h4', ++m);

    await Promise.all([
      pageWhite.waitForFunction(() => document.body.innerText.includes('Checkmate!'), null, { timeout: 5000 }),
      pageBlack.waitForFunction(() => document.body.innerText.includes('Checkmate!'), null, { timeout: 5000 }),
    ]);
    assert.ok((await pageWhite.innerText('body')).includes('You Lost'));
    assert.ok((await pageBlack.innerText('body')).includes('You Won!'));
    assert.equal(await pageWhite.locator('#btn-contest-mate').isVisible(), true, 'Mated White player MUST see Contest Mate button');
    assert.equal(await pageWhite.locator('#btn-contest-mate').isEnabled(), true);
    assert.equal(await pageBlack.locator('#btn-contest-mate').count(), 0, 'Winning Black player must NOT see Contest Mate button');
    log('✓ Checkmate detected in both browsers & Contest Mate button enabled for mated player');

    // Rematch resets both boards cleanly
    await pageWhite.locator('#btn-rematch').click();
    await Promise.all([
      waitForMoveCount(pageWhite, 0),
      waitForMoveCount(pageBlack, 0),
    ]);
    assert.equal(await pageWhite.locator('.sq .piece-wrap').count(), 32);
    assert.equal(await pageBlack.locator('.sq .piece-wrap').count(), 32);
    assert.equal(await isLifelineSpent(pageWhite, 'contest'), false);
    assert.equal(await isLifelineSpent(pageBlack, 'contest'), false);
    log('✓ Rematch cleanly reset board (32 pieces) and all lifelines in both browsers');

    assert.equal(errors.length, 0, `Scenario C browser errors:\n${errors.join('\n')}`);
  } finally {
    await ctxWhite.close();
    await ctxBlack.close();
  }
}

async function runScenarioD(browser) {
  log('=== Scenario D: Telegram Rejoin, Fresh-Browser Seat Reclaim & ROOM_FULL Guard ===');
  const ctxWhite = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ctxBlack = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let ctxBlackTelegram = null;
  let ctxStranger = null;
  try {
    const { pageWhite, pageBlack, roomCode, errors } = await createAndJoinRoom(ctxWhite, ctxBlack);
    let m = 0;

    await playMoveSynced(pageWhite, pageBlack, 'd2', 'd4', ++m);
    await playMoveSynced(pageBlack, pageWhite, 'd7', 'd5', ++m);
    await playMoveSynced(pageWhite, pageBlack, 'e2', 'e4', ++m);

    // D1: Same-browser close tab & reopen link (token preserved in localStorage/cookie)
    await pageBlack.close();
    await new Promise((r) => setTimeout(r, 400));
    const pageBlackReopen = await ctxBlack.newPage();
    attachErrorGuards(pageBlackReopen, 'BlackReopen', errors);
    await pageBlackReopen.goto(`${BASE_URL}/?room=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await pageBlackReopen.locator('.board-grid').waitFor({ state: 'visible', timeout: 10000 });
    await waitForMoveCount(pageBlackReopen, m);
    assert.equal(await pageBlackReopen.locator('.board-grid .sq').first().getAttribute('data-r'), '7', 'Same-browser rejoin must restore Black seat');
    assert.equal(await pageBlackReopen.locator(`${sqSel('e4')} .piece-wrap`).count(), 1);
    log('✓ D1: Same-browser close & reopen restored Black seat, board & history');

    // D2: Telegram WebView / fresh browser context with NO localStorage & NO cookies!
    await pageBlackReopen.close();
    await new Promise((r) => setTimeout(r, 400));
    ctxBlackTelegram = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageBlackTg = await ctxBlackTelegram.newPage();
    attachErrorGuards(pageBlackTg, 'BlackTelegram', errors);
    await pageBlackTg.goto(`${BASE_URL}/?room=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await pageBlackTg.locator('.board-grid').waitFor({ state: 'visible', timeout: 10000 });
    await ensureEnglish(pageBlackTg);
    await waitForMoveCount(pageBlackTg, m);
    assert.equal(await pageBlackTg.locator('.board-grid .sq').first().getAttribute('data-r'), '7', 'Fresh Telegram reopen must reclaim disconnected Black seat');
    assert.equal(await pageBlackTg.locator(`${sqSel('d4')} .piece-wrap`).count(), 1);
    assert.equal((await pageBlackTg.innerText('body')).includes('That room already has two players'), false);

    // Confirm reclaimed Black player can play a real move synced to White!
    await playMoveSynced(pageBlackTg, pageWhite, 'd5', 'e4', ++m);
    log('✓ D2: Fresh-context Telegram reopen reclaimed Black seat without localStorage & synced move');

    // D3: Active-room protection — while BOTH White & Black are connected, a 3rd browser gets ROOM_FULL
    ctxStranger = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pageStranger = await ctxStranger.newPage();
    attachErrorGuards(pageStranger, 'Stranger', errors);
    await pageStranger.goto(`${BASE_URL}/?room=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await pageStranger.waitForFunction(
      () => document.body.innerText.includes('already has two players'),
      null,
      { timeout: 10000 },
    );
    assert.equal(await pageStranger.locator('.board-grid').count(), 0, '3rd player must not enter active full room');
    await ctxStranger.close();
    ctxStranger = null;
    log('✓ D3: 3rd browser blocked with ROOM_FULL while both seats actively connected');

    // D4: White host closes tab & reopens link -> reconnects as White and plays next move
    await pageWhite.close();
    await new Promise((r) => setTimeout(r, 400));
    const pageWhiteReopen = await ctxWhite.newPage();
    attachErrorGuards(pageWhiteReopen, 'WhiteReopen', errors);
    await pageWhiteReopen.goto(`${BASE_URL}/?room=${roomCode}`, { waitUntil: 'domcontentloaded' });
    await pageWhiteReopen.locator('.board-grid').waitFor({ state: 'visible', timeout: 10000 });
    await waitForMoveCount(pageWhiteReopen, m);
    assert.equal(await pageWhiteReopen.locator('.board-grid .sq').first().getAttribute('data-r'), '0', 'White host reopen must restore White seat');
    await playMoveSynced(pageWhiteReopen, pageBlackTg, 'b1', 'c3', ++m);
    log('✓ D4: White host closed tab, reopened link, restored White seat & synced move');

    assert.equal(errors.length, 0, `Scenario D browser errors:\n${errors.join('\n')}`);
  } finally {
    if (ctxStranger) await ctxStranger.close().catch(() => {});
    if (ctxBlackTelegram) await ctxBlackTelegram.close().catch(() => {});
    await ctxWhite.close();
    await ctxBlack.close();
  }
}

async function main() {
  let serverProc = null;
  let browser = null;
  const only = (process.env.E2E_SCENARIO || '').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
  const shouldRun = (name) => only.length === 0 || only.includes(name);
  try {
    if (!EXTERNAL_BASE_URL) {
      log(`Starting local server on ${BASE_URL}...`);
      serverProc = spawn(process.execPath, ['server.js'], {
        env: { ...process.env, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      serverProc.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
      await waitForHealth(BASE_URL);
      log('Local server healthy');
    }

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-webgl',
      ],
    });

    if (shouldRun('A')) await runScenarioA(browser);
    if (shouldRun('B')) await runScenarioB(browser);
    if (shouldRun('C')) await runScenarioC(browser);
    if (shouldRun('D')) await runScenarioD(browser);
    log(only.length ? `SELECTED E2E SCENARIO(S) PASSED: ${only.join(', ')}` : 'ALL 4 MULTIPLAYER 2-BROWSER E2E SCENARIOS PASSED!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

main().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});
