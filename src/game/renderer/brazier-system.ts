/**
 * Destructible 3-part Blender Wall Brazier system (`WallBracket`, `FireBowl`,
 * `BurningLogs`) with real-time procedural GLSL fire, rising smoke wisps,
 * drifting/burst ember particles, independent 3D tumbling debris physics,
 * and dynamic corridor lighting attenuation.
 *
 * Mounts directly onto `TORCHES` from `map-1000.ts`. Shooting an intact
 * brazier detaches `FireBowl` and `BurningLogs` with independent rigid-body
 * trajectories while `WallBracket` remains bolted to the stone wall.
 */
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import type { AABB, TorchMount } from '../types';
import type { TextureSet } from './textures';
import type { PerfProfile } from './perf-config';
import { getSharedNoiseLut } from './noise-lut';
import { raycastSolids } from '../weapons/ballistics';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.188.0/examples/jsm/loaders/GLTFLoader.js';
const BRAZIER_GLB_URL = '/models/arena/wall-brazier.glb';

/** Exact local-space CoM pivots from Blender `wall_brazier.glb` (+Y up, +Z outward). */
const BOWL_PIVOT_Y = 0.073;
const BOWL_PIVOT_Z = 0.395;
const LOGS_PIVOT_Y = 0.162;
const LOGS_PIVOT_Z = 0.395;
/** Fire cluster origin seated deep INSIDE the woven bowl among the logs (rim is at +0.195 m). */
const FLAME_OFFSET_Y = 0.128;
const FLAME_OFFSET_Z = 0.395;
const HALO_OFFSET_Y = 0.285;
const SMOKE_OFFSET_Y = 0.385;
const HIT_OFFSET_Y = 0.11;
const HIT_OFFSET_Z = 0.395;
const HIT_RADIUS = 0.255;
/** Raycast radii for the detached bowl / log bundle once a lamp has fallen. */
const BOWL_HIT_R = 0.22;
const LOGS_HIT_R = 0.17;
/** Ground drag (1/s). Applied per second, so a kicked bowl skates and rocks to rest. */
const GROUND_DRAG = 5.4;
const GROUND_SPIN_DRAG = 4.2;

const MAX_EMBERS = 140;
const GRAVITY = 14.5;

/* ------------------------------------------- 3D volumetric fire shader */

export const FIRE_VERT = /* glsl */ `
  attribute float aSeed;
  attribute float aKind;
  attribute vec3 iOffset;
  attribute float iScale;
  attribute float iPhase;
  attribute float iIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vSeed;
  varying float vKind;
  varying float vPhase;
  varying float vIntensity;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vSeed = aSeed;
    vKind = aKind;
    vPhase = iPhase;
    vIntensity = iIntensity;

    vec3 localPos = position;
    float s = iScale * clamp(iIntensity, 0.0, 1.35);

    if (aKind < 0.5) {
      // Gentle organic draft sway — strictly 0 at base (uv.y == 0) so flames stay locked into logs!
      float t = uTime * 2.1 + iPhase * 3.1 + aSeed * 9.7;
      float h = uv.y;
      float swayX = (sin(t + h * 3.2) * 0.018 + sin(t * 1.7 - h * 5.0) * 0.008) * h * h;
      float swayZ = (cos(t * 0.9 + h * 2.9 + aSeed * 4.0) * 0.016) * h * h;
      float breath = 0.94 + 0.07 * sin(uTime * 4.6 + iPhase * 2.3 + aSeed * 6.0);
      localPos.x += swayX;
      localPos.z += swayZ;
      localPos.y *= breath;
    } else {
      // Subtle breathing pulse on inner coal-bed ember heart
      float pulse = 0.97 + 0.04 * sin(uTime * 5.1 + iPhase * 1.9);
      localPos.y *= pulse;
    }

    vec3 worldPos = iOffset + localPos * s;
    vWorldPos = worldPos;
    vWorldNormal = normalize(normal);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

export const FIRE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoiseLut;
  varying vec2 vUv;
  varying float vSeed;
  varying float vKind;
  varying float vPhase;
  varying float vIntensity;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    if (vIntensity <= 0.01) discard;
    float inten = clamp(vIntensity, 0.0, 1.35);

    if (vKind > 0.5) {
      // Layer 1: Inner coal-bed incandescent fire heart nestled directly over the logs
      vec2 d = (vUv - 0.5) * 2.0;
      float r = length(d);
      if (r > 1.0) discard;
      float t = uTime * 1.45 + vPhase * 3.7;
      vec4 ns = texture2D(uNoiseLut, vec2(vUv.x * 0.72 + vPhase * 0.13, vUv.y * 0.72 - t * 0.11));
      float n = mix(ns.r, ns.g, 0.45);
      float glow = pow(clamp(1.0 - r, 0.0, 1.0), 1.25) * (0.72 + 0.52 * n);
      vec3 cEdge = vec3(0.95, 0.22, 0.015);
      vec3 cMid  = vec3(1.32, 0.62, 0.08);
      vec3 cHot  = vec3(1.55, 1.24, 0.62);
      vec3 col = mix(cEdge, cMid, smoothstep(0.10, 0.50, glow));
      col = mix(col, cHot, smoothstep(0.52, 0.90, glow));
      float emitA = glow * inten * 0.88;
      float absorbA = smoothstep(0.08, 0.85, glow) * inten * 0.52;
      if (emitA < 0.008) discard;
      gl_FragColor = vec4(col * emitA, clamp(absorbA, 0.0, 0.85));
      return;
    }

    // Layer 2: Multi-ribbon 3D volumetric licking flames (2-tap hardware LUT domain warp)
    float y = vUv.y;
    float x = (vUv.x - 0.5) * 2.0;

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
    float topDownSoft = 1.0 - smoothstep(0.45, 0.88, abs(viewDir.y)) * 0.42;
    float edgeFade = smoothstep(0.12, 0.52, ndotv) * topDownSoft;
    if (edgeFade < 0.01) discard;

    float t = uTime * 2.05 + vPhase * 4.3 + vSeed * 11.7;
    vec4 wTap = texture2D(uNoiseLut, vec2(vUv.x * 0.48 + vSeed * 0.37, y * 0.40 - t * 0.14));
    float warpX = wTap.b - 0.5;
    float warpY = wTap.a - 0.5;
    vec4 fTap = texture2D(
      uNoiseLut,
      vec2((vUv.x + warpX * 0.34 * y) * 0.68 + vSeed * 0.29, (y + warpY * 0.22) * 0.56 - t * 0.24)
    );
    float n = mix(fTap.r, fTap.g, 0.46);

    float bend = warpX * (0.18 + 0.58 * y);
    float xw = x + bend;

    float halfW = mix(0.88, 0.10, pow(y, 0.70));
    float horiz = clamp(1.0 - (xw * xw) / max(0.018, halfW * halfW), 0.0, 1.0);
    horiz = pow(horiz, 1.28);

    float vert = smoothstep(0.0, 0.13, y) * smoothstep(1.0, 0.26, y + (0.46 - n) * 0.44);
    float density = horiz * vert * (0.78 + 0.88 * n);
    float lum = smoothstep(0.05, 0.84, density);
    if (lum < 0.01) discard;

    vec3 cTip  = vec3(0.98, 0.15, 0.008);
    vec3 cMid  = vec3(1.42, 0.46, 0.032);
    vec3 cGold = vec3(1.56, 0.88, 0.19);
    vec3 cHot  = vec3(1.70, 1.38, 0.78);

    vec3 col = mix(cTip, cMid, smoothstep(0.05, 0.36, lum));
    col = mix(col, cGold, smoothstep(0.34, 0.72, lum));
    col = mix(col, cHot, smoothstep(0.68, 0.96, lum) * (1.0 - smoothstep(0.16, 0.64, y)));

    float emitStrength = lum * edgeFade * inten * 0.80;
    float absorbAlpha = smoothstep(0.07, 0.76, lum) * edgeFade * clamp(vIntensity, 0.0, 1.0) * 0.60;
    gl_FragColor = vec4(col * emitStrength, clamp(absorbAlpha, 0.0, 0.84));
  }
`;

/* ----------------------------------------------------- GLSL smoke shader */

export const SMOKE_VERT = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute float iPhase;
  attribute float iAlpha;
  uniform float uTime;
  varying vec2 vUv;
  varying float vPhase;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vPhase = iPhase;
    vAlpha = iAlpha;

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 worldUp = vec3(0.0, 1.0, 0.0);

    float drift = sin(uTime * 1.35 + iPhase * 2.7 + uv.y * 2.4) * 0.09 * uv.y;
    vec3 worldPos = iOffset
      + camRight * (position.x * iScale.x * (0.85 + 0.45 * uv.y) + drift)
      + worldUp * ((position.y + 0.5) * iScale.y);

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

export const SMOKE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoiseLut;
  varying vec2 vUv;
  varying float vPhase;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.006) discard;
    float t = uTime * 0.62 + vPhase * 4.1;
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;
    vec4 s = texture2D(uNoiseLut, vec2(vUv.x * 0.62 + vPhase * 0.17, y * 0.52 - t * 0.16));
    float n = mix(s.r, s.g, 0.35);
    float env = smoothstep(1.0, 0.18, abs(x) + (n - 0.5) * 0.40)
              * smoothstep(0.0, 0.24, y)
              * smoothstep(1.0, 0.26, y);
    float a = env * smoothstep(0.30, 0.78, n) * vAlpha;
    if (a < 0.008) discard;
    // Delicate warm-grey translucent soot wisps
    vec3 col = mix(vec3(0.14, 0.12, 0.105), vec3(0.28, 0.22, 0.17), n);
    gl_FragColor = vec4(col, a);
  }
`;

/* ----------------------------------------------------- GLSL halo shader */

const HALO_VERT = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute float iPhase;
  attribute float iIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vFlicker;
  varying float vIntensity;

  void main() {
    vUv = uv;
    vIntensity = iIntensity;
    float f = 0.93 + 0.05 * sin(uTime * 5.8 + iPhase)
                   + 0.025 * sin(uTime * 12.7 + iPhase * 2.1);
    vFlicker = f;
    vec4 mv = modelViewMatrix * vec4(iOffset, 1.0);
    mv.xy += position.xy * iScale * f * clamp(iIntensity, 0.0, 1.3);
    gl_Position = projectionMatrix * mv;
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vFlicker;
  varying float vIntensity;

  void main() {
    if (vIntensity <= 0.01) discard;
    vec4 t = texture2D(uMap, vUv);
    float a = t.a * 0.17 * vFlicker * clamp(vIntensity, 0.0, 1.2);
    if (a < 0.004) discard;
    gl_FragColor = vec4(vec3(1.0, 0.56, 0.20) * t.rgb * (1.02 + vFlicker * 0.24), a);
  }
`;

/**
 * Builds a single cohesive 3D volumetric fire cluster geometry (6 angled curved
 * flame ribbons + 1 submerged glowing coal-bed dome) strictly contained inside
 * the woven basket's inner radius (r < 0.16 m) with local y = 0 seated deep
 * among the logs at +0.128 m (6.7 cm below the basket rim -> zero floating gap).
 */
export function buildVolumetricFireGeometry(): THREE.InstancedBufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const seed: number[] = [];
  const kind: number[] = [];
  const idx: number[] = [];

  const ribbons: {
    cx: number;
    cz: number;
    y0: number;
    w: number;
    h: number;
    yawDeg: number;
    curve: number;
    seed: number;
  }[] = [
    { cx: 0.0, cz: 0.0, y0: 0.0, w: 0.28, h: 0.52, yawDeg: 14, curve: 0.025, seed: 0.07 },
    { cx: 0.0, cz: 0.0, y0: 0.0, w: 0.28, h: 0.50, yawDeg: 104, curve: -0.023, seed: 0.29 },
    { cx: -0.062, cz: 0.036, y0: 0.004, w: 0.21, h: 0.40, yawDeg: -26, curve: 0.020, seed: 0.46 },
    { cx: 0.060, cz: -0.038, y0: 0.004, w: 0.21, h: 0.41, yawDeg: 36, curve: -0.018, seed: 0.63 },
    { cx: 0.034, cz: 0.060, y0: 0.005, w: 0.20, h: 0.38, yawDeg: 78, curve: 0.017, seed: 0.81 },
    { cx: -0.038, cz: -0.056, y0: 0.005, w: 0.20, h: 0.39, yawDeg: -72, curve: -0.017, seed: 0.94 },
  ];

  const segX = 4;
  const segY = 7;

  for (let r = 0; r < ribbons.length; r++) {
    const rb = ribbons[r];
    const rad = (rb.yawDeg * Math.PI) / 180;
    const cosY = Math.cos(rad);
    const sinY = Math.sin(rad);
    const nx = -sinY;
    const nz = cosY;
    const baseVert = pos.length / 3;

    for (let iy = 0; iy <= segY; iy++) {
      const ty = iy / segY;
      // Gentle inward pinch near top so flames lean organically toward center plume
      const widthScale = 1.0 - 0.18 * ty;
      const bow = Math.sin(ty * Math.PI) * rb.curve;
      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX;
        const lx = (tx - 0.5) * rb.w * widthScale;
        const lz = bow;
        const wx = rb.cx + lx * cosY - lz * sinY;
        const wz = rb.cz + lx * sinY + lz * cosY;
        const wy = rb.y0 + ty * rb.h;

        pos.push(wx, wy, wz);
        nor.push(nx, 0, nz);
        uv.push(tx, ty);
        seed.push(rb.seed);
        kind.push(0);
      }
    }

    const rowStride = segX + 1;
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = baseVert + iy * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride + 1;
        const d = a + rowStride;
        idx.push(a, b, c, a, c, d);
      }
    }
  }

  // Submerged glowing coal-bed fire heart dome (local y = 0.024..0.088 -> world Y = +0.152..+0.216)
  const domeRings = 4;
  const domeSegs = 16;
  const domeR = 0.142;
  const domeY0 = 0.024;
  const domeH = 0.064;
  const centerIdx = pos.length / 3;
  pos.push(0, domeY0 + domeH, 0);
  nor.push(0, 1, 0);
  uv.push(0.5, 0.5);
  seed.push(0.5);
  kind.push(1);

  for (let ir = 1; ir <= domeRings; ir++) {
    const fr = ir / domeRings;
    const rad = fr * domeR;
    const y = domeY0 + Math.cos(fr * Math.PI * 0.5) * domeH;
    for (let is = 0; is < domeSegs; is++) {
      const ang = (is / domeSegs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      pos.push(ca * rad, y, sa * rad);
      nor.push(ca * 0.35, 0.94, sa * 0.35);
      uv.push(0.5 + ca * fr * 0.5, 0.5 + sa * fr * 0.5);
      seed.push(0.5);
      kind.push(1);
    }
  }

  // Inner cap fan
  for (let is = 0; is < domeSegs; is++) {
    const n1 = centerIdx + 1 + is;
    const n2 = centerIdx + 1 + ((is + 1) % domeSegs);
    idx.push(centerIdx, n2, n1);
  }
  // Outer dome rings
  for (let ir = 1; ir < domeRings; ir++) {
    const ring0 = centerIdx + 1 + (ir - 1) * domeSegs;
    const ring1 = centerIdx + 1 + ir * domeSegs;
    for (let is = 0; is < domeSegs; is++) {
      const s1 = (is + 1) % domeSegs;
      idx.push(ring0 + is, ring0 + s1, ring1 + s1, ring0 + is, ring1 + s1, ring1 + is);
    }
  }

  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(idx);
  return g;
}

/* ----------------------------------------------------- physics structs */

interface DebrisBody {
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
  radius: number;
  restY: number;
  sleeping: boolean;
}

interface BrazierState {
  mount: TorchMount;
  fx: number;
  fz: number;
  hitX: number;
  hitY: number;
  hitZ: number;
  hitRadius: number;
  intact: boolean;
  /** 1 = lit, flashes briefly on hit then falls to 0 */
  flameIntensity: number;
  /** Residual post-destruction smoke timer (seconds) */
  smokeTimer: number;
  /** Time since destruction (seconds) */
  brokenTime: number;
  bowl: DebrisBody;
  logs: DebrisBody;
}

interface EmberParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  burst: boolean;
}

export interface BrazierHit {
  index: number;
  t: number;
  x: number;
  y: number;
  z: number;
  /** False once the lamp has been knocked off its bracket — the parts are live debris. */
  intact: boolean;
  /** Which detached body was struck: 0 = fire bowl, 1 = burning logs. */
  part: 0 | 1;
}

/* pre-allocated scratch — zero per-frame allocations */
const sPos = new THREE.Vector3();
const sQuat = new THREE.Quaternion();
const sEuler = new THREE.Euler();
const sScale = new THREE.Vector3();
const sSphere = new THREE.Sphere();
const sBlastNorm = { x: 0, y: 1, z: 0 };
const Y_AXIS = new THREE.Vector3(0, 1, 0);

async function fetchBrazierGlb(): Promise<ArrayBuffer> {
  const res = await fetch(BRAZIER_GLB_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch brazier model "${BRAZIER_GLB_URL}" (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

/* ------------------------------------------------------- system class */

export class BrazierSystem {
  readonly group = new THREE.Group();
  /** Per-torch light factor [0..1] for corridor PointLight dimming. */
  readonly lightFactors: Float32Array;

  private states: BrazierState[] = [];
  private solids: AABB[];
  private count: number;
  private disposed = false;

  private bracketMesh: THREE.InstancedMesh;
  private bowlMesh: THREE.InstancedMesh;
  private logsMesh: THREE.InstancedMesh;
  private bracketMats: THREE.Matrix4[] = [];
  private bowlMats: THREE.Matrix4[] = [];
  private logsMats: THREE.Matrix4[] = [];

  private flameGeo: THREE.InstancedBufferGeometry;
  private flameMesh: THREE.Mesh;
  private flameOffsetAttr: THREE.InstancedBufferAttribute;
  private flameScaleAttr: THREE.InstancedBufferAttribute;
  private flamePhaseAttr: THREE.InstancedBufferAttribute;
  private flameIntensityAttr: THREE.InstancedBufferAttribute;

  private haloGeo: THREE.InstancedBufferGeometry;
  private haloMesh: THREE.Mesh;
  private haloOffsetAttr: THREE.InstancedBufferAttribute;
  private haloScaleAttr: THREE.InstancedBufferAttribute;
  private haloPhaseAttr: THREE.InstancedBufferAttribute;
  private haloIntensityAttr: THREE.InstancedBufferAttribute;

  private smokeGeo: THREE.InstancedBufferGeometry;
  private smokeMesh: THREE.Mesh;
  private smokeOffsetAttr: THREE.InstancedBufferAttribute;
  private smokeScaleAttr: THREE.InstancedBufferAttribute;
  private smokePhaseAttr: THREE.InstancedBufferAttribute;
  private smokeAlphaAttr: THREE.InstancedBufferAttribute;

  /* Per-torch source state arrays for zero-alloc per-instance frustum packing */
  private srcPhase: Float32Array;
  private srcFlameOff: Float32Array;
  private srcHaloOff: Float32Array;
  private srcSmokeOff: Float32Array;
  private srcSmokeAlpha: Float32Array;

  /* Performance knobs driven by PerfProfile */
  private maxDist2 = 30 * 30;
  private emberRate = 12;
  private smokeWispsEnabled = true;
  private lastVisibleCount = 0;
  private stateDirty = true;
  private prevVisMask = -1;
  private prevBrkMask = -1;
  private visLitIndices: number[] = [];

  private emberPoints: THREE.Points;
  private emberGeo: THREE.BufferGeometry;
  private emberPos: Float32Array;
  private emberCol: Float32Array;
  private embers: EmberParticle[] = [];
  private emberCursor = 0;
  private ambientSpawnAcc = 0;

  constructor(mounts: TorchMount[], solids: AABB[], textures: TextureSet, profile?: PerfProfile) {
    this.group.name = 'wall-braziers';
    this.solids = solids;
    this.count = mounts.length;
    this.lightFactors = new Float32Array(this.count).fill(1);
    this.srcPhase = new Float32Array(this.count);
    this.srcFlameOff = new Float32Array(this.count * 3);
    this.srcHaloOff = new Float32Array(this.count * 3);
    this.srcSmokeOff = new Float32Array(this.count * 3);
    this.srcSmokeAlpha = new Float32Array(this.count);
    this.lastVisibleCount = this.count;
    if (profile) this.setProfile(profile);

    for (let i = 0; i < mounts.length; i++) {
      const t = mounts[i];
      const fx = Math.sin(t.yaw);
      const fz = Math.cos(t.yaw);
      const s = t.scale;
      this.states.push({
        mount: t,
        fx,
        fz,
        hitX: t.x + fx * HIT_OFFSET_Z * s,
        hitY: t.y + HIT_OFFSET_Y * s,
        hitZ: t.z + fz * HIT_OFFSET_Z * s,
        hitRadius: HIT_RADIUS * s,
        intact: true,
        flameIntensity: 1,
        smokeTimer: 0,
        brokenTime: 0,
        bowl: this.makeMountedBody(t, fx, fz, BOWL_PIVOT_Y, BOWL_PIVOT_Z, 0.17 * s, 0.125 * s),
        logs: this.makeMountedBody(t, fx, fz, LOGS_PIVOT_Y, LOGS_PIVOT_Z, 0.11 * s, 0.065 * s),
      });
      this.bracketMats.push(new THREE.Matrix4());
      this.bowlMats.push(new THREE.Matrix4());
      this.logsMats.push(new THREE.Matrix4());

      const baseX = t.x + fx * FLAME_OFFSET_Z * s;
      const baseZ = t.z + fz * FLAME_OFFSET_Z * s;
      this.srcPhase[i] = i * 1.93 + (i % 5) * 0.71;
      this.srcFlameOff[i * 3] = baseX;
      this.srcFlameOff[i * 3 + 1] = t.y + FLAME_OFFSET_Y * s;
      this.srcFlameOff[i * 3 + 2] = baseZ;
      this.srcHaloOff[i * 3] = baseX;
      this.srcHaloOff[i * 3 + 1] = t.y + HALO_OFFSET_Y * s;
      this.srcHaloOff[i * 3 + 2] = baseZ;
      this.srcSmokeOff[i * 3] = baseX;
      this.srcSmokeOff[i * 3 + 1] = t.y + SMOKE_OFFSET_Y * s;
      this.srcSmokeOff[i * 3 + 2] = baseZ;
      this.srcSmokeAlpha[i] = 0.14;
    }

    /* 1. Immediate lightweight fallback meshes (swapped in ~25 ms once GLB decodes) */
    const fbBracketGeo = new THREE.BoxGeometry(0.24, 0.34, 0.04);
    fbBracketGeo.translate(0, -0.04, 0.02);
    const fbBracketMat = new THREE.MeshStandardMaterial({
      color: 0x26201a,
      roughness: 0.72,
      metalness: 0.58,
    });
    this.bracketMesh = new THREE.InstancedMesh(fbBracketGeo, fbBracketMat, this.count);
    this.bracketMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bracketMesh.frustumCulled = false;

    const fbBowlGeo = new THREE.CylinderGeometry(0.19, 0.105, 0.21, 10, 1, false);
    const fbBowlMat = new THREE.MeshStandardMaterial({
      color: 0x5c432d,
      roughness: 0.86,
      metalness: 0.14,
      emissive: new THREE.Color(0x2e1204),
      emissiveIntensity: 0.65,
    });
    this.bowlMesh = new THREE.InstancedMesh(fbBowlGeo, fbBowlMat, this.count);
    this.bowlMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bowlMesh.frustumCulled = false;

    const fbLogsGeo = new THREE.CylinderGeometry(0.032, 0.028, 0.22, 6);
    fbLogsGeo.rotateZ(Math.PI / 2);
    const fbLogsMat = new THREE.MeshStandardMaterial({
      color: 0x1e1916,
      roughness: 0.94,
      metalness: 0.0,
      emissive: new THREE.Color(0x9a2a04),
      emissiveIntensity: 1.1,
    });
    this.logsMesh = new THREE.InstancedMesh(fbLogsGeo, fbLogsMat, this.count);
    this.logsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.logsMesh.frustumCulled = false;

    this.group.add(this.bracketMesh, this.bowlMesh, this.logsMesh);
    this.writeBracketMatrices();
    this.writeAllDebrisMatrices();

    const noiseLut = getSharedNoiseLut();

    /* 2. Instanced 3D volumetric fire cluster (6 angled curved ribbons + inner ember-bed dome) */
    const plane = new THREE.PlaneGeometry(1, 1);
    const fGeo = buildVolumetricFireGeometry();
    this.flameGeo = fGeo;

    this.flameOffsetAttr = new THREE.InstancedBufferAttribute(this.srcFlameOff.slice(), 3);
    this.flameScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.count), 1);
    this.flamePhaseAttr = new THREE.InstancedBufferAttribute(this.srcPhase.slice(), 1);
    this.flameIntensityAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.count).fill(1), 1);
    this.flameOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.flameScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.flamePhaseAttr.setUsage(THREE.DynamicDrawUsage);
    this.flameIntensityAttr.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.count; i++) this.flameScaleAttr.setX(i, this.states[i].mount.scale);

    fGeo.setAttribute('iOffset', this.flameOffsetAttr);
    fGeo.setAttribute('iScale', this.flameScaleAttr);
    fGeo.setAttribute('iPhase', this.flamePhaseAttr);
    fGeo.setAttribute('iIntensity', this.flameIntensityAttr);
    fGeo.instanceCount = this.count;
    fGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 42);

    const fMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uNoiseLut: { value: noiseLut },
      },
      vertexShader: FIRE_VERT,
      fragmentShader: FIRE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      side: THREE.DoubleSide,
    });
    this.flameMesh = new THREE.Mesh(fGeo, fMat);
    this.flameMesh.frustumCulled = false;
    this.flameMesh.renderOrder = 4;
    this.group.add(this.flameMesh);

    /* 3. Soft additive firelight halo (scales down smoothly when extinguished) */
    const hGeo = new THREE.InstancedBufferGeometry();
    this.haloGeo = hGeo;
    hGeo.index = plane.index;
    hGeo.setAttribute('position', plane.attributes.position);
    hGeo.setAttribute('uv', plane.attributes.uv);

    this.haloOffsetAttr = new THREE.InstancedBufferAttribute(this.srcHaloOff.slice(), 3);
    this.haloScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.count * 2), 2);
    this.haloPhaseAttr = new THREE.InstancedBufferAttribute(this.srcPhase.slice(), 1);
    this.haloIntensityAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.count).fill(1), 1);
    this.haloOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.haloScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.haloPhaseAttr.setUsage(THREE.DynamicDrawUsage);
    this.haloIntensityAttr.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.count; i++) {
      const s = this.states[i].mount.scale;
      this.haloScaleAttr.setXY(i, 1.18 * s, 1.28 * s);
    }
    hGeo.setAttribute('iOffset', this.haloOffsetAttr);
    hGeo.setAttribute('iScale', this.haloScaleAttr);
    hGeo.setAttribute('iPhase', this.haloPhaseAttr);
    hGeo.setAttribute('iIntensity', this.haloIntensityAttr);
    hGeo.instanceCount = this.count;
    hGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 42);

    const hMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMap: { value: textures.glow },
      },
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.haloMesh = new THREE.Mesh(hGeo, hMat);
    this.haloMesh.frustumCulled = false;
    this.haloMesh.renderOrder = 2;
    this.group.add(this.haloMesh);

    /* 4. Instanced curling translucent smoke wisps (subtle while lit, thick plume when shot!) */
    const smGeo = new THREE.InstancedBufferGeometry();
    this.smokeGeo = smGeo;
    smGeo.index = plane.index;
    smGeo.setAttribute('position', plane.attributes.position);
    smGeo.setAttribute('uv', plane.attributes.uv);

    this.smokeOffsetAttr = new THREE.InstancedBufferAttribute(this.srcSmokeOff.slice(), 3);
    this.smokeScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.count * 2), 2);
    this.smokePhaseAttr = new THREE.InstancedBufferAttribute(this.srcPhase.slice(), 1);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(this.srcSmokeAlpha.slice(), 1);
    this.smokeOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokePhaseAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.count; i++) {
      const s = this.states[i].mount.scale;
      this.smokeScaleAttr.setXY(i, 0.46 * s, 0.76 * s);
    }
    smGeo.setAttribute('iOffset', this.smokeOffsetAttr);
    smGeo.setAttribute('iScale', this.smokeScaleAttr);
    smGeo.setAttribute('iPhase', this.smokePhaseAttr);
    smGeo.setAttribute('iAlpha', this.smokeAlphaAttr);
    smGeo.instanceCount = this.count;
    smGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 42);

    const smMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uNoiseLut: { value: noiseLut },
      },
      vertexShader: SMOKE_VERT,
      fragmentShader: SMOKE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.smokeMesh = new THREE.Mesh(smGeo, smMat);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 3;
    this.group.add(this.smokeMesh);
    plane.dispose();

    /* 5. Pooled glowing spark ember particles (ambient drift + shatter bursts) */
    this.emberPos = new Float32Array(MAX_EMBERS * 3);
    this.emberCol = new Float32Array(MAX_EMBERS * 3);
    for (let i = 0; i < MAX_EMBERS; i++) {
      this.emberPos[i * 3 + 1] = -999;
      this.embers.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, burst: false });
    }
    this.emberGeo = new THREE.BufferGeometry();
    this.emberGeo.setAttribute('position', new THREE.BufferAttribute(this.emberPos, 3));
    this.emberGeo.setAttribute('color', new THREE.BufferAttribute(this.emberCol, 3));
    const emberMat = new THREE.PointsMaterial({
      size: 0.038,
      map: textures.muzzle,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.emberPoints = new THREE.Points(this.emberGeo, emberMat);
    this.emberPoints.frustumCulled = false;
    this.emberPoints.renderOrder = 5;
    this.group.add(this.emberPoints);

    /* 6. Async hot-swap to the real 3-part Blender GLB */
    void this.loadBrazierGlb();
  }

  private makeMountedBody(
    t: TorchMount,
    fx: number,
    fz: number,
    pivotY: number,
    pivotZ: number,
    radius: number,
    restY: number,
  ): DebrisBody {
    const s = t.scale;
    return {
      x: t.x + fx * pivotZ * s,
      y: t.y + pivotY * s,
      z: t.z + fz * pivotZ * s,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: t.yaw,
      rz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      radius,
      restY,
      sleeping: true,
    };
  }

  private async loadBrazierGlb(): Promise<void> {
    try {
      const [{ GLTFLoader }, buf] = await Promise.all([
        import(GLTF_LOADER_URL),
        fetchBrazierGlb(),
      ]);
      if (this.disposed) return;

      const loader = new GLTFLoader();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(
          buf,
          '',
          (g: unknown) => resolve(g as { scene: THREE.Group }),
          reject,
        );
      });
      const disposeGltfScene = (root: THREE.Object3D): void => {
        const mats = new Set<THREE.Material>();
        root.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (!m.isMesh) return;
          m.geometry?.dispose();
          const list = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of list) if (mat) mats.add(mat);
        });
        mats.forEach((mat) => {
          const std = mat as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          std.aoMap?.dispose();
          std.emissiveMap?.dispose();
          mat.dispose();
        });
      };
      if (this.disposed) {
        disposeGltfScene(gltf.scene);
        return;
      }

      let bracketSrc: THREE.Mesh | null = null;
      let bowlSrc: THREE.Mesh | null = null;
      let logsSrc: THREE.Mesh | null = null;

      gltf.scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh) return;
        const n = m.name.toLowerCase();
        if (n.includes('bracket')) bracketSrc = m;
        else if (n.includes('bowl')) bowlSrc = m;
        else if (n.includes('log')) logsSrc = m;
      });

      const keptGeos = new Set<THREE.BufferGeometry>();
      const keptMats = new Set<THREE.Material>();

      if (bracketSrc) {
        const src = bracketSrc as THREE.Mesh;
        const geo = src.geometry;
        const mat = src.material as THREE.MeshStandardMaterial;
        keptGeos.add(geo);
        keptMats.add(mat);
        // Keep forged iron legible against dim corners while preserving metallic sheen
        mat.metalness = Math.min(0.62, mat.metalness ?? 0.6);
        mat.roughness = Math.max(0.55, mat.roughness ?? 0.7);
        mat.emissive.setHex(0x0f0803);
        mat.emissiveIntensity = 0.25;
        this.swapMesh(this.bracketMesh, geo, mat);
      }

      if (bowlSrc) {
        const src = bowlSrc as THREE.Mesh;
        const geo = src.geometry;
        keptGeos.add(geo);
        // Re-centre around bowl's physical CoM so tumbling physics spins cleanly
        geo.translate(0, -BOWL_PIVOT_Y, -BOWL_PIVOT_Z);
        const mat = src.material as THREE.MeshStandardMaterial;
        keptMats.add(mat);
        // Deep charred bronze/reed woven finish with warm restrained inner ember glow
        mat.color.setHex(0x7c5e46);
        mat.metalness = 0.08;
        mat.roughness = 0.88;
        mat.emissiveIntensity = 0.72;
        this.swapMesh(this.bowlMesh, geo, mat);
      }

      if (logsSrc) {
        const src = logsSrc as THREE.Mesh;
        const geo = src.geometry;
        keptGeos.add(geo);
        // Re-centre around log cluster CoM for independent scatter tumble
        geo.translate(0, -LOGS_PIVOT_Y, -LOGS_PIVOT_Z);
        const mat = src.material as THREE.MeshStandardMaterial;
        keptMats.add(mat);
        // Deep matte pitch-black charred firewood with vivid orange-red coal cracks
        mat.color.setHex(0x4a3d36);
        mat.metalness = 0.0;
        mat.roughness = 0.96;
        mat.emissiveIntensity = 1.05;
        this.swapMesh(this.logsMesh, geo, mat);
      }

      // Dispose any unused meshes/materials from the parsed GLB
      gltf.scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.geometry && !keptGeos.has(m.geometry)) m.geometry.dispose();
        const list = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of list) {
          if (mat && !keptMats.has(mat)) mat.dispose();
        }
      });
      this.stateDirty = true;
    } catch {
      // Non-fatal: fallback geometry remains intact
    }
  }

  private swapMesh(
    target: THREE.InstancedMesh,
    newGeo: THREE.BufferGeometry,
    newMat: THREE.Material,
  ): void {
    const oldGeo = target.geometry;
    const oldMat = target.material as THREE.Material;
    target.geometry = newGeo;
    target.material = newMat;
    oldGeo.dispose();
    oldMat.dispose();
  }

  setProfile(profile: PerfProfile): void {
    this.maxDist2 = profile.brazierMaxDist * profile.brazierMaxDist;
    this.emberRate = profile.brazierEmberRate;
    this.smokeWispsEnabled = profile.brazierSmokeWisps;
    this.stateDirty = true;
  }

  get visibleCount(): number {
    return this.lastVisibleCount;
  }

  private writeBracketMatrices(): void {
    for (let i = 0; i < this.count; i++) {
      const t = this.states[i].mount;
      sPos.set(t.x, t.y, t.z);
      sQuat.setFromAxisAngle(Y_AXIS, t.yaw);
      sScale.setScalar(t.scale);
      this.bracketMats[i].compose(sPos, sQuat, sScale);
      this.bracketMesh.setMatrixAt(i, this.bracketMats[i]);
    }
    this.bracketMesh.instanceMatrix.needsUpdate = true;
  }

  private updateBodyMatrixCache(dst: THREE.Matrix4, b: DebrisBody, scale: number): void {
    sPos.set(b.x, b.y, b.z);
    sEuler.set(b.rx, b.ry, b.rz, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sScale.setScalar(scale);
    dst.compose(sPos, sQuat, sScale);
  }

  private writeAllDebrisMatrices(): void {
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      this.updateBodyMatrixCache(this.bowlMats[i], st.bowl, st.mount.scale);
      this.updateBodyMatrixCache(this.logsMats[i], st.logs, st.mount.scale);
      this.bowlMesh.setMatrixAt(i, this.bowlMats[i]);
      this.logsMesh.setMatrixAt(i, this.logsMats[i]);
    }
    this.bowlMesh.instanceMatrix.needsUpdate = true;
    this.logsMesh.instanceMatrix.needsUpdate = true;
  }

  /* ------------------------------------------------ raycast & destroy */

  /** Analytical ray-sphere intersection. Near hit distance, or -1 for a miss. */
  private raySphere(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    cx: number,
    cy: number,
    cz: number,
    r: number,
  ): number {
    const mx = ox - cx;
    const my = oy - cy;
    const mz = oz - cz;
    const b = mx * dx + my * dy + mz * dz;
    const c = mx * mx + my * my + mz * mz - r * r;
    if (c > 0 && b > 0) return -1;
    const disc = b * b - c;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc);
    const t0 = -b - s;
    const t1 = -b + s;
    if (t1 < 0) return -1;
    return t0 >= 0 ? Math.max(0.05, t0) : Math.max(0.05, t1);
  }

  /**
   * Ray test against every lamp still bolted to its bracket AND every bowl /
   * log bundle that has already fallen. A knocked-down lamp stays shootable,
   * so rounds keep kicking it across the floor instead of passing through.
   */
  raycastHit(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxT: number,
  ): BrazierHit | null {
    let bestIdx = -1;
    let bestPart: 0 | 1 = 0;
    let bestT = maxT;

    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const s = st.mount.scale;

      if (st.intact) {
        const t = this.raySphere(ox, oy, oz, dx, dy, dz, st.hitX, st.hitY, st.hitZ, st.hitRadius);
        if (t >= 0 && t < bestT) {
          bestT = t;
          bestIdx = i;
          bestPart = 0;
        }
        continue;
      }

      const tb = this.raySphere(
        ox, oy, oz, dx, dy, dz,
        st.bowl.x, st.bowl.y, st.bowl.z, BOWL_HIT_R * s,
      );
      if (tb >= 0 && tb < bestT) {
        bestT = tb;
        bestIdx = i;
        bestPart = 0;
      }
      const tl = this.raySphere(
        ox, oy, oz, dx, dy, dz,
        st.logs.x, st.logs.y, st.logs.z, LOGS_HIT_R * s,
      );
      if (tl >= 0 && tl < bestT) {
        bestT = tl;
        bestIdx = i;
        bestPart = 1;
      }
    }

    if (bestIdx < 0) return null;
    return {
      index: bestIdx,
      t: bestT,
      x: ox + dx * bestT,
      y: oy + dy * bestT,
      z: oz + dz * bestT,
      intact: this.states[bestIdx].intact,
      part: bestPart,
    };
  }

  /**
   * Bullet impulse on a detached lamp part.
   *
   * `damage` is the weapon's listed damage, so an AWP throws the bowl much
   * further than an MP5. The body is woken from rest, shoved along the round's
   * travel direction with a small upward pop, and given off-centre spin so it
   * tumbles instead of grinding flat along the floor.
   */
  kickAt(index: number, part: 0 | 1, dx: number, dy: number, dz: number, damage: number): boolean {
    const st = this.states[index];
    if (!st || st.intact) return false;

    const body = part === 1 ? st.logs : st.bowl;
    // An ember-filled bowl is heavier than the loose log bundle.
    const mass = part === 1 ? 0.72 : 1;
    const power = Math.max(0.8, Math.min(6.5, damage * 0.058)) / mass;
    this.kickBody(body, dx, dy, dz, power, true);
    return true;
  }

  /** Shared impulse application — used by bullets and by HE blasts. */
  private kickBody(
    b: DebrisBody,
    dx: number,
    dy: number,
    dz: number,
    power: number,
    spin: boolean,
  ): void {
    b.sleeping = false;
    b.vx += dx * power;
    // Never drive the body through the floor: `stepDebrisBody` resolves floor
    // contact, and a small upward pop is what sells the hit.
    b.vy += Math.max(0, dy) * power + power * 0.5;
    b.vz += dz * power;

    const cap = 9.5;
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    if (sp > cap) {
      const k = cap / sp;
      b.vx *= k;
      b.vy *= k;
      b.vz *= k;
    }

    if (spin) {
      const s = power * 1.9;
      b.ax += (Math.random() - 0.5) * s;
      b.ay += (Math.random() - 0.5) * s * 0.8;
      b.az += (Math.random() - 0.5) * s;
    }
  }

  /** Detach `FireBowl` & `BurningLogs` independently and burst embers/smoke. */
  destroyAt(index: number, dx: number, dy: number, dz: number): boolean {
    const st = this.states[index];
    if (!st || !st.intact) return false;

    st.intact = false;
    st.brokenTime = 0;
    st.flameIntensity = 1.45; // brief fiery flash before extinguishing
    st.smokeTimer = 7.5;

    // FireBowl pops off the iron arm along bullet + outward wall kick
    const b = st.bowl;
    b.sleeping = false;
    b.vx = dx * 2.5 + st.fx * 1.45 + (Math.random() - 0.5) * 0.9;
    b.vy = 1.45 + Math.max(-0.3, dy * 0.85) + Math.random() * 0.45;
    b.vz = dz * 2.5 + st.fz * 1.45 + (Math.random() - 0.5) * 0.9;
    b.ax = (Math.random() - 0.5) * 11 + 5.5;
    b.ay = (Math.random() - 0.5) * 8;
    b.az = (Math.random() - 0.5) * 11;

    // BurningLogs eject higher & separate cleanly from the tumbling basket
    const l = st.logs;
    l.sleeping = false;
    l.vx = dx * 3.1 + st.fx * 1.95 + (Math.random() - 0.5) * 1.4;
    l.vy = 2.25 + Math.max(-0.2, dy * 0.9) + Math.random() * 0.65;
    l.vz = dz * 3.1 + st.fz * 1.95 + (Math.random() - 0.5) * 1.4;
    l.ax = (Math.random() - 0.5) * 16;
    l.ay = (Math.random() - 0.5) * 14;
    l.az = (Math.random() - 0.5) * 16;

    // Burst 28 bright fiery embers & hot coal sparks outward!
    for (let k = 0; k < 28; k++) {
      this.spawnEmber(
        st.hitX + (Math.random() - 0.5) * 0.14,
        st.hitY + 0.06 + (Math.random() - 0.5) * 0.1,
        st.hitZ + (Math.random() - 0.5) * 0.14,
        dx * 1.8 + st.fx * 1.3 + (Math.random() - 0.5) * 3.6,
        1.2 + Math.random() * 2.8,
        dz * 1.8 + st.fz * 1.3 + (Math.random() - 0.5) * 3.6,
        0.55 + Math.random() * 0.75,
        true,
      );
    }

    this.stateDirty = true;
    return true;
  }

  /**
   * Knock off every intact brazier inside an HE blast sphere (with LOS wall shielding!),
   * and shove every lamp part already lying in the blast.
   */
  blastNear(cx: number, cy: number, cz: number, radius: number): number {
    const r2 = radius * radius;
    let knocked = 0;
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];

      if (st.intact) {
        const dx = st.hitX - cx;
        const dy = st.hitY - cy;
        const dz = st.hitZ - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        const d = Math.sqrt(d2) || 0.01;
        if (
          d > 0.2 &&
          raycastSolids(cx, cy, cz, dx / d, dy / d, dz / d, d - 0.12, this.solids, sBlastNorm).surface !== 'none'
        ) {
          continue;
        }
        if (this.destroyAt(i, (dx / d) * 1.4, (dy / d) * 0.8 + 0.5, (dz / d) * 1.4)) {
          knocked++;
        }
        continue;
      }

      /* Fallen lamp: radial impulse, linear falloff from the blast centre (respects stone cover). */
      for (let p = 0; p < 2; p++) {
        const b = p === 1 ? st.logs : st.bowl;
        const dx = b.x - cx;
        const dy = b.y - cy;
        const dz = b.z - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        const d = Math.sqrt(d2) || 0.01;
        if (
          d > 0.2 &&
          raycastSolids(cx, cy, cz, dx / d, dy / d, dz / d, d - 0.12, this.solids, sBlastNorm).surface !== 'none'
        ) {
          continue;
        }
        const falloff = 1 - d / radius;
        this.kickBody(b, dx / d, Math.max(0, dy / d) + 0.55, dz / d, 1.6 + falloff * 4.8, true);
        this.stateDirty = true;
      }
    }
    return knocked;
  }

  private spawnEmber(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    burst: boolean,
  ): void {
    const idx = this.emberCursor;
    this.emberCursor = (this.emberCursor + 1) % MAX_EMBERS;
    const e = this.embers[idx];
    e.x = x;
    e.y = y;
    e.z = z;
    e.vx = vx;
    e.vy = vy;
    e.vz = vz;
    e.max = maxLife;
    e.life = maxLife;
    e.burst = burst;
    const i3 = idx * 3;
    this.emberCol[i3] = 1.0;
    this.emberCol[i3 + 1] = burst ? 0.68 + Math.random() * 0.28 : 0.54 + Math.random() * 0.3;
    this.emberCol[i3 + 2] = burst ? 0.18 + Math.random() * 0.16 : 0.08;
  }

  private stepDebrisBody(b: DebrisBody, dt: number): boolean {
    if (b.sleeping) return false;

    const prevY = b.y;
    b.vy -= GRAVITY * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    b.rx += b.ax * dt;
    b.ry += b.ay * dt;
    b.rz += b.az * dt;

    if (b.y > CEILING_Y - b.radius) {
      b.y = CEILING_Y - b.radius;
      if (b.vy > 0) b.vy = -b.vy * 0.35;
    }

    // Bounce off arena stone/brick walls cleanly + support landing on top of brick cover
    const r = b.radius;
    let supportY = 0;
    for (let i = 0; i < this.solids.length; i++) {
      const box = this.solids[i];
      if (b.x + r <= box.minX || b.x - r >= box.maxX || b.z + r <= box.minZ || b.z - r >= box.maxZ) continue;
      if (box.maxY < CEILING_Y - 0.25 && prevY - b.restY >= box.maxY - 0.06 && b.y - b.restY <= box.maxY) {
        if (box.maxY > supportY) supportY = box.maxY;
        continue;
      }
      if (b.y - r > box.maxY || b.y + r < box.minY) continue;
      const pxL = b.x + r - box.minX;
      const pxR = box.maxX - (b.x - r);
      const pzF = b.z + r - box.minZ;
      const pzB = box.maxZ - (b.z - r);
      const m = Math.min(pxL, pxR, pzF, pzB);
      if (m === pxL) {
        b.x = box.minX - r;
        b.vx = -Math.abs(b.vx) * 0.45;
      } else if (m === pxR) {
        b.x = box.maxX + r;
        b.vx = Math.abs(b.vx) * 0.45;
      } else if (m === pzF) {
        b.z = box.minZ - r;
        b.vz = -Math.abs(b.vz) * 0.45;
      } else {
        b.z = box.maxZ + r;
        b.vz = Math.abs(b.vz) * 0.45;
      }
      b.ax *= 0.7;
      b.az *= 0.7;
    }

    // Floor / brick-top bounce & natural settling
    const floorY = supportY + b.restY;
    if (b.y <= floorY) {
      b.y = floorY;
      if (b.vy < -0.65) {
        b.vy = -b.vy * 0.34;
        // Impact scrub on the tumble only — sliding keeps its roll.
        b.ax *= 0.62;
        b.az *= 0.62;
      } else {
        b.vy = 0;
      }
      /* Ground drag applied per SECOND, not per frame. The old per-frame 0.64×
       * multiplier killed any velocity in two ticks, so a bowl shot across the
       * floor stopped dead the instant it was hit. */
      const drag = Math.exp(-GROUND_DRAG * dt);
      b.vx *= drag;
      b.vz *= drag;
      const spin = Math.exp(-GROUND_SPIN_DRAG * dt);
      b.ax *= spin;
      b.ay *= spin;
      b.az *= spin;

      if (Math.abs(b.vy) < 0.08 && Math.hypot(b.vx, b.vz) < 0.12) {
        b.vx = b.vy = b.vz = 0;
        b.ax = b.ay = b.az = 0;
        // Gently rest tipped on side rather than hovering
        b.rx = Math.round(b.rx / (Math.PI * 0.5)) * (Math.PI * 0.5) + 0.14;
        b.sleeping = true;
      }
    }

    return true;
  }

  /* ------------------------------------------------------------ update */

  private sphereVisible(
    x: number,
    y: number,
    z: number,
    radius: number,
    frustum?: THREE.Frustum,
    camX?: number,
    camZ?: number,
  ): boolean {
    if (camX !== undefined && camZ !== undefined) {
      const dx = x - camX;
      const dz = z - camZ;
      if (dx * dx + dz * dz > this.maxDist2) return false;
    }
    if (!frustum) return true;
    sSphere.center.set(x, y, z);
    sSphere.radius = radius;
    return frustum.intersectsSphere(sSphere);
  }

  update(
    time: number,
    dt: number,
    frustum?: THREE.Frustum,
    camX?: number,
    camZ?: number,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt <= 0 && !this.stateDirty) return;

    (this.flameMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    (this.haloMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    (this.smokeMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;

    let anyBrokenMoved = false;
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      if (!st.intact) {
        st.brokenTime += safeDt;

        if (this.stepDebrisBody(st.bowl, safeDt)) {
          this.updateBodyMatrixCache(this.bowlMats[i], st.bowl, st.mount.scale);
          anyBrokenMoved = true;
        }
        if (this.stepDebrisBody(st.logs, safeDt)) {
          this.updateBodyMatrixCache(this.logsMats[i], st.logs, st.mount.scale);
          anyBrokenMoved = true;
        }

        // Flame & halo follow falling logs then extinguish cleanly (zero floating bracket halo!)
        if (st.flameIntensity > 0) {
          st.flameIntensity = Math.max(0, st.flameIntensity - safeDt * 3.8);
          this.srcFlameOff[i * 3] = st.logs.x;
          this.srcFlameOff[i * 3 + 1] = st.logs.y - 0.04;
          this.srcFlameOff[i * 3 + 2] = st.logs.z;
          this.srcHaloOff[i * 3] = st.logs.x;
          this.srcHaloOff[i * 3 + 1] = st.logs.y + 0.06;
          this.srcHaloOff[i * 3 + 2] = st.logs.z;
          anyBrokenMoved = true;
        }

        // Smoothly dim light factor to 0
        if (this.lightFactors[i] > 0) {
          this.lightFactors[i] = Math.max(0, this.lightFactors[i] - safeDt * 2.4);
        }

        // Thick curling smoke rises from the fallen smoldering logs, fading over ~7.5 s
        if (st.smokeTimer > 0) {
          st.smokeTimer = Math.max(0, st.smokeTimer - safeDt);
          const frac = st.smokeTimer / 7.5;
          this.srcSmokeOff[i * 3] = st.logs.x;
          this.srcSmokeOff[i * 3 + 1] = st.logs.y + 0.04;
          this.srcSmokeOff[i * 3 + 2] = st.logs.z;
          this.srcSmokeAlpha[i] = Math.min(0.68, frac * 0.85);
          anyBrokenMoved = true;
        } else if (this.srcSmokeAlpha[i] > 0) {
          this.srcSmokeAlpha[i] = 0;
          anyBrokenMoved = true;
        }
      }
    }

    /* Fast single-sphere visibility pass for intact mounts; independent tests for broken tumbling parts */
    let intactMask = 0;
    let brokenVisMask = 0;
    this.visLitIndices.length = 0;
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const s = st.mount.scale;
      if (st.intact) {
        if (this.sphereVisible(st.hitX, st.hitY + 0.16 * s, st.hitZ, 0.86 * s, frustum, camX, camZ)) {
          intactMask |= 1 << i;
          this.visLitIndices.push(i);
        }
      } else {
        if (this.sphereVisible(st.hitX, st.hitY, st.hitZ, 0.56 * s, frustum, camX, camZ)) {
          intactMask |= 1 << i;
        }
        if (
          this.sphereVisible(st.bowl.x, st.bowl.y, st.bowl.z, 0.48 * s, frustum, camX, camZ) ||
          this.sphereVisible(st.logs.x, st.logs.y, st.logs.z, 0.65 * s, frustum, camX, camZ)
        ) {
          brokenVisMask |= 1 << i;
        }
      }
    }

    const needRepack =
      this.stateDirty ||
      anyBrokenMoved ||
      intactMask !== this.prevVisMask ||
      brokenVisMask !== this.prevBrkMask;

    if (needRepack) {
      this.stateDirty = false;
      this.prevVisMask = intactMask;
      this.prevBrkMask = brokenVisMask;

      let visBrk = 0;
      let visBowl = 0;
      let visLog = 0;
      let visFlame = 0;
      let visSmoke = 0;

      for (let i = 0; i < this.count; i++) {
        const st = this.states[i];
        const s = st.mount.scale;
        const i3 = i * 3;
        const bit = 1 << i;

        if (st.intact) {
          if ((intactMask & bit) === 0) continue;
          this.bracketMesh.setMatrixAt(visBrk++, this.bracketMats[i]);
          this.bowlMesh.setMatrixAt(visBowl++, this.bowlMats[i]);
          this.logsMesh.setMatrixAt(visLog++, this.logsMats[i]);

          this.flameOffsetAttr.setXYZ(visFlame, this.srcFlameOff[i3], this.srcFlameOff[i3 + 1], this.srcFlameOff[i3 + 2]);
          this.flameScaleAttr.setX(visFlame, s);
          this.flamePhaseAttr.setX(visFlame, this.srcPhase[i]);
          this.flameIntensityAttr.setX(visFlame, st.flameIntensity);

          this.haloOffsetAttr.setXYZ(visFlame, this.srcHaloOff[i3], this.srcHaloOff[i3 + 1], this.srcHaloOff[i3 + 2]);
          this.haloScaleAttr.setXY(visFlame, 1.18 * s, 1.28 * s);
          this.haloPhaseAttr.setX(visFlame, this.srcPhase[i]);
          this.haloIntensityAttr.setX(visFlame, st.flameIntensity);
          visFlame++;

          if (this.smokeWispsEnabled && this.srcSmokeAlpha[i] > 0.006) {
            this.smokeOffsetAttr.setXYZ(visSmoke, this.srcSmokeOff[i3], this.srcSmokeOff[i3 + 1], this.srcSmokeOff[i3 + 2]);
            this.smokeScaleAttr.setXY(visSmoke, 0.46 * s, 0.76 * s);
            this.smokePhaseAttr.setX(visSmoke, this.srcPhase[i]);
            this.smokeAlphaAttr.setX(visSmoke, this.srcSmokeAlpha[i]);
            visSmoke++;
          }
        } else {
          if ((intactMask & bit) !== 0) {
            this.bracketMesh.setMatrixAt(visBrk++, this.bracketMats[i]);
          }
          if ((brokenVisMask & bit) !== 0) {
            this.bowlMesh.setMatrixAt(visBowl++, this.bowlMats[i]);
            this.logsMesh.setMatrixAt(visLog++, this.logsMats[i]);
            if (st.flameIntensity > 0.01) {
              this.flameOffsetAttr.setXYZ(visFlame, this.srcFlameOff[i3], this.srcFlameOff[i3 + 1], this.srcFlameOff[i3 + 2]);
              this.flameScaleAttr.setX(visFlame, s);
              this.flamePhaseAttr.setX(visFlame, this.srcPhase[i]);
              this.flameIntensityAttr.setX(visFlame, st.flameIntensity);

              this.haloOffsetAttr.setXYZ(visFlame, this.srcHaloOff[i3], this.srcHaloOff[i3 + 1], this.srcHaloOff[i3 + 2]);
              this.haloScaleAttr.setXY(visFlame, 1.18 * s, 1.28 * s);
              this.haloPhaseAttr.setX(visFlame, this.srcPhase[i]);
              this.haloIntensityAttr.setX(visFlame, st.flameIntensity * 0.32);
              visFlame++;
            }
            if (this.smokeWispsEnabled && this.srcSmokeAlpha[i] > 0.006) {
              this.smokeOffsetAttr.setXYZ(visSmoke, this.srcSmokeOff[i3], this.srcSmokeOff[i3 + 1], this.srcSmokeOff[i3 + 2]);
              this.smokeScaleAttr.setXY(visSmoke, 0.46 * s, 0.76 * s);
              this.smokePhaseAttr.setX(visSmoke, this.srcPhase[i]);
              this.smokeAlphaAttr.setX(visSmoke, this.srcSmokeAlpha[i]);
              visSmoke++;
            }
          }
        }
      }

      this.bracketMesh.count = visBrk;
      this.bowlMesh.count = visBowl;
      this.logsMesh.count = visLog;
      this.bracketMesh.visible = visBrk > 0;
      this.bowlMesh.visible = visBowl > 0;
      this.logsMesh.visible = visLog > 0;
      if (visBrk > 0) this.bracketMesh.instanceMatrix.needsUpdate = true;
      if (visBowl > 0) this.bowlMesh.instanceMatrix.needsUpdate = true;
      if (visLog > 0) this.logsMesh.instanceMatrix.needsUpdate = true;

      this.flameGeo.instanceCount = visFlame;
      this.haloGeo.instanceCount = visFlame;
      this.smokeGeo.instanceCount = visSmoke;
      this.flameMesh.visible = visFlame > 0;
      this.haloMesh.visible = visFlame > 0;
      this.smokeMesh.visible = visSmoke > 0;
      if (visFlame > 0) {
        this.flameOffsetAttr.needsUpdate = true;
        this.flameScaleAttr.needsUpdate = true;
        this.flamePhaseAttr.needsUpdate = true;
        this.flameIntensityAttr.needsUpdate = true;
        this.haloOffsetAttr.needsUpdate = true;
        this.haloScaleAttr.needsUpdate = true;
        this.haloPhaseAttr.needsUpdate = true;
        this.haloIntensityAttr.needsUpdate = true;
      }
      if (visSmoke > 0) {
        this.smokeOffsetAttr.needsUpdate = true;
        this.smokeScaleAttr.needsUpdate = true;
        this.smokePhaseAttr.needsUpdate = true;
        this.smokeAlphaAttr.needsUpdate = true;
      }
      this.lastVisibleCount = Math.max(visBrk, visBowl);
    }

    /* Ambient rising embers sampled ONLY from visible lit braziers (no off-screen budget waste!) */
    if (this.visLitIndices.length > 0 && safeDt > 0) {
      this.ambientSpawnAcc += safeDt * this.emberRate;
      while (this.ambientSpawnAcc >= 1) {
        this.ambientSpawnAcc -= 1;
        const pick = this.visLitIndices[Math.floor(Math.random() * this.visLitIndices.length)];
        const st = this.states[pick];
        if (!st || !st.intact) continue;
        const s = st.mount.scale;
        this.spawnEmber(
          st.mount.x + st.fx * FLAME_OFFSET_Z * s + (Math.random() - 0.5) * 0.18 * s,
          st.mount.y + (0.17 + Math.random() * 0.14) * s,
          st.mount.z + st.fz * FLAME_OFFSET_Z * s + (Math.random() - 0.5) * 0.18 * s,
          (Math.random() - 0.5) * 0.22,
          0.52 + Math.random() * 0.58,
          (Math.random() - 0.5) * 0.22,
          0.65 + Math.random() * 0.80,
          false,
        );
      }
    }

    /* Step ember particles */
    let emberDirty = false;
    for (let i = 0; i < MAX_EMBERS; i++) {
      const e = this.embers[i];
      if (e.life <= 0) continue;
      e.life -= safeDt;
      if (e.burst) {
        e.vy -= 9.5 * safeDt;
      } else {
        // Gentle buoyant spiral drift upward
        e.vx += Math.sin(time * 4.5 + i) * 0.45 * safeDt;
        e.vz += Math.cos(time * 3.9 + i * 1.3) * 0.45 * safeDt;
      }
      e.x += e.vx * safeDt;
      e.y += e.vy * safeDt;
      e.z += e.vz * safeDt;
      if (e.y < 0.03) {
        e.y = 0.03;
        e.vy = Math.abs(e.vy) * 0.35;
        e.vx *= 0.6;
        e.vz *= 0.6;
      }
      const i3 = i * 3;
      if (e.life <= 0) {
        this.emberPos[i3 + 1] = -999;
        this.emberCol[i3] = 0;
        this.emberCol[i3 + 1] = 0;
        this.emberCol[i3 + 2] = 0;
      } else {
        const f = e.life / e.max;
        this.emberPos[i3] = e.x;
        this.emberPos[i3 + 1] = e.y;
        this.emberPos[i3 + 2] = e.z;
        this.emberCol[i3] = Math.min(1, f * 1.45);
        this.emberCol[i3 + 1] = f * f * 0.78;
        this.emberCol[i3 + 2] = f * f * f * 0.24;
      }
      emberDirty = true;
    }
    if (emberDirty) {
      this.emberGeo.attributes.position.needsUpdate = true;
      this.emberGeo.attributes.color.needsUpdate = true;
    }
  }

  /**
   * Sample the strongest nearby burning wall brazier in world space (zero GC per frame)
   * so the first-person viewmodel gloves, sleeves & steel glow with live torchlight!
   */
  sampleNearestLight(
    px: number,
    py: number,
    pz: number,
    out: { x: number; y: number; z: number; intensity: number },
  ): void {
    let bestScore = 0;
    let bestX = px;
    let bestY = py + 1;
    let bestZ = pz;
    const maxDistSq = 13 * 13;
    for (let i = 0; i < this.count; i++) {
      const f = this.lightFactors[i];
      if (f <= 0.02) continue;
      const i3 = i * 3;
      const fx = this.srcFlameOff[i3];
      const fy = this.srcFlameOff[i3 + 1];
      const fz = this.srcFlameOff[i3 + 2];
      const dx = fx - px;
      const dy = fy - py;
      const dz = fz - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= maxDistSq) continue;
      const atten = f / (1 + d2 * 0.14);
      if (atten > bestScore) {
        bestScore = atten;
        bestX = fx;
        bestY = fy;
        bestZ = fz;
      }
    }
    out.x = bestX;
    out.y = bestY;
    out.z = bestZ;
    out.intensity = bestScore;
  }

  /* ------------------------------------------------------------- reset */

  reset(): void {
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const t = st.mount;
      const s = t.scale;
      st.intact = true;
      st.flameIntensity = 1.0;
      st.smokeTimer = 0;
      st.brokenTime = 0;
      this.lightFactors[i] = 1.0;
      st.bowl = this.makeMountedBody(t, st.fx, st.fz, BOWL_PIVOT_Y, BOWL_PIVOT_Z, 0.17 * s, 0.125 * s);
      st.logs = this.makeMountedBody(t, st.fx, st.fz, LOGS_PIVOT_Y, LOGS_PIVOT_Z, 0.11 * s, 0.065 * s);

      const fx = t.x + st.fx * FLAME_OFFSET_Z * s;
      const fz = t.z + st.fz * FLAME_OFFSET_Z * s;
      const i3 = i * 3;
      this.srcFlameOff[i3] = fx;
      this.srcFlameOff[i3 + 1] = t.y + FLAME_OFFSET_Y * s;
      this.srcFlameOff[i3 + 2] = fz;
      this.srcHaloOff[i3] = fx;
      this.srcHaloOff[i3 + 1] = t.y + HALO_OFFSET_Y * s;
      this.srcHaloOff[i3 + 2] = fz;
      this.srcSmokeOff[i3] = fx;
      this.srcSmokeOff[i3 + 1] = t.y + SMOKE_OFFSET_Y * s;
      this.srcSmokeOff[i3 + 2] = fz;
      this.srcSmokeAlpha[i] = 0.14;
    }

    this.writeBracketMatrices();
    this.writeAllDebrisMatrices();
    this.bracketMesh.count = this.count;
    this.bowlMesh.count = this.count;
    this.logsMesh.count = this.count;

    for (let i = 0; i < MAX_EMBERS; i++) {
      this.embers[i].life = 0;
      this.emberPos[i * 3 + 1] = -999;
    }
    this.emberGeo.attributes.position.needsUpdate = true;
    this.stateDirty = true;
    this.prevVisMask = -1;
    this.prevBrkMask = -1;
  }

  /* ----------------------------------------------------------- dispose */

  dispose(): void {
    this.disposed = true;
    const disposeInst = (m: THREE.InstancedMesh) => {
      m.geometry.dispose();
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.map?.dispose();
      mat.normalMap?.dispose();
      mat.roughnessMap?.dispose();
      mat.metalnessMap?.dispose();
      mat.aoMap?.dispose();
      mat.emissiveMap?.dispose();
      mat.dispose();
    };
    disposeInst(this.bracketMesh);
    disposeInst(this.bowlMesh);
    disposeInst(this.logsMesh);

    this.flameMesh.geometry.dispose();
    (this.flameMesh.material as THREE.Material).dispose();
    this.haloMesh.geometry.dispose();
    (this.haloMesh.material as THREE.Material).dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.emberGeo.dispose();
    (this.emberPoints.material as THREE.Material).dispose();
    this.group.clear();
  }
}
