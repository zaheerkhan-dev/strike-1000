/**
 * STRIKE 1000 — Tactical Grenade Simulation & Volumetric VFX System.
 *
 * Handles all 3 custom Blender 5.3 detachable grenades (`he`, `flash`, `smoke`):
 *   - 18 symmetric floor pickup pads with 5.0 s visual radial recharge rings
 *   - Sub-stepped sphere-vs-SOLIDS projectile physics + bounce audio hooks
 *   - Pooled physically tumbling detached `SafetySpoon` meshes on throw
 *   - M67 HE: 6-layer volumetric GLSL fireball, dark rising blast plume,
 *     concussive shockwave ring, 44 shrapnel sparks, carbon scorch decals,
 *     blast PointLight, LOS-checked damage, + 2-layer wall/brazier destruction
 *   - M84 Stun: 12-port radial magnesium spark jets, flash orb, corridor strobe
 *     PointLight, lingering white smoke wisps, + LOS/angle stun callback
 *   - M18 Smoke: 3-stage canister lifecycle (6-hole top vent jetting -> dense
 *     wall-clamped 36-puff custom GLSL swirling volumetric cloud with warm
 *     torchlight rim shading -> upward dissipation), CS2-style HE shockwave
 *     smoke-parting, exact Bot/Radar LOS occlusion, and player inside-smoke veil
 */
import * as THREE from '../three';
import {
  CEILING_Y,
  FLASH_FUSE_TIME,
  GRENADE_GRAVITY,
  GRENADE_PICKUP_RADIUS,
  GRENADE_PICKUP_RESPAWN,
  GRENADE_RADIUS,
  HE_FUSE_TIME,
  HE_SMOKE_PART_RADIUS,
  MAX_ACTIVE_SMOKES,
  SMOKE_ACTIVE_TIME,
  SMOKE_FADE_TIME,
  SMOKE_FUSE_TIME,
  SMOKE_HEIGHT,
  SMOKE_JET_TIME,
  SMOKE_RADIUS,
  SMOKE_SETTLE_DELAY,
} from '../constants';
import { ACTIVE_MAP, GRENADE_PICKUPS, TORCHES } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { raycastSolids } from '../weapons/ballistics';
import type { AABB, GrenadeKind } from '../types';
import type { PerfProfile } from '../renderer/perf-config';
import { getSharedNoiseLut } from '../renderer/noise-lut';
import {
  GRENADE_METRICS,
  cloneGrenadeGlb,
  createDetachedSpoonMesh,
  createFallbackGrenade,
  disposeFallbackGrenade,
  loadGrenadeTemplate,
  preloadAllGrenadeModels,
  type GrenadeParts,
} from '../renderer/grenade-models';
import { lightRag } from '../renderer/fire-bottle';
import { BOTTLE_LIFE, flyBottle } from './fire-bomb';

/* ----------------------------------------------------------- callbacks */

export interface GrenadeCallbacks {
  onBounce: (kind: GrenadeKind, x: number, y: number, z: number, speed: number) => void;
  /** `owner`: the bot that threw it, or undefined. */
  onHeDetonate: (x: number, y: number, z: number, ownerIsPlayer: boolean, owner?: number) => void;
  onFlashDetonate: (x: number, y: number, z: number, ownerIsPlayer: boolean) => void;
  onSmokeIgnite: (x: number, y: number, z: number) => void;
  /** Surface height of deep water here, if any. Grenades sink and smokes fizzle out. */
  deepWater?: (x: number, y: number, z: number) => number | undefined;
  /** A smoke went out under water. */
  onFizzle?: (x: number, y: number, z: number) => void;
  /** A fire bomb on its way, and where it ended: broken on something, or out in the air. */
  onBottleFly?: (x: number, y: number, z: number, dt: number) => void;
  onBottleEnd?: (broken: boolean, x: number, y: number, z: number, ownerIsPlayer: boolean) => void;
  /** Route HE blast & M84 strobe lighting into the shared LightingDirector burst slot. */
  onFlashLight?: (
    x: number,
    y: number,
    z: number,
    colorHex: number,
    peak: number,
    duration: number,
    distance: number,
  ) => void;
}

/* ----------------------------------------------------------- GLSL VFX */

/** Instanced radial floor pickup pad shader (1 single draw call for all 18 pads!):
 *  crisp glowing tactical ring when ready, animated 5-second clockwise recharge arc. */
const PAD_RING_VERT = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec3 iColor;
  attribute float iReady;
  attribute float iProgress;
  attribute float iPhase;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vReady;
  varying float vProgress;
  varying float vPhase;
  void main() {
    vUv = uv;
    vColor = iColor;
    vReady = iReady;
    vProgress = iProgress;
    vPhase = iPhase;
    vec3 worldPos = iOffset + position;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const PAD_RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vReady;
  varying float vProgress;
  varying float vPhase;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ring = smoothstep(0.98, 0.90, r) * smoothstep(0.73, 0.81, r);
    float innerFill = smoothstep(0.76, 0.15, r) * 0.14;
    float centerDot = smoothstep(0.14, 0.06, r) * 0.28;

    float alpha = 0.0;
    vec3 col = vColor;

    if (vReady > 0.5) {
      float pulse = 0.78 + 0.22 * sin((uTime + vPhase) * 3.4);
      alpha = ring * (0.72 * pulse) + innerFill * pulse + centerDot;
    } else {
      float ang = atan(p.x, -p.y);
      float frac = (ang < 0.0 ? ang + 6.2831853 : ang) / 6.2831853;
      float filled = step(frac, vProgress);
      float dimRing = ring * 0.16;
      float progRing = ring * filled * 0.68;
      float tipDist = abs(frac - vProgress);
      float tip = ring * smoothstep(0.045, 0.0, tipDist) * step(0.01, vProgress) * 0.9;
      alpha = dimRing + progRing + tip + innerFill * 0.25;
      col = mix(vColor * 0.55, vColor * 1.25, clamp(filled + tip, 0.0, 1.0));
    }

    gl_FragColor = vec4(col, alpha);
  }
`;

/** Camera-facing soft 12-spike magnesium starburst & radial glow for M84 Stun bursts
 *  (zero hard circular silhouette — smoothly dissolves to 0 alpha at edges). */
const FLASH_STAR_VERT = /* glsl */ `
  uniform float uScale;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 center   = vec3(modelMatrix[3][0], modelMatrix[3][1], modelMatrix[3][2]);
    vec3 worldPos = center + (camRight * position.x + camUp * position.y) * uScale;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const FLASH_STAR_FRAG = /* glsl */ `
  uniform float uOpacity;
  uniform float uRot;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r >= 1.0) discard;

    // Intense blinding incandescent pinpoint core + smooth quadratic halo
    float core = exp(-r * r * 14.0);
    float halo = pow(max(0.0, 1.0 - r), 2.8) * 0.85;

    // 12 crisp magnesium vent starburst rays (matching our 12-port M84 body!)
    float ang = atan(p.y, p.x) + uRot;
    float ray12 = pow(abs(cos(ang * 6.0)), 14.0) * pow(max(0.0, 1.0 - r), 1.45) * 0.95;
    float rayH  = exp(-abs(p.y) * 26.0) * pow(max(0.0, 1.0 - abs(p.x)), 1.6) * 0.72;

    float intensity = (core * 1.45 + halo + ray12 + rayH) * uOpacity;
    vec3 col = mix(vec3(0.76, 0.92, 1.0), vec3(1.0, 1.0, 1.0), clamp(core + 0.35, 0.0, 1.0));
    gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
  }
`;

/** Instanced volumetric swirling smoke cloud shader — used for BOTH M18 tactical smoke
 *  clouds (cool dense slate-grey with warm torchlight rim lighting) AND M67 dark blast plumes. */
const VOL_SMOKE_VERT = /* glsl */ `
  attribute vec3 iPos;
  attribute float iScale;
  attribute float iAlpha;
  attribute float iSeed;
  attribute float iRot;
  attribute vec3 iTint;
  attribute float iGlow;

  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vTint;
  varying float vGlow;
  varying float vCamDist;

  void main() {
    vUv = uv;
    vAlpha = iAlpha;
    vSeed = iSeed;
    vTint = iTint;
    vGlow = iGlow;

    // Camera-aligned billboard with per-puff organic rotation
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float c = cos(iRot);
    float s = sin(iRot);
    vec2 rp = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * iScale;

    vec3 worldPos = iPos + camRight * rp.x + camUp * rp.y;
    vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
    vCamDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const VOL_SMOKE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoiseLut;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vTint;
  varying float vGlow;
  varying float vCamDist;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r >= 1.0) discard;

    // 2-tap hardware LUT domain-warped billowing cloud (~24x faster than 12-octave fBM!)
    float t = uTime * 0.34 + vSeed * 13.7;
    vec2 uvBase = p * 0.42 + 0.5;
    vec4 wTap = texture2D(uNoiseLut, uvBase + vec2(t * 0.09 + vSeed * 0.17, -t * 0.07));
    vec2 warp = (wTap.ba - 0.5) * 0.36;
    vec4 cTap = texture2D(uNoiseLut, uvBase * 1.15 + warp + vec2(vSeed * 0.31, -t * 0.11));
    float cloud = mix(cTap.r, cTap.g, 0.40);

    // Soft irregular silhouette edge + fluffy interior density
    float radial = smoothstep(1.0, 0.16, r + (cloud - 0.52) * 0.44);
    float density = radial * smoothstep(0.18, 0.86, cloud + (1.0 - r) * 0.42);

    // Smooth camera near-fade so walking inside smoke never clips billboard quads
    float nearFade = smoothstep(0.28, 1.15, vCamDist);
    float alpha = density * vAlpha * nearFade;
    if (alpha < 0.01) discard;

    // Volumetric hemisphere lighting: warm arena ceiling/torch rim on top, cool deep core below
    float topLight = clamp(p.y * 0.45 + 0.55 + (cloud - 0.45) * 0.4, 0.0, 1.0);
    float rim = smoothstep(0.32, 0.95, r) * (0.45 + 0.55 * topLight);
    vec3 coreCol = vTint * (0.58 + 0.44 * topLight);
    vec3 warmRim = vTint * vec3(1.16, 1.09, 0.97);
    vec3 col = mix(coreCol, warmRim, rim * 0.65);

    // Underlit molten explosion glow OR full volumetric blackbody fireball puff (vGlow > 1.25)!
    if (vGlow > 1.25) {
      float heat = clamp((cloud * 0.85 + (1.0 - r) * 0.65) * (vGlow - 1.0), 0.0, 1.5);
      vec3 cChar   = vec3(0.11, 0.08, 0.06);
      vec3 cRed    = vec3(0.92, 0.16, 0.02);
      vec3 cOrange = vec3(1.22, 0.56, 0.07);
      vec3 cWhite  = vec3(1.55, 1.38, 0.96);
      col = mix(cChar, cRed, smoothstep(0.18, 0.48, heat));
      col = mix(col, cOrange, smoothstep(0.45, 0.82, heat));
      col = mix(col, cWhite, smoothstep(0.82, 1.22, heat));
    } else if (vGlow > 0.005) {
      float under = clamp(0.65 - p.y * 0.75, 0.0, 1.0) * (1.0 - r * 0.55);
      col += vec3(1.35, 0.52, 0.10) * vGlow * under * (0.65 + cloud * 0.7);
    }

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
  }
`;

/* ----------------------------------------------------------- internal types */

interface PickupSlot {
  x: number;
  y: number;
  z: number;
  kind: GrenadeKind;
  respawnT: number;
  popT: number;
  phase: number;
  parts: GrenadeParts;
  holder: THREE.Group;
}

interface ActiveProjectile {
  active: boolean;
  kind: GrenadeKind;
  ownerIsPlayer: boolean;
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
  fuse: number;
  /** Seconds since it was thrown. */
  age: number;
  /** The bot that threw it. */
  owner?: number;
  settledT: number;
  /** True once an M18 smoke canister has ignited and stays resting on the floor venting. */
  smokingCanister: boolean;
  canisterLife: number;
  bounces: number;
  parts: GrenadeParts | null;
}

interface DetachedSpoon {
  active: boolean;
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
  life: number;
  mesh: THREE.Mesh;
}

interface FireballSlot {
  active: boolean;
  age: number;
  dur: number;
  shockMesh: THREE.Mesh;
  shockMat: THREE.MeshBasicMaterial;
  shockMaxScale: number;
}

interface BlastPuff {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  seed: number;
  rot: number;
  rotSpd: number;
  r: number;
  g: number;
  b: number;
  glowPeak: number;
}

interface SmokePuffDef {
  /** Clamped target offset inside the smoke cloud. */
  ox: number;
  oy: number;
  oz: number;
  baseScale: number;
  seed: number;
  rot0: number;
  rotSpd: number;
  delay: number;
  /** Radial push factor when an HE blast tears open the cloud. */
  partX: number;
  partY: number;
  partZ: number;
}

interface ActiveSmokeCloud {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  radius: number;
  height: number;
  warmth: number;
  /** 0..1 HE shockwave smoke-parting state (blows open and swirls back shut!). */
  partAmt: number;
  partX: number;
  partY: number;
  partZ: number;
  puffs: SmokePuffDef[];
  nearSolids: AABB[];
  /** Under open sky, and how far the siren wind has carried it. */
  outdoor?: boolean;
  drifted?: number;
}

interface FragSpark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  r: number;
  g: number;
  b: number;
}

/* ----------------------------------------------------------- constants */

const MAX_PROJECTILES = 12;
const MAX_SPOONS = 12;
const MAX_FIREBALLS = 4;
const MAX_SCORCH_DECALS = 12;
const MAX_FRAG_SPARKS = 180;
const PUFFS_PER_SMOKE_MAX = 38;
const MAX_BLAST_PUFFS = 112;
const MAX_VOL_INSTANCES = MAX_ACTIVE_SMOKES * PUFFS_PER_SMOKE_MAX + MAX_BLAST_PUFFS;
const PICKUP_WORLD_SCALE = 2.25;
const PROJECTILE_WORLD_SCALE = 1.48;

const scratchNorm = { x: 0, y: 0, z: 0 };
const scratchPickupSphere = new THREE.Sphere(new THREE.Vector3(), 0.36);

/** Procedural radial carbon scorch crater + soot-streak decal texture. */
function buildScorchTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  g.addColorStop(0.0, 'rgba(8, 7, 6, 0.92)');
  g.addColorStop(0.32, 'rgba(16, 13, 10, 0.78)');
  g.addColorStop(0.65, 'rgba(26, 20, 16, 0.36)');
  g.addColorStop(1.0, 'rgba(26, 20, 16, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle irregular radial blast soot streaks
  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 28; i++) {
    const ang = (i / 28) * Math.PI * 2 + (i % 3) * 0.07;
    const len = 68 + ((i * 37) % 52);
    ctx.rotate(ang);
    const sg = ctx.createLinearGradient(0, 0, len, 0);
    sg.addColorStop(0, 'rgba(10, 8, 7, 0.55)');
    sg.addColorStop(1, 'rgba(10, 8, 7, 0.0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(len, -8);
    ctx.lineTo(len, 8);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(-ang);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Compute warm torchlight proximity factor (0..1) at a world position. */
function sampleTorchWarmth(x: number, z: number): number {
  let w = 0.22;
  for (let i = 0; i < TORCHES.length; i++) {
    const t = TORCHES[i];
    const d = Math.hypot(t.x - x, t.z - z);
    if (d < 7.5) w += (1 - d / 7.5) * 0.55;
  }
  return Math.min(1, w);
}

/* ----------------------------------------------------------- system class */

export class GrenadeSystem {
  readonly group = new THREE.Group();

  private solids: AABB[];
  private cb: GrenadeCallbacks;
  private puffsPerSmoke = 30;
  private disposed = false;

  private pickups: PickupSlot[] = [];
  private padRingMesh: THREE.Mesh;
  private padRingMat: THREE.ShaderMaterial;
  private padReadyAttr: THREE.InstancedBufferAttribute;
  private padProgAttr: THREE.InstancedBufferAttribute;
  private projectiles: ActiveProjectile[] = [];
  private spoons: DetachedSpoon[] = [];
  private spoonCursor = 0;
  private spoonProtos = new Map<GrenadeKind, { geometry: THREE.BufferGeometry; material: THREE.Material }>();

  private fireballs: FireballSlot[] = [];
  private fireballCursor = 0;
  private flashOrbMesh: THREE.Mesh;
  private flashOrbMat: THREE.ShaderMaterial;
  private flashOrbAge = 1;
  private flashOrbDur = 0.24;

  private scorchMeshes: THREE.Mesh[] = [];
  private scorchCursor = 0;
  private scorchTex: THREE.CanvasTexture;
  private scorchMat: THREE.MeshBasicMaterial;
  private scorchGeo: THREE.PlaneGeometry;

  private sparkGeo: THREE.BufferGeometry;
  private sparkPos: Float32Array;
  private sparkCol: Float32Array;
  private sparks: FragSpark[] = [];
  private sparkCursor = 0;
  private sparkPoints: THREE.Points;

  private smokeClouds: ActiveSmokeCloud[] = [];
  /** Set while the wind blows: open-air smoke drifts. */
  windOn = false;
  private blastPuffs: BlastPuff[] = [];
  private blastPuffCursor = 0;

  // Single instanced volumetric smoke mesh shared by ALL smoke clouds & HE blast plumes!
  private volMesh: THREE.Mesh;
  private volMat: THREE.ShaderMaterial;
  private volPosArr = new Float32Array(MAX_VOL_INSTANCES * 3);
  private volScaleArr = new Float32Array(MAX_VOL_INSTANCES);
  private volAlphaArr = new Float32Array(MAX_VOL_INSTANCES);
  private volSeedArr = new Float32Array(MAX_VOL_INSTANCES);
  private volRotArr = new Float32Array(MAX_VOL_INSTANCES);
  private volTintArr = new Float32Array(MAX_VOL_INSTANCES * 3);
  private volGlowArr = new Float32Array(MAX_VOL_INSTANCES);
  private volPosAttr: THREE.InstancedBufferAttribute;
  private volScaleAttr: THREE.InstancedBufferAttribute;
  private volAlphaAttr: THREE.InstancedBufferAttribute;
  private volSeedAttr: THREE.InstancedBufferAttribute;
  private volRotAttr: THREE.InstancedBufferAttribute;
  private volTintAttr: THREE.InstancedBufferAttribute;
  private volGlowAttr: THREE.InstancedBufferAttribute;

  private time = 0;

  constructor(solids: AABB[], sparkMap: THREE.Texture, cb: GrenadeCallbacks, profile: PerfProfile) {
    this.solids = solids;
    this.cb = cb;
    this.puffsPerSmoke = profile.smokePuffsPerCloud;

    /* 1. Build 12 symmetric floor pickup pads with ONE instanced 5.0 s radial recharge ring draw call */
    const padCount = GRENADE_PICKUPS.length;
    const basePad = new THREE.PlaneGeometry(0.68, 0.68);
    basePad.rotateX(-Math.PI / 2);
    const padGeo = new THREE.InstancedBufferGeometry();
    padGeo.index = basePad.index;
    padGeo.setAttribute('position', basePad.attributes.position);
    padGeo.setAttribute('uv', basePad.attributes.uv);
    basePad.dispose();

    const padOff = new Float32Array(padCount * 3);
    const padCol = new Float32Array(padCount * 3);
    const padReady = new Float32Array(padCount);
    const padProg = new Float32Array(padCount);
    const padPhase = new Float32Array(padCount);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < padCount; i++) {
      const def = GRENADE_PICKUPS[i];
      const metrics = GRENADE_METRICS[def.kind];
      const phase = i * 1.13;
      const i3 = i * 3;
      padOff[i3] = def.x;
      padOff[i3 + 1] = (def.y ?? 0) + 0.014;
      padOff[i3 + 2] = def.z;
      tmpColor.setHex(metrics.accentHex);
      padCol[i3] = tmpColor.r;
      padCol[i3 + 1] = tmpColor.g;
      padCol[i3 + 2] = tmpColor.b;
      padReady[i] = 1.0;
      padProg[i] = 1.0;
      padPhase[i] = phase;

      const holder = new THREE.Group();
      holder.position.set(def.x, def.y ?? 0, def.z);
      const parts = cloneGrenadeGlb(def.kind) ?? createFallbackGrenade(def.kind);
      parts.root.scale.setScalar(PICKUP_WORLD_SCALE);
      parts.root.position.y = 0.032 + parts.bottomOffset * PICKUP_WORLD_SCALE;
      holder.add(parts.root);
      this.group.add(holder);

      this.pickups.push({
        x: def.x,
        y: def.y ?? 0,
        z: def.z,
        kind: def.kind,
        respawnT: 0,
        popT: 1,
        phase,
        parts,
        holder,
      });
    }

    this.padReadyAttr = new THREE.InstancedBufferAttribute(padReady, 1);
    this.padProgAttr = new THREE.InstancedBufferAttribute(padProg, 1);
    this.padReadyAttr.setUsage(THREE.DynamicDrawUsage);
    this.padProgAttr.setUsage(THREE.DynamicDrawUsage);
    padGeo.setAttribute('iOffset', new THREE.InstancedBufferAttribute(padOff, 3));
    padGeo.setAttribute('iColor', new THREE.InstancedBufferAttribute(padCol, 3));
    padGeo.setAttribute('iReady', this.padReadyAttr);
    padGeo.setAttribute('iProgress', this.padProgAttr);
    padGeo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(padPhase, 1));
    padGeo.instanceCount = padCount;
    padGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.05, 0), 36);

    this.padRingMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0.0 } },
      vertexShader: PAD_RING_VERT,
      fragmentShader: PAD_RING_FRAG,
      transparent: true,
      depthWrite: false,
    });
    this.padRingMesh = new THREE.Mesh(padGeo, this.padRingMat);
    this.padRingMesh.frustumCulled = false;
    this.padRingMesh.renderOrder = 1;
    this.group.add(this.padRingMesh);

    /* 2. Pre-allocate projectile slots */
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.projectiles.push({
        active: false,
        kind: 'he',
        ownerIsPlayer: true,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        ax: 0,
        ay: 0,
        az: 0,
        fuse: 0,
        age: 0,
        settledT: 0,
        smokingCanister: false,
        canisterLife: 0,
        bounces: 0,
        parts: null,
      });
    }

    /* 3. Pre-allocate detached tumbling safety spoon pool */
    for (let i = 0; i < MAX_SPOONS; i++) {
      const mesh = createDetachedSpoonMesh('he');
      mesh.visible = false;
      this.group.add(mesh);
      this.spoons.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        ax: 0,
        ay: 0,
        az: 0,
        life: 0,
        mesh,
      });
    }

    /* 4. Pre-allocate HE concussive shockwave rings (volumetric flame core runs via instanced fBM puffs!) */
    const shockGeo = new THREE.RingGeometry(0.76, 1.0, 40);
    shockGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_FIREBALLS; i++) {
      const shockMat = new THREE.MeshBasicMaterial({
        color: 0xffd29e,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const shockMesh = new THREE.Mesh(shockGeo, shockMat);
      shockMesh.visible = false;
      shockMesh.renderOrder = 5;

      this.group.add(shockMesh);
      this.fireballs.push({
        active: false,
        age: 1,
        dur: 0.28,
        shockMesh,
        shockMat,
        shockMaxScale: 5.8,
      });
    }

    /* 5. M84 soft radial 12-spike magnesium starburst (zero hard circular silhouette!) */
    this.flashOrbMat = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: 2.2 },
        uOpacity: { value: 0.0 },
        uRot: { value: 0.0 },
      },
      vertexShader: FLASH_STAR_VERT,
      fragmentShader: FLASH_STAR_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.flashOrbMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.flashOrbMat);
    this.flashOrbMesh.visible = false;
    this.flashOrbMesh.frustumCulled = false;
    this.flashOrbMesh.renderOrder = 7;
    this.group.add(this.flashOrbMesh);

    /* 6. Dynamic blast & flash strobe lighting routes through LightingDirector (`cb.onFlashLight`) */

    /* 7. Pooled ground carbon scorch decals */
    this.scorchTex = buildScorchTexture();
    this.scorchGeo = new THREE.PlaneGeometry(1, 1);
    this.scorchGeo.rotateX(-Math.PI / 2);
    this.scorchMat = new THREE.MeshBasicMaterial({
      map: this.scorchTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    for (let i = 0; i < MAX_SCORCH_DECALS; i++) {
      const m = new THREE.Mesh(this.scorchGeo, this.scorchMat);
      m.visible = false;
      m.renderOrder = 1;
      this.group.add(m);
      this.scorchMeshes.push(m);
    }

    /* 8. Pooled shrapnel & 12-port magnesium spark burst particles */
    this.sparkPos = new Float32Array(MAX_FRAG_SPARKS * 3);
    this.sparkCol = new Float32Array(MAX_FRAG_SPARKS * 3);
    for (let i = 0; i < MAX_FRAG_SPARKS; i++) {
      this.sparkPos[i * 3 + 1] = -999;
      this.sparks.push({
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        max: 1,
        r: 1,
        g: 0.8,
        b: 0.4,
      });
    }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    const sparkMat = new THREE.PointsMaterial({
      size: 0.105,
      map: sparkMap,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeo, sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.sparkPoints.renderOrder = 6;
    this.sparkPoints.visible = false;
    this.group.add(this.sparkPoints);

    /* 9. Pre-allocate M18 volumetric smoke cloud slots & HE blast puff pool */
    for (let i = 0; i < MAX_ACTIVE_SMOKES; i++) {
      this.smokeClouds.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        radius: SMOKE_RADIUS,
        height: SMOKE_HEIGHT,
        warmth: 0.35,
        partAmt: 0,
        partX: 0,
        partY: 0,
        partZ: 0,
        puffs: [],
        nearSolids: [],
      });
    }
    for (let i = 0; i < MAX_BLAST_PUFFS; i++) {
      this.blastPuffs.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 2.5,
        startScale: 0.8,
        endScale: 2.6,
        seed: i * 1.37,
        rot: 0,
        rotSpd: 0,
        r: 0.25,
        g: 0.24,
        b: 0.23,
        glowPeak: 0,
      });
    }

    /* 10. Single Instanced volumetric smoke cloud renderer (M18 + HE blast plumes) */
    const baseQuad = new THREE.PlaneGeometry(1, 1);
    const vGeo = new THREE.InstancedBufferGeometry();
    vGeo.index = baseQuad.index;
    vGeo.setAttribute('position', baseQuad.attributes.position);
    vGeo.setAttribute('uv', baseQuad.attributes.uv);
    baseQuad.dispose();

    this.volPosAttr = new THREE.InstancedBufferAttribute(this.volPosArr, 3);
    this.volScaleAttr = new THREE.InstancedBufferAttribute(this.volScaleArr, 1);
    this.volAlphaAttr = new THREE.InstancedBufferAttribute(this.volAlphaArr, 1);
    this.volSeedAttr = new THREE.InstancedBufferAttribute(this.volSeedArr, 1);
    this.volRotAttr = new THREE.InstancedBufferAttribute(this.volRotArr, 1);
    this.volTintAttr = new THREE.InstancedBufferAttribute(this.volTintArr, 3);
    this.volGlowAttr = new THREE.InstancedBufferAttribute(this.volGlowArr, 1);
    this.volPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.volScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.volAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.volSeedAttr.setUsage(THREE.DynamicDrawUsage);
    this.volRotAttr.setUsage(THREE.DynamicDrawUsage);
    this.volTintAttr.setUsage(THREE.DynamicDrawUsage);
    this.volGlowAttr.setUsage(THREE.DynamicDrawUsage);

    vGeo.setAttribute('iPos', this.volPosAttr);
    vGeo.setAttribute('iScale', this.volScaleAttr);
    vGeo.setAttribute('iAlpha', this.volAlphaAttr);
    vGeo.setAttribute('iSeed', this.volSeedAttr);
    vGeo.setAttribute('iRot', this.volRotAttr);
    vGeo.setAttribute('iTint', this.volTintAttr);
    vGeo.setAttribute('iGlow', this.volGlowAttr);
    vGeo.instanceCount = 0;
    vGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.6, 0), 46);

    this.volMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uNoiseLut: { value: getSharedNoiseLut() },
      },
      vertexShader: VOL_SMOKE_VERT,
      fragmentShader: VOL_SMOKE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.volMesh = new THREE.Mesh(vGeo, this.volMat);
    this.volMesh.frustumCulled = false;
    this.volMesh.renderOrder = 5;
    this.volMesh.visible = false;
    this.group.add(this.volMesh);

    /* 11. Async pre-warm & hot-swap real 3D Blender GLB models onto floor pads */
    void this.hydrateModels();
  }

  private async hydrateModels(): Promise<void> {
    await preloadAllGrenadeModels();
    if (this.disposed) return;

    // Hot-swap all 18 floor pickup pads from procedural fallback to real Blender GLBs
    for (let i = 0; i < this.pickups.length; i++) {
      const slot = this.pickups[i];
      if (slot.parts.isGlb) continue;
      const glb = cloneGrenadeGlb(slot.kind);
      if (!glb) continue;
      const wasVis = slot.parts.root.visible;
      slot.holder.remove(slot.parts.root);
      disposeFallbackGrenade(slot.parts);
      glb.root.scale.setScalar(PICKUP_WORLD_SCALE);
      glb.root.position.y = 0.032 + glb.bottomOffset * PICKUP_WORLD_SCALE;
      glb.root.visible = wasVis;
      slot.holder.add(glb.root);
      slot.parts = glb;
    }

    // Build per-kind detached spoon prototypes & retire initial fallback geometries/materials safely
    const kinds: GrenadeKind[] = ['he', 'flash', 'smoke'];
    const protoMats = new Set<THREE.Material>();
    for (const k of kinds) {
      const realSpoon = createDetachedSpoonMesh(k);
      const mat = realSpoon.material as THREE.Material;
      protoMats.add(mat);
      this.spoonProtos.set(k, {
        geometry: realSpoon.geometry,
        material: mat,
      });
    }
    const heProto = this.spoonProtos.get('he');
    const oldMats = new Set<THREE.Material>();
    for (let i = 0; i < this.spoons.length; i++) {
      const sp = this.spoons[i];
      const oldMat = sp.mesh.material as THREE.Material;
      if (!protoMats.has(oldMat)) oldMats.add(oldMat);
      sp.mesh.geometry.dispose();
      if (heProto) {
        sp.mesh.geometry = heProto.geometry;
        sp.mesh.material = heProto.material;
      }
    }
    oldMats.forEach((m) => m.dispose());
  }

  setProfile(profile: PerfProfile): void {
    this.puffsPerSmoke = profile.smokePuffsPerCloud;
  }

  /* --------------------------------------------------- floor pickups */

  /**
   * Check whether the player walked onto any ready floor grenade pad.
   * Returns the picked-up grenade kind (and starts its 5.0 s respawn timer)
   * or `null` if none collected this tick.
   */
  tryCollectFloorPickup(
    px: number,
    py: number,
    pz: number,
    canTake: (kind: GrenadeKind) => boolean,
  ): GrenadeKind | null {
    const r2 = GRENADE_PICKUP_RADIUS * GRENADE_PICKUP_RADIUS;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.respawnT > 0) continue;
      if (!canTake(p.kind)) continue;
      if (Math.abs(py - p.y) > 1.4) continue;
      const dx = px - p.x;
      const dz = pz - p.z;
      if (dx * dx + dz * dz <= r2) {
        p.respawnT = GRENADE_PICKUP_RESPAWN;
        p.popT = 0;
        p.parts.root.visible = false;
        this.padReadyAttr.setX(i, 0.0);
        this.padProgAttr.setX(i, 0.0);
        this.padReadyAttr.needsUpdate = true;
        this.padProgAttr.needsUpdate = true;
        return p.kind;
      }
    }
    return null;
  }

  /** Diagnostics helper for automated verification. */
  getPickupStates(): { kind: GrenadeKind; ready: boolean; respawnT: number; isGlb: boolean }[] {
    return this.pickups.map((p) => ({
      kind: p.kind,
      ready: p.respawnT <= 0,
      respawnT: p.respawnT,
      isGlb: p.parts.isGlb,
    }));
  }

  private frags: ActiveProjectile[] = [];

  /** Every live frag grenade, for whoever has to run from one. */
  liveFrags(): readonly ActiveProjectile[] {
    this.frags.length = 0;
    for (const p of this.projectiles) if (p.active && p.kind === 'he') this.frags.push(p);
    return this.frags;
  }

  /* ------------------------------------------------- throw & ballistics */

  /**
   * Spawn a live thrown grenade projectile (without pin or spoon) and fling its
   * detached 3D `SafetySpoon` into world space with metallic tumble physics.
   */
  spawnThrow(
    kind: GrenadeKind,
    ox: number,
    oy: number,
    oz: number,
    vx: number,
    vy: number,
    vz: number,
    rightX: number,
    rightZ: number,
    ownerIsPlayer: boolean,
    owner?: number,
  ): void {
    // Pick a free slot (or recycle oldest smoking canister if full)
    let slot: ActiveProjectile | null = null;
    for (let i = 0; i < this.projectiles.length; i++) {
      if (!this.projectiles[i].active) {
        slot = this.projectiles[i];
        break;
      }
    }
    if (!slot) {
      // Prefer evicting the oldest settled smoking canister instead of a live flying grenade
      let bestSmoke: ActiveProjectile | null = null;
      for (let i = 0; i < this.projectiles.length; i++) {
        const p = this.projectiles[i];
        if (!p.smokingCanister) continue;
        if (!bestSmoke || p.canisterLife < bestSmoke.canisterLife) bestSmoke = p;
      }
      slot = bestSmoke ?? this.projectiles[0];
      if (slot.parts) {
        this.group.remove(slot.parts.root);
        disposeFallbackGrenade(slot.parts);
        slot.parts = null;
      }
    }

    const parts = cloneGrenadeGlb(kind) ?? createFallbackGrenade(kind);
    parts.root.scale.setScalar(PROJECTILE_WORLD_SCALE);
    // Pin was pulled in hand, safety spoon just detached on release!
    parts.pullPinRing.visible = false;
    parts.safetySpoon.visible = false;
    parts.root.position.set(ox, oy, oz);
    this.group.add(parts.root);

    slot.active = true;
    slot.kind = kind;
    slot.ownerIsPlayer = ownerIsPlayer;
    slot.owner = owner;
    slot.age = 0;
    slot.x = ox;
    slot.y = oy;
    slot.z = oz;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.rx = Math.random() * Math.PI * 2;
    slot.ry = Math.random() * Math.PI * 2;
    slot.rz = Math.random() * Math.PI * 2;
    slot.ax = (Math.random() - 0.5) * 14 + 7;
    slot.ay = (Math.random() - 0.5) * 10;
    slot.az = (Math.random() - 0.5) * 12;
    slot.fuse =
      kind === 'he' ? HE_FUSE_TIME : kind === 'flash' ? FLASH_FUSE_TIME : SMOKE_FUSE_TIME;
    slot.settledT = 0;
    slot.smokingCanister = false;
    slot.canisterLife = 0;
    slot.bounces = 0;
    slot.parts = parts;

    if (kind === 'fire') {
      // No lever to shed: the rag is already burning.
      slot.fuse = BOTTLE_LIFE;
      lightRag(parts.root, true);
      return;
    }

    // Fling the detached 3D SafetySpoon out to the right-up with high spin!
    const sp = this.spoons[this.spoonCursor];
    this.spoonCursor = (this.spoonCursor + 1) % MAX_SPOONS;
    sp.active = true;
    sp.x = ox + rightX * 0.08;
    sp.y = oy + 0.03;
    sp.z = oz + rightZ * 0.08;
    sp.vx = vx * 0.32 + rightX * (1.5 + Math.random() * 0.7);
    sp.vy = vy * 0.25 + 1.55 + Math.random() * 0.55;
    sp.vz = vz * 0.32 + rightZ * (1.5 + Math.random() * 0.7);
    sp.rx = Math.random() * 6.28;
    sp.ry = Math.random() * 6.28;
    sp.rz = Math.random() * 6.28;
    sp.ax = 16 + Math.random() * 12;
    sp.ay = (Math.random() - 0.5) * 14;
    sp.az = 12 + Math.random() * 10;
    sp.life = 4.2;
    const spoonProto = this.spoonProtos.get(kind);
    if (spoonProto) {
      sp.mesh.geometry = spoonProto.geometry;
      sp.mesh.material = spoonProto.material;
    }
    sp.mesh.scale.setScalar(PROJECTILE_WORLD_SCALE);
    sp.mesh.position.set(sp.x, sp.y, sp.z);
    sp.mesh.visible = true;

    void loadGrenadeTemplate(kind);
  }

  /* --------------------------------------------------- detonation VFX */

  /** Spawn the full 6-layer M67 HE detonation visuals + part any nearby smoke clouds. */
  triggerHeVfx(x: number, y: number, z: number, power = 1): void {
    const gy = Math.max(0.18, y);

    // Raycast down to find the real supporting surface (floor or brick top)
    const downHit = raycastSolids(x, y + 0.08, z, 0, -1, 0, 1.8, this.solids, scratchNorm);
    const hitFloorDist = downHit.surface !== 'none' ? downHit.t - 0.08 : y;
    const surfY = downHit.surface !== 'none' ? y + 0.08 - downHit.t : 0;

    // 1. Expanding concussive shockwave ring seated on the supporting surface
    const fb = this.fireballs[this.fireballCursor];
    this.fireballCursor = (this.fireballCursor + 1) % MAX_FIREBALLS;
    fb.active = true;
    fb.age = 0;
    fb.dur = 0.34 * power;
    fb.shockMesh.position.set(x, surfY + 0.045, z);
    fb.shockMesh.scale.setScalar(0.35);
    fb.shockMat.opacity = 0.34;
    fb.shockMesh.visible = true;

    // 2. Dynamic warm blast PointLight
    this.spawnBlastLight(x, gy + 0.55, z, 0xff9238, 46 * power, 0.55);

    // 3. Persistent carbon scorch decal only if detonation occurred close to a real surface
    if (hitFloorDist <= 0.6) {
      const sc = this.scorchMeshes[this.scorchCursor];
      this.scorchCursor = (this.scorchCursor + 1) % MAX_SCORCH_DECALS;
      const scScale = (2.4 + Math.random() * 0.5) * power;
      sc.position.set(x, surfY + 0.013, z);
      sc.rotation.y = Math.random() * Math.PI * 2;
      sc.scale.setScalar(scScale);
      sc.visible = true;
    }

    // 4a. 22 dark billowing charcoal & warm-underlit detonation smoke clouds (outer mushroom collar!)
    for (let k = 0; k < 22; k++) {
      const ang = (k / 22) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = (2.6 + Math.random() * 4.6) * power;
      const up = (1.9 + Math.random() * 4.2) * power;
      const tone = 0.14 + Math.random() * 0.13;
      this.spawnBlastPuff(
        x + Math.cos(ang) * (0.28 + Math.random() * 0.32),
        gy + 0.14 + Math.random() * 0.35,
        z + Math.sin(ang) * (0.28 + Math.random() * 0.32),
        Math.cos(ang) * spd,
        up,
        Math.sin(ang) * spd,
        2.3 + Math.random() * 1.4,
        0.95 + Math.random() * 0.45,
        (3.1 + Math.random() * 1.4) * power,
        tone,
        tone * 0.92,
        tone * 0.86,
        k < 14 ? 1.1 : 0.42,
      );
    }

    // 4b. 14 overlapping domain-warped volumetric incandescent fireball puffs (ZERO polygonal facets!)
    for (let k = 0; k < 14; k++) {
      const ang = (k / 14) * Math.PI * 2 + Math.random() * 0.4;
      const rOff = k < 4 ? Math.random() * 0.22 : 0.25 + Math.random() * 0.52;
      const spd = k < 4 ? 0.5 + Math.random() * 0.9 : 1.4 + Math.random() * 2.2;
      const up = k < 4 ? 1.3 + Math.random() * 1.2 : 0.8 + Math.random() * 2.2;
      this.spawnBlastPuff(
        x + Math.cos(ang) * rOff,
        gy + 0.16 + Math.random() * 0.48,
        z + Math.sin(ang) * rOff,
        Math.cos(ang) * spd,
        up,
        Math.sin(ang) * spd,
        0.5 + Math.random() * 0.28,
        (0.8 + Math.random() * 0.45) * power,
        (2.7 + Math.random() * 1.1) * power,
        0.15,
        0.1,
        0.08,
        2.45 + Math.random() * 0.45,
      );
    }

    // 4c. A rolling ball of flame that climbs out of the smoke and burns to soot
    for (let k = 0; k < 10; k++) {
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.45 * power;
      this.spawnBlastPuff(
        x + Math.cos(ang) * r,
        gy + (0.4 + k * 0.12) * power,
        z + Math.sin(ang) * r,
        Math.cos(ang) * 0.9,
        (2.8 + k * 0.42) * power,
        Math.sin(ang) * 0.9,
        0.75 + k * 0.07,
        (0.7 + Math.random() * 0.3) * power,
        (2.0 + Math.random() * 0.7) * power,
        0.12,
        0.08,
        0.06,
        2.2 - k * 0.1,
      );
    }

    // 4d. Dust kicked out flat along the floor
    if (hitFloorDist <= 1.2) {
      for (let k = 0; k < 14; k++) {
        const ang = (k / 14) * Math.PI * 2 + Math.random() * 0.3;
        const spd = (7 + Math.random() * 3) * power;
        this.spawnBlastPuff(x + Math.cos(ang) * 0.5, surfY + 0.22, z + Math.sin(ang) * 0.5, Math.cos(ang) * spd, 0.35, Math.sin(ang) * spd, 1.1 + Math.random() * 0.5, 0.5, (1.7 + Math.random() * 0.6) * power, 0.42, 0.37, 0.31, 0);
      }
    }

    // 5. 44 incandescent shrapnel sparks streaking outward
    for (let k = 0; k < 44; k++) {
      const theta = Math.random() * Math.PI * 2;
      const elev = 0.08 + Math.random() * 0.88;
      const spd = 6.5 + Math.random() * 11.5;
      const ch = Math.cos(elev);
      this.spawnSpark(
        x,
        gy + 0.12,
        z,
        Math.cos(theta) * ch * spd,
        Math.sin(elev) * spd * 0.72 + 1.4,
        Math.sin(theta) * ch * spd,
        0.38 + Math.random() * 0.52,
        1.0,
        0.58 + Math.random() * 0.38,
        0.16 + Math.random() * 0.18,
      );
    }

    // 6. CS2-style shockwave smoke-parting on any nearby active M18 smoke cloud!
    this.partSmokesNear(x, gy, z, HE_SMOKE_PART_RADIUS);
  }

  /** Spawn the M84 12-port radial magnesium burst, flash orb, strobe light & white wisps. */
  triggerFlashVfx(x: number, y: number, z: number): void {
    const gy = Math.max(0.14, y);

    // 1. Searing soft radial 12-spike magnesium starburst (zero hard circle outline!)
    this.flashOrbAge = 0;
    this.flashOrbDur = 0.24;
    this.flashOrbMesh.position.set(x, gy + 0.08, z);
    this.flashOrbMat.uniforms.uScale.value = 1.15;
    this.flashOrbMat.uniforms.uOpacity.value = 1.0;
    this.flashOrbMat.uniforms.uRot.value = Math.random() * Math.PI;
    this.flashOrbMesh.visible = true;

    // 2. Blinding cool-white corridor strobe PointLight
    this.spawnBlastLight(x, gy + 0.35, z, 0xe8f5ff, 38, 0.28);

    // 3. 12-port radial magnesium spark jets (6 upper ring + 6 lower ring matching Blender M84!)
    for (let ring = 0; ring < 2; ring++) {
      const elev = ring === 0 ? 0.32 : -0.05;
      const rotOff = ring * (Math.PI / 6);
      for (let port = 0; port < 6; port++) {
        const ang = (port / 6) * Math.PI * 2 + rotOff;
        for (let s = 0; s < 3; s++) {
          const spd = 5.5 + s * 3.2 + Math.random() * 1.8;
          this.spawnSpark(
            x,
            gy + 0.06,
            z,
            Math.cos(ang) * spd + (Math.random() - 0.5) * 0.8,
            elev * spd + 0.6 + Math.random() * 1.1,
            Math.sin(ang) * spd + (Math.random() - 0.5) * 0.8,
            0.22 + Math.random() * 0.26,
            0.94,
            0.98,
            1.0,
          );
        }
      }
    }

    // 4. Crisp white lingering magnesium smoke wisps rising from the canister
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + Math.random() * 0.5;
      this.spawnBlastPuff(
        x + Math.cos(ang) * 0.14,
        gy + 0.08,
        z + Math.sin(ang) * 0.14,
        Math.cos(ang) * 0.55,
        0.85 + Math.random() * 0.65,
        Math.sin(ang) * 0.55,
        1.7 + Math.random() * 0.8,
        0.36,
        1.25,
        0.88,
        0.92,
        0.96,
        0,
      );
    }
  }

  /** Ignite a dense wall-clamped 3D volumetric M18 smoke cloud at `(x, y, z)`. */
  igniteSmokeCloud(x: number, y: number, z: number, spill = false): void {
    const k = spill ? 0.6 : 1;
    // Pick free slot or recycle the oldest active cloud cleanly
    let slot = this.smokeClouds[0];
    let oldestAge = -1;
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) {
        slot = c;
        break;
      }
      if (c.age > oldestAge) {
        oldestAge = c.age;
        slot = c;
      }
    }

    const puffs: SmokePuffDef[] = [];
    const count = spill ? Math.ceil(this.puffsPerSmoke * 0.5) : this.puffsPerSmoke;
    const baseY = Math.max(0.08, y);

    // Golden-angle Fibonacci dome distribution clamped against nearby SOLIDS walls
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      const layer = i < 6 ? 0 : i < Math.floor(count * 0.58) ? 1 : 2;
      const theta = i * 2.3999632 + (Math.random() - 0.5) * 0.32;

      let targetR: number;
      let targetY: number;
      let baseScale: number;
      if (layer === 0) {
        // Dense vertical core column shooting from the 6 top vent holes
        targetR = 0.25 + Math.random() * 0.65;
        targetY = 0.45 + (i / 6) * 1.95;
        baseScale = 2.05 + Math.random() * 0.55;
      } else if (layer === 1) {
        // Thick lower-mid tactical wall blocking standing & crouch sightlines completely
        targetR = 0.85 + Math.sqrt(frac) * (SMOKE_RADIUS - 1.05);
        targetY = 0.68 + Math.random() * 1.12;
        baseScale = 2.35 + Math.random() * 0.65;
      } else {
        // Billowing upper canopy near the corridor ceiling
        targetR = 0.65 + Math.random() * (SMOKE_RADIUS - 1.25);
        targetY = 1.62 + Math.random() * (SMOKE_HEIGHT - 1.72);
        baseScale = 2.15 + Math.random() * 0.65;
      }

      targetR *= k;
      targetY *= k;
      baseScale *= spill ? 0.75 : 1;
      let ox = Math.cos(theta) * targetR;
      let oz = Math.sin(theta) * targetR;
      const oy = Math.min(CEILING_Y - 0.35 - baseY, targetY);

      // Clamp puff radially against solid arena walls accounting for puff radius
      const puffPad = Math.min(0.85, baseScale * 0.35);
      const horizDist = Math.hypot(ox, oz);
      if (horizDist > 0.12) {
        const hit = raycastSolids(
          x,
          baseY + Math.max(0.35, oy * 0.6),
          z,
          ox / horizDist,
          0,
          oz / horizDist,
          horizDist + puffPad,
          this.solids,
          scratchNorm,
        );
        if (hit.surface !== 'none' && hit.t < horizDist + puffPad) {
          const clampR = Math.max(0.18, hit.t - puffPad);
          ox = (ox / horizDist) * clampR;
          oz = (oz / horizDist) * clampR;
        }
      }

      puffs.push({
        ox,
        oy,
        oz,
        baseScale,
        seed: i * 1.73 + Math.random() * 10,
        rot0: Math.random() * Math.PI * 2,
        rotSpd: (Math.random() < 0.5 ? -1 : 1) * (0.14 + Math.random() * 0.22),
        delay: layer === 0 ? i * 0.06 : 0.18 + Math.random() * 0.58,
        partX: 0,
        partY: 0,
        partZ: 0,
      });
    }

    slot.active = true;
    slot.x = x;
    slot.y = baseY;
    slot.z = z;
    slot.age = 0;
    slot.radius = SMOKE_RADIUS * k;
    slot.height = SMOKE_HEIGHT * k;
    slot.outdoor = !this.solids.some((s) => x > s.minX && x < s.maxX && z > s.minZ && z < s.maxZ && s.minY > baseY + 0.5);
    slot.drifted = 0;
    slot.warmth = sampleTorchWarmth(x, z);
    slot.partAmt = 0;
    slot.puffs = puffs;
    // Pre-filter nearby solids once per smoke cloud (cuts puff collision work ~12x!)
    const padR = SMOKE_RADIUS + 2.6;
    const near: AABB[] = [];
    for (let bi = 0; bi < this.solids.length; bi++) {
      const box = this.solids[bi];
      if (
        box.maxX < x - padR ||
        box.minX > x + padR ||
        box.maxZ < z - padR ||
        box.minZ > z + padR
      ) {
        continue;
      }
      near.push(box);
    }
    slot.nearSolids = near;

    // Beside a stair going down, it pours down as a second, smaller cloud.
    if (spill || ACTIVE_MAP.lastStage === 0) return;
    let low: AABB | null = null;
    for (const s of this.solids) {
      if (s.name !== 'stair' || s.maxY > baseY - 0.8 || s.maxY < baseY - 4) continue;
      const dx = Math.max(s.minX - x, 0, x - s.maxX);
      const dz = Math.max(s.minZ - z, 0, z - s.maxZ);
      if (dx * dx + dz * dz < 9 && (!low || s.maxY < low.maxY)) low = s;
    }
    if (low) this.igniteSmokeCloud((low.minX + low.maxX) / 2, low.maxY, (low.minZ + low.maxZ) / 2, true);
  }

  /** CS2-style shockwave interaction: HE blast briefly blows open nearby smoke clouds! */
  partSmokesNear(hx: number, hy: number, hz: number, radius: number): void {
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) continue;
      const d = Math.hypot(c.x - hx, c.z - hz);
      if (d > radius + c.radius * 0.6) continue;
      c.partAmt = 1.0;
      c.partX = hx;
      c.partY = hy;
      c.partZ = hz;
    }
  }

  /* ------------------------------------------------- LOS & density API */

  /** Compute current effective opacity factor (0..1) of an active smoke cloud. */
  private smokeStrength(c: ActiveSmokeCloud): number {
    if (!c.active) return 0;
    const totalActive = SMOKE_JET_TIME + SMOKE_ACTIVE_TIME;
    if (c.age < SMOKE_JET_TIME) {
      return Math.min(1, c.age / (SMOKE_JET_TIME * 0.85));
    }
    if (c.age < totalActive) return 1.0;
    const fadeFrac = (c.age - totalActive) / SMOKE_FADE_TIME;
    return Math.max(0, 1 - fadeFrac);
  }

  /**
   * Exact analytical segment-vs-smoke occlusion check used by Bot AI sightlines
   * AND radar spotting. Returns `true` when the sightline crosses dense smoke
   * (and has not been temporarily blown open by a fresh HE blast!).
   */
  isSegmentBlockedBySmoke(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
  ): boolean {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dz = z2 - z1;
    const lenSq = dx * dx + dy * dy + dz * dz;
    if (lenSq < 1e-4) return false;

    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) continue;
      const str = this.smokeStrength(c);
      // Only block once the cloud has bloomed thick enough and isn't currently blown open by HE
      if (str < 0.42 || c.partAmt > 0.55) continue;

      const r = c.radius * (0.78 + 0.16 * str);
      const cy = c.y + c.height * 0.46;
      const fx = c.x - x1;
      const fy = cy - y1;
      const fz = c.z - z1;
      const t = Math.max(0, Math.min(1, (fx * dx + fy * dy + fz * dz) / lenSq));
      const cx = x1 + dx * t - c.x;
      const cyD = (y1 + dy * t - cy) * 1.18;
      const cz = z1 + dz * t - c.z;
      if (cx * cx + cyD * cyD + cz * cz < r * r) {
        // Verify smoke origin has clear LOS to closest point on sight segment (rise above 1.35 m low brick cover!)
        const sx = x1 + dx * t;
        const sy = y1 + dy * t;
        const sz = z1 + dz * t;
        const ox = c.x;
        const oy = Math.min(CEILING_Y - 0.25, Math.max(c.y + 0.35, sy));
        const oz = c.z;
        const vx = sx - ox;
        const vy = sy - oy;
        const vz = sz - oz;
        const vDist = Math.hypot(vx, vy, vz);
        if (vDist > 0.18) {
          const hit = raycastSolids(ox, oy, oz, vx / vDist, vy / vDist, vz / vDist, vDist - 0.08, this.solids, scratchNorm);
          if (hit.surface !== 'none') continue;
        }
        return true;
      }
    }
    return false;
  }

  /** Sample smooth smoke immersion veil `(0..1)` & torch warmth at the player's eye. */
  sampleSmokeAt(x: number, y: number, z: number, out: { density: number; warmth: number }): void {
    let maxD = 0;
    let warm = 0.35;
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) continue;
      const str = this.smokeStrength(c);
      if (str <= 0.02) continue;
      const horiz = Math.hypot(x - c.x, z - c.z);
      const r = c.radius * (0.55 + 0.48 * str);
      if (horiz >= r) continue;
      const vert = Math.abs(y - (c.y + c.height * 0.45)) / (c.height * 0.62);
      if (vert >= 1) continue;
      const radial = 1 - horiz / r;
      const d = Math.min(1, radial * 1.55) * (1 - vert * vert) * str * (1 - c.partAmt * 0.7);
      if (d > maxD) {
        const ox = c.x;
        const oy = Math.min(CEILING_Y - 0.25, Math.max(c.y + 0.35, y));
        const oz = c.z;
        const vx = x - ox;
        const vy = y - oy;
        const vz = z - oz;
        const vDist = Math.hypot(vx, vy, vz);
        if (vDist > 0.18) {
          const hit = raycastSolids(ox, oy, oz, vx / vDist, vy / vDist, vz / vDist, vDist - 0.08, this.solids, scratchNorm);
          if (hit.surface !== 'none') continue;
        }
        maxD = d;
        warm = c.warmth;
      }
    }
    out.density = maxD;
    out.warmth = warm;
  }

  /* --------------------------------------------------- pool helpers */

  private spawnBlastLight(
    x: number,
    y: number,
    z: number,
    hex: number,
    peak: number,
    dur: number,
  ): void {
    this.cb.onFlashLight?.(x, y, z, hex, peak, dur, 18);
  }

  private spawnBlastPuff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAge: number,
    startScale: number,
    endScale: number,
    r: number,
    g: number,
    b: number,
    glowPeak: number,
  ): void {
    const p = this.blastPuffs[this.blastPuffCursor];
    this.blastPuffCursor = (this.blastPuffCursor + 1) % MAX_BLAST_PUFFS;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = maxAge;
    p.startScale = startScale;
    p.endScale = endScale;
    p.seed = Math.random() * 40;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpd = (Math.random() - 0.5) * 1.6;
    p.r = r;
    p.g = g;
    p.b = b;
    p.glowPeak = glowPeak;
  }

  private spawnSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    r: number,
    g: number,
    b: number,
  ): void {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % MAX_FRAG_SPARKS;
    const s = this.sparks[idx];
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.life = maxLife;
    s.max = maxLife;
    s.r = r;
    s.g = g;
    s.b = b;
    this.sparkPoints.visible = true;
  }

  /** A fire bomb does not bounce: it flies, breaks, and `FireBombs` does the rest. */
  private stepBottle(g: ActiveProjectile, dt: number): void {
    g.fuse -= dt;
    const drowned = this.cb.deepWater?.(g.x, g.y, g.z) !== undefined;
    const broken = !drowned && flyBottle(g, dt, this.solids, (speed) => this.cb.onBounce('fire', g.x, g.y, g.z, speed)) === 'broken';
    if (!drowned && !broken && g.fuse > 0) {
      g.rx += g.ax * dt;
      g.ry += g.ay * dt;
      g.rz += g.az * dt;
      g.parts?.root.position.set(g.x, g.y, g.z);
      g.parts?.root.rotation.set(g.rx, g.ry, g.rz);
      this.cb.onBottleFly?.(g.x, g.y, g.z, dt);
      return;
    }
    g.active = false;
    if (g.parts) {
      this.group.remove(g.parts.root);
      disposeFallbackGrenade(g.parts);
      g.parts = null;
    }
    if (drowned) this.cb.onFizzle?.(g.x, g.y, g.z);
    else this.cb.onBottleEnd?.(broken, g.x, g.y, g.z, g.ownerIsPlayer);
  }

  /* --------------------------------------------------- main tick */

  update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    if (safeDt <= 0) return;
    this.time += safeDt;
    this.volMat.uniforms.uTime.value = this.time;
    this.padRingMat.uniforms.uTime.value = this.time;

    /* 1. Floor pickups: 5.0 s recharge countdown + display spin & pop-in */
    let progDirty = false;
    let readyDirty = false;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];

      if (p.respawnT > 0) {
        p.respawnT = Math.max(0, p.respawnT - safeDt);
        const prog = 1 - p.respawnT / GRENADE_PICKUP_RESPAWN;
        this.padProgAttr.setX(i, prog);
        progDirty = true;
        if (p.respawnT <= 0) {
          this.padReadyAttr.setX(i, 1.0);
          this.padProgAttr.setX(i, 1.0);
          p.parts.root.visible = true;
          p.popT = 0.001;
          readyDirty = true;
        }
      } else {
        if (p.popT < 1) {
          p.popT = Math.min(1, p.popT + safeDt / 0.3);
        }
        const t = p.popT;
        const popScale =
          t < 1 ? 1 + Math.sin(t * Math.PI) * 0.22 * (1 - t) - Math.pow(1 - t, 3) : 1;
        const s = PICKUP_WORLD_SCALE * Math.max(0.02, popScale);
        p.parts.root.scale.setScalar(s);
        p.parts.root.rotation.y = this.time * 0.95 + p.phase;
        p.parts.root.position.y =
          0.036 + p.parts.bottomOffset * s + Math.sin(this.time * 2.6 + p.phase) * 0.012;
      }
    }
    if (progDirty) this.padProgAttr.needsUpdate = true;
    if (readyDirty) this.padReadyAttr.needsUpdate = true;

    /* 2. Live projectiles (4-substep sphere-vs-SOLIDS bounce physics) */
    for (let i = 0; i < this.projectiles.length; i++) {
      const g = this.projectiles[i];
      if (!g.active) continue;

      if (g.smokingCanister) {
        g.canisterLife -= safeDt;
        if (g.canisterLife <= 0) {
          g.active = false;
          if (g.parts) {
            this.group.remove(g.parts.root);
            disposeFallbackGrenade(g.parts);
            g.parts = null;
          }
        }
        continue;
      }

      if (g.kind === 'fire') {
        this.stepBottle(g, safeDt);
        continue;
      }

      const restitution = g.kind === 'flash' ? 0.52 : g.kind === 'he' ? 0.48 : 0.32;
      const steps = 4;
      const subDt = safeDt / steps;
      let grounded = false;
      const submerged = this.cb.deepWater?.(g.x, g.y, g.z) !== undefined;
      if (submerged) {
        const drag = Math.exp(-5 * safeDt);
        g.vx *= drag;
        g.vz *= drag;
        if (g.vy < -1.6) g.vy = -1.6 + (g.vy + 1.6) * drag;
      }

      for (let st = 0; st < steps; st++) {
        g.vy -= GRENADE_GRAVITY * subDt;
        g.x += g.vx * subDt;
        g.y += g.vy * subDt;
        g.z += g.vz * subDt;

        // Floor bounce
        if (g.y < GRENADE_RADIUS) {
          const impact = Math.abs(g.vy);
          g.y = GRENADE_RADIUS;
          grounded = true;
          if (impact > 0.75) {
            g.vy = impact * restitution;
            g.vx *= 0.72;
            g.vz *= 0.72;
            g.ax *= 0.7;
            g.ay *= 0.7;
            g.az *= 0.7;
            if (g.bounces < 5) {
              this.cb.onBounce(g.kind, g.x, g.y, g.z, impact);
              g.bounces++;
            }
          } else {
            g.vy = 0;
            const drag = Math.exp(-5.5 * subDt);
            g.vx *= drag;
            g.vz *= drag;
            g.ax *= drag;
            g.ay *= drag;
            g.az *= drag;
          }
        }

        // Ceiling bounce
        if (g.y > CEILING_Y - GRENADE_RADIUS) {
          const impact = Math.abs(g.vy);
          g.y = CEILING_Y - GRENADE_RADIUS;
          g.vy = -impact * restitution;
          if (impact > 0.8 && g.bounces < 5) {
            this.cb.onBounce(g.kind, g.x, g.y, g.z, impact);
            g.bounces++;
          }
        }

        // Wall / pillar / brick cover bounce
        const r = GRENADE_RADIUS;
        const nearSolids = solidsNear(this.solids, g.x, g.z);
        for (let bIdx = 0; bIdx < nearSolids.length; bIdx++) {
          const box = nearSolids[bIdx];
          if (g.y - r > box.maxY || g.y + r < box.minY) continue;
          if (g.x + r > box.minX && g.x - r < box.maxX && g.z + r > box.minZ && g.z - r < box.maxZ) {
            const pL = g.x + r - box.minX;
            const pR = box.maxX - (g.x - r);
            const pB = g.z + r - box.minZ;
            const pF = box.maxZ - (g.z - r);
            const pT = box.maxY - (g.y - r);
            // Undersides only exist on raised slabs; a wall on the floor has none.
            const pU = box.minY > 0.05 ? g.y + r - box.minY : Infinity;
            const m = Math.min(pL, pR, pB, pF, pT, pU);
            let impact = 0;
            if (m === pU) {
              impact = Math.abs(g.vy);
              g.y = box.minY - r;
              g.vy = -impact * restitution;
            } else if (m === pT) {
              impact = Math.abs(g.vy);
              g.y = box.maxY + r;
              grounded = true;
              if (impact > 0.75) {
                g.vy = impact * restitution;
                g.vx *= 0.72;
                g.vz *= 0.72;
                g.ax *= 0.7;
                g.ay *= 0.7;
                g.az *= 0.7;
              } else {
                g.vy = 0;
                const drag = Math.exp(-5.5 * subDt);
                g.vx *= drag;
                g.vz *= drag;
                g.ax *= drag;
                g.ay *= drag;
                g.az *= drag;
              }
            } else if (m === pL) {
              impact = Math.abs(g.vx);
              g.x = box.minX - r;
              g.vx = -Math.abs(g.vx) * restitution;
            } else if (m === pR) {
              impact = Math.abs(g.vx);
              g.x = box.maxX + r;
              g.vx = Math.abs(g.vx) * restitution;
            } else if (m === pB) {
              impact = Math.abs(g.vz);
              g.z = box.minZ - r;
              g.vz = -Math.abs(g.vz) * restitution;
            } else {
              impact = Math.abs(g.vz);
              g.z = box.maxZ + r;
              g.vz = Math.abs(g.vz) * restitution;
            }
            if (impact > 0.85 && g.bounces < 6) {
              this.cb.onBounce(g.kind, g.x, g.y, g.z, impact);
              g.bounces++;
            }
            if (m !== pT) {
              g.ax *= 0.72;
              g.az *= 0.72;
            }
          }
        }
      }

      g.rx += g.ax * safeDt;
      g.ry += g.ay * safeDt;
      g.rz += g.az * safeDt;

      if (g.parts) {
        g.parts.root.position.set(g.x, g.y, g.z);
        g.parts.root.rotation.set(g.rx, g.ry, g.rz);
      }

      // Fuse countdown (smoke ignites promptly once settled on floor OR brick cover, or on fuse expiry)
      g.fuse -= safeDt;
      g.age += safeDt;
      const spd = Math.hypot(g.vx, g.vy, g.vz);
      if (g.kind === 'smoke' && (grounded || g.y <= GRENADE_RADIUS + 0.04) && spd < 1.15) {
        g.settledT += safeDt;
      }

      const detonateNow =
        g.fuse <= 0 || (g.kind === 'smoke' && g.settledT >= SMOKE_SETTLE_DELAY);
      if (detonateNow) {
        if (g.kind === 'he') {
          this.triggerHeVfx(g.x, g.y, g.z);
          this.cb.onHeDetonate(g.x, g.y, g.z, g.ownerIsPlayer, g.owner);
          g.active = false;
          if (g.parts) {
            this.group.remove(g.parts.root);
            disposeFallbackGrenade(g.parts);
            g.parts = null;
          }
        } else if (g.kind === 'flash') {
          this.triggerFlashVfx(g.x, g.y, g.z);
          this.cb.onFlashDetonate(g.x, g.y, g.z, g.ownerIsPlayer);
          g.active = false;
          if (g.parts) {
            this.group.remove(g.parts.root);
            disposeFallbackGrenade(g.parts);
            g.parts = null;
          }
        } else if (submerged) {
          this.cb.onFizzle?.(g.x, g.y, g.z);
          g.active = false;
          if (g.parts) {
            this.group.remove(g.parts.root);
            disposeFallbackGrenade(g.parts);
            g.parts = null;
          }
        } else {
          // M18 Smoke: ignite cloud AND leave canister visibly smoking upright/tipped on floor!
          this.igniteSmokeCloud(g.x, g.y, g.z);
          this.cb.onSmokeIgnite(g.x, g.y, g.z);
          g.smokingCanister = true;
          g.canisterLife = SMOKE_JET_TIME + SMOKE_ACTIVE_TIME + SMOKE_FADE_TIME;
          if (g.parts) {
            const downHit = raycastSolids(g.x, g.y + 0.08, g.z, 0, -1, 0, 2.0, this.solids, scratchNorm);
            const surfY = downHit.surface !== 'none' ? g.y + 0.08 - downHit.t : 0;
            g.parts.root.position.set(g.x, surfY + 0.055, g.z);
            g.parts.root.rotation.set(0.22, g.ry, 0.14);
          }
        }
      }
    }

    /* 3. Tumbling detached safety spoons */
    for (let i = 0; i < this.spoons.length; i++) {
      const sp = this.spoons[i];
      if (!sp.active) continue;
      sp.life -= safeDt;
      if (sp.life <= 0) {
        sp.active = false;
        sp.mesh.visible = false;
        continue;
      }
      const prevY = sp.y;
      sp.vy -= 14.5 * safeDt;
      sp.x += sp.vx * safeDt;
      sp.y += sp.vy * safeDt;
      sp.z += sp.vz * safeDt;
      sp.rx += sp.ax * safeDt;
      sp.ry += sp.ay * safeDt;
      sp.rz += sp.az * safeDt;
      if (sp.y > CEILING_Y - 0.03) {
        sp.y = CEILING_Y - 0.03;
        if (sp.vy > 0) sp.vy = -sp.vy * 0.35;
      }
      let spFloor = 0.014;
      const sr = 0.025;
      const nearSolids = solidsNear(this.solids, sp.x, sp.z);
      for (let bi = 0; bi < nearSolids.length; bi++) {
        const box = nearSolids[bi];
        if (sp.x + sr <= box.minX || sp.x - sr >= box.maxX || sp.z + sr <= box.minZ || sp.z - sr >= box.maxZ) continue;
        if (box.maxY < CEILING_Y - 0.25 && prevY >= box.maxY - 0.04 && sp.y <= box.maxY + 0.014) {
          if (box.maxY + 0.014 > spFloor) spFloor = box.maxY + 0.014;
          continue;
        }
        if (sp.y - sr > box.maxY || sp.y + sr < box.minY) continue;
        const pL = sp.x + sr - box.minX;
        const pR = box.maxX - (sp.x - sr);
        const pB = sp.z + sr - box.minZ;
        const pF = box.maxZ - (sp.z - sr);
        const m = Math.min(pL, pR, pB, pF);
        // Shallower from above than from any side: it is a floor, not a wall.
        if (box.maxY - (sp.y - sr) < m) continue;
        if (m === pL) { sp.x = box.minX - sr; sp.vx = -Math.abs(sp.vx) * 0.42; }
        else if (m === pR) { sp.x = box.maxX + sr; sp.vx = Math.abs(sp.vx) * 0.42; }
        else if (m === pB) { sp.z = box.minZ - sr; sp.vz = -Math.abs(sp.vz) * 0.42; }
        else { sp.z = box.maxZ + sr; sp.vz = Math.abs(sp.vz) * 0.42; }
      }
      if (sp.y < spFloor) {
        sp.y = spFloor;
        sp.vy = Math.abs(sp.vy) > 0.5 ? -sp.vy * 0.36 : 0;
        sp.vx *= 0.65;
        sp.vz *= 0.65;
        sp.ax *= 0.55;
        sp.ay *= 0.55;
        sp.az *= 0.55;
      }
      sp.mesh.position.set(sp.x, sp.y, sp.z);
      sp.mesh.rotation.set(sp.rx, sp.ry, sp.rz);
    }

    /* 4. Shockwave rings */
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      fb.age += safeDt;
      const sp = Math.min(1, fb.age / fb.dur);
      if (sp >= 1) {
        fb.active = false;
        fb.shockMesh.visible = false;
      } else {
        const sEase = 1 - Math.pow(1 - sp, 2.5);
        fb.shockMesh.scale.setScalar(0.35 + sEase * fb.shockMaxScale);
        fb.shockMat.opacity = (1 - sp) * 0.34;
      }
    }

    /* 5. M84 soft radial 12-spike magnesium starburst */
    if (this.flashOrbMesh.visible) {
      this.flashOrbAge += safeDt;
      const p = this.flashOrbAge / this.flashOrbDur;
      if (p >= 1) {
        this.flashOrbMesh.visible = false;
      } else {
        const e = 1 - Math.pow(1 - p, 3);
        this.flashOrbMat.uniforms.uScale.value = 1.05 + e * 2.15;
        this.flashOrbMat.uniforms.uOpacity.value = Math.pow(1 - p, 1.55);
      }
    }

    /* 6. Burst lighting is stepped inside LightingDirector */

    /* 7. Shrapnel & 12-port magnesium sparks */
    let sparkDirty = false;
    for (let i = 0; i < MAX_FRAG_SPARKS; i++) {
      const s = this.sparks[i];
      if (s.life <= 0) continue;
      s.life -= safeDt;
      s.vy -= 11.2 * safeDt;
      s.x += s.vx * safeDt;
      s.y += s.vy * safeDt;
      s.z += s.vz * safeDt;
      if (s.y < 0.025) {
        s.y = 0.025;
        s.vy = Math.abs(s.vy) * 0.42;
        s.vx *= 0.68;
        s.vz *= 0.68;
      }
      const i3 = i * 3;
      if (s.life <= 0) {
        this.sparkPos[i3 + 1] = -999;
        this.sparkCol[i3] = 0;
        this.sparkCol[i3 + 1] = 0;
        this.sparkCol[i3 + 2] = 0;
      } else {
        const f = s.life / s.max;
        this.sparkPos[i3] = s.x;
        this.sparkPos[i3 + 1] = s.y;
        this.sparkPos[i3 + 2] = s.z;
        this.sparkCol[i3] = s.r * f;
        this.sparkCol[i3 + 1] = s.g * f;
        this.sparkCol[i3 + 2] = s.b * f;
      }
      sparkDirty = true;
    }
    if (sparkDirty) {
      let anySpark = false;
      for (let i = 0; i < MAX_FRAG_SPARKS; i++) {
        if (this.sparks[i].life > 0) {
          anySpark = true;
          break;
        }
      }
      this.sparkPoints.visible = anySpark;
      this.sparkGeo.attributes.position.needsUpdate = true;
      this.sparkGeo.attributes.color.needsUpdate = true;
    }

    /* 8. Step M18 smoke cloud lifetimes & HE blast puff physics (GPU buffer packing runs once per render via syncVisuals!) */
    const totalSmokeLife = SMOKE_JET_TIME + SMOKE_ACTIVE_TIME + SMOKE_FADE_TIME;
    for (let ci = 0; ci < this.smokeClouds.length; ci++) {
      const c = this.smokeClouds[ci];
      if (!c.active) continue;
      c.age += safeDt;
      if (c.age >= totalSmokeLife) {
        c.active = false;
        continue;
      }
      if (c.partAmt > 0) {
        c.partAmt = Math.max(0, c.partAmt - safeDt / 1.45);
      }
      // The sea wind carries it 2 m inland.
      if (this.windOn && c.outdoor && (c.drifted ?? 0) < 2) {
        const d = Math.min(2 - (c.drifted ?? 0), safeDt * 0.25);
        c.drifted = (c.drifted ?? 0) + d;
        c.z -= d;
      }
    }

    for (let bi = 0; bi < this.blastPuffs.length; bi++) {
      const bp = this.blastPuffs[bi];
      if (!bp.active) continue;
      bp.age += safeDt;
      if (bp.age >= bp.maxAge) {
        bp.active = false;
        continue;
      }
      const drag = Math.exp(-2.6 * safeDt);
      bp.vx *= drag;
      bp.vz *= drag;
      bp.vy = bp.vy * Math.exp(-1.9 * safeDt) + 0.32 * safeDt;
      bp.x += bp.vx * safeDt;
      bp.y = Math.min(CEILING_Y - 0.15, Math.max(0.12, bp.y + bp.vy * safeDt));
      bp.z += bp.vz * safeDt;
      bp.rot += bp.rotSpd * safeDt;
    }
  }

  /**
   * Pack all active M18 smoke clouds & HE blast puffs into the single instanced draw call.
   * Called once per render frame (instead of 1–5× inside fixedStep), using per-cloud
   * `nearSolids` so wall clamping runs ~12× faster.
   */
  syncVisuals(): void {
    let instCount = 0;
    const fadeStart = SMOKE_JET_TIME + SMOKE_ACTIVE_TIME;

    for (let ci = 0; ci < this.smokeClouds.length; ci++) {
      const c = this.smokeClouds[ci];
      if (!c.active) continue;

      const fadeFrac = c.age > fadeStart ? (c.age - fadeStart) / SMOKE_FADE_TIME : 0;
      const fadeAlpha = Math.max(0, 1 - fadeFrac * fadeFrac);
      const liftY = fadeFrac * 0.95;

      const tr = 0.64 + c.warmth * 0.14;
      const tg = 0.66 + c.warmth * 0.08;
      const tb = 0.68 - c.warmth * 0.03;
      const near = c.nearSolids;

      for (let pi = 0; pi < c.puffs.length && instCount < MAX_VOL_INSTANCES; pi++) {
        const pf = c.puffs[pi];
        const pAge = c.age - pf.delay;
        if (pAge <= 0) continue;

        const grow = Math.min(1, pAge / 1.05);
        const ease = 1 - Math.pow(1 - grow, 2.6);
        const swirlX = Math.sin(this.time * 0.55 + pf.seed) * 0.16;
        const swirlZ = Math.cos(this.time * 0.48 + pf.seed * 1.3) * 0.16;
        const swirlY = Math.sin(this.time * 0.42 + pf.seed * 0.8) * 0.08;

        let px = c.x + pf.ox * ease + swirlX;
        let py = Math.min(CEILING_Y - 0.12, c.y + 0.14 + pf.oy * ease + swirlY + liftY);
        let pz = c.z + pf.oz * ease + swirlZ;
        let alpha = Math.min(1, pAge / 0.35) * fadeAlpha * 0.93;

        if (c.partAmt > 0.01) {
          const dx = px - c.partX;
          const dy = py - c.partY;
          const dz = pz - c.partZ;
          const d = Math.hypot(dx, dy, dz) || 0.01;
          if (d < HE_SMOKE_PART_RADIUS) {
            const push = (1 - d / HE_SMOKE_PART_RADIUS) * c.partAmt;
            px += (dx / d) * push * 2.1;
            py += (dy / d) * push * 0.65;
            pz += (dz / d) * push * 2.1;
            alpha *= Math.max(0.06, 1 - push * 1.15);
          }
        }

        py = Math.min(CEILING_Y - 0.12, Math.max(0.14, py));
        const pPad = 0.35;
        for (let bi = 0; bi < near.length; bi++) {
          const box = near[bi];
          if (py < box.minY || py > box.maxY) continue;
          if (px + pPad > box.minX && px - pPad < box.maxX && pz + pPad > box.minZ && pz - pPad < box.maxZ) {
            const pL = px + pPad - box.minX;
            const pR = box.maxX - (px - pPad);
            const pB = pz + pPad - box.minZ;
            const pF = box.maxZ - (pz - pPad);
            const m = Math.min(pL, pR, pB, pF);
            // Raised slabs (upper floors, roofs) flatten the cloud instead of shoving it out sideways.
            if (box.minY > 0.05 && Math.min(py - box.minY, box.maxY - py) < m) {
              py = py - box.minY < box.maxY - py ? box.minY : box.maxY;
              continue;
            }
            if (m === pL) px = box.minX - pPad;
            else if (m === pR) px = box.maxX + pPad;
            else if (m === pB) pz = box.minZ - pPad;
            else pz = box.maxZ + pPad;
          }
        }

        const i3 = instCount * 3;
        this.volPosArr[i3] = px;
        this.volPosArr[i3 + 1] = py;
        this.volPosArr[i3 + 2] = pz;
        this.volScaleArr[instCount] = pf.baseScale * (0.32 + 0.68 * ease) * (1 + fadeFrac * 0.28);
        this.volAlphaArr[instCount] = alpha;
        this.volSeedArr[instCount] = pf.seed;
        this.volRotArr[instCount] = pf.rot0 + pf.rotSpd * this.time;
        this.volTintArr[i3] = tr;
        this.volTintArr[i3 + 1] = tg;
        this.volTintArr[i3 + 2] = tb;
        this.volGlowArr[instCount] = 0;
        instCount++;
      }
    }

    for (let bi = 0; bi < this.blastPuffs.length && instCount < MAX_VOL_INSTANCES; bi++) {
      const bp = this.blastPuffs[bi];
      if (!bp.active) continue;

      const f = bp.age / bp.maxAge;
      const grow = 1 - Math.pow(1 - Math.min(1, f * 2.2), 2.5);
      const isFire = bp.glowPeak > 1.25;
      const alpha = isFire
        ? Math.min(1, bp.age / 0.04) * Math.pow(1 - f, 1.25) * 0.95
        : Math.min(1, bp.age / 0.08) * Math.pow(1 - f, 1.5) * 0.85;
      const glow = isFire
        ? 1.26 + (bp.glowPeak - 1.26) * Math.pow(1 - f, 1.15)
        : bp.glowPeak > 0
          ? bp.glowPeak * Math.max(0, 1 - bp.age / 0.58)
          : 0;

      const i3 = instCount * 3;
      this.volPosArr[i3] = bp.x;
      this.volPosArr[i3 + 1] = bp.y;
      this.volPosArr[i3 + 2] = bp.z;
      this.volScaleArr[instCount] = bp.startScale + (bp.endScale - bp.startScale) * grow;
      this.volAlphaArr[instCount] = alpha;
      this.volSeedArr[instCount] = bp.seed;
      this.volRotArr[instCount] = bp.rot;
      this.volTintArr[i3] = bp.r;
      this.volTintArr[i3 + 1] = bp.g;
      this.volTintArr[i3 + 2] = bp.b;
      this.volGlowArr[instCount] = glow;
      instCount++;
    }

    const vGeo = this.volMesh.geometry as THREE.InstancedBufferGeometry;
    vGeo.instanceCount = instCount;
    this.volMesh.visible = instCount > 0;
    if (instCount > 0) {
      this.volPosAttr.needsUpdate = true;
      this.volScaleAttr.needsUpdate = true;
      this.volAlphaAttr.needsUpdate = true;
      this.volSeedAttr.needsUpdate = true;
      this.volRotAttr.needsUpdate = true;
      this.volTintAttr.needsUpdate = true;
      this.volGlowAttr.needsUpdate = true;
    }
  }

  /**
   * Per-pad frustum + distance culling for the 18 detailed 3D floor grenade pickups.
   * The instanced glowing pad rings (`padRingMesh`, 1 draw call) remain visible across
   * the entire arena so players can always read pad timers from afar, while high-poly
   * 3D grenade meshes outside the camera view or beyond `maxDist` skip GPU submission.
   */
  cullPickups(frustum: THREE.Frustum, camX: number, camZ: number, maxDist = 20): void {
    const maxDistSq = maxDist * maxDist;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (p.respawnT > 0) {
        p.holder.visible = false;
        continue;
      }
      const dx = p.x - camX;
      const dz = p.z - camZ;
      if (dx * dx + dz * dz > maxDistSq) {
        p.holder.visible = false;
        continue;
      }
      scratchPickupSphere.center.set(p.x, p.y + 0.16, p.z);
      p.holder.visible = frustum.intersectsSphere(scratchPickupSphere);
    }
  }

  /** The map changed: new solids, new pad positions, and nothing left burning where `gone` says. */
  relocate(solids: AABB[], gone: (x: number, y: number, z: number) => boolean): void {
    this.solids = solids;
    const off = this.padRingMesh.geometry.getAttribute('iOffset') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < this.pickups.length; i++) {
      const def = GRENADE_PICKUPS[i];
      const p = this.pickups[i];
      p.x = def.x;
      p.y = def.y ?? 0;
      p.z = def.z;
      p.holder.position.set(p.x, p.y, p.z);
      off.setXYZ(i, p.x, p.y + 0.014, p.z);
    }
    off.needsUpdate = true;
    for (const g of this.projectiles) {
      if (!g.active || !gone(g.x, g.y, g.z)) continue;
      g.active = false;
      g.smokingCanister = false;
      if (g.parts) {
        this.group.remove(g.parts.root);
        disposeFallbackGrenade(g.parts);
        g.parts = null;
      }
    }
    for (const s of this.smokeClouds) if (s.active && gone(s.x, s.y, s.z)) s.active = false;
    for (const s of this.scorchMeshes) s.visible = false;
  }

  /* --------------------------------------------------- reset & dispose */

  reset(): void {
    // Restore all 18 floor pickup pads to ready
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      p.respawnT = 0;
      p.popT = 1;
      p.holder.visible = true;
      p.parts.root.visible = true;
      p.parts.root.scale.setScalar(PICKUP_WORLD_SCALE);
      this.padReadyAttr.setX(i, 1.0);
      this.padProgAttr.setX(i, 1.0);
    }
    this.padReadyAttr.needsUpdate = true;
    this.padProgAttr.needsUpdate = true;

    // Clear all live projectiles & smoking canisters
    for (let i = 0; i < this.projectiles.length; i++) {
      const g = this.projectiles[i];
      g.active = false;
      g.smokingCanister = false;
      if (g.parts) {
        this.group.remove(g.parts.root);
        disposeFallbackGrenade(g.parts);
        g.parts = null;
      }
    }

    for (let i = 0; i < this.spoons.length; i++) {
      this.spoons[i].active = false;
      this.spoons[i].mesh.visible = false;
    }
    for (let i = 0; i < this.fireballs.length; i++) {
      this.fireballs[i].active = false;
      this.fireballs[i].shockMesh.visible = false;
    }
    this.flashOrbMesh.visible = false;
    for (let i = 0; i < this.scorchMeshes.length; i++) {
      this.scorchMeshes[i].visible = false;
    }
    for (let i = 0; i < this.smokeClouds.length; i++) {
      this.smokeClouds[i].active = false;
    }
    for (let i = 0; i < this.blastPuffs.length; i++) {
      this.blastPuffs[i].active = false;
    }
    for (let i = 0; i < MAX_FRAG_SPARKS; i++) {
      this.sparks[i].life = 0;
      this.sparkPos[i * 3 + 1] = -999;
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
    this.sparkPoints.visible = false;
    (this.volMesh.geometry as THREE.InstancedBufferGeometry).instanceCount = 0;
    this.volMesh.visible = false;
  }

  /** Pre-warm hidden VFX shaders (VOL_SMOKE, FLASH_STAR, shockwaves, scorch) once at match boot. */
  prepareShaderWarmup(): () => void {
    const prevVolVis = this.volMesh.visible;
    const vGeo = this.volMesh.geometry as THREE.InstancedBufferGeometry;
    const prevVolCnt = vGeo.instanceCount;
    const prevFlashVis = this.flashOrbMesh.visible;
    const prevSparkVis = this.sparkPoints.visible;
    const prevFbVis = this.fireballs[0]?.shockMesh.visible ?? false;
    const prevScorchVis = this.scorchMeshes[0]?.visible ?? false;

    this.volMesh.visible = true;
    vGeo.instanceCount = 1;
    this.flashOrbMesh.visible = true;
    this.sparkPoints.visible = true;
    if (this.fireballs[0]) this.fireballs[0].shockMesh.visible = true;
    if (this.scorchMeshes[0]) this.scorchMeshes[0].visible = true;

    return () => {
      this.volMesh.visible = prevVolVis;
      vGeo.instanceCount = prevVolCnt;
      this.flashOrbMesh.visible = prevFlashVis;
      this.sparkPoints.visible = prevSparkVis;
      if (this.fireballs[0]) this.fireballs[0].shockMesh.visible = prevFbVis;
      if (this.scorchMeshes[0]) this.scorchMeshes[0].visible = prevScorchVis;
    };
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
    for (let i = 0; i < this.pickups.length; i++) {
      disposeFallbackGrenade(this.pickups[i].parts);
    }
    if (this.spoonProtos.size === 0) {
      const mats = new Set<THREE.Material>();
      for (let i = 0; i < this.spoons.length; i++) {
        this.spoons[i].mesh.geometry.dispose();
        mats.add(this.spoons[i].mesh.material as THREE.Material);
      }
      mats.forEach((m) => m.dispose());
    } else {
      // Only dispose owned prototype geometries; shared GLB spoon materials are owned by grenade-models templateCache!
      this.spoonProtos.forEach((p) => {
        p.geometry.dispose();
      });
    }
    this.spoonProtos.clear();
    this.scorchTex.dispose();
    this.scorchGeo.dispose();
    this.scorchMat.dispose();
    this.sparkGeo.dispose();
    (this.sparkPoints.material as THREE.Material).dispose();
    this.volMesh.geometry.dispose();
    this.volMat.dispose();
    this.flashOrbMesh.geometry.dispose();
    this.flashOrbMat.dispose();
    for (const fb of this.fireballs) {
      fb.shockMat.dispose();
    }
    if (this.fireballs[0]) {
      this.fireballs[0].shockMesh.geometry.dispose();
    }
    this.padRingMesh.geometry.dispose();
    this.padRingMat.dispose();
    this.group.clear();
  }
}
