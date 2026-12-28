/**
 * 3D Three.js "Chapayev" Physics Penalty Mini-Game.
 *
 * Realistic 3D tabletop rules & physics:
 * - 5 pawns lined along shooter's first row; opponent's King spawns randomly on opposite first row.
 * - Fixed-timestep (240 Hz) rigid-piece simulation with hopping, vertical bounce, wobble vs toppling,
 *   sideways tapered rolling, spin (yaw / angular transfer), and falling off the board onto a tabletop.
 * - Fired pawns remain on the board as obstacles for subsequent shots, but each pawn can be flicked ONCE.
 * - Only the King respawns, and ONLY when knocked down (toppled onto its side) OR knocked off the board.
 * - If a shot misses or only nudges/wobbles the King while it stays standing, no point is scored and
 *   the King remains where it slid for the next shot.
 * - Includes automatic Canvas2D fallback if WebGL is unavailable and a headless simulator for unit tests.
 */

import * as THREE from 'three';
import { playClack, playHitKing } from '../audio/sfx.js';
import {
  PAWN_HOME_Z,
  KING_HOME_Z,
  findExtraPawnX,
  getRegulationPawnXs,
  resolveKingSpawnX,
  serializePawnBody,
} from './suddenDeath.js';

export {
  findExtraPawnX,
  resolveKingSpawnX,
  appendExtraPawnSnapshot,
  createInitialPawnsSnapshot,
} from './suddenDeath.js';

const BOARD_HALF = 4.0;
const BOARD_EDGE = 4.02;
const TABLE_Y = -0.50;
const GRAVITY = 22.0;
const FIXED_DT = 1 / 240;
const MAX_FRAME_SUBSTEPS = 12;

const PAWN_RADIUS = 0.36;
const PAWN_HEIGHT = 0.92;
const PAWN_SWEET_Y = 0.18;
const DEFAULT_HIT_Y = 0.20;
const PAWN_MASS = 1.0;
const PAWN_CRIT_TILT = 0.52;

const KING_RADIUS = 0.44;
const KING_MASS = 1.55;
const KING_CRIT_TILT = 0.44;

const TOPPLED_ANGLE = 1.38;
const KNOCKED_TILT_THRESHOLD = 1.25;

const FRICTION_SLIDE = 1.55;
const FRICTION_ROLL = 1.05;
const FRICTION_AXIAL = 4.6;
const SPIN_DAMP = 2.2;
const RESTITUTION = 0.88;
const FLOOR_RESTITUTION = 0.38;
const TANGENTIAL_MU = 0.20;
const MAX_FLICK_SPEED = 24.5;
const MAX_SHOT_TIME = 4.5;

const noop = () => {};

function createBody({
  idx = 0,
  kind = 'pawn',
  x = 0,
  z = 3.2,
  homeX = x,
}) {
  const isKing = kind === 'king';
  return {
    idx,
    kind,
    homeX,
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    mass: isKing ? KING_MASS : PAWN_MASS,
    radius: isKing ? KING_RADIUS : PAWN_RADIUS,
    critTilt: isKing ? KING_CRIT_TILT : PAWN_CRIT_TILT,
    yaw: 0,
    omegaY: 0,
    tiltAngle: 0,
    tiltDir: 0,
    tiltVel: 0,
    rollAngle: 0,
    toppled: false,
    offBoard: false,
    used: false,
    outerGroup: null,
    tiltGroup: null,
    rollGroup: null,
    readyRing: null,
    bodyMat: null,
  };
}

function effectiveRadius(b) {
  return b.toppled ? b.radius * 1.28 : b.radius;
}

function isKingKnocked(king) {
  return Boolean(king && (king.offBoard || king.toppled || king.tiltAngle >= KNOCKED_TILT_THRESHOLD));
}

function stepPhysicsTick(bodies, king, dt, hooks = {}) {
  const onClack = hooks.onClack || noop;
  const onKingKnock = hooks.onKingKnock || noop;

  for (const b of bodies) {
    // Track leaving the chessboard edge -> fall onto tabletop below
    if (!b.offBoard && (Math.abs(b.x) > BOARD_EDGE || Math.abs(b.z) > BOARD_EDGE)) {
      b.offBoard = true;
      b.tiltVel += 4.5;
      if (Math.hypot(b.vx, b.vz) > 0.25) {
        b.tiltDir = Math.atan2(b.vx, b.vz);
      }
    }

    const floorY = b.offBoard ? TABLE_Y : 0;

    // Integrate linear motion
    b.x += b.vx * dt;
    b.z += b.vz * dt;
    b.y += b.vy * dt;

    // Keep pieces within tabletop visual bounds so they don't fly into infinity
    if (b.offBoard) {
      const lim = 11.2;
      if (b.x > lim) { b.x = lim; b.vx = -Math.abs(b.vx) * 0.45; }
      if (b.x < -lim) { b.x = -lim; b.vx = Math.abs(b.vx) * 0.45; }
      if (b.z > lim) { b.z = lim; b.vz = -Math.abs(b.vz) * 0.45; }
      if (b.z < -lim) { b.z = -lim; b.vz = Math.abs(b.vz) * 0.45; }
    }

    // Gravity and wood bounce
    const onSurface = b.y <= floorY + 0.002 && b.vy <= 0.05;
    if (b.y > floorY || b.vy > 0) {
      b.vy -= GRAVITY * dt;
    }
    if (b.y <= floorY) {
      b.y = floorY;
      if (b.vy < -0.45) {
        const impact = Math.min(1, Math.abs(b.vy) / 9);
        b.vy = -b.vy * FLOOR_RESTITUTION;
        // Landing bounce gives a slight wobble kick
        b.tiltVel += impact * (b.toppled ? 0.6 : 1.6);
        onClack(impact * 0.75);
      } else {
        b.vy = 0;
      }
    }

    // Integrate spin (yaw)
    b.yaw += b.omegaY * dt;

    // Tipping / wobble vs toppling dynamics
    if (!b.toppled) {
      if (b.tiltAngle < b.critTilt) {
        const tiltAcc = -24.0 * Math.sin(b.tiltAngle) - 5.2 * b.tiltVel;
        b.tiltVel += tiltAcc * dt;
      } else {
        const tiltAcc = 26.0 * Math.sin(Math.max(0.15, b.tiltAngle));
        b.tiltVel += tiltAcc * dt;
      }
      b.tiltAngle += b.tiltVel * dt;

      if (b.tiltAngle < 0) {
        // Bounced back through upright -> reverse tipping direction
        b.tiltAngle = -b.tiltAngle;
        b.tiltDir += Math.PI;
        b.tiltVel = Math.abs(b.tiltVel) * 0.62;
      }

      if (b.tiltAngle >= TOPPLED_ANGLE) {
        b.tiltAngle = TOPPLED_ANGLE;
        if (Math.abs(b.tiltVel) > 1.0) {
          onClack(Math.min(0.85, Math.abs(b.tiltVel) / 7));
          const axX = Math.sin(b.tiltDir);
          const axZ = Math.cos(b.tiltDir);
          const prX = Math.cos(b.tiltDir);
          const prZ = -Math.sin(b.tiltDir);
          const vAx = b.vx * axX + b.vz * axZ;
          const vPr = b.vx * prX + b.vz * prZ;
          const dampedAx = vAx * 0.56;
          const kickPr = vPr + Math.sign(b.omegaY || (vPr >= 0 ? 1 : -1)) * Math.abs(vAx) * 0.14;
          b.vx = dampedAx * axX + kickPr * prX;
          b.vz = dampedAx * axZ + kickPr * prZ;
          b.tiltVel = -b.tiltVel * 0.30;
          b.vy = Math.max(b.vy, Math.min(0.9, Math.abs(b.tiltVel) * 0.14));
        } else {
          b.tiltVel = 0;
          b.toppled = true;
          onClack(0.45);
        }
      }
    }

    // Surface friction (only when touching board/table)
    if (onSurface) {
      const isSideways = b.toppled || b.tiltAngle > 1.05;
      if (isSideways) {
        // Decompose velocity into axial (along tiltDir) and rolling (perpendicular)
        const axX = Math.sin(b.tiltDir);
        const axZ = Math.cos(b.tiltDir);
        const prX = Math.cos(b.tiltDir);
        const prZ = -Math.sin(b.tiltDir);

        const vAxial = b.vx * axX + b.vz * axZ;
        const vPerp = b.vx * prX + b.vz * prZ;

        const nextAxial = vAxial * Math.max(0, 1 - FRICTION_AXIAL * dt);
        const nextPerp = vPerp * Math.max(0, 1 - FRICTION_ROLL * dt);

        // Rolling a tapered wooden chess piece curves its direction gently
        if (Math.abs(nextPerp) > 0.08) {
          const dRoll = (nextPerp / (b.radius * 0.7)) * dt;
          b.rollAngle += dRoll;
          b.tiltDir += dRoll * 0.14;
        }

        const nAxX = Math.sin(b.tiltDir);
        const nAxZ = Math.cos(b.tiltDir);
        const nPrX = Math.cos(b.tiltDir);
        const nPrZ = -Math.sin(b.tiltDir);

        b.vx = nextAxial * nAxX + nextPerp * nPrX;
        b.vz = nextAxial * nAxZ + nextPerp * nPrZ;
        b.omegaY *= Math.max(0, 1 - 3.6 * dt);
      } else {
        const damp = Math.max(0, 1 - FRICTION_SLIDE * dt);
        b.vx *= damp;
        b.vz *= damp;
        b.omegaY *= Math.max(0, 1 - SPIN_DAMP * dt);

        // Magnus/spin curve subtly pulls sliding piece based on yaw spin
        if (Math.abs(b.omegaY) > 0.15 && Math.hypot(b.vx, b.vz) > 0.25) {
          const curve = b.omegaY * 0.035 * dt;
          const cosC = Math.cos(curve);
          const sinC = Math.sin(curve);
          const nvx = b.vx * cosC - b.vz * sinC;
          const nvz = b.vx * sinC + b.vz * cosC;
          b.vx = nvx;
          b.vz = nvz;
        }
      }

      if (Math.hypot(b.vx, b.vz) < 0.05) {
        b.vx = 0;
        b.vz = 0;
      }
      if (Math.abs(b.omegaY) < 0.05) {
        b.omegaY = 0;
      }
    }
  }

  // Mass-weighted elastic + tangential spin collisions
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.offBoard !== b.offBoard) continue;
      if (Math.abs(a.y - b.y) >= 0.85) continue;

      const minDist = effectiveRadius(a) + effectiveRadius(b);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);

      if (dist > 1e-5 && dist < minDist) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        const invMA = 1 / a.mass;
        const invMB = 1 / b.mass;
        const invSum = invMA + invMB;

        a.x -= nx * overlap * (invMA / invSum);
        a.z -= nz * overlap * (invMA / invSum);
        b.x += nx * overlap * (invMB / invSum);
        b.z += nz * overlap * (invMB / invSum);

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const velAlongNormal = rvx * nx + rvz * nz;

        if (velAlongNormal < 0) {
          const impMag = (-(1 + RESTITUTION) * velAlongNormal) / invSum;

          a.vx -= impMag * invMA * nx;
          a.vz -= impMag * invMA * nz;
          b.vx += impMag * invMB * nx;
          b.vz += impMag * invMB * nz;

          // Tangential friction & spin transfer
          const tx = -nz;
          const tz = nx;
          const relVt = rvx * tx + rvz * tz + (a.omegaY * a.radius + b.omegaY * b.radius) * 0.35;
          const jt = Math.max(-impMag * TANGENTIAL_MU, Math.min(impMag * TANGENTIAL_MU, -relVt / invSum));
          a.vx -= jt * invMA * tx;
          a.vz -= jt * invMA * tz;
          b.vx += jt * invMB * tx;
          b.vz += jt * invMB * tz;

          const crossSpin = (nx * rvz - nz * rvx) * 1.8;
          a.omegaY += (-jt * a.radius * 0.9 - crossSpin * 0.45) * invMA;
          b.omegaY += (jt * b.radius * 0.9 + crossSpin * 0.45) * invMB;

          // Tipping angular impulse along collision normal + slight hop
          const dTiltA = (impMag * invMA) * (a.kind === 'king' ? 0.58 : 0.48);
          const dTiltB = (impMag * invMB) * (b.kind === 'king' ? 0.58 : 0.48);

          if (!a.toppled) {
            const impactDirA = Math.atan2(-nx, -nz);
            if (a.tiltAngle < 0.08) a.tiltDir = impactDirA;
            else {
              const blend = Math.sin(impactDirA - a.tiltDir) * 0.35;
              a.tiltDir += blend;
            }
            a.tiltVel += dTiltA;
          }
          if (!b.toppled) {
            const impactDirB = Math.atan2(nx, nz);
            if (b.tiltAngle < 0.08) b.tiltDir = impactDirB;
            else {
              const blend = Math.sin(impactDirB - b.tiltDir) * 0.35;
              b.tiltDir += blend;
            }
            b.tiltVel += dTiltB;
          }

          const hopA = Math.min(1.4, (impMag * invMA) * 0.08);
          const hopB = Math.min(1.4, (impMag * invMB) * 0.08);
          if (hopA > 0.25) a.vy = Math.max(a.vy, hopA);
          if (hopB > 0.25) b.vy = Math.max(b.vy, hopB);

          if (Math.abs(velAlongNormal) > 0.9) {
            onClack(Math.min(1, Math.abs(velAlongNormal) / 9));
          }
        }
      }
    }
  }

  if (isKingKnocked(king)) {
    onKingKnock();
  }
}

function bodiesSettled(bodies) {
  return bodies.every((b) => {
    const lin = Math.hypot(b.vx, b.vz);
    const floorY = b.offBoard ? TABLE_Y : 0;
    const onFloor = Math.abs(b.y - floorY) < 0.03 && Math.abs(b.vy) < 0.12;
    const tiltSettled = b.toppled
      ? Math.abs(b.tiltVel) < 0.15
      : (b.tiltAngle < 0.05 && Math.abs(b.tiltVel) < 0.12);
    return lin < 0.07 && onFloor && tiltSettled;
  });
}

/**
 * Applies a flick impulse at the exact 3D touch point on a pawn.
 * Low, centered hits glide cleanly toward the King; high, off-center, or overly hard hits
 * partition energy into tipping torque, yaw spin, sideways deflection, and toppled-rolling drag.
 */
function applyFlickImpulse(pawn, rawVx, rawVz, {
  hitY = DEFAULT_HIT_Y,
  hitOffsetX = 0,
  hitOffsetZ = 0,
  spin = 0,
} = {}) {
  const speed = Math.hypot(rawVx, rawVz);
  const scale = speed > MAX_FLICK_SPEED ? MAX_FLICK_SPEED / speed : 1;
  const nvx = rawVx * scale;
  const nvz = rawVz * scale;
  const S = Math.hypot(nvx, nvz);
  const ux = S > 1e-5 ? nvx / S : 0;
  const uz = S > 1e-5 ? nvz / S : -1;

  const hy = Math.max(0.04, Math.min(PAWN_HEIGHT, Number.isFinite(hitY) ? hitY : DEFAULT_HIT_Y));
  let rx = Number.isFinite(hitOffsetX) ? hitOffsetX : 0;
  let rz = Number.isFinite(hitOffsetZ) ? hitOffsetZ : 0;
  const rMag = Math.hypot(rx, rz);
  if (rMag > PAWN_RADIUS) {
    rx = (rx / rMag) * PAWN_RADIUS;
    rz = (rz / rMag) * PAWN_RADIUS;
  }

  // Right-side perpendicular relative to shot direction (for (0, -1), px=+1, pz=0)
  const px = -uz;
  const pz = ux;
  const lat = rx * px + rz * pz;
  const latNorm = Math.max(-1, Math.min(1, lat / PAWN_RADIUS));
  const highNorm = Math.max(0, hy - PAWN_SWEET_Y) / (PAWN_HEIGHT - PAWN_SWEET_Y);

  // Partition linear vs rotational energy
  const linFactor = 1 / (1 + 0.78 * highNorm * highNorm + 0.55 * latNorm * latNorm);

  // Deflect linear path opposite the struck side (right-side hit pushes left)
  const deflect = -latNorm * 0.28;
  const cosD = Math.cos(deflect);
  const sinD = Math.sin(deflect);
  const dirX = ux * cosD + px * sinD;
  const dirZ = uz * cosD + pz * sinD;

  pawn.vx = dirX * S * linFactor;
  pawn.vz = dirZ * S * linFactor;
  // Right-hand rule: right-side hit pushed forward imparts +Y CCW spin
  pawn.omegaY = spin + latNorm * S * 1.15;
  pawn.vy = Math.min(2.3, S * (0.03 + 0.08 * highNorm + Math.max(0, S - 19.5) * 0.012));

  const baseWobble = S * (0.08 + 0.16 * (hy / PAWN_HEIGHT));
  const heightTorque = S * highNorm * 0.74;
  const overPowerTorque = Math.max(0, S - 19.5) * (0.28 + 0.60 * (hy / PAWN_HEIGHT));
  const sideTorque = Math.abs(latNorm) * S * 0.38;
  pawn.tiltVel = baseWobble + heightTorque + overPowerTorque + sideTorque;
  pawn.tiltDir = Math.atan2(pawn.vx, pawn.vz) + latNorm * 0.65;

  return {
    rawVx: nvx,
    rawVz: nvz,
    hitY: hy,
    hitOffsetX: rx,
    hitOffsetZ: rz,
    vx: pawn.vx,
    vz: pawn.vz,
    omegaY: pawn.omegaY,
  };
}

function getStrikeQualityColor(hitY, hitOffsetX = 0, hitOffsetZ = 0, aimX = 0, aimZ = -1) {
  const highNorm = Math.max(0, hitY - PAWN_SWEET_Y) / (PAWN_HEIGHT - PAWN_SWEET_Y);
  const aimLen = Math.hypot(aimX, aimZ);
  let latNorm;
  if (aimLen > 1e-4) {
    const ux = aimX / aimLen;
    const uz = aimZ / aimLen;
    const px = -uz;
    const pz = ux;
    latNorm = Math.min(1, Math.abs(hitOffsetX * px + hitOffsetZ * pz) / PAWN_RADIUS);
  } else {
    latNorm = Math.min(1, Math.hypot(hitOffsetX, hitOffsetZ) / PAWN_RADIUS);
  }
  const risk = highNorm * 0.72 + latNorm * 0.55;
  if (risk < 0.28) return '#22c55e'; // green: sweet spot
  if (risk < 0.58) return '#facc15'; // yellow: moderate wobble/spin
  return '#ef4444'; // red: high/edge topple risk
}

/**
 * Computes an AI Chapayev shot aiming from the cleanest unused pawn toward the King's current spot.
 */
export function computeAIShot(pawns, king, rng = Math.random) {
  const candidates = pawns.filter((p) => !p.used && !p.offBoard);
  if (candidates.length === 0 || !king) return null;

  // Choose pawn with fewest resting obstacles close to the straight line to the King
  const scored = candidates.map((pawn) => {
    const dx = king.x - pawn.x;
    const dz = king.z - pawn.z;
    const lenSq = dx * dx + dz * dz || 1;
    let blockers = 0;
    for (const other of pawns) {
      if (other === pawn || other.offBoard) continue;
      const t = ((other.x - pawn.x) * dx + (other.z - pawn.z) * dz) / lenSq;
      if (t <= 0.05 || t >= 0.95) continue;
      const px = pawn.x + t * dx;
      const pz = pawn.z + t * dz;
      const perp = Math.hypot(other.x - px, other.z - pz);
      if (perp < pawn.radius + other.radius + 0.18) blockers++;
    }
    return { pawn, blockers, dist: Math.sqrt(lenSq) };
  });

  scored.sort((a, b) => a.blockers - b.blockers || a.dist - b.dist);
  const chosen = scored[0].pawn;

  const dx = king.x - chosen.x;
  const dz = king.z - chosen.z;
  const dist = Math.hypot(dx, dz);
  const baseAngle = Math.atan2(dz, dx);
  // Fair human-like angular variance, power & touch-point precision
  const spread = (rng() - 0.5) * 0.36;
  const angle = baseAngle + spread;
  const power = Math.min(21.5, Math.max(12.5, dist * FRICTION_SLIDE + 5.6 + (rng() - 0.45) * 4.2));
  const hitY = 0.12 + rng() * 0.24;
  const hitOffsetX = (rng() - 0.5) * 0.14;
  const hitOffsetZ = 0;

  return {
    pawnIndex: chosen.idx,
    vx: Math.cos(angle) * power,
    vz: Math.sin(angle) * power,
    spin: 0,
    hitY,
    hitOffsetX,
    hitOffsetZ,
  };
}

/**
 * Headless deterministic simulation helper for automated unit tests.
 */
export function simulateShotHeadless({
  pawnX = 0,
  pawnZ = 3.2,
  kingX = 0,
  kingZ = -3.2,
  vx = 0,
  vz = -18,
  spin = 0,
  hitY = DEFAULT_HIT_Y,
  hitOffsetX = 0,
  hitOffsetZ = 0,
  extraPawns = [],
} = {}) {
  const pawn = createBody({ idx: 0, kind: 'pawn', x: pawnX, z: pawnZ });
  applyFlickImpulse(pawn, vx, vz, { hitY, hitOffsetX, hitOffsetZ, spin });
  pawn.used = true;

  const king = createBody({ idx: 99, kind: 'king', x: kingX, z: kingZ });
  const pawns = [pawn, ...extraPawns.map((ep, i) => createBody({ idx: i + 1, kind: 'pawn', ...ep }))];
  const bodies = [...pawns, king];

  let elapsed = 0;
  let kingKnocked = false;
  while (elapsed < MAX_SHOT_TIME) {
    stepPhysicsTick(bodies, king, FIXED_DT, {
      onKingKnock: () => { kingKnocked = true; },
    });
    elapsed += FIXED_DT;
    if (elapsed > 0.2 && bodiesSettled(bodies)) break;
  }

  return {
    scored: kingKnocked || isKingKnocked(king),
    pawn: {
      x: pawn.x,
      y: pawn.y,
      z: pawn.z,
      used: pawn.used,
      toppled: pawn.toppled,
      offBoard: pawn.offBoard,
      yaw: pawn.yaw,
      rollAngle: pawn.rollAngle,
      tiltAngle: pawn.tiltAngle,
    },
    king: {
      x: king.x,
      y: king.y,
      z: king.z,
      toppled: king.toppled,
      offBoard: king.offBoard,
      tiltAngle: king.tiltAngle,
    },
    pawns,
    elapsed,
  };
}

export class Penalty3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks; // { onShotLaunch, onShotResult, onClose }
    this.disposed = false;
    this.animId = null;
    this.lastTime = 0;
    this.physicsAccum = 0;

    this.mode = 'solo'; // 'solo' | 'multiplayer' | 'practice'
    this.localColor = 'w';
    this.activeShooter = 'w';
    this.kingX = 0;
    this.kingZ = -3.2;
    this.shotsRemaining = 5;
    this.canShoot = false;
    this.phase = 'idle'; // 'idle' | 'sliding'
    this.kingKnockedThisShot = false;
    this.activeShotPawnIdx = -1;
    this.slideTimer = 0;
    this.replayRemote = false;
    this.aiShotScheduled = false;
    this.aiShotTimer = null;

    this.pawns = [];
    this.king = null;
    this.particles = [];

    this.dragging = false;
    this.dragPawn = null;
    this.dragHitY = DEFAULT_HIT_Y;
    this.dragHitOffsetX = 0;
    this.dragHitOffsetZ = 0;
    this.dragStartWorld = new THREE.Vector3();
    this.dragCurrentWorld = new THREE.Vector3();
    this.aimVec = new THREE.Vector2(0, 0);
    this.aimSpin = 0;

    this.useFallback2D = false;
    this.initRenderer();
    this.bindEvents();
    this.lastTime = performance.now();
    this.loop();
  }

  initRenderer() {
    const width = Math.max(300, this.container.clientWidth || 640);
    const height = Math.max(260, this.container.clientHeight || 420);

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(width, height);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.container.innerHTML = '';
      this.container.appendChild(this.renderer.domElement);
      this.initThreeScene(width, height);
    } catch {
      // Graceful fallback for environments without WebGL context
      this.useFallback2D = true;
      this.initFallback2D(width, height);
    }
  }

  initThreeScene(width, height) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#191513');
    this.scene.fog = new THREE.Fog('#191513', 18, 36);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 80);
    this.camera.position.set(0, 7.6, 9.6);
    this.camera.lookAt(0, -0.2, -0.4);

    // Warm studio tabletop lighting
    const ambient = new THREE.AmbientLight('#f7ebd4', 0.65);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight('#fff2d6', 1.4);
    key.position.set(6, 13, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 32;
    const sc = 8;
    key.shadow.camera.left = -sc;
    key.shadow.camera.right = sc;
    key.shadow.camera.top = sc;
    key.shadow.camera.bottom = -sc;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#60a5fa', 0.45);
    rim.position.set(-8, 6, -9);
    this.scene.add(rim);

    // Surrounding dark mahogany tabletop plane so knocked-off pieces visibly fall, bounce & roll
    const tableTexCanvas = document.createElement('canvas');
    tableTexCanvas.width = 256;
    tableTexCanvas.height = 256;
    const ttCtx = tableTexCanvas.getContext('2d');
    ttCtx.fillStyle = '#2d1c13';
    ttCtx.fillRect(0, 0, 256, 256);
    ttCtx.strokeStyle = 'rgba(20, 10, 5, 0.35)';
    ttCtx.lineWidth = 2;
    for (let i = 0; i < 64; i++) {
      const y = (i / 64) * 256;
      ttCtx.beginPath();
      ttCtx.moveTo(0, y);
      ttCtx.lineTo(256, y + (Math.random() - 0.5) * 4);
      ttCtx.stroke();
    }
    const tableTex = new THREE.CanvasTexture(tableTexCanvas);
    tableTex.wrapS = THREE.RepeatWrapping;
    tableTex.wrapT = THREE.RepeatWrapping;
    tableTex.repeat.set(5, 5);
    const tableMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 26),
      new THREE.MeshStandardMaterial({ map: tableTex, roughness: 0.72, metalness: 0.08 })
    );
    tableMesh.rotation.x = -Math.PI / 2;
    tableMesh.position.y = TABLE_Y;
    tableMesh.receiveShadow = true;
    this.scene.add(tableMesh);

    // Wooden chessboard frame
    const frameGeo = new THREE.BoxGeometry(8.9, 0.48, 8.9);
    const frameMat = new THREE.MeshStandardMaterial({ color: '#4c301c', roughness: 0.44, metalness: 0.14 });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.y = -0.255;
    frameMesh.receiveShadow = true;
    frameMesh.castShadow = true;
    this.scene.add(frameMesh);

    // Procedural 8x8 wooden canvas texture
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 512;
    texCanvas.height = 512;
    const tctx = texCanvas.getContext('2d');
    const sq = 64;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        tctx.fillStyle = (r + c) % 2 === 0 ? '#ECD9B8' : '#8C6239';
        tctx.fillRect(c * sq, r * sq, sq, sq);
      }
    }
    tctx.strokeStyle = 'rgba(60, 35, 15, 0.08)';
    tctx.lineWidth = 1;
    for (let i = 0; i < 120; i++) {
      const y = (i / 120) * 512;
      tctx.beginPath();
      tctx.moveTo(0, y);
      tctx.lineTo(512, y + (Math.random() - 0.5) * 4);
      tctx.stroke();
    }
    const boardTex = new THREE.CanvasTexture(texCanvas);
    boardTex.anisotropy = 4;

    const boardGeo = new THREE.PlaneGeometry(8, 8);
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.36, metalness: 0.05 });
    const boardMesh = new THREE.Mesh(boardGeo, boardMat);
    boardMesh.rotation.x = -Math.PI / 2;
    boardMesh.receiveShadow = true;
    this.scene.add(boardMesh);

    // Aiming indicator group
    this.aimGroup = new THREE.Group();
    this.aimGroup.visible = false;
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.06, 0),
      new THREE.Vector3(0, 0.06, -1),
    ]);
    const lineMat = new THREE.LineBasicMaterial({ color: '#facc15', linewidth: 3 });
    this.aimLine = new THREE.Line(lineGeo, lineMat);
    this.aimGroup.add(this.aimLine);

    const coneGeo = new THREE.ConeGeometry(0.18, 0.46, 14);
    coneGeo.rotateX(-Math.PI / 2);
    const coneMat = new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#b45309', emissiveIntensity: 0.6 });
    this.aimTip = new THREE.Mesh(coneGeo, coneMat);
    this.aimGroup.add(this.aimTip);

    const ringGeo = new THREE.RingGeometry(0.42, 0.52, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#facc15', side: THREE.DoubleSide, transparent: true, opacity: 0.9 });
    this.aimRing = new THREE.Mesh(ringGeo, ringMat);
    this.aimRing.position.y = 0.04;
    this.aimGroup.add(this.aimRing);

    this.hitMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#22c55e' })
    );
    this.aimGroup.add(this.hitMarker);
    this.scene.add(this.aimGroup);

    this.hoverMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 10, 10),
      new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.78 })
    );
    this.hoverMarker.visible = false;
    this.scene.add(this.hoverMarker);

    // Raycaster for pointer interaction
    this.raycaster = new THREE.Raycaster();
    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Shared geometries
    this.pawnGeo = this.createPawnGeometry();
    this.kingGeo = this.createKingGeometry();
    this.readyRingGeo = new THREE.RingGeometry(0.39, 0.47, 26).rotateX(-Math.PI / 2);
  }

  createPawnGeometry() {
    const pts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.35, 0.0),
      new THREE.Vector2(0.35, 0.08),
      new THREE.Vector2(0.28, 0.16),
      new THREE.Vector2(0.19, 0.45),
      new THREE.Vector2(0.24, 0.50),
      new THREE.Vector2(0.16, 0.56),
      new THREE.Vector2(0.22, 0.72),
      new THREE.Vector2(0.18, 0.86),
      new THREE.Vector2(0.0, 0.92),
    ];
    const geo = new THREE.LatheGeometry(pts, 22);
    geo.computeVertexNormals();
    return geo;
  }

  createKingGeometry() {
    const pts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.43, 0.0),
      new THREE.Vector2(0.43, 0.12),
      new THREE.Vector2(0.34, 0.24),
      new THREE.Vector2(0.23, 0.62),
      new THREE.Vector2(0.30, 0.70),
      new THREE.Vector2(0.22, 0.78),
      new THREE.Vector2(0.35, 1.08),
      new THREE.Vector2(0.29, 1.24),
      new THREE.Vector2(0.0, 1.30),
    ];
    const geo = new THREE.LatheGeometry(pts, 26);
    geo.computeVertexNormals();
    return geo;
  }

  buildKingGroup(color) {
    const outerGroup = new THREE.Group();
    const tiltGroup = new THREE.Group();
    const rollGroup = new THREE.Group();
    const isW = color === 'w';
    const mat = new THREE.MeshStandardMaterial({
      color: isW ? '#faf3e0' : '#262326',
      roughness: isW ? 0.28 : 0.22,
      metalness: isW ? 0.12 : 0.35,
    });
    const body = new THREE.Mesh(this.kingGeo, mat);
    body.castShadow = true;
    body.receiveShadow = true;
    rollGroup.add(body);

    const goldMat = new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.75, roughness: 0.25 });
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.11), goldMat);
    vBar.position.y = 1.46;
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.10, 0.11), goldMat);
    hBar.position.y = 1.50;
    rollGroup.add(vBar, hBar);

    tiltGroup.add(rollGroup);
    outerGroup.add(tiltGroup);

    // Target halo ring under King
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.50, 0.60, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ef4444', side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    halo.position.y = 0.03;
    outerGroup.add(halo);

    return { outerGroup, tiltGroup, rollGroup, bodyMat: mat, halo };
  }

  buildPawnGroup(color) {
    const outerGroup = new THREE.Group();
    const tiltGroup = new THREE.Group();
    const rollGroup = new THREE.Group();
    const isW = color === 'w';
    const mat = new THREE.MeshStandardMaterial({
      color: isW ? '#f7ecd4' : '#302c33',
      roughness: isW ? 0.32 : 0.26,
      metalness: isW ? 0.1 : 0.3,
    });
    const body = new THREE.Mesh(this.pawnGeo, mat);
    body.castShadow = true;
    body.receiveShadow = true;
    rollGroup.add(body);

    // Small brass stripe on pawn collar so spin & roll rotation is visually obvious
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.14, 0.42),
      new THREE.MeshStandardMaterial({ color: isW ? '#b98a32' : '#d97706', metalness: 0.6, roughness: 0.3 })
    );
    stripe.position.set(0, 0.48, 0);
    rollGroup.add(stripe);

    tiltGroup.add(rollGroup);
    outerGroup.add(tiltGroup);

    const readyRing = new THREE.Mesh(
      this.readyRingGeo,
      new THREE.MeshBasicMaterial({ color: '#facc15', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    readyRing.position.y = 0.03;
    outerGroup.add(readyRing);

    return { outerGroup, tiltGroup, rollGroup, readyRing, bodyMat: mat, bodyMesh: body };
  }

  initFallback2D(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    this.container.innerHTML = '';
    this.container.appendChild(canvas);
    this.fallbackCanvas = canvas;
    this.fctx = canvas.getContext('2d');
  }

  syncBodyVisual(b) {
    if (!b.outerGroup) return;
    // Lift center slightly when tilted sideways so pawn/king doesn't clip through the wood
    const sideLift = b.radius * 0.62 * Math.sin(b.tiltAngle);
    b.outerGroup.position.set(b.x, b.y + sideLift, b.z);
    b.tiltGroup.rotation.set(0, b.tiltDir, 0);
    b.rollGroup.rotation.set(b.tiltAngle, b.yaw, b.rollAngle);

    if (b.kind === 'pawn') {
      const flickable = !b.used && !b.offBoard;
      if (b.readyRing) {
        b.readyRing.visible = flickable && this.canShoot;
        b.readyRing.position.y = Math.max(0.03, 0.03 - sideLift);
      }
      if (b.bodyMat) {
        b.bodyMat.emissive.setHex(flickable ? 0x261d08 : 0x000000);
        b.bodyMat.opacity = b.used ? 0.86 : 1.0;
        b.bodyMat.transparent = b.used;
      }
    }
  }

  getPawnsSnapshot() {
    return this.pawns.map((p, idx) => serializePawnBody(p, idx));
  }

  setupBatch({
    shooterColor,
    pawnCount = 5,
    existingPawns = null,
    addExtraPawn = false,
    kingX = 0,
    kingZ = KING_HOME_Z,
    interactive = true,
  }) {
    this.activeShooter = shooterColor;
    this.canShoot = interactive;
    this.phase = 'idle';
    this.kingKnockedThisShot = false;
    this.activeShotPawnIdx = -1;
    this.dragging = false;
    this.dragPawn = null;
    this.physicsAccum = 0;
    if (this.aiShotTimer) {
      clearTimeout(this.aiShotTimer);
      this.aiShotTimer = null;
    }
    this.aiShotScheduled = false;

    if (!this.useFallback2D && this.scene) {
      for (const p of this.pawns) {
        if (p.outerGroup) this.scene.remove(p.outerGroup);
      }
      if (this.king?.outerGroup) this.scene.remove(this.king.outerGroup);
      for (const pt of this.particles) this.scene.remove(pt.mesh);
      this.particles = [];
      this.aimGroup.visible = false;
      if (this.hoverMarker) this.hoverMarker.visible = false;
    }

    this.pawns = [];
    if (Array.isArray(existingPawns) && existingPawns.length > 0) {
      existingPawns.forEach((snap, idx) => {
        const body = createBody({
          idx: Number.isInteger(snap.idx) ? snap.idx : idx,
          kind: 'pawn',
          x: Number(snap.x) || 0,
          z: Number.isFinite(Number(snap.z)) ? Number(snap.z) : PAWN_HOME_Z,
          homeX: Number.isFinite(Number(snap.homeX)) ? Number(snap.homeX) : (Number(snap.x) || 0),
        });
        body.y = Number(snap.y) || 0;
        body.yaw = Number(snap.yaw) || 0;
        body.tiltAngle = Number(snap.tiltAngle) || 0;
        body.tiltDir = Number(snap.tiltDir) || 0;
        body.rollAngle = Number(snap.rollAngle) || 0;
        body.used = Boolean(snap.used);
        body.toppled = Boolean(snap.toppled);
        body.offBoard = Boolean(snap.offBoard);
        if (!this.useFallback2D) {
          const g = this.buildPawnGroup(shooterColor);
          Object.assign(body, g);
          this.scene.add(g.outerGroup);
          this.syncBodyVisual(body);
        }
        this.pawns.push(body);
      });
      if (addExtraPawn) {
        const extraX = findExtraPawnX(this.pawns, PAWN_HOME_Z);
        const extraBody = createBody({ idx: this.pawns.length, kind: 'pawn', x: extraX, z: PAWN_HOME_Z, homeX: extraX });
        if (!this.useFallback2D) {
          const g = this.buildPawnGroup(shooterColor);
          Object.assign(extraBody, g);
          this.scene.add(g.outerGroup);
          this.syncBodyVisual(extraBody);
        }
        this.pawns.push(extraBody);
      }
    } else {
      const xs = getRegulationPawnXs(pawnCount);
      xs.forEach((x, idx) => {
        const body = createBody({ idx, kind: 'pawn', x, z: PAWN_HOME_Z, homeX: x });
        if (!this.useFallback2D) {
          const g = this.buildPawnGroup(shooterColor);
          Object.assign(body, g);
          this.scene.add(g.outerGroup);
          this.syncBodyVisual(body);
        }
        this.pawns.push(body);
      });
    }

    const oppColor = shooterColor === 'w' ? 'b' : 'w';
    const resolvedKingX = resolveKingSpawnX(this.pawns, kingX, kingZ);
    this.kingX = resolvedKingX;
    this.kingZ = kingZ;
    const kingBody = createBody({ idx: 99, kind: 'king', x: resolvedKingX, z: kingZ, homeX: resolvedKingX });
    if (!this.useFallback2D) {
      const kg = this.buildKingGroup(oppColor);
      Object.assign(kingBody, kg);
      this.scene.add(kg.outerGroup);
      this.syncBodyVisual(kingBody);
    }
    this.king = kingBody;
  }

  /**
   * Respawns ONLY the King upright on the opponent's first row (slightly nudged if a pawn sits there).
   */
  respawnKing(nextKingX, nextKingZ = KING_HOME_Z) {
    const chosenX = resolveKingSpawnX(this.pawns, nextKingX, nextKingZ);

    this.kingX = chosenX;
    this.kingZ = nextKingZ;
    this.king.x = chosenX;
    this.king.z = nextKingZ;
    this.king.y = 0;
    this.king.vx = 0;
    this.king.vy = 0;
    this.king.vz = 0;
    this.king.yaw = 0;
    this.king.omegaY = 0;
    this.king.tiltAngle = 0;
    this.king.tiltDir = 0;
    this.king.tiltVel = 0;
    this.king.rollAngle = 0;
    this.king.toppled = false;
    this.king.offBoard = false;
    this.syncBodyVisual(this.king);
  }

  standUpUnusedPawn(pawn) {
    if (!pawn || pawn.used) return;
    pawn.y = 0;
    pawn.vx = 0;
    pawn.vy = 0;
    pawn.vz = 0;
    pawn.tiltAngle = 0;
    pawn.tiltVel = 0;
    pawn.rollAngle = 0;
    pawn.omegaY = 0;
    pawn.toppled = false;
    if (pawn.offBoard) {
      pawn.offBoard = false;
      pawn.x = pawn.homeX;
      pawn.z = 3.2;
    }
    this.syncBodyVisual(pawn);
  }

  setInteractive(canShoot) {
    this.canShoot = canShoot;
    if (!canShoot) {
      this.dragging = false;
      this.dragPawn = null;
      if (this.aimGroup) this.aimGroup.visible = false;
      if (this.hoverMarker) this.hoverMarker.visible = false;
    }
    for (const p of this.pawns) this.syncBodyVisual(p);
  }

  getAvailablePawn() {
    return this.pawns.find((p) => !p.used && !p.offBoard) || null;
  }

  firePawn(pawnIndex, vx, vz, {
    isRemote = false,
    spin = 0,
    hitY = DEFAULT_HIT_Y,
    hitOffsetX = 0,
    hitOffsetZ = 0,
  } = {}) {
    const pawn = this.pawns[pawnIndex];
    if (!pawn || pawn.used || this.phase === 'sliding') return false;

    const speed = Math.hypot(vx, vz);
    if (speed < 1.2) return false;

    // Stand unused pawn upright right before flicking if it was nudged over by a previous shot
    this.standUpUnusedPawn(pawn);

    const applied = applyFlickImpulse(pawn, vx, vz, { hitY, hitOffsetX, hitOffsetZ, spin });
    pawn.used = true;

    this.activeShotPawnIdx = pawnIndex;
    this.kingKnockedThisShot = false;
    this.phase = 'sliding';
    this.slideTimer = 0;
    this.physicsAccum = 0;
    this.replayRemote = isRemote;
    this.canShoot = false;
    if (this.aiShotTimer) {
      clearTimeout(this.aiShotTimer);
      this.aiShotTimer = null;
    }
    this.aiShotScheduled = false;
    if (this.aimGroup) this.aimGroup.visible = false;
    if (this.hoverMarker) this.hoverMarker.visible = false;
    playClack(0.9);
    this.syncBodyVisual(pawn);

    // Relay raw pre-attenuation velocity + exact touch point so remote peer does not double-apply linFactor/deflect
    if (!isRemote && this.callbacks.onShotLaunch) {
      this.callbacks.onShotLaunch({
        pawnIndex,
        vx: applied.rawVx,
        vz: applied.rawVz,
        spin,
        hitY: applied.hitY,
        hitOffsetX: applied.hitOffsetX,
        hitOffsetZ: applied.hitOffsetZ,
      });
    }
    return true;
  }

  /**
   * AI aims at the King's current board position with enough power to knock it off
   * and fair human-like angular variance & touch-point precision.
   */
  scheduleAIShot() {
    if (this.disposed || this.aiShotScheduled) return;
    // Restore any unused pawn accidentally knocked off board before choosing
    for (const p of this.pawns) {
      if (!p.used && p.offBoard) this.standUpUnusedPawn(p);
    }
    const shot = computeAIShot(this.pawns, this.king);
    if (!shot) return;

    this.aiShotScheduled = true;
    this.aiShotTimer = setTimeout(() => {
      this.aiShotTimer = null;
      this.aiShotScheduled = false;
      if (this.disposed || this.phase !== 'idle') return;
      this.firePawn(shot.pawnIndex, shot.vx, shot.vz, {
        isRemote: false,
        spin: shot.spin,
        hitY: shot.hitY,
        hitOffsetX: shot.hitOffsetX,
        hitOffsetZ: shot.hitOffsetZ,
      });
    }, 950);
  }

  spawnHitSparks(x, z) {
    if (this.useFallback2D || !this.scene) return;
    const geo = new THREE.SphereGeometry(0.09, 6, 6);
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#facc15' : '#f97316',
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, 0.65, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 5.0;
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 3.4 + Math.random() * 3.8,
        vz: Math.sin(ang) * spd,
        life: 0.78 + Math.random() * 0.35,
      });
    }
  }

  stepPhysics(dt) {
    if (this.phase === 'sliding') {
      this.slideTimer += dt;
      this.physicsAccum += dt;
      const bodies = [...this.pawns, this.king].filter(Boolean);

      let steps = 0;
      while (this.physicsAccum >= FIXED_DT && steps < MAX_FRAME_SUBSTEPS) {
        stepPhysicsTick(bodies, this.king, FIXED_DT, {
          onClack: (intensity) => playClack(intensity),
          onKingKnock: () => {
            if (!this.kingKnockedThisShot) {
              this.kingKnockedThisShot = true;
              playHitKing();
              this.spawnHitSparks(this.king.x, this.king.z);
            }
          },
        });
        this.physicsAccum -= FIXED_DT;
        steps++;
      }

      for (const b of bodies) this.syncBodyVisual(b);

      if ((this.slideTimer > 0.25 && bodiesSettled(bodies)) || this.slideTimer > MAX_SHOT_TIME) {
        this.phase = 'idle';
        // Fired pawns stay on the board! Restore any UNUSED pawn knocked off by ricochet.
        for (const p of this.pawns) {
          if (!p.used && p.offBoard) this.standUpUnusedPawn(p);
        }
        const scored = this.kingKnockedThisShot || isKingKnocked(this.king);
        this.kingX = this.king.x;
        this.kingZ = this.king.z;
        for (const b of bodies) this.syncBodyVisual(b);

        if (!this.replayRemote && this.callbacks.onShotResult) {
          this.callbacks.onShotResult({
            scored,
            pawnIndex: this.activeShotPawnIdx,
            kingX: this.king.x,
            kingZ: this.king.z,
            pawns: this.getPawnsSnapshot(),
          });
        }
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        if (this.scene) this.scene.remove(pt.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= 12 * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y += pt.vy * dt;
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.material.opacity = Math.max(0, pt.life);
    }
  }

  renderFallback2D() {
    const ctx = this.fctx;
    const w = this.fallbackCanvas.width;
    const h = this.fallbackCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#2d1c13';
    ctx.fillRect(0, 0, w, h);

    const boardSize = Math.min(w, h) * 0.72;
    const ox = (w - boardSize) / 2;
    const oy = (h - boardSize) / 2;
    const sq = boardSize / 8;

    ctx.fillStyle = '#4c301c';
    ctx.fillRect(ox - 10, oy - 10, boardSize + 20, boardSize + 20);

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#ECD9B8' : '#8C6239';
        ctx.fillRect(ox + c * sq, oy + r * sq, sq, sq);
      }
    }

    const toPx = (x, z) => ({
      px: ox + ((x + BOARD_HALF) / 8) * boardSize,
      py: oy + ((z + BOARD_HALF) / 8) * boardSize,
    });

    if (this.king) {
      const { px, py } = toPx(this.king.x, this.king.z);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(this.king.tiltDir);
      const scaleX = this.king.toppled ? 1.35 : 1;
      const scaleY = this.king.toppled ? 0.75 : 1;
      ctx.scale(scaleX, scaleY);
      if (!this.king.offBoard && !this.king.toppled) {
        ctx.beginPath();
        ctx.arc(0, 0, sq * 0.44, 0, Math.PI * 2);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, sq * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = this.activeShooter === 'w' ? '#262326' : '#faf3e0';
      ctx.fill();
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#eab308';
      ctx.font = `bold ${Math.round(sq * 0.4)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♔', 0, 0);
      ctx.restore();
    }

    for (const p of this.pawns) {
      const { px, py } = toPx(p.x, p.z);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.tiltDir);
      const rx = p.toppled ? sq * 0.38 : sq * 0.28;
      const ry = p.toppled ? sq * 0.2 : sq * 0.28;
      ctx.globalAlpha = p.used ? 0.78 : 1.0;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = this.activeShooter === 'w' ? '#f7ecd4' : '#302c33';
      ctx.fill();
      ctx.strokeStyle = p.used ? '#666' : '#facc15';
      ctx.lineWidth = p.used ? 2 : 3;
      ctx.stroke();
      ctx.restore();
    }

    if (this.dragging && this.dragPawn) {
      const startX = this.dragPawn.x + this.dragHitOffsetX;
      const startZ = this.dragPawn.z + this.dragHitOffsetZ;
      const a = toPx(startX, startZ);
      const b = toPx(startX + this.aimVec.x * 0.28, startZ + this.aimVec.y * 0.28);
      const dotColor = getStrikeQualityColor(
        this.dragHitY,
        this.dragHitOffsetX,
        this.dragHitOffsetZ,
        this.aimVec.x,
        this.aimVec.y
      );
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(a.px, a.py, 5, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  loop = () => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.stepPhysics(dt);

    if (this.useFallback2D) {
      this.renderFallback2D();
    } else if (this.renderer && this.scene && this.camera) {
      // Gentle glow pulse on unused ready rings when idle
      const t = now * 0.005;
      for (const p of this.pawns) {
        if (p.readyRing && p.readyRing.visible) {
          p.readyRing.material.opacity = 0.55 + Math.sin(t + p.idx) * 0.35;
        }
      }
      this.renderer.render(this.scene, this.camera);
    }
  };

  getBoardPoint(clientX, clientY) {
    const rect = this.container.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;

    if (this.useFallback2D) {
      const boardSize = Math.min(rect.width, rect.height) * 0.72;
      const ox = (rect.width - boardSize) / 2;
      const oy = (rect.height - boardSize) / 2;
      return new THREE.Vector3(
        ((clientX - rect.left - ox) / boardSize) * 8 - BOARD_HALF,
        0,
        ((clientY - rect.top - oy) / boardSize) * 8 - BOARD_HALF
      );
    }

    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hit = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(this.floorPlane, hit);
    return hit;
  }

  samplePawnStrikePoint(clientX, clientY, allowFallback = true) {
    const unused = this.pawns.filter((p) => !p.used && !p.offBoard);
    if (unused.length === 0) return null;

    const clampOffsets = (rawX, rawZ) => {
      let ox = rawX;
      let oz = rawZ;
      const mag = Math.hypot(ox, oz);
      if (mag > PAWN_RADIUS) {
        ox = (ox / mag) * PAWN_RADIUS;
        oz = (oz / mag) * PAWN_RADIUS;
      }
      return { ox, oz };
    };

    if (this.useFallback2D) {
      if (!allowFallback) return null;
      const pt = this.getBoardPoint(clientX, clientY);
      let nearest = null;
      let bestDist = 1.20;
      for (const p of unused) {
        const d = Math.hypot(p.x - pt.x, p.z - pt.z);
        if (d < bestDist) {
          bestDist = d;
          nearest = p;
        }
      }
      if (!nearest) return null;
      const hitY = Math.max(0.05, Math.min(PAWN_HEIGHT, 0.25 + (nearest.z - pt.z) * 1.1));
      const hitOffsetX = Math.max(-PAWN_RADIUS, Math.min(PAWN_RADIUS, pt.x - nearest.x));
      return { pawn: nearest, hitY, hitOffsetX, hitOffsetZ: 0, directHit: false };
    }

    const rect = this.container.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    const meshes = unused.map((p) => p.bodyMesh).filter(Boolean);
    if (meshes.length > 0) {
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        const first = hits[0];
        const pawn = unused.find((p) => p.bodyMesh === first.object);
        if (pawn) {
          const hitY = Math.max(0.04, Math.min(PAWN_HEIGHT, first.point.y - pawn.y));
          const { ox, oz } = clampOffsets(first.point.x - pawn.x, first.point.z - pawn.z);
          return { pawn, hitY, hitOffsetX: ox, hitOffsetZ: oz, directHit: true };
        }
      }
    }

    if (!allowFallback) return null;

    const pt = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(this.floorPlane, pt);
    let nearest = null;
    let bestDist = 1.20;
    for (const p of unused) {
      const d = Math.hypot(p.x - pt.x, p.z - pt.z);
      if (d < bestDist) {
        bestDist = d;
        nearest = p;
      }
    }
    if (!nearest) return null;

    // Intersect camera ray with vertical camera-facing plane through the pawn center
    const vPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(nearest.x, 0, nearest.z)
    );
    const vHit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(vPlane, vHit)) {
      const hitY = Math.max(0.04, Math.min(PAWN_HEIGHT, vHit.y - nearest.y));
      const { ox, oz } = clampOffsets(vHit.x - nearest.x, vHit.z - nearest.z);
      return { pawn: nearest, hitY, hitOffsetX: ox, hitOffsetZ: oz, directHit: false };
    }

    return { pawn: nearest, hitY: DEFAULT_HIT_Y, hitOffsetX: 0, hitOffsetZ: 0, directHit: false };
  }

  onPointerDown = (e) => {
    if (!this.canShoot || this.phase !== 'idle') return;
    const sample = this.samplePawnStrikePoint(e.clientX, e.clientY, true);
    if (!sample) return;
    const nearest = sample.pawn;

    if (nearest.toppled || nearest.offBoard) {
      this.standUpUnusedPawn(nearest);
    }
    this.dragging = true;
    this.dragPawn = nearest;
    this.dragHitY = sample.hitY;
    this.dragHitOffsetX = sample.hitOffsetX;
    this.dragHitOffsetZ = sample.hitOffsetZ;
    const pt = this.getBoardPoint(e.clientX, e.clientY);
    this.dragStartWorld.copy(pt);
    this.dragCurrentWorld.copy(pt);
    this.aimVec.set(0, -1);
    this.aimSpin = 0;

    if (!this.useFallback2D) {
      if (this.hoverMarker) this.hoverMarker.visible = false;
      if (this.aimGroup && this.hitMarker) {
        this.aimGroup.visible = true;
        this.aimRing.position.set(nearest.x, 0.05, nearest.z);
        this.hitMarker.position.set(
          nearest.x + this.dragHitOffsetX,
          Math.max(0.06, this.dragHitY),
          nearest.z + this.dragHitOffsetZ
        );
        this.hitMarker.material.color.set(
          getStrikeQualityColor(this.dragHitY, this.dragHitOffsetX, this.dragHitOffsetZ, 0, -1)
        );
        const sx = nearest.x + this.dragHitOffsetX;
        const sy = Math.max(0.08, this.dragHitY);
        const sz = nearest.z + this.dragHitOffsetZ;
        const posAttr = this.aimLine.geometry.getAttribute('position');
        posAttr.setXYZ(0, sx, sy, sz);
        posAttr.setXYZ(1, sx, sy, sz);
        posAttr.needsUpdate = true;
        this.aimTip.visible = false;
      }
    }
    e.preventDefault();
  };

  onPointerMove = (e) => {
    if (!this.dragging || !this.dragPawn) {
      if (!this.useFallback2D && this.hoverMarker) {
        if (this.canShoot && this.phase === 'idle') {
          const hover = this.samplePawnStrikePoint(e.clientX, e.clientY, false);
          if (hover) {
            this.hoverMarker.visible = true;
            this.hoverMarker.position.set(
              hover.pawn.x + hover.hitOffsetX,
              Math.max(0.06, hover.hitY),
              hover.pawn.z + hover.hitOffsetZ
            );
            this.hoverMarker.material.color.set(
              getStrikeQualityColor(hover.hitY, hover.hitOffsetX, hover.hitOffsetZ, 0, -1)
            );
          } else {
            this.hoverMarker.visible = false;
          }
        } else {
          this.hoverMarker.visible = false;
        }
      }
      return;
    }

    const pt = this.getBoardPoint(e.clientX, e.clientY);
    this.dragCurrentWorld.copy(pt);

    let dx = pt.x - this.dragPawn.x;
    let dz = pt.z - this.dragPawn.z;
    // Support BOTH pull-back slingshot (dragging below pawn) and forward flick (dragging up)
    if (dz > 0.15) {
      dx = -dx;
      dz = -dz;
    }
    const len = Math.hypot(dx, dz);
    const clampedLen = Math.min(3.6, len);
    const power = clampedLen * 6.8;
    if (len > 0.05) {
      this.aimVec.set((dx / len) * power, (dz / len) * power);
      this.aimSpin = 0;
      this.updateAimVisual(
        this.dragPawn.x,
        this.dragPawn.z,
        dx / len,
        dz / len,
        clampedLen,
        this.dragHitY,
        this.dragHitOffsetX,
        this.dragHitOffsetZ
      );
    }
    e.preventDefault();
  };

  onPointerUp = () => {
    if (!this.dragging || !this.dragPawn) return;
    const vx = this.aimVec.x;
    const vz = this.aimVec.y;
    const pawnIdx = this.dragPawn.idx;
    const hitY = this.dragHitY;
    const hitOffsetX = this.dragHitOffsetX;
    const hitOffsetZ = this.dragHitOffsetZ;
    this.dragging = false;
    this.dragPawn = null;
    if (this.aimGroup) this.aimGroup.visible = false;
    if (this.aimTip) this.aimTip.visible = true;

    if (Math.hypot(vx, vz) > 2.2 && vz < -0.5) {
      this.firePawn(pawnIdx, vx, vz, {
        isRemote: false,
        spin: 0,
        hitY,
        hitOffsetX,
        hitOffsetZ,
      });
    }
  };

  updateAimVisual(x, z, dirX, dirZ, len, hitY = DEFAULT_HIT_Y, hitOffsetX = 0, hitOffsetZ = 0) {
    if (this.useFallback2D || !this.aimGroup) return;
    this.aimGroup.visible = true;
    const visLen = Math.max(0.95, len * 1.45);
    this.aimRing.position.set(x, 0.05, z);

    const sx = x + hitOffsetX;
    const sy = Math.max(0.08, hitY);
    const sz = z + hitOffsetZ;

    if (this.hitMarker) {
      this.hitMarker.position.set(sx, Math.max(0.06, hitY), sz);
      this.hitMarker.material.color.set(
        getStrikeQualityColor(hitY, hitOffsetX, hitOffsetZ, dirX, dirZ)
      );
    }

    const posAttr = this.aimLine.geometry.getAttribute('position');
    posAttr.setXYZ(0, sx, sy, sz);
    posAttr.setXYZ(1, sx + dirX * visLen, Math.max(0.10, sy * 0.65), sz + dirZ * visLen);
    posAttr.needsUpdate = true;

    this.aimTip.visible = true;
    this.aimTip.position.set(sx + dirX * (visLen + 0.15), Math.max(0.14, sy * 0.65), sz + dirZ * (visLen + 0.15));
    this.aimTip.rotation.y = Math.atan2(-dirX, -dirZ);
  }

  onResize = () => {
    if (this.disposed) return;
    const w = Math.max(300, this.container.clientWidth || 640);
    const h = Math.max(260, this.container.clientHeight || 420);
    if (this.useFallback2D && this.fallbackCanvas) {
      this.fallbackCanvas.width = w;
      this.fallbackCanvas.height = h;
    } else if (this.renderer && this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }
  };

  bindEvents() {
    this.container.style.touchAction = 'none';
    this.container.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('resize', this.onResize);
  }

  dispose() {
    this.disposed = true;
    if (this.aiShotTimer) {
      clearTimeout(this.aiShotTimer);
      this.aiShotTimer = null;
    }
    this.aiShotScheduled = false;
    if (this.animId) cancelAnimationFrame(this.animId);
    this.container.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('resize', this.onResize);
    if (this.renderer) {
      this.renderer.dispose();
    }
  }
}
