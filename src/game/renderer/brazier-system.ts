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
import type { AABB, TorchMount } from '../types';
import type { TextureSet } from './textures';
import { BRAZIER_GLB_GZIP_BASE64 } from '../assets/brazier-glb-data';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

/** Exact local-space CoM pivots from Blender `wall_brazier.glb` (+Y up, +Z outward). */
const BOWL_PIVOT_Y = 0.073;
const BOWL_PIVOT_Z = 0.395;
const LOGS_PIVOT_Y = 0.162;
const LOGS_PIVOT_Z = 0.395;
const FLAME_OFFSET_Y = 0.21;
const FLAME_OFFSET_Z = 0.395;
const HIT_OFFSET_Y = 0.11;
const HIT_OFFSET_Z = 0.395;
const HIT_RADIUS = 0.255;

const MAX_EMBERS = 140;
const GRAVITY = 14.5;

/* ----------------------------------------------------- GLSL fire shader */

const FIRE_VERT = /* glsl */ `
  attribute vec3 iOffset;
  attribute vec2 iScale;
  attribute float iPhase;
  attribute float iIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying float vPhase;
  varying float vIntensity;

  void main() {
    vUv = uv;
    vPhase = iPhase;
    vIntensity = iIntensity;

    // Upright Y-cylindrical billboard so flames always lick vertically toward the ceiling
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 worldUp = vec3(0.0, 1.0, 0.0);

    float sway = sin(uTime * 5.2 + iPhase * 2.1) * 0.028 * uv.y;
    float pulse = 0.94 + 0.08 * sin(uTime * 10.5 + iPhase * 3.3)
                       + 0.05 * sin(uTime * 23.1 + iPhase * 1.7);

    float w = iScale.x * (0.94 + 0.08 * pulse) * clamp(iIntensity, 0.0, 1.35);
    float h = iScale.y * pulse * clamp(iIntensity, 0.0, 1.4);

    // Anchor bottom of flame quad at iOffset (position.y in [-0.5..+0.5] -> [0..1])
    vec3 worldPos = iOffset
      + camRight * (position.x * w + sway)
      + worldUp * ((position.y + 0.5) * h);

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const FIRE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vPhase;
  varying float vIntensity;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * vnoise(p);
      p = p * 2.06 + vec2(7.3, 13.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (vIntensity <= 0.01) discard;

    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;

    // Rising turbulent convection with 3 distinct dancing campfire tongues
    float t = uTime * 3.1 + vPhase * 5.7;
    float turb1 = fbm(vec2(vUv.x * 4.2 + vPhase, y * 2.8 - t));
    float turb2 = fbm(vec2(vUv.x * 8.4 - vPhase * 1.3, y * 5.4 - t * 1.45));
    float sway = (turb1 - 0.5) * (0.42 + 0.72 * y);

    // Three organic overlapping flame tongues (center tall + left & right licking side flames)
    float xC = x + sway;
    float xL = (x + 0.34) + sway * 1.15 - 0.08 * sin(t * 1.7 + y * 4.0);
    float xR = (x - 0.32) + sway * 1.10 + 0.09 * cos(t * 1.5 + y * 3.6);

    float wC = mix(0.56, 0.08, pow(y, 0.78));
    float wS = mix(0.42, 0.06, pow(min(1.0, y * 1.32), 0.82));

    float tongueC = (1.0 - (xC * xC) / max(0.015, wC * wC)) * (1.0 - smoothstep(0.32, 0.96, y));
    float tongueL = (1.0 - (xL * xL) / max(0.015, wS * wS)) * (1.0 - smoothstep(0.18, 0.74, y));
    float tongueR = (1.0 - (xR * xR) / max(0.015, wS * wS)) * (1.0 - smoothstep(0.22, 0.80, y));

    float body = max(tongueC, max(tongueL * 0.88, tongueR * 0.92));
    // Carve ragged flickering flame tips and split wisps
    float shape = body + (turb1 - 0.48) * (0.58 + 0.65 * y) + (turb2 - 0.52) * (0.34 + 0.40 * y);
    shape *= smoothstep(0.0, 0.13, y);
    shape *= smoothstep(1.0, 0.55, y + (0.48 - turb1) * 0.52);

    float heat = clamp(shape * 1.22, 0.0, 1.0);
    float alpha = smoothstep(0.16, 0.46, heat) * clamp(vIntensity, 0.0, 1.0);
    if (alpha < 0.02) discard;

    // Rich photographic fire ramp (tight white-gold core low over logs, vivid orange-red licking tips)
    vec3 cCrimson = vec3(0.76, 0.10, 0.008);
    vec3 cOrange  = vec3(1.08, 0.36, 0.03);
    vec3 cGold    = vec3(1.26, 0.74, 0.14);
    vec3 cCore    = vec3(1.36, 1.24, 0.82);

    vec3 col = mix(cCrimson, cOrange, smoothstep(0.18, 0.46, heat));
    col = mix(col, cGold, smoothstep(0.44, 0.74, heat));
    col = mix(col, cCore, smoothstep(0.74, 0.96, heat) * (1.0 - smoothstep(0.12, 0.58, y)));

    gl_FragColor = vec4(col * (0.86 + 0.22 * vIntensity), alpha * 0.92);
  }
`;

/* ----------------------------------------------------- GLSL smoke shader */

const SMOKE_VERT = /* glsl */ `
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

const SMOKE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vPhase;
  varying float vAlpha;

  float hash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = p * 2.04 + vec2(4.1, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    if (vAlpha <= 0.006) discard;
    float t = uTime * 0.85 + vPhase * 4.1;
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;
    float n = fbm(vec2(vUv.x * 3.1 + vPhase, y * 2.6 - t));
    float env = smoothstep(1.0, 0.15, abs(x) + (n - 0.5) * 0.45)
              * smoothstep(0.0, 0.22, y)
              * smoothstep(1.0, 0.28, y);
    float a = env * smoothstep(0.28, 0.78, n) * vAlpha;
    if (a < 0.008) discard;
    // Warm-charcoal translucent soot wisps
    vec3 col = mix(vec3(0.11, 0.095, 0.085), vec3(0.24, 0.19, 0.15), n);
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
    float f = 0.90 + 0.08 * sin(uTime * 8.9 + iPhase)
                   + 0.04 * sin(uTime * 19.7 + iPhase * 2.1);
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
    float a = t.a * 0.28 * vFlicker * clamp(vIntensity, 0.0, 1.2);
    if (a < 0.004) discard;
    gl_FragColor = vec4(vec3(1.0, 0.54, 0.18) * t.rgb * (1.05 + vFlicker * 0.35), a);
  }
`;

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
}

/* pre-allocated scratch — zero per-frame allocations */
const sMat = new THREE.Matrix4();
const sPos = new THREE.Vector3();
const sQuat = new THREE.Quaternion();
const sEuler = new THREE.Euler();
const sScale = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

async function decodeGzipBase64(b64: string): Promise<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  void writer.write(bytes);
  void writer.close();
  return new Response(ds.readable).arrayBuffer();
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

  private flameMesh: THREE.Mesh;
  private flameIntensityAttr: THREE.InstancedBufferAttribute;
  private flameOffsetAttr: THREE.InstancedBufferAttribute;

  private haloMesh: THREE.Mesh;
  private haloIntensityAttr: THREE.InstancedBufferAttribute;

  private smokeMesh: THREE.Mesh;
  private smokeOffsetAttr: THREE.InstancedBufferAttribute;
  private smokeAlphaAttr: THREE.InstancedBufferAttribute;

  private emberPoints: THREE.Points;
  private emberGeo: THREE.BufferGeometry;
  private emberPos: Float32Array;
  private emberCol: Float32Array;
  private embers: EmberParticle[] = [];
  private emberCursor = 0;
  private ambientSpawnAcc = 0;

  constructor(mounts: TorchMount[], solids: AABB[], textures: TextureSet) {
    this.group.name = 'wall-braziers';
    this.solids = solids;
    this.count = mounts.length;
    this.lightFactors = new Float32Array(this.count).fill(1);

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

    /* 2. Instanced procedural GLSL turbulent fire */
    const plane = new THREE.PlaneGeometry(1, 1);
    const fGeo = new THREE.InstancedBufferGeometry();
    fGeo.index = plane.index;
    fGeo.setAttribute('position', plane.attributes.position);
    fGeo.setAttribute('uv', plane.attributes.uv);

    const fOff = new Float32Array(this.count * 3);
    const fScl = new Float32Array(this.count * 2);
    const fPh = new Float32Array(this.count);
    const fInt = new Float32Array(this.count);

    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const s = st.mount.scale;
      fOff[i * 3] = st.mount.x + st.fx * FLAME_OFFSET_Z * s;
      fOff[i * 3 + 1] = st.mount.y + FLAME_OFFSET_Y * s;
      fOff[i * 3 + 2] = st.mount.z + st.fz * FLAME_OFFSET_Z * s;
      fScl[i * 2] = 0.46 * s;
      fScl[i * 2 + 1] = 0.56 * s;
      fPh[i] = i * 1.93 + (i % 5) * 0.71;
      fInt[i] = 1.0;
    }

    this.flameOffsetAttr = new THREE.InstancedBufferAttribute(fOff, 3);
    this.flameIntensityAttr = new THREE.InstancedBufferAttribute(fInt, 1);
    fGeo.setAttribute('iOffset', this.flameOffsetAttr);
    fGeo.setAttribute('iScale', new THREE.InstancedBufferAttribute(fScl, 2));
    fGeo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(fPh, 1));
    fGeo.setAttribute('iIntensity', this.flameIntensityAttr);
    fGeo.instanceCount = this.count;
    fGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 42);

    const fMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: FIRE_VERT,
      fragmentShader: FIRE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.flameMesh = new THREE.Mesh(fGeo, fMat);
    this.flameMesh.frustumCulled = false;
    this.flameMesh.renderOrder = 4;
    this.group.add(this.flameMesh);

    /* 3. Soft additive firelight halo (scales down smoothly when extinguished) */
    const hGeo = new THREE.InstancedBufferGeometry();
    hGeo.index = plane.index;
    hGeo.setAttribute('position', plane.attributes.position);
    hGeo.setAttribute('uv', plane.attributes.uv);

    const hOff = new Float32Array(this.count * 3);
    const hScl = new Float32Array(this.count * 2);
    const hInt = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const s = st.mount.scale;
      hOff[i * 3] = st.mount.x + st.fx * FLAME_OFFSET_Z * s;
      hOff[i * 3 + 1] = st.mount.y + (FLAME_OFFSET_Y + 0.16) * s;
      hOff[i * 3 + 2] = st.mount.z + st.fz * FLAME_OFFSET_Z * s;
      hScl[i * 2] = 1.65 * s;
      hScl[i * 2 + 1] = 1.85 * s;
      hInt[i] = 1.0;
    }
    this.haloIntensityAttr = new THREE.InstancedBufferAttribute(hInt, 1);
    hGeo.setAttribute('iOffset', new THREE.InstancedBufferAttribute(hOff, 3));
    hGeo.setAttribute('iScale', new THREE.InstancedBufferAttribute(hScl, 2));
    hGeo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(fPh.slice(), 1));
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
    smGeo.index = plane.index;
    smGeo.setAttribute('position', plane.attributes.position);
    smGeo.setAttribute('uv', plane.attributes.uv);

    const smOff = new Float32Array(this.count * 3);
    const smScl = new Float32Array(this.count * 2);
    const smAlp = new Float32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      const s = st.mount.scale;
      smOff[i * 3] = st.mount.x + st.fx * FLAME_OFFSET_Z * s;
      smOff[i * 3 + 1] = st.mount.y + (FLAME_OFFSET_Y + 0.34) * s;
      smOff[i * 3 + 2] = st.mount.z + st.fz * FLAME_OFFSET_Z * s;
      smScl[i * 2] = 0.56 * s;
      smScl[i * 2 + 1] = 0.92 * s;
      smAlp[i] = 0.22;
    }
    this.smokeOffsetAttr = new THREE.InstancedBufferAttribute(smOff, 3);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(smAlp, 1);
    smGeo.setAttribute('iOffset', this.smokeOffsetAttr);
    smGeo.setAttribute('iScale', new THREE.InstancedBufferAttribute(smScl, 2));
    smGeo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(fPh.slice(), 1));
    smGeo.setAttribute('iAlpha', this.smokeAlphaAttr);
    smGeo.instanceCount = this.count;
    smGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 42);

    const smMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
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
      size: 0.068,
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
        decodeGzipBase64(BRAZIER_GLB_GZIP_BASE64),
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
      if (this.disposed) return;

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

      if (bracketSrc) {
        const src = bracketSrc as THREE.Mesh;
        const geo = src.geometry.clone();
        const mat = (src.material as THREE.MeshStandardMaterial).clone();
        // Keep forged iron legible against dim corners while preserving metallic sheen
        mat.metalness = Math.min(0.62, mat.metalness ?? 0.6);
        mat.roughness = Math.max(0.55, mat.roughness ?? 0.7);
        mat.emissive.setHex(0x0f0803);
        mat.emissiveIntensity = 0.25;
        this.swapMesh(this.bracketMesh, geo, mat);
      }

      if (bowlSrc) {
        const src = bowlSrc as THREE.Mesh;
        const geo = src.geometry.clone();
        // Re-centre around bowl's physical CoM so tumbling physics spins cleanly
        geo.translate(0, -BOWL_PIVOT_Y, -BOWL_PIVOT_Z);
        const mat = (src.material as THREE.MeshStandardMaterial).clone();
        mat.metalness = Math.min(0.24, mat.metalness ?? 0.18);
        mat.emissiveIntensity = 1.15;
        this.swapMesh(this.bowlMesh, geo, mat);
      }

      if (logsSrc) {
        const src = logsSrc as THREE.Mesh;
        const geo = src.geometry.clone();
        // Re-centre around log cluster CoM for independent scatter tumble
        geo.translate(0, -LOGS_PIVOT_Y, -LOGS_PIVOT_Z);
        const mat = (src.material as THREE.MeshStandardMaterial).clone();
        mat.metalness = 0.0;
        mat.emissiveIntensity = 1.65;
        this.swapMesh(this.logsMesh, geo, mat);
      }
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

  private writeBracketMatrices(): void {
    for (let i = 0; i < this.count; i++) {
      const t = this.states[i].mount;
      sPos.set(t.x, t.y, t.z);
      sQuat.setFromAxisAngle(Y_AXIS, t.yaw);
      sScale.setScalar(t.scale);
      sMat.compose(sPos, sQuat, sScale);
      this.bracketMesh.setMatrixAt(i, sMat);
    }
    this.bracketMesh.instanceMatrix.needsUpdate = true;
  }

  private writeBodyMatrix(mesh: THREE.InstancedMesh, i: number, b: DebrisBody, scale: number): void {
    sPos.set(b.x, b.y, b.z);
    sEuler.set(b.rx, b.ry, b.rz, 'YXZ');
    sQuat.setFromEuler(sEuler);
    sScale.setScalar(scale);
    sMat.compose(sPos, sQuat, sScale);
    mesh.setMatrixAt(i, sMat);
  }

  private writeAllDebrisMatrices(): void {
    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      this.writeBodyMatrix(this.bowlMesh, i, st.bowl, st.mount.scale);
      this.writeBodyMatrix(this.logsMesh, i, st.logs, st.mount.scale);
    }
    this.bowlMesh.instanceMatrix.needsUpdate = true;
    this.logsMesh.instanceMatrix.needsUpdate = true;
  }

  /* ------------------------------------------------ raycast & destroy */

  /** Analytical ray-sphere intersection against all intact brazier bowls. */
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
    let bestT = maxT;

    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      if (!st.intact) continue;
      const mx = ox - st.hitX;
      const my = oy - st.hitY;
      const mz = oz - st.hitZ;
      const b = mx * dx + my * dy + mz * dz;
      const c = mx * mx + my * my + mz * mz - st.hitRadius * st.hitRadius;
      if (c > 0 && b > 0) continue;
      const disc = b * b - c;
      if (disc < 0) continue;
      const t = Math.max(0.05, -b - Math.sqrt(disc));
      if (t < bestT) {
        bestT = t;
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

    return true;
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

    b.vy -= GRAVITY * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    b.rx += b.ax * dt;
    b.ry += b.ay * dt;
    b.rz += b.az * dt;

    // Bounce off arena stone/brick walls cleanly (zero clipping into solids)
    const r = b.radius;
    for (let i = 0; i < this.solids.length; i++) {
      const box = this.solids[i];
      if (b.y - r > box.maxY || b.y + r < box.minY) continue;
      if (b.x + r > box.minX && b.x - r < box.maxX && b.z + r > box.minZ && b.z - r < box.maxZ) {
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
    }

    // Floor bounce & natural settling
    if (b.y <= b.restY) {
      b.y = b.restY;
      if (b.vy < -0.65) {
        b.vy = -b.vy * 0.38;
      } else {
        b.vy = 0;
      }
      b.vx *= 0.64;
      b.vz *= 0.64;
      b.ax *= 0.56;
      b.ay *= 0.56;
      b.az *= 0.56;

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

  update(time: number, dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    (this.flameMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    (this.haloMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    (this.smokeMesh.material as THREE.ShaderMaterial).uniforms.uTime.value = time;

    let bowlDirty = false;
    let logsDirty = false;
    let fxDirty = false;

    for (let i = 0; i < this.count; i++) {
      const st = this.states[i];
      if (!st.intact) {
        st.brokenTime += safeDt;

        if (this.stepDebrisBody(st.bowl, safeDt)) {
          this.writeBodyMatrix(this.bowlMesh, i, st.bowl, st.mount.scale);
          bowlDirty = true;
        }
        if (this.stepDebrisBody(st.logs, safeDt)) {
          this.writeBodyMatrix(this.logsMesh, i, st.logs, st.mount.scale);
          logsDirty = true;
        }

        // Flame flashes briefly while logs start falling, then extinguishes cleanly
        if (st.flameIntensity > 0) {
          st.flameIntensity = Math.max(0, st.flameIntensity - safeDt * 3.2);
          this.flameIntensityAttr.setX(i, st.flameIntensity);
          this.haloIntensityAttr.setX(i, st.flameIntensity);
          // Carry dying flame puff briefly with the ejecting logs
          this.flameOffsetAttr.setXYZ(i, st.logs.x, st.logs.y + 0.04, st.logs.z);
          fxDirty = true;
        }

        // Smoothly dim light factor to 0
        if (this.lightFactors[i] > 0) {
          this.lightFactors[i] = Math.max(0, this.lightFactors[i] - safeDt * 2.4);
        }

        // Thick curling smoke rises from the fallen smoldering logs, fading over ~7.5 s
        if (st.smokeTimer > 0) {
          st.smokeTimer = Math.max(0, st.smokeTimer - safeDt);
          const frac = st.smokeTimer / 7.5;
          this.smokeOffsetAttr.setXYZ(i, st.logs.x, st.logs.y + 0.04, st.logs.z);
          this.smokeAlphaAttr.setX(i, Math.min(0.68, frac * 0.85));
          fxDirty = true;
        } else if (this.smokeAlphaAttr.getX(i) > 0) {
          this.smokeAlphaAttr.setX(i, 0);
          fxDirty = true;
        }
      }
    }

    if (bowlDirty) this.bowlMesh.instanceMatrix.needsUpdate = true;
    if (logsDirty) this.logsMesh.instanceMatrix.needsUpdate = true;
    if (fxDirty) {
      this.flameIntensityAttr.needsUpdate = true;
      this.flameOffsetAttr.needsUpdate = true;
      this.haloIntensityAttr.needsUpdate = true;
      this.smokeOffsetAttr.needsUpdate = true;
      this.smokeAlphaAttr.needsUpdate = true;
    }

    /* Ambient rising embers from lit braziers (~16 sparks/sec across whole arena) */
    this.ambientSpawnAcc += safeDt * 16;
    while (this.ambientSpawnAcc >= 1) {
      this.ambientSpawnAcc -= 1;
      const pick = Math.floor(Math.random() * this.count);
      const st = this.states[pick];
      if (!st.intact) continue;
      const s = st.mount.scale;
      this.spawnEmber(
        st.mount.x + st.fx * FLAME_OFFSET_Z * s + (Math.random() - 0.5) * 0.22 * s,
        st.mount.y + (FLAME_OFFSET_Y + 0.08 + Math.random() * 0.22) * s,
        st.mount.z + st.fz * FLAME_OFFSET_Z * s + (Math.random() - 0.5) * 0.22 * s,
        (Math.random() - 0.5) * 0.26,
        0.55 + Math.random() * 0.65,
        (Math.random() - 0.5) * 0.26,
        0.7 + Math.random() * 0.85,
        false,
      );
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
      this.flameOffsetAttr.setXYZ(i, fx, t.y + FLAME_OFFSET_Y * s, fz);
      this.flameIntensityAttr.setX(i, 1.0);
      this.haloIntensityAttr.setX(i, 1.0);
      this.smokeOffsetAttr.setXYZ(i, fx, t.y + (FLAME_OFFSET_Y + 0.34) * s, fz);
      this.smokeAlphaAttr.setX(i, 0.22);
    }

    this.writeAllDebrisMatrices();
    this.flameOffsetAttr.needsUpdate = true;
    this.flameIntensityAttr.needsUpdate = true;
    this.haloIntensityAttr.needsUpdate = true;
    this.smokeOffsetAttr.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;

    for (let i = 0; i < MAX_EMBERS; i++) {
      this.embers[i].life = 0;
      this.emberPos[i * 3 + 1] = -999;
    }
    this.emberGeo.attributes.position.needsUpdate = true;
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
