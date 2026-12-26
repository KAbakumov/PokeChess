/**
 * 3D Three.js "Chapayev" Physics Penalty Mini-Game.
 *
 * Rules:
 * - 5 pawns lined along shooter's first row; opponent's King spawns randomly on opposite first row.
 * - Drag/flick a pawn (touch or mouse) with a live 3D aiming trajectory arrow & power ring.
 * - Hit the King to score +1 point and respawn the King randomly on the opponent's first row.
 * - Each player shoots all 5 pawns sequentially (or 1-by-1 in sudden-death overtime when tied).
 * - Includes automatic Canvas2D fallback if WebGL is unavailable in headless/limited browsers.
 */

import * as THREE from 'three';
import { playClack, playHitKing } from '../audio/sfx.js';

const BOARD_HALF = 4.0;
const PAWN_RADIUS = 0.36;
const KING_RADIUS = 0.44;
const FRICTION = 2.65;
const SUBSTEPS = 4;

export class Penalty3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks; // { onShotLaunch, onShotResult, onClose }
    this.disposed = false;
    this.animId = null;
    this.lastTime = 0;

    this.mode = 'solo'; // 'solo' | 'multiplayer' | 'practice'
    this.localColor = 'w';
    this.activeShooter = 'w';
    this.kingX = 0;
    this.shotsRemaining = 5;
    this.canShoot = false;
    this.phase = 'idle'; // 'idle' | 'sliding' | 'respawning'
    this.shotHasHitKing = false;
    this.activeShotPawnIdx = -1;
    this.slideTimer = 0;
    this.replayRemote = false;

    this.pawns = []; // { idx, x, z, y, vx, vz, vy, mesh, used, alive, falling }
    this.king = null; // { x, z, y, vx, vz, vy, mesh, alive }
    this.particles = [];

    this.dragging = false;
    this.dragPawn = null;
    this.dragStartWorld = new THREE.Vector3();
    this.dragCurrentWorld = new THREE.Vector3();
    this.aimVec = new THREE.Vector2(0, 0);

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
    this.scene.fog = new THREE.Fog('#191513', 16, 32);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);
    this.camera.position.set(0, 6.9, 8.6);
    this.camera.lookAt(0, 0, -0.6);

    // Warm studio tabletop lighting
    const ambient = new THREE.AmbientLight('#f7ebd4', 0.65);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight('#fff2d6', 1.35);
    key.position.set(6, 12, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 30;
    const sc = 6;
    key.shadow.camera.left = -sc;
    key.shadow.camera.right = sc;
    key.shadow.camera.top = sc;
    key.shadow.camera.bottom = -sc;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight('#60a5fa', 0.45);
    rim.position.set(-7, 5, -8);
    this.scene.add(rim);

    // Wooden chessboard frame
    const frameGeo = new THREE.BoxGeometry(9.2, 0.48, 9.2);
    const frameMat = new THREE.MeshStandardMaterial({ color: '#452c1b', roughness: 0.45, metalness: 0.12 });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.y = -0.26;
    frameMesh.receiveShadow = true;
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
    // Subtle wood grain lines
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
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.42, metalness: 0.05 });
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
    const ringMat = new THREE.MeshBasicMaterial({ color: '#facc15', side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    this.aimRing = new THREE.Mesh(ringGeo, ringMat);
    this.aimRing.position.y = 0.04;
    this.aimGroup.add(this.aimRing);
    this.scene.add(this.aimGroup);

    // Raycaster for pointer interaction
    this.raycaster = new THREE.Raycaster();
    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Shared geometries
    this.pawnGeo = this.createPawnGeometry();
    this.kingGeo = this.createKingGeometry();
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

  buildKingMesh(color) {
    const group = new THREE.Group();
    const isW = color === 'w';
    const mat = new THREE.MeshStandardMaterial({
      color: isW ? '#faf3e0' : '#262326',
      roughness: isW ? 0.28 : 0.22,
      metalness: isW ? 0.12 : 0.35,
    });
    const body = new THREE.Mesh(this.kingGeo, mat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const goldMat = new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.75, roughness: 0.25 });
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.36, 0.11), goldMat);
    vBar.position.y = 1.46;
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.10, 0.11), goldMat);
    hBar.position.y = 1.50;
    group.add(vBar, hBar);

    // Target halo ring under King
    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.50, 0.60, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ef4444', side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
    );
    halo.position.y = 0.03;
    group.add(halo);
    return group;
  }

  buildPawnMesh(color) {
    const isW = color === 'w';
    const mat = new THREE.MeshStandardMaterial({
      color: isW ? '#f7ecd4' : '#302c33',
      roughness: isW ? 0.32 : 0.26,
      metalness: isW ? 0.1 : 0.3,
    });
    const mesh = new THREE.Mesh(this.pawnGeo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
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

  setupBatch({ shooterColor, pawnCount = 5, kingX = 0, interactive = true }) {
    this.activeShooter = shooterColor;
    this.canShoot = interactive;
    this.kingX = kingX;
    this.phase = 'idle';
    this.shotHasHitKing = false;
    this.activeShotPawnIdx = -1;
    this.dragging = false;
    this.dragPawn = null;

    if (!this.useFallback2D && this.scene) {
      for (const p of this.pawns) {
        if (p.mesh) this.scene.remove(p.mesh);
      }
      if (this.king?.mesh) this.scene.remove(this.king.mesh);
      for (const pt of this.particles) this.scene.remove(pt.mesh);
      this.particles = [];
      this.aimGroup.visible = false;
    }

    this.pawns = [];
    const xs = pawnCount === 1
      ? [0]
      : Array.from({ length: pawnCount }, (_, i) => -2.8 + (5.6 * i) / (pawnCount - 1));

    xs.forEach((x, idx) => {
      const mesh = this.useFallback2D ? null : this.buildPawnMesh(shooterColor);
      if (mesh) {
        mesh.position.set(x, 0, 3.2);
        this.scene.add(mesh);
      }
      this.pawns.push({
        idx,
        x,
        z: 3.2,
        y: 0,
        vx: 0,
        vz: 0,
        vy: 0,
        mesh,
        used: false,
        alive: true,
        falling: false,
      });
    });

    const oppColor = shooterColor === 'w' ? 'b' : 'w';
    const kMesh = this.useFallback2D ? null : this.buildKingMesh(oppColor);
    if (kMesh) {
      kMesh.position.set(kingX, 0, -3.2);
      this.scene.add(kMesh);
    }
    this.king = {
      x: kingX,
      z: -3.2,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      mesh: kMesh,
      alive: true,
      falling: false,
    };
  }

  respawnKing(nextKingX) {
    this.kingX = nextKingX;
    this.king.x = nextKingX;
    this.king.z = -3.2;
    this.king.y = 0;
    this.king.vx = 0;
    this.king.vz = 0;
    this.king.vy = 0;
    this.king.alive = true;
    this.king.falling = false;
    if (this.king.mesh) {
      this.king.mesh.position.set(nextKingX, 0, -3.2);
      this.king.mesh.rotation.set(0, 0, 0);
      this.king.mesh.visible = true;
    }
  }

  setInteractive(canShoot) {
    this.canShoot = canShoot;
    if (!canShoot) {
      this.dragging = false;
      this.dragPawn = null;
      if (this.aimGroup) this.aimGroup.visible = false;
    }
  }

  getAvailablePawn() {
    return this.pawns.find((p) => !p.used && p.alive) || null;
  }

  firePawn(pawnIndex, vx, vz, { isRemote = false } = {}) {
    const pawn = this.pawns[pawnIndex];
    if (!pawn || pawn.used || this.phase === 'sliding') return false;

    const speed = Math.hypot(vx, vz);
    const maxSpeed = 16.5;
    if (speed < 1.2) return false;
    const scale = speed > maxSpeed ? maxSpeed / speed : 1;

    pawn.vx = vx * scale;
    pawn.vz = vz * scale;
    pawn.used = true;
    this.activeShotPawnIdx = pawnIndex;
    this.shotHasHitKing = false;
    this.phase = 'sliding';
    this.slideTimer = 0;
    this.replayRemote = isRemote;
    this.canShoot = false;
    if (this.aimGroup) this.aimGroup.visible = false;
    playClack(0.85);

    if (!isRemote && this.callbacks.onShotLaunch) {
      this.callbacks.onShotLaunch({ pawnIndex, vx: pawn.vx, vz: pawn.vz });
    }
    return true;
  }

  /**
   * AI visually aims and shoots a pawn with calibrated variance so matches feel dramatic!
   */
  scheduleAIShot() {
    const pawn = this.getAvailablePawn();
    if (!pawn || this.disposed) return;

    const dx = this.king.x - pawn.x;
    const dz = this.king.z - pawn.z;
    const baseAngle = Math.atan2(dz, dx);
    // ~50% accuracy variance for exciting duels
    const spread = (Math.random() - 0.5) * 0.22;
    const angle = baseAngle + spread;
    const dist = Math.hypot(dx, dz);
    const power = Math.min(15.2, Math.max(9.8, dist * 1.65 + (Math.random() - 0.45) * 2.2));

    setTimeout(() => {
      if (this.disposed || this.phase !== 'idle') return;
      this.firePawn(pawn.idx, Math.cos(angle) * power, Math.sin(angle) * power, { isRemote: false });
    }, 950);
  }

  spawnHitSparks(x, z) {
    if (this.useFallback2D || !this.scene) return;
    const geo = new THREE.SphereGeometry(0.09, 6, 6);
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#facc15' : '#f97316',
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, 0.55, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.5;
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 3.0 + Math.random() * 3.5,
        vz: Math.sin(ang) * spd,
        life: 0.75 + Math.random() * 0.3,
      });
    }
  }

  stepPhysics(dt) {
    if (this.phase === 'sliding') {
      this.slideTimer += dt;
      const subDt = dt / SUBSTEPS;

      for (let s = 0; s < SUBSTEPS; s++) {
        const bodies = [...this.pawns.filter((p) => p.alive), ...(this.king?.alive ? [this.king] : [])];
        for (const b of bodies) {
          b.x += b.vx * subDt;
          b.z += b.vz * subDt;

          if (!b.falling) {
            const damp = Math.max(0, 1 - FRICTION * subDt);
            b.vx *= damp;
            b.vz *= damp;
            if (Math.hypot(b.vx, b.vz) < 0.08) {
              b.vx = 0;
              b.vz = 0;
            }
            if (Math.abs(b.x) > BOARD_HALF + 0.12 || Math.abs(b.z) > BOARD_HALF + 0.12) {
              b.falling = true;
            }
          } else {
            b.vy -= 18 * subDt;
            b.y += b.vy * subDt;
            if (b.y < -5) b.alive = false;
          }
        }

        // Elastic disc-disc collisions
        for (let i = 0; i < bodies.length; i++) {
          for (let j = i + 1; j < bodies.length; j++) {
            const a = bodies[i];
            const b = bodies[j];
            if (a.falling || b.falling) continue;
            const ra = a === this.king ? KING_RADIUS : PAWN_RADIUS;
            const rb = b === this.king ? KING_RADIUS : PAWN_RADIUS;
            const minDist = ra + rb;
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 0 && dist < minDist) {
              const nx = dx / dist;
              const nz = dz / dist;
              const overlap = minDist - dist;
              a.x -= nx * overlap * 0.5;
              a.z -= nz * overlap * 0.5;
              b.x += nx * overlap * 0.5;
              b.z += nz * overlap * 0.5;

              const dvx = b.vx - a.vx;
              const dvz = b.vz - a.vz;
              const rel = dvx * nx + dvz * nz;
              if (rel < 0) {
                const restitution = 0.86;
                const imp = -(1 + restitution) * rel * 0.5;
                a.vx -= imp * nx;
                a.vz -= imp * nz;
                b.vx += imp * nx;
                b.vz += imp * nz;

                if ((a === this.king || b === this.king) && !this.shotHasHitKing) {
                  this.shotHasHitKing = true;
                  playHitKing();
                  this.spawnHitSparks(this.king.x, this.king.z);
                } else if (Math.abs(rel) > 1.2) {
                  playClack(Math.min(1, Math.abs(rel) / 8));
                }
              }
            }
          }
        }
      }

      // Sync meshes
      for (const p of this.pawns) {
        if (!p.mesh) continue;
        p.mesh.visible = p.alive;
        p.mesh.position.set(p.x, p.y, p.z);
        if (p.falling) {
          p.mesh.rotation.x += dt * 4.5;
          p.mesh.rotation.z += dt * 2.5;
        }
      }
      if (this.king?.mesh) {
        this.king.mesh.visible = this.king.alive;
        this.king.mesh.position.set(this.king.x, this.king.y, this.king.z);
        if (this.king.falling) {
          this.king.mesh.rotation.x += dt * 3.8;
        }
      }

      // Check settled state
      const allStopped = this.pawns.every(
        (p) => !p.alive || (!p.falling && Math.hypot(p.vx, p.vz) < 0.08)
      ) && (!this.king.alive || (!this.king.falling && Math.hypot(this.king.vx, this.king.vz) < 0.08));

      if (allStopped || this.slideTimer > 3.2) {
        this.phase = 'idle';
        // Remove the pawn that just fired so the board stays clean
        const shotPawn = this.pawns[this.activeShotPawnIdx];
        if (shotPawn) {
          shotPawn.alive = false;
          if (shotPawn.mesh) shotPawn.mesh.visible = false;
        }
        const scored = this.shotHasHitKing;
        if (!this.replayRemote && this.callbacks.onShotResult) {
          this.callbacks.onShotResult({ scored, pawnIndex: this.activeShotPawnIdx });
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
    ctx.fillStyle = '#1d1714';
    ctx.fillRect(0, 0, w, h);

    const boardSize = Math.min(w, h) * 0.84;
    const ox = (w - boardSize) / 2;
    const oy = (h - boardSize) / 2;
    const sq = boardSize / 8;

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

    if (this.king?.alive) {
      const { px, py } = toPx(this.king.x, this.king.z);
      ctx.beginPath();
      ctx.arc(px, py, sq * 0.44, 0, Math.PI * 2);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, py, sq * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = this.activeShooter === 'w' ? '#262326' : '#faf3e0';
      ctx.fill();
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#eab308';
      ctx.font = `bold ${Math.round(sq * 0.42)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♔', px, py);
    }

    for (const p of this.pawns) {
      if (!p.alive) continue;
      const { px, py } = toPx(p.x, p.z);
      ctx.beginPath();
      ctx.arc(px, py, sq * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = this.activeShooter === 'w' ? '#f7ecd4' : '#302c33';
      ctx.fill();
      ctx.strokeStyle = p.used ? '#666' : '#facc15';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    if (this.dragging && this.dragPawn) {
      const a = toPx(this.dragPawn.x, this.dragPawn.z);
      const b = toPx(this.dragPawn.x + this.aimVec.x * 0.4, this.dragPawn.z + this.aimVec.y * 0.4);
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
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
      // Gentle glow pulse on available pawns when idle
      const t = now * 0.004;
      for (const p of this.pawns) {
        if (p.mesh && p.alive && !p.used && this.canShoot && this.phase === 'idle') {
          p.mesh.position.y = Math.sin(t + p.idx) * 0.035;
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
      const boardSize = Math.min(rect.width, rect.height) * 0.84;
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

  onPointerDown = (e) => {
    if (!this.canShoot || this.phase !== 'idle') return;
    const pt = this.getBoardPoint(e.clientX, e.clientY);
    let nearest = null;
    let bestDist = 1.05;
    for (const p of this.pawns) {
      if (p.used || !p.alive) continue;
      const d = Math.hypot(p.x - pt.x, p.z - pt.z);
      if (d < bestDist) {
        bestDist = d;
        nearest = p;
      }
    }
    if (!nearest) nearest = this.getAvailablePawn();
    if (!nearest) return;

    this.dragging = true;
    this.dragPawn = nearest;
    this.dragStartWorld.copy(pt);
    this.dragCurrentWorld.copy(pt);
    this.aimVec.set(0, -1);
    e.preventDefault();
  };

  onPointerMove = (e) => {
    if (!this.dragging || !this.dragPawn) return;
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
    const clampedLen = Math.min(3.5, len);
    const power = clampedLen * 4.7;
    if (len > 0.05) {
      this.aimVec.set((dx / len) * power, (dz / len) * power);
      this.updateAimVisual(this.dragPawn.x, this.dragPawn.z, dx / len, dz / len, clampedLen);
    }
    e.preventDefault();
  };

  onPointerUp = () => {
    if (!this.dragging || !this.dragPawn) return;
    const vx = this.aimVec.x;
    const vz = this.aimVec.y;
    const pawnIdx = this.dragPawn.idx;
    this.dragging = false;
    this.dragPawn = null;
    if (this.aimGroup) this.aimGroup.visible = false;

    if (Math.hypot(vx, vz) > 1.8 && vz < -0.5) {
      this.firePawn(pawnIdx, vx, vz, { isRemote: false });
    }
  };

  updateAimVisual(x, z, dirX, dirZ, len) {
    if (this.useFallback2D || !this.aimGroup) return;
    this.aimGroup.visible = true;
    const visLen = Math.max(0.9, len * 1.45);
    this.aimRing.position.set(x, 0.05, z);
    const posAttr = this.aimLine.geometry.getAttribute('position');
    posAttr.setXYZ(0, x, 0.08, z);
    posAttr.setXYZ(1, x + dirX * visLen, 0.08, z + dirZ * visLen);
    posAttr.needsUpdate = true;

    this.aimTip.position.set(x + dirX * (visLen + 0.15), 0.14, z + dirZ * (visLen + 0.15));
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
