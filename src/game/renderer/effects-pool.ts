/**
 * Fixed-capacity effect pools. Everything is pre-allocated at construction:
 * 32 tracers (1 draw call), 64 sparks (1), 48 decals (1), 16 casings (1).
 *
 * Every emitter here is allocation-free by design — see the module-level scratch
 * vectors. Sustained fire must not hand the GC work, or the frame pacing hitches
 * exactly when the player is holding the trigger.
 */
import * as THREE from '../three';
import {
  MAX_DECALS,
  MAX_SHELLS,
  MAX_SPARKS,
  MAX_TRACERS,
  SHELL_LIFE,
  TRACER_LIFE,
} from '../constants';
import type { V3 } from '../math/pool';
import type { TextureSet } from './textures';

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  floor: number;
  max: number;
}

interface Shell {
  /** 1 = rifle brass; a shotgun's hull is bigger. */
  size: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** angular velocity, rad/s */
  ax: number;
  ay: number;
  az: number;
  /** accumulated rotation, rad */
  rx: number;
  ry: number;
  rz: number;
  life: number;
  floor: number;
}

/* pre-allocated scratch — no per-shot / per-frame allocation */
const scratchColor = new THREE.Color();
const scratchColor2 = new THREE.Color();
const scratchNormalVec = new THREE.Vector3();
const scratchUp = new THREE.Vector3(0, 0, 1);
const scratchMatrix = new THREE.Matrix4();
const scratchEuler = new THREE.Euler();
const scratchQuat = new THREE.Quaternion();
const scratchPos = new THREE.Vector3();
const scratchSize = new THREE.Vector3();
/** Multiplies the brass of the casing material. */
const BRASS = new THREE.Color(1, 1, 1);
const RED_HULL = new THREE.Color(0.95, 0.14, 0.7);

export class EffectsPool {
  readonly group = new THREE.Group();

  private tracerGeo: THREE.BufferGeometry;
  private tracerPos: Float32Array;
  private tracerCol: Float32Array;
  private tracerLife = new Float32Array(MAX_TRACERS);
  private tracerBase = new Float32Array(MAX_TRACERS * 3);
  private tracerCursor = 0;
  private tracers: THREE.LineSegments;

  private sparkGeo: THREE.BufferGeometry;
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparks: Spark[] = [];
  private sparkCursor = 0;
  private sparkPoints: THREE.Points;

  private decalMesh: THREE.InstancedMesh;
  private decalCursor = 0;
  private decalMat: THREE.Matrix4;
  private decalQuat: THREE.Quaternion;
  private decalScale: THREE.Vector3;
  private decalPos: THREE.Vector3;
  private decalCoords: Float32Array;
  private decalActive: Uint8Array;

  private shellMesh: THREE.InstancedMesh;
  private shells: Shell[] = [];
  private shellCursor = 0;

  private textures: TextureSet;

  constructor(textures: TextureSet) {
    this.textures = textures;

    /* ------------------------------------------------------- tracers */
    this.tracerPos = new Float32Array(MAX_TRACERS * 2 * 3);
    this.tracerCol = new Float32Array(MAX_TRACERS * 2 * 3);
    this.tracerGeo = new THREE.BufferGeometry();
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3));
    this.tracerGeo.setAttribute('color', new THREE.BufferAttribute(this.tracerCol, 3));
    this.tracerGeo.setDrawRange(0, MAX_TRACERS * 2);
    const tracerMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tracers = new THREE.LineSegments(this.tracerGeo, tracerMat);
    this.tracers.frustumCulled = false;
    this.tracers.renderOrder = 4;
    this.tracers.visible = false;
    this.group.add(this.tracers);

    /* -------------------------------------------------------- sparks */
    this.sparkPos = new Float32Array(MAX_SPARKS * 3);
    this.sparkCol = new Float32Array(MAX_SPARKS * 3);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkPos[i * 3 + 1] = -999;
      this.sparks.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, floor: 0, max: 1 });
    }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    const sparkMat = new THREE.PointsMaterial({
      size: 0.075,
      map: textures.muzzle,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.renderOrder = 5;
    this.sparkPoints.visible = false;
    this.group.add(this.sparkPoints);

    /* -------------------------------------------------------- decals */
    const dGeo = new THREE.PlaneGeometry(1, 1);
    const dMat = new THREE.MeshBasicMaterial({
      map: textures.hole,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      opacity: 0.9,
    });
    this.decalMesh = new THREE.InstancedMesh(dGeo, dMat, MAX_DECALS);
    this.decalMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.decalMesh.frustumCulled = false;
    this.decalMat = new THREE.Matrix4();
    this.decalQuat = new THREE.Quaternion();
    this.decalScale = new THREE.Vector3(1, 1, 1);
    this.decalPos = new THREE.Vector3();
    this.decalCoords = new Float32Array(MAX_DECALS * 3);
    this.decalActive = new Uint8Array(MAX_DECALS);
    // hide all initially
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DECALS; i++) this.decalMesh.setMatrixAt(i, zero);
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalMesh.visible = false;
    this.group.add(this.decalMesh);

    /* ------------------------------------------------------- casings */
    const shellGeo = new THREE.BoxGeometry(0.017, 0.017, 0.042);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xc9a227,
      roughness: 0.38,
      metalness: 0.3,
      emissive: 0x241a06,
    });
    this.shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELLS);
    this.shellMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shellMesh.frustumCulled = false;
    for (let i = 0; i < MAX_SHELLS; i++) {
      this.shells.push({
        size: 1,
        x: 0, y: -999, z: 0,
        vx: 0, vy: 0, vz: 0,
        ax: 0, ay: 0, az: 0,
        rx: 0, ry: 0, rz: 0,
        life: 0,
        floor: 0,
      });
      this.shellMesh.setMatrixAt(i, zero);
    }
    this.shellMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < MAX_SHELLS; i++) this.shellMesh.setColorAt(i, BRASS);
    this.shellMesh.visible = false;
    this.group.add(this.shellMesh);
  }

  /* --------------------------------------------------------- emitters */

  /** Floor height below a point. Maps with more than one floor replace this. */
  floorUnder: (x: number, y: number, z: number) => number = () => 0;

  spawnTracer(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number, color: number): void {
    const i = this.tracerCursor;
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    const p = i * 6;
    this.tracerPos[p] = ox;
    this.tracerPos[p + 1] = oy;
    this.tracerPos[p + 2] = oz;
    this.tracerPos[p + 3] = tx;
    this.tracerPos[p + 4] = ty;
    this.tracerPos[p + 5] = tz;
    scratchColor.setHex(color);
    scratchColor2.copy(scratchColor).multiplyScalar(0.25);
    this.tracerCol[p] = scratchColor2.r;
    this.tracerCol[p + 1] = scratchColor2.g;
    this.tracerCol[p + 2] = scratchColor2.b;
    this.tracerCol[p + 3] = scratchColor.r;
    this.tracerCol[p + 4] = scratchColor.g;
    this.tracerCol[p + 5] = scratchColor.b;
    this.tracerLife[i] = TRACER_LIFE;
    this.tracerBase[i * 3] = scratchColor.r;
    this.tracerBase[i * 3 + 1] = scratchColor.g;
    this.tracerBase[i * 3 + 2] = scratchColor.b;
    this.tracerGeo.attributes.position.needsUpdate = true;
    this.tracerGeo.attributes.color.needsUpdate = true;
    this.tracers.visible = true;
  }

  /**
   * Brass from the ejection port. `power` scales the whole arc, so a suppressed
   * weapon throws a shorter, slower casing than an unsuppressed one.
   */
  spawnShell(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    power: number,
    hull = false,
  ): void {
    const i = this.shellCursor;
    this.shellCursor = (this.shellCursor + 1) % MAX_SHELLS;
    const s = this.shells[i];
    s.size = hull ? 1.25 : 1;
    this.shellMesh.setColorAt(i, hull ? RED_HULL : BRASS);
    if (this.shellMesh.instanceColor) this.shellMesh.instanceColor.needsUpdate = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx * power;
    s.vy = vy * (0.55 + power * 0.45);
    s.vz = vz * power;
    s.ax = (Math.random() - 0.5) * 26;
    s.ay = (Math.random() - 0.5) * 22;
    s.az = (Math.random() - 0.5) * 26;
    s.rx = Math.random() * 6.283;
    s.ry = Math.random() * 6.283;
    s.rz = Math.random() * 6.283;
    s.life = SHELL_LIFE;
    s.floor = this.floorUnder(x, y, z);
    this.shellMesh.visible = true;
  }

  spawnImpact(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    kind: 'stone' | 'brick' | 'flesh' | 'headshot' | 'metal',
    scale = 1,
  ): void {
    const baseCount =
      kind === 'headshot' ? 12 : kind === 'flesh' ? 8 : kind === 'brick' ? 9 : kind === 'metal' ? 10 : 7;
    const count = Math.min(28, Math.round(baseCount * Math.max(0.6, scale)));
    const velScale = 1 + Math.max(0, scale - 1) * 0.55;
    const floor = this.floorUnder(x + nx * 0.02, y, z + nz * 0.02);
    for (let k = 0; k < count; k++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const s = this.sparks[idx];
      s.x = x + nx * 0.02;
      s.y = y + ny * 0.02;
      s.z = z + nz * 0.02;
      const spread = (kind === 'flesh' ? 1.5 : 2.2) * velScale;
      s.vx = nx * (kind === 'flesh' ? 1.1 : 1.6) * velScale + (Math.random() - 0.5) * spread;
      s.vy = (ny * 1.3 + Math.random() * (kind === 'flesh' ? 1.35 : 2.0) + 0.25) * velScale;
      s.vz = nz * (kind === 'flesh' ? 1.1 : 1.6) * velScale + (Math.random() - 0.5) * spread;
      s.max =
        (kind === 'flesh' ? 0.24 + Math.random() * 0.28 : 0.28 + Math.random() * 0.42) *
        (1 + Math.max(0, scale - 1) * 0.22);
      s.life = s.max;
      s.floor = floor;
      const i3 = idx * 3;
      if (kind === 'flesh') {
        this.sparkCol[i3] = 0.72 + Math.random() * 0.2;
        this.sparkCol[i3 + 1] = 0.06 + Math.random() * 0.05;
        this.sparkCol[i3 + 2] = 0.05;
      } else if (kind === 'headshot') {
        // Mix of bright helmet-impact sparks and crimson hit mist
        if (k < 5) {
          this.sparkCol[i3] = 1.0;
          this.sparkCol[i3 + 1] = 0.88;
          this.sparkCol[i3 + 2] = 0.55;
        } else {
          this.sparkCol[i3] = 0.86;
          this.sparkCol[i3 + 1] = 0.07;
          this.sparkCol[i3 + 2] = 0.06;
        }
      } else if (kind === 'brick') {
        this.sparkCol[i3] = 1.0;
        this.sparkCol[i3 + 1] = 0.42 + Math.random() * 0.25;
        this.sparkCol[i3 + 2] = 0.2;
      } else if (kind === 'metal') {
        // Cool white-hot steel sparks off a rifle receiver
        this.sparkCol[i3] = 0.88 + Math.random() * 0.12;
        this.sparkCol[i3 + 1] = 0.94;
        this.sparkCol[i3 + 2] = 1.0;
      } else {
        this.sparkCol[i3] = 1.0;
        this.sparkCol[i3 + 1] = 0.78;
        this.sparkCol[i3 + 2] = 0.42;
      }
    }
    this.sparkGeo.attributes.color.needsUpdate = true;
    this.sparkPoints.visible = true;
  }

  spawnDecal(x: number, y: number, z: number, nx: number, ny: number, nz: number): void {
    const i = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    this.decalPos.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
    scratchNormalVec.set(nx, ny, nz);
    this.decalQuat.setFromUnitVectors(scratchUp, scratchNormalVec);
    const s = 0.12 + Math.random() * 0.09;
    this.decalScale.set(s, s, s);
    this.decalMat.compose(this.decalPos, this.decalQuat, this.decalScale);
    this.decalMesh.setMatrixAt(i, this.decalMat);
    this.decalMesh.instanceMatrix.needsUpdate = true;
    const i3 = i * 3;
    this.decalCoords[i3] = this.decalPos.x;
    this.decalCoords[i3 + 1] = this.decalPos.y;
    this.decalCoords[i3 + 2] = this.decalPos.z;
    this.decalActive[i] = 1;
    this.decalMesh.visible = true;
  }

  /** Hide bullet decals inside a world-space box (called when sandstone cells break away). */
  clearDecalsInBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    let dirty = false;
    for (let i = 0; i < MAX_DECALS; i++) {
      if (!this.decalActive[i]) continue;
      const i3 = i * 3;
      const x = this.decalCoords[i3];
      const y = this.decalCoords[i3 + 1];
      const z = this.decalCoords[i3 + 2];
      if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
        this.decalActive[i] = 0;
        scratchMatrix.makeScale(0, 0, 0);
        this.decalMesh.setMatrixAt(i, scratchMatrix);
        dirty = true;
      }
    }
    if (dirty) this.decalMesh.instanceMatrix.needsUpdate = true;
  }

  /* ----------------------------------------------------------- update */
  update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt <= 0) return;

    /* tracers */
    if (this.tracers.visible) {
      let tracerDirty = false;
      let anyTracer = false;
      for (let i = 0; i < MAX_TRACERS; i++) {
        if (this.tracerLife[i] <= 0) continue;
        this.tracerLife[i] -= safeDt;
        const t = Math.max(0, this.tracerLife[i] / TRACER_LIFE);
        if (t > 0) anyTracer = true;
        const p = i * 6;
        const r = this.tracerBase[i * 3] * t;
        const g = this.tracerBase[i * 3 + 1] * t;
        const b = this.tracerBase[i * 3 + 2] * t;
        this.tracerCol[p + 3] = r;
        this.tracerCol[p + 4] = g;
        this.tracerCol[p + 5] = b;
        this.tracerCol[p] = r * 0.2;
        this.tracerCol[p + 1] = g * 0.2;
        this.tracerCol[p + 2] = b * 0.2;
        tracerDirty = true;
      }
      if (tracerDirty) this.tracerGeo.attributes.color.needsUpdate = true;
      if (!anyTracer) this.tracers.visible = false;
    }

    /* sparks */
    const step60 = safeDt * 60;
    if (this.sparkPoints.visible) {
      let sparkDirty = false;
      let anySpark = false;
      const decayR = Math.pow(0.985, step60);
      const decayB = Math.pow(0.96, step60);
      const sparkGroundDrag = Math.pow(0.6, step60);
      for (let i = 0; i < MAX_SPARKS; i++) {
        const s = this.sparks[i];
        if (s.life <= 0) continue;
        s.life -= safeDt;
        s.vy -= 9.5 * safeDt;
        s.x += s.vx * safeDt;
        s.y += s.vy * safeDt;
        s.z += s.vz * safeDt;
        if (s.y < s.floor + 0.02) {
          s.y = s.floor + 0.02;
          s.vy *= -0.32;
          s.vx *= sparkGroundDrag;
          s.vz *= sparkGroundDrag;
        }
        const i3 = i * 3;
        if (s.life <= 0) {
          this.sparkPos[i3 + 1] = -999;
          this.sparkCol[i3] = 0;
          this.sparkCol[i3 + 1] = 0;
          this.sparkCol[i3 + 2] = 0;
        } else {
          anySpark = true;
          const f = s.life / s.max;
          this.sparkPos[i3] = s.x;
          this.sparkPos[i3 + 1] = s.y;
          this.sparkPos[i3 + 2] = s.z;
          this.sparkCol[i3] *= decayR;
          this.sparkCol[i3 + 1] *= Math.pow(0.97 + f * 0.02, step60);
          this.sparkCol[i3 + 2] *= decayB;
        }
        sparkDirty = true;
      }
      if (sparkDirty) {
        this.sparkGeo.attributes.position.needsUpdate = true;
        this.sparkGeo.attributes.color.needsUpdate = true;
      }
      if (!anySpark) this.sparkPoints.visible = false;
    }

    /* casings — same integrator as the sparks, with spin and frame-rate-independent floor bounce */
    if (this.shellMesh.visible) {
      let shellDirty = false;
      let anyShell = false;
      const shellLinDrag = Math.pow(0.55, step60);
      const shellAngDrag = Math.pow(0.45, step60);
      for (let i = 0; i < MAX_SHELLS; i++) {
        const s = this.shells[i];
        if (s.life <= 0) continue;
        s.life -= safeDt;
        s.vy -= 11.5 * safeDt;
        s.x += s.vx * safeDt;
        s.y += s.vy * safeDt;
        s.z += s.vz * safeDt;
        s.rx += s.ax * safeDt;
        s.ry += s.ay * safeDt;
        s.rz += s.az * safeDt;
        if (s.y < s.floor + 0.018) {
          s.y = s.floor + 0.018;
          s.vy *= -0.33;
          s.vx *= shellLinDrag;
          s.vz *= shellLinDrag;
          s.ax *= shellAngDrag;
          s.ay *= shellAngDrag;
          s.az *= shellAngDrag;
        }
        if (s.life <= 0) {
          scratchMatrix.makeScale(0, 0, 0);
        } else {
          anyShell = true;
          scratchEuler.set(s.rx, s.ry, s.rz);
          scratchQuat.setFromEuler(scratchEuler);
          scratchPos.set(s.x, s.y, s.z);
          scratchMatrix.compose(scratchPos, scratchQuat, scratchSize.setScalar(s.size));
        }
        this.shellMesh.setMatrixAt(i, scratchMatrix);
        shellDirty = true;
      }
      if (shellDirty) this.shellMesh.instanceMatrix.needsUpdate = true;
      if (!anyShell) this.shellMesh.visible = false;
    }
  }

  reset(): void {
    this.tracerLife.fill(0);
    this.tracerCol.fill(0);
    this.tracerGeo.attributes.color.needsUpdate = true;
    this.tracers.visible = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks[i].life = 0;
      this.sparkPos[i * 3 + 1] = -999;
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkPoints.visible = false;
    const zero = scratchMatrix.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DECALS; i++) this.decalMesh.setMatrixAt(i, zero);
    this.decalActive.fill(0);
    this.decalMesh.instanceMatrix.needsUpdate = true;
    this.decalMesh.visible = false;
    for (let i = 0; i < MAX_SHELLS; i++) {
      this.shells[i].life = 0;
      this.shellMesh.setMatrixAt(i, zero);
    }
    this.shellMesh.instanceMatrix.needsUpdate = true;
    this.shellMesh.visible = false;
    void this.textures;
  }

  dispose(): void {
    this.tracerGeo.dispose();
    (this.tracers.material as THREE.Material).dispose();
    this.sparkGeo.dispose();
    (this.sparkPoints.material as THREE.Material).dispose();
    this.decalMesh.geometry.dispose();
    (this.decalMesh.material as THREE.Material).dispose();
    this.shellMesh.geometry.dispose();
    (this.shellMesh.material as THREE.Material).dispose();
    this.group.clear();
  }
}
