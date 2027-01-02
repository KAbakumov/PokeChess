/**
 * Pure, isomorphic chess + penalty turn clock module.
 * Shared across server.js, roomStore.js, browser UI (src/main.js), and unit tests.
 *
 * Key guarantees:
 * - Four presets: speedrun (1m), blitz (3m), five (5m), normal (10m).
 * - Uses `runningSince` (may be in the future during animation delays) so the
 *   timer NEVER ticks while piece move animations, penalty shot physics, or
 *   batch transitions are playing.
 */

export const TIME_CONTROLS = {
  speedrun: { id: 'speedrun', ms: 60_000, minutes: 1, icon: '⚡' },
  blitz: { id: 'blitz', ms: 180_000, minutes: 3, icon: '🔥' },
  five: { id: 'five', ms: 300_000, minutes: 5, icon: '⏱' },
  normal: { id: 'normal', ms: 600_000, minutes: 10, icon: '♟' },
};

export const TIME_CONTROL_ORDER = ['speedrun', 'blitz', 'five', 'normal'];
export const DEFAULT_TIME_CONTROL = 'normal';

export function normalizeTimeControl(id) {
  const key = String(id || '').trim().toLowerCase();
  if (key in TIME_CONTROLS) return key;
  return DEFAULT_TIME_CONTROL;
}

export function getTimeControl(id) {
  return TIME_CONTROLS[normalizeTimeControl(id)];
}

export function createClock(controlId = DEFAULT_TIME_CONTROL) {
  const ctrl = getTimeControl(controlId);
  return {
    controlId: ctrl.id,
    initialMs: ctrl.ms,
    remainingMs: { w: ctrl.ms, b: ctrl.ms },
    activeColor: null,
    runningSince: null,
    pauseReason: 'waiting',
    flaggedColor: null,
  };
}

export function cloneClock(clock) {
  if (!clock) return null;
  return {
    controlId: normalizeTimeControl(clock.controlId),
    initialMs: Number(clock.initialMs) || getTimeControl(clock.controlId).ms,
    remainingMs: {
      w: Math.max(0, Number(clock.remainingMs?.w ?? 0)),
      b: Math.max(0, Number(clock.remainingMs?.b ?? 0)),
    },
    activeColor: clock.activeColor === 'w' || clock.activeColor === 'b' ? clock.activeColor : null,
    runningSince: typeof clock.runningSince === 'number' && Number.isFinite(clock.runningSince)
      ? clock.runningSince
      : null,
    pauseReason: clock.pauseReason || null,
    flaggedColor: clock.flaggedColor === 'w' || clock.flaggedColor === 'b' ? clock.flaggedColor : null,
  };
}

export function getRemainingMs(clock, color, now = Date.now()) {
  if (!clock || (color !== 'w' && color !== 'b')) return 0;
  const base = Math.max(0, Number(clock.remainingMs?.[color] ?? 0));
  if (clock.activeColor === color && typeof clock.runningSince === 'number' && now > clock.runningSince) {
    return Math.max(0, base - (now - clock.runningSince));
  }
  return base;
}

/**
 * Commits elapsed thinking time for the currently active color as of `now`.
 * Does NOT deduct anything if `now <= clock.runningSince` (e.g. during an animation pause window).
 */
export function commitClock(clock, now = Date.now()) {
  if (!clock) return { clock: null, flaggedColor: null };
  if (clock.flaggedColor) {
    return { clock, flaggedColor: clock.flaggedColor };
  }
  const active = clock.activeColor;
  if ((active === 'w' || active === 'b') && typeof clock.runningSince === 'number' && now > clock.runningSince) {
    const elapsed = now - clock.runningSince;
    const next = Math.max(0, Number(clock.remainingMs[active] ?? 0) - elapsed);
    clock.remainingMs[active] = next;
    clock.runningSince = now;
    if (next <= 0) {
      clock.flaggedColor = active;
      clock.activeColor = null;
      clock.runningSince = null;
      clock.pauseReason = 'gameover';
      return { clock, flaggedColor: active };
    }
    clock.pauseReason = null;
  }
  return { clock, flaggedColor: null };
}

export function pauseClock(clock, now = Date.now(), reason = 'animation') {
  if (!clock) return { clock: null, flaggedColor: null };
  const res = commitClock(clock, now);
  if (res.flaggedColor) return res;
  clock.activeColor = null;
  clock.runningSince = null;
  clock.pauseReason = reason;
  return { clock, flaggedColor: null };
}

/**
 * Starts (or switches) the active thinking clock to `color`.
 * If `delayMs > 0`, the clock remains visibly paused until `now + delayMs`
 * so animations (move flights, 3D penalty setup) never consume player thinking time.
 */
export function startClockFor(clock, color, now = Date.now(), delayMs = 0) {
  if (!clock || (color !== 'w' && color !== 'b')) return { clock, flaggedColor: null };
  const res = commitClock(clock, now);
  if (res.flaggedColor) return res;
  if (clock.remainingMs[color] <= 0) {
    clock.remainingMs[color] = 0;
    clock.flaggedColor = color;
    clock.activeColor = null;
    clock.runningSince = null;
    clock.pauseReason = 'gameover';
    return { clock, flaggedColor: color };
  }
  const safeDelay = Math.max(0, Math.round(Number(delayMs) || 0));
  clock.activeColor = color;
  clock.runningSince = now + safeDelay;
  clock.pauseReason = safeDelay > 0 ? 'animation' : null;
  return { clock, flaggedColor: null };
}

export function formatClockMs(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  if (safe <= 0) return '0:00.0';
  if (safe < 10_000) {
    const tenths = Math.floor(safe / 100);
    const secs = Math.floor(tenths / 10);
    const remTenths = tenths % 10;
    return `0:${String(secs).padStart(2, '0')}.${remTenths}`;
  }
  const totalSec = Math.ceil(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getClockDisplayState(clock, color, now = Date.now()) {
  const remainingMs = getRemainingMs(clock, color, now);
  const isActive = Boolean(clock && clock.activeColor === color && !clock.flaggedColor);
  const inDelayWindow = isActive && typeof clock.runningSince === 'number' && now < clock.runningSince;
  const isRunning = isActive && typeof clock.runningSince === 'number' && now >= clock.runningSince && remainingMs > 0;
  const isPaused = !isRunning && (
    inDelayWindow
    || clock?.pauseReason === 'animation'
    || clock?.pauseReason === 'penalty_flight'
    || clock?.pauseReason === 'penalty_transition'
  );
  return {
    remainingMs,
    text: formatClockMs(remainingMs),
    isRunning,
    isPaused,
    isActive,
    isLow: remainingMs <= 30_000 && remainingMs > 0,
    isCritical: remainingMs <= 10_000 && remainingMs > 0,
    isFlagged: remainingMs <= 0 || clock?.flaggedColor === color,
  };
}
