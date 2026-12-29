/**
 * STRIKE 1000 — Shootable floor-weapon pads.
 *
 * Every weapon pad is a small rigid body. A round that lands on a rifle — or
 * an M67 blast next to it — wakes the body, shoves it along the round's travel
 * vector with off-centre spin, and the gun skids, tumbles and settles flat
 * somewhere else on the floor. The pad stays live where it comes to rest: the
 * engine reads `x(i)` / `z(i)` instead of the static map table, so a
 * knocked-away rifle can still be picked up.
 *
 * Rendering stays at one instanced draw call per weapon: a placeholder box mesh
 * covers pads until `hydrateAuthored()` swaps them onto the real LOD2 geometry.
 */
import { simpler } from './simpler';
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { solidsNear } from '../map/solid-grid';
import { PAD_COLORS, PickupPads } from './pickup-pads';
import type { AABB, WeaponId, WeaponPickupDef } from '../types';
import { loadWeaponPickupGeometry } from './weapon-models';

export interface PickupHit {
  index: number;
  t: number;
  x: number;
  y: number;
  z: number;
}

/** Instance height of a pad at rest (unchanged from the static placement). */
const REST_Y = 0.05;
/** Authored LOD2 pickups were authored with their origin 0.035 m lower. */
const AUTHORED_Y_OFFSET = 0.015 - REST_Y;

const GRAVITY = 14.5;
/** Barrel sample chain: half length (m). Rifles are 0.76–0.88 m long. */
const HALF_LEN = 0.34;

/* Bullet hit box in body space. The geometry is baked lying flat, so local Y
 * is the rifle's thickness, X its height (mag included) and Z its length.
 * Deliberately a little fatter than the mesh so a grazing shot still connects. */
const HIT_HX = 0.1;
const HIT_HY = 0.085;
const HIT_HZ = 0.46;
/** Squared bounding-sphere radius used to reject pads before the slab test. */
const HIT_R2 = 0.62 * 0.62;

const GROUND_DRAG = 4.0;
const AIR_DRAG = 0.12;
const SPIN_DRAG_GROUND = 3.4;
const SPIN_DRAG_AIR = 0.35;
const BOUNCE = 0.33;
/** Spring/damper that lays a tipped rifle back down flat on the floor. */
const LEVEL_K = 62;
const LEVEL_DAMP = 8.6;
const MAX_SPEED = 10.5;
const MAX_SPIN = 17;
const SLEEP_LIN = 0.085;
const SLEEP_ANG = 0.32;

interface PickupBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  ax: number;
  ay: number;
  az: number;
  sleeping: boolean;
  /** local→world basis, 3 columns: [0..2] = +X, [3..5] = +Y, [6..8] = +Z. */
  rot: Float32Array;
  homeX: number;
  homeY: number;
  homeZ: number;
  homeRy: number;
  yOffset: number;
}

interface AuthoredSlot {
  mesh: THREE.InstancedMesh;
  k: number;
}

/* --------------------------------------------------------------- scratch */

const sEuler = new THREE.Euler();
const sQuat = new THREE.Quaternion();
const sMat = new THREE.Matrix4();
const sPos = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const Q_FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

/* --------------------------------------------------------------- helpers */

/** Merge indexed box geometries into one buffer (keeps the pad at 1 draw call). */
function mergeBoxes(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : 0;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geos) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute;
    pos.set(p.array as unknown as number[], vo * 3);
    nor.set(n.array as unknown as number[], vo * 3);
    uv.set(t.array as unknown as number[], vo * 2);
    const gi = g.index;
    if (gi) {
      const arr = gi.array as unknown as number[];
      for (let i = 0; i < arr.length; i++) idx[io + i] = arr[i] + vo;
      io += arr.length;
    }
    vo += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/** Nearest flat pose: pitch and roll both snap to a multiple of π. */
function nearestFlat(angle: number): number {
  return Math.round(angle / (Math.PI * 2)) * (Math.PI * 2);
}

/* ---------------------------------------------------------------- system */

export class PickupSystem {
  readonly group = new THREE.Group();

  private pickups: WeaponPickupDef[];
  private solids: AABB[];
  private readonly count: number;
  private readonly bodies: PickupBody[];

  private readonly proceduralGeo: THREE.BufferGeometry;
  private readonly proceduralMat: THREE.MeshStandardMaterial;
  private readonly procedural: THREE.InstancedMesh;
  private readonly glowGeo: THREE.PlaneGeometry;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly glow: THREE.InstancedMesh;
  private readonly pads: PickupPads;
  private readonly zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  private readonly authored: (AuthoredSlot | null)[];
  private readonly authoredMeshes: THREE.InstancedMesh[] = [];
  private disposed = false;

  constructor(pickups: WeaponPickupDef[], solids: AABB[], glowTexture: THREE.Texture) {
    this.pickups = pickups;
    this.solids = solids;
    this.count = pickups.length;
    this.bodies = new Array<PickupBody>(this.count);
    this.authored = new Array<AuthoredSlot | null>(this.count).fill(null);
    this.group.name = 'floor-pickups';

    /* ---- procedural placeholder: blocky rifle for pads without a LOD2 ---- */
    const receiver = new THREE.BoxGeometry(0.055, 0.075, 0.28);
    const barrel = new THREE.BoxGeometry(0.022, 0.024, 0.28);
    barrel.translate(0, 0.012, -0.25);
    const stock = new THREE.BoxGeometry(0.046, 0.082, 0.2);
    stock.translate(0, -0.008, 0.22);
    const mag = new THREE.BoxGeometry(0.034, 0.13, 0.06);
    mag.rotateX(0.22);
    mag.translate(0, -0.085, -0.05);
    const grip = new THREE.BoxGeometry(0.036, 0.1, 0.042);
    grip.rotateX(-0.3);
    grip.translate(0, -0.078, 0.078);
    const rail = new THREE.BoxGeometry(0.02, 0.016, 0.2);
    rail.translate(0, 0.046, -0.02);
    const sight = new THREE.BoxGeometry(0.008, 0.052, 0.014);
    sight.translate(0, 0.042, -0.36);
    const muzzle = new THREE.BoxGeometry(0.032, 0.034, 0.05);
    muzzle.translate(0, 0.012, -0.41);
    this.proceduralGeo = mergeBoxes([receiver, barrel, stock, mag, grip, rail, sight, muzzle]);
    this.proceduralGeo.rotateZ(Math.PI / 2);
    this.proceduralMat = new THREE.MeshStandardMaterial({
      color: 0x45474e,
      roughness: 0.44,
      metalness: 0.52,
      emissive: new THREE.Color(0x2e1e0a),
      emissiveIntensity: 0.85,
    });
    this.procedural = new THREE.InstancedMesh(
      this.proceduralGeo,
      this.proceduralMat,
      this.count,
    );
    this.procedural.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.procedural.frustumCulled = false;

    this.glowGeo = new THREE.PlaneGeometry(0.9, 0.9);
    this.glowMat = new THREE.MeshBasicMaterial({
      map: glowTexture,
      color: 0xffffff,
      transparent: true,
      opacity: 0.4,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glow = new THREE.InstancedMesh(this.glowGeo, this.glowMat, this.count);
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 1;
    const tint = new THREE.Color();
    pickups.forEach((p, i) => this.glow.setColorAt(i, tint.setHex(PAD_COLORS[p.weapon])));

    this.pads = new PickupPads(this.count);
    this.pads.place(pickups);

    this.group.add(this.pads.group);
    this.group.add(this.procedural);
    this.group.add(this.glow);

    /* ---- bodies ---- */
    for (let i = 0; i < this.count; i++) {
      const p = pickups[i];
      const yaw = i * 0.7;
      const body: PickupBody = {
        x: p.x,
        y: (p.y ?? 0) + REST_Y,
        z: p.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: yaw,
        rz: 0,
        ax: 0,
        ay: 0,
        az: 0,
        sleeping: true,
        rot: new Float32Array(9),
        homeX: p.x,
        homeY: (p.y ?? 0) + REST_Y,
        homeZ: p.z,
        homeRy: yaw,
        yOffset: 0,
      };
      this.bodies[i] = body;
      this.refreshRot(body);
      this.writeMatrix(i);
    }
    this.procedural.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;
  }

  /** The map changed: move every pad to its new home. Same guns, same order. */
  relocate(pickups: WeaponPickupDef[], solids: AABB[]): void {
    this.pickups = pickups;
    this.solids = solids;
    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];
      b.homeX = pickups[i].x;
      b.homeY = (pickups[i].y ?? 0) + REST_Y;
      b.homeZ = pickups[i].z;
    }
    this.pads.place(pickups);
    this.reset();
  }

  /* ------------------------------------------------------------- queries */

  /** Live X of pad `i` — pads move once they have been shot. */
  x(i: number): number {
    return this.bodies[i]?.x ?? this.pickups[i].x;
  }

  /** Live Y of pad `i` — prevents grabbing rifles blasted high overhead. */
  y(i: number): number {
    return this.bodies[i]?.y ?? REST_Y;
  }

  /** Live Z of pad `i`. */
  z(i: number): number {
    return this.bodies[i]?.z ?? this.pickups[i].z;
  }

  /* ------------------------------------------------------------- hit test */

  /**
   * Ray test against every floor weapon, moving or at rest. Uses the cached
   * body basis to slab-test the rifle's oriented box in body space.
   */
  raycastHit(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
  ): PickupHit | null {
    let bestT = maxT;
    let bestIdx = -1;

    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];

      // Cheap bounding-sphere reject before the slab test
      const cx = b.x - ox;
      const cy = b.y - oy;
      const cz = b.z - oz;
      const proj = cx * dx + cy * dy + cz * dz;
      if (proj < -0.7 || proj > bestT + 0.7) continue;
      if (cx * cx + cy * cy + cz * cz - proj * proj > HIT_R2) continue;

      const r = b.rot;
      const px = ox - b.x;
      const py = oy - b.y;
      const pz = oz - b.z;
      const lox = px * r[0] + py * r[1] + pz * r[2];
      const loy = px * r[3] + py * r[4] + pz * r[5];
      const loz = px * r[6] + py * r[7] + pz * r[8];
      const ldx = dx * r[0] + dy * r[1] + dz * r[2];
      const ldy = dx * r[3] + dy * r[4] + dz * r[5];
      const ldz = dx * r[6] + dy * r[7] + dz * r[8];

      let tmin = 0;
      let tmax = bestT;
      let miss = false;

      /* X slab */
      if (Math.abs(ldx) < 1e-6) {
        if (lox < -HIT_HX || lox > HIT_HX) miss = true;
      } else {
        const inv = 1 / ldx;
        let t1 = (-HIT_HX - lox) * inv;
        let t2 = (HIT_HX - lox) * inv;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) miss = true;
      }

      /* Y slab */
      if (!miss) {
        if (Math.abs(ldy) < 1e-6) {
          if (loy < -HIT_HY || loy > HIT_HY) miss = true;
        } else {
          const inv = 1 / ldy;
          let t1 = (-HIT_HY - loy) * inv;
          let t2 = (HIT_HY - loy) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }

      /* Z slab */
      if (!miss) {
        if (Math.abs(ldz) < 1e-6) {
          if (loz < -HIT_HZ || loz > HIT_HZ) miss = true;
        } else {
          const inv = 1 / ldz;
          let t1 = (-HIT_HZ - loz) * inv;
          let t2 = (HIT_HZ - loz) * inv;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }

      if (miss) continue;
      if (tmin < bestT) {
        bestT = tmin;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) return null;
    return {
      index: bestIdx,
      t: bestT,
      x: ox + dx * bestT,
      y: oy + dy * bestT,
      z: oz + dz * bestT,
    };
  }

  /* ---------------------------------------------------------------- kicks */

  /**
   * Bullet impulse on a floor weapon. `damage` is the weapon's listed damage,
   * so an AWP throws a rifle much further than an MP5. The body is woken,
   * shoved along the round's travel vector with a small upward pop, and given
   * spin from the off-centre hit plus a forward tumble.
   */
  kickAt(
    index: number,
    dx: number,
    dy: number,
    dz: number,
    damage: number,
    hx: number,
    hy: number,
    hz: number,
  ): boolean {
    const b = this.bodies[index];
    if (!b) return false;

    const power = Math.max(0.85, Math.min(5.8, damage * 0.062));
    const lx = hx - b.x;
    const ly = hy - b.y;
    const lz = hz - b.z;

    b.sleeping = false;
    b.vx += dx * power;
    b.vy += Math.max(0, dy) * power + power * 0.4;
    b.vz += dz * power;

    // Torque from the off-centre hit: r × F
    const k = power * 1.35;
    b.ax += (ly * dz - lz * dy) * k;
    b.ay += (lz * dx - lx * dz) * k * 0.75;
    b.az += (lx * dy - ly * dx) * k;

    // Friction at the floor contact patch drags the leading end down, so a
    // round travelling +Z pitches the stock end under — a natural forward flip.
    b.ax += dz * power * 0.55 + (Math.random() - 0.5) * power * 0.9;
    b.az += -dx * power * 0.55 + (Math.random() - 0.5) * power * 0.9;
    b.ay += (Math.random() - 0.5) * power * 0.7;

    this.clamp(b);
    return true;
  }

  /**
   * Shove every floor weapon inside an HE blast sphere. Radial impulse with
   * linear falloff from the blast centre, plus a hard upward pop and tumble.
   */
  blastNear(cx: number, cy: number, cz: number, radius: number): number {
    const r2 = radius * radius;
    let moved = 0;
    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];
      const dx = b.x - cx;
      const dy = b.y - cy;
      const dz = b.z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;

      const d = Math.sqrt(d2) || 0.01;
      const falloff = 1 - d / radius;
      const power = 1.5 + falloff * 4.7;

      b.sleeping = false;
      b.vx += (dx / d) * power;
      b.vy += Math.max(0, dy / d) * power + power * 0.5;
      b.vz += (dz / d) * power;
      b.ax += (Math.random() - 0.5) * power * 2.6;
      b.ay += (Math.random() - 0.5) * power * 1.8;
      b.az += (Math.random() - 0.5) * power * 2.6;

      this.clamp(b);
      moved++;
    }
    return moved;
  }

  private clamp(b: PickupBody): void {
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    if (sp > MAX_SPEED) {
      const k = MAX_SPEED / sp;
      b.vx *= k;
      b.vy *= k;
      b.vz *= k;
    }
    const spin = Math.hypot(b.ax, b.ay, b.az);
    if (spin > MAX_SPIN) {
      const k = MAX_SPIN / spin;
      b.ax *= k;
      b.ay *= k;
      b.az *= k;
    }
  }

  /* ---------------------------------------------------------------- update */

  update(dt: number): void {
    if (dt <= 0) return;
    this.pads.update(dt);
    const safeDt = Math.min(0.05, dt);
    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];
      if (b.sleeping) continue;
      const spd = Math.hypot(b.vx, b.vy, b.vz);
      const steps = spd * safeDt > 0.12 ? Math.min(4, Math.ceil((spd * safeDt) / 0.12)) : 1;
      const subDt = safeDt / steps;
      for (let s = 0; s < steps && !b.sleeping; s++) {
        this.step(b, subDt);
      }
      this.writeMatrix(i);
    }
  }

  private step(b: PickupBody, dt: number): void {
    b.vy -= GRAVITY * dt;

    const air = Math.exp(-AIR_DRAG * dt);
    b.vx *= air;
    b.vy *= air;
    b.vz *= air;
    const spinAir = Math.exp(-SPIN_DRAG_AIR * dt);
    b.ax *= spinAir;
    b.ay *= spinAir;
    b.az *= spinAir;

    const prevY = b.y;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    b.rx += b.ax * dt;
    b.ry += b.ay * dt;
    b.rz += b.az * dt;
    if (b.y > CEILING_Y - REST_Y) {
      b.y = CEILING_Y - REST_Y;
      if (b.vy > 0) b.vy = -b.vy * BOUNCE;
    }
    this.refreshRot(b);

    /* ---- support surface under the rifle (floor y=0 or low brick top) ---- */
    let supportY = 0;
    const solids = solidsNear(this.solids, b.x, b.z);
    for (let k = 0; k < solids.length; k++) {
      const box = solids[k];
      if (box.maxY >= CEILING_Y - 0.25) continue;
      if (b.x + 0.12 <= box.minX || b.x - 0.12 >= box.maxX || b.z + 0.12 <= box.minZ || b.z - 0.12 >= box.maxZ) continue;
      if (prevY >= box.maxY + REST_Y - 0.08 && b.y <= box.maxY + REST_Y + 0.04) {
        if (box.maxY > supportY) supportY = box.maxY;
      }
    }

    /* ---- floor / brick-top contact sampled at three points along the barrel ---- */
    let lowest = Infinity;
    let lowArmX = 0;
    let lowArmZ = 0;
    for (let s = -1; s <= 1; s++) {
      const off = s * HALF_LEN;
      const py = b.y + b.rot[7] * off;
      if (py < lowest) {
        lowest = py;
        lowArmX = b.rot[6] * off;
        lowArmZ = b.rot[8] * off;
      }
    }

    const restHeight = supportY + REST_Y;
    let onFloor = false;
    /** Signed gap to the nearest flat pose (0 = lying perfectly flat). */
    let dRx = 0;
    let dRz = 0;
    if (lowest < restHeight) {
      b.y += restHeight - lowest;
      onFloor = true;

      const impact = b.vy;
      if (impact < 0) {
        b.vy = -impact * BOUNCE;
        // Kill micro-bounces so the rifle settles instead of buzzing.
        if (b.vy < 0.45) b.vy = 0;
        // Landing on one end tips the rifle over: cross(r, +Y) = (-rz, 0, rx)
        const j = Math.min(4.5, -impact) * 2.1;
        b.ax += -lowArmZ * j;
        b.az += lowArmX * j;
      }

      const drag = Math.exp(-GROUND_DRAG * dt);
      b.vx *= drag;
      b.vz *= drag;

      /* Roll it flat — only once it is actually on the floor and not still
       * bouncing, so a tumbling rifle keeps its spin in the air. */
      if (Math.abs(b.vy) < 1.1) {
        const spin = Math.exp(-SPIN_DRAG_GROUND * dt);
        b.ax *= spin;
        b.ay *= spin;
        b.az *= spin;

        /* Damped spring toward the nearest flat pose: a = k·(target − x) − c·v. */
        dRx = nearestFlat(b.rx) - b.rx;
        dRz = nearestFlat(b.rz) - b.rz;
        b.ax += (dRx * LEVEL_K - b.ax * LEVEL_DAMP) * dt;
        b.az += (dRz * LEVEL_K - b.az * LEVEL_DAMP) * dt;
      }
    }

    /* ---- wall contact: three sample points, shallowest axis push-out ---- */
    for (let s = -1; s <= 1; s++) {
      const off = s * HALF_LEN;
      let px = b.x + b.rot[6] * off;
      const py = b.y + b.rot[7] * off;
      let pz = b.z + b.rot[8] * off;

      for (let k = 0; k < solids.length; k++) {
        const box = solids[k];
        if (box.maxY < CEILING_Y - 0.25 && supportY >= box.maxY - 0.01) continue;
        if (py > box.maxY + REST_Y || py < box.minY - REST_Y) continue;
        if (px <= box.minX - REST_Y || px >= box.maxX + REST_Y) continue;
        if (pz <= box.minZ - REST_Y || pz >= box.maxZ + REST_Y) continue;

        const dxl = px - (box.minX - REST_Y);
        const dxr = box.maxX + REST_Y - px;
        const dzl = pz - (box.minZ - REST_Y);
        const dzr = box.maxZ + REST_Y - pz;
        const m = Math.min(dxl, dxr, dzl, dzr);
        // Shallower from above than from any side: it is a floor, not a wall.
        if (box.maxY + REST_Y - py < m) continue;
        const armZ = pz - b.z;
        const armX = px - b.x;

        if (m === dxl) {
          b.x -= dxl;
          if (b.vx > 0) {
            b.vx = -b.vx * 0.42;
            b.ay += armZ * 1.5;
          }
        } else if (m === dxr) {
          b.x += dxr;
          if (b.vx < 0) {
            b.vx = -b.vx * 0.42;
            b.ay -= armZ * 1.5;
          }
        } else if (m === dzl) {
          b.z -= dzl;
          if (b.vz > 0) {
            b.vz = -b.vz * 0.42;
            b.ay -= armX * 1.5;
          }
        } else {
          b.z += dzr;
          if (b.vz < 0) {
            b.vz = -b.vz * 0.42;
            b.ay += armX * 1.5;
          }
        }
        // Refresh sample coords after push-out so multi-wall corners never over-push!
        px = b.x + b.rot[6] * off;
        pz = b.z + b.rot[8] * off;
      }
    }

    /* ---- settle ---- */
    const speed = Math.hypot(b.vx, b.vy, b.vz);
    const spin = Math.hypot(b.ax, b.ay, b.az);
    if (
      onFloor &&
      speed < SLEEP_LIN &&
      spin < SLEEP_ANG &&
      Math.abs(dRx) < 0.05 &&
      Math.abs(dRz) < 0.05
    ) {
      b.rx = nearestFlat(b.rx);
      b.rz = nearestFlat(b.rz);
      b.y = restHeight;
      b.vx = b.vy = b.vz = 0;
      b.ax = b.ay = b.az = 0;
      b.sleeping = true;
      this.refreshRot(b);
    }
  }

  /* ------------------------------------------------------------- matrices */

  private refreshRot(b: PickupBody): void {
    sEuler.set(b.rx, b.ry, b.rz, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sMat.makeRotationFromQuaternion(sQuat);
    const e = sMat.elements;
    b.rot[0] = e[0];
    b.rot[1] = e[1];
    b.rot[2] = e[2];
    b.rot[3] = e[4];
    b.rot[4] = e[5];
    b.rot[5] = e[6];
    b.rot[6] = e[8];
    b.rot[7] = e[9];
    b.rot[8] = e[10];
  }

  /** Which floor guns are far enough off to leave out. */
  private far: boolean[] = [];

  /** On a phone, guns lying further off than `reach` are not drawn. */
  lookFrom(x: number, y: number, z: number, reach: number): void {
    let moved = false;
    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];
      const d = Math.hypot(b.x - x, b.y - y, b.z - z);
      const far = d > (this.far[i] ? reach - 1 : reach);
      if (far === (this.far[i] ?? false)) continue;
      this.far[i] = far;
      this.writeMatrix(i);
      moved = true;
    }
    if (!moved) return;
    // A gun shrunk to nothing still costs all its corners, so a kind that is nowhere near is not sent at all.
    for (const mesh of this.authoredMeshes) mesh.visible = this.authored.some((a, i) => a?.mesh === mesh && !this.far[i]);
  }

  private writeMatrix(i: number): void {
    const b = this.bodies[i];
    if (this.far[i]) {
      const kept = this.authored[i];
      const mesh = kept ? kept.mesh : this.procedural;
      mesh.setMatrixAt(kept ? kept.k : i, this.zeroMat);
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }
    sEuler.set(b.rx, b.ry, b.rz, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sPos.set(b.x, b.y + b.yOffset, b.z);
    sMat.compose(sPos, sQuat, ONE);

    const slot = this.authored[i];
    if (slot) {
      slot.mesh.setMatrixAt(slot.k, sMat);
      slot.mesh.instanceMatrix.needsUpdate = true;
    } else {
      this.procedural.setMatrixAt(i, sMat);
      this.procedural.instanceMatrix.needsUpdate = true;
    }

    /* Floor glow follows the gun at y = 0.008 (below LOD2 rifle, above contact AO). */
    sPos.set(b.x, Math.max(0.012, b.y - REST_Y + 0.012), b.z);
    sMat.compose(sPos, Q_FLAT, ONE);
    this.glow.setMatrixAt(i, sMat);
    this.glow.instanceMatrix.needsUpdate = true;
  }

  /* ------------------------------------------------------------- hydration */

  /** Swap a weapon's pads onto their authored LOD2 geometry (1 draw call). */
  /** Draw them with fewer triangles: for slow devices. */
  thin = false;

  hydrateAuthored(weaponId: WeaponId): void {
    const indices: number[] = [];
    for (let i = 0; i < this.count; i++) {
      if (this.pickups[i].weapon === weaponId) indices.push(i);
    }
    if (indices.length === 0) return;

    void loadWeaponPickupGeometry(weaponId).then((asset) => {
      if (this.disposed) {
        asset?.geometry.dispose();
        return;
      }
      if (!asset) return;
      const inst = new THREE.InstancedMesh(asset.geometry, asset.material, indices.length);
      inst.name = `floor-pickup-lod2-${weaponId}`;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.frustumCulled = false;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        this.authored[idx] = { mesh: inst, k };
        this.bodies[idx].yOffset = AUTHORED_Y_OFFSET;
        /* Hide the procedural placeholder for this upgraded rifle pad */
        this.procedural.setMatrixAt(idx, this.zeroMat);
        this.writeMatrix(idx);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.procedural.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.authoredMeshes.push(inst);
      if (this.thin) void simpler(asset.geometry, 0.25, 0.04).then((geo) => {
        if (geo && !this.disposed) inst.geometry = geo;
      });
      // Look again at who is near, now that these are drawn another way.
      this.far.length = 0;
    });
  }

  /* ----------------------------------------------------------- reset/dispose */

  reset(): void {
    for (let i = 0; i < this.count; i++) {
      const b = this.bodies[i];
      b.x = b.homeX;
      b.y = b.homeY;
      b.z = b.homeZ;
      b.vx = b.vy = b.vz = 0;
      b.rx = 0;
      b.ry = b.homeRy;
      b.rz = 0;
      b.ax = b.ay = b.az = 0;
      b.sleeping = true;
      this.refreshRot(b);
      this.writeMatrix(i);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (let i = 0; i < this.authoredMeshes.length; i++) {
      // Geometry is pickup-owned; material is shared & disposed by disposeAllWeaponAssets()
      this.authoredMeshes[i].geometry.dispose();
      this.group.remove(this.authoredMeshes[i]);
    }
    this.authoredMeshes.length = 0;
    this.group.remove(this.procedural);
    this.group.remove(this.glow);
    this.proceduralGeo.dispose();
    this.proceduralMat.dispose();
    this.glowGeo.dispose();
    this.glowMat.dispose();
    this.pads.dispose();
    this.group.clear();
  }
}
