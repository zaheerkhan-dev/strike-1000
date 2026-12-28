/**
 * Everything you see of the bomb: the plane, the parachute, the fireball that
 * stops halfway, and the pieces of mansion hanging in the air around it.
 *
 * Drawn from the numbers in `BombEvent`, so pausing, slips and the finale need
 * no state of their own here. Nothing in this file is solid. Hanging pieces
 * stay above head height so they never hide a player, and every kind of piece
 * is one instanced draw.
 */
import * as THREE from '../three';
import { FALLING_CAR, LIFT } from '../map/map-long-second';
import { DROP_AT, FREEZE_AT, SLIP_SECONDS, SLIP_WARNING, type BombEvent } from '../systems/bomb-event';
import type { AABB } from '../types';
import type { PerfProfile } from './perf-config';
import { planeParts } from './plane-model';

/** Where the bomb goes off, on the plan. */
export const BLAST = { x: 0, z: -11 };
const FIRE_Y = LIFT + 15;
const PLANE_Y = LIFT + 58;
const PLANE_SPEED = 70;
/** Ground the falling car and slab hit. */
const CAR_LANDS = { x: 3.65, y: LIFT, z: 1.42 };
const SLAB_LANDS = { x: 0, y: 0, z: -7.5 };
const CAR_HANGS = 6.2;
/** Time the car takes to fall; it lands as the slip ends. */
const CAR_FALL = SLIP_SECONDS;

const DEBRIS_COUNT: Record<PerfProfile['id'], [chunks: number, shards: number]> = {
  ultra: [420, 1200],
  high: [320, 900],
  balanced: [220, 520],
  turbo: [140, 260],
};

/* ---------------------------------------------------------------- helpers */

/** Small repeatable random source, so everyone's explosion looks the same. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merge parts into one vertex-coloured mesh. */
export function merged(parts: [THREE.BufferGeometry, number][]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const [indexed, hex] of parts) {
    const g = indexed.index ? indexed.toNonIndexed() : indexed;
    const p = g.attributes.position;
    const n = g.attributes.normal;
    c.setHex(hex);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    if (g !== indexed) g.dispose();
    indexed.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function bombGeometry(): THREE.BufferGeometry {
  const parts: [THREE.BufferGeometry, number][] = [
    [new THREE.SphereGeometry(1, 18, 14).scale(1, 1.45, 1), 0x3c4442],
    [new THREE.CylinderGeometry(1.02, 1.02, 0.3, 18).translate(0, 0.1, 0), 0xe0a020],
    [new THREE.CylinderGeometry(0.75, 0.45, 1.2, 12, 1, true).translate(0, 1.7, 0), 0x2b3130],
    [box(2.1, 0.9, 0.1, 0, 1.9, 0), 0xa03a2c],
    [box(0.1, 0.9, 2.1, 0, 1.9, 0), 0xa03a2c],
    // Ring round the fins, nose fuze, lifting lug and a second band.
    [new THREE.TorusGeometry(1.03, 0.06, 6, 24).rotateX(Math.PI / 2).translate(0, 2.25, 0), 0xa03a2c],
    [new THREE.CylinderGeometry(0.16, 0.22, 0.34, 10).translate(0, -1.55, 0), 0xc9b060],
    [new THREE.SphereGeometry(0.1, 8, 6).translate(0, -1.74, 0), 0xc9b060],
    [new THREE.TorusGeometry(0.2, 0.05, 6, 14).translate(0, 0.45, 0.98), 0x14181a],
    [new THREE.CylinderGeometry(0.93, 0.93, 0.12, 18, 1, true).translate(0, -0.56, 0), 0xe0a020],
  ];
  // Rivets round both seams.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    for (const y of [0.32, -0.12]) parts.push([box(0.08, 0.08, 0.08, Math.cos(a) * 1.02, y, Math.sin(a) * 1.02), 0x9aa0a0]);
  }
  return merged(parts);
}

function chuteGeometry(): THREE.BufferGeometry {
  const parts: [THREE.BufferGeometry, number][] = [];
  const gores = 12;
  for (let i = 0; i < gores; i++) {
    const a = (i / gores) * Math.PI * 2;
    parts.push([
      new THREE.SphereGeometry(4.2, 3, 7, a, (Math.PI * 2) / gores, 0, Math.PI * 0.46).scale(1, 0.72, 1).translate(0, 7.4, 0),
      i % 2 ? 0xd8432e : 0xf4ead4,
    ]);
    const cord = new THREE.CylinderGeometry(0.025, 0.025, 6.6, 3);
    cord.translate(0, 3.3, 0).rotateZ(-0.62).rotateY(-a).translate(0, 2.2, 0);
    parts.push([cord, 0xe9e2d2]);
  }
  return merged(parts);
}

const FIRE_VERT = /* glsl */ `
uniform float uT;
uniform float uSwell;
varying vec3 vN;
varying vec3 vView;
varying float vH;
float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main(){
  vec3 q = normal * 2.1 + vec3(0., -uT * .35, uT * .12);
  float h = noise(q) * .62 + noise(q * 2.3 + 4.) * .38;
  vH = h;
  vec3 p = position * (.84 + h * uSwell);
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vView = -mv.xyz;
  vPos = normal;
  gl_Position = projectionMatrix * mv;
}`.replace('varying float vH;', 'varying float vH;\nvarying vec3 vPos;');

const FIRE_FRAG = /* glsl */ `
uniform float uT;
uniform float uHeat;
varying vec3 vN;
varying vec3 vView;
varying vec3 vPos;
varying float vH;
float hash(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main(){
  vec3 q = vPos * 4.2 + vec3(0., -uT * .5, uT * .2);
  float n = noise(q) * .5 + noise(q * 2.1) * .28 + noise(q * 4.6) * .15 + noise(q * 9.) * .07;
  float facing = clamp(dot(normalize(vN), normalize(vView)), 0., 1.);
  float veins = 1. - abs(n * 2. - 1.);
  float heat = pow(veins, 2.6) * 1.15 + (1. - vH) * .55 + facing * .28 - .34 + uHeat;
  vec3 c = mix(vec3(.10, .022, .012), vec3(1.05, .16, .02), smoothstep(.1, .5, heat));
  c = mix(c, vec3(2.6, .85, .12), smoothstep(.45, .85, heat));
  c = mix(c, vec3(5.2, 3.6, 1.6), smoothstep(.85, 1.35, heat));
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Water thrown out of the pool: a broken ring of curling sheets, all above head height. */
function waveGeometry(from: number, to: number): THREE.BufferGeometry {
  const across = 56;
  const up = 12;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= across; i++) {
    const a = from + ((to - from) * i) / across;
    const wob = Math.sin(a * 5) * 0.5 + Math.sin(a * 11 + 1) * 0.3;
    // The blast came from the north, so the south side is thrown highest.
    const tall = 2.4 + 1.5 * Math.max(0, Math.sin(a)) + wob;
    for (let j = 0; j <= up; j++) {
      const v = j / up;
      const curl = Math.sin(v * 2.5) * 1.5 + v * v * 1.6;
      const rx = 8.2 + curl + Math.sin(a * 17 + v * 5) * 0.12;
      const rz = 5 + curl + Math.cos(a * 13 + v * 6) * 0.12;
      const droop = v > 0.75 ? (v - 0.75) * 2.6 : 0;
      pos.push(Math.cos(a) * rx, LIFT + 2.5 + tall * (v - droop * 0.35), 9 + Math.sin(a) * rz);
      const foam = Math.min(1, Math.pow(v, 5) + Math.max(0, Math.sin(a * 23 + v * 9)) * 0.12 + (j === 0 ? 0.35 : 0));
      col.push(0.32 + foam * 0.68, 0.62 + foam * 0.38, 0.72 + foam * 0.28, 0.2 + foam * 0.62);
      if (i < across && j < up) {
        const k = i * (up + 1) + j;
        idx.push(k, k + up + 1, k + 1, k + 1, k + up + 1, k + up + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface Piece {
  from: THREE.Vector3;
  to: THREE.Vector3;
  floor: number;
  axis: THREE.Vector3;
  spin: number;
  scale: THREE.Vector3;
}

/** Lowest a hanging piece may be here: over people's heads, and over the wings that still stand. */
function clearance(x: number, z: number): number {
  const overWing = Math.abs(x) > 4.6 && Math.abs(x) < 13.6 && z > -22.6 && z < -0.4;
  const overPath = Math.abs(x) <= 4.8 && z > -18 && z < -5;
  return LIFT + (overWing || overPath ? 7 : 3.5);
}

function scatter(count: number, seed: number, minR: number, maxR: number, size: (r: () => number) => THREE.Vector3): Piece[] {
  const r = seeded(seed);
  const out: Piece[] = [];
  while (out.length < count) {
    const a = r() * Math.PI * 2;
    const d = minR + (maxR - minR) * Math.pow(r(), 0.75);
    const to = new THREE.Vector3(BLAST.x + Math.cos(a) * d, 0, BLAST.z + Math.sin(a) * d);
    const floor = clearance(to.x, to.z);
    to.y = floor + 0.3 + Math.pow(r(), 1.6) * (19 - d * 0.18);
    if (to.distanceTo(new THREE.Vector3(BLAST.x, FIRE_Y, BLAST.z)) < 10.5) continue;
    out.push({
      from: new THREE.Vector3((r() - 0.5) * 20, LIFT + 1 + r() * 8, BLAST.z + (r() - 0.5) * 14),
      to,
      floor,
      axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
      spin: 2 + r() * 7,
      scale: size(r),
    });
  }
  return out;
}

const softDisc = (): THREE.CanvasTexture => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
};

/* ----------------------------------------------------------------- system */

export interface BombVisuals {
  group: THREE.Group;
  /** The plane is crossing the map, so its shadow has to be redrawn. */
  readonly shadowMoving: boolean;
  /** Brightness of the fireball, 1 when frozen and calm. */
  readonly fire: number;
  update: (ev: BombEvent, dt: number, stage: number) => void;
  reset: () => void;
  /** Swap the block car for the modelled one. */
  setCar: (geometry: THREE.BufferGeometry, material: THREE.Material) => void;
  dispose: () => void;
}

export function buildBombVisuals(profile: PerfProfile, stageTwo: AABB[], sunDir: THREE.Vector3): BombVisuals {
  const group = new THREE.Group();
  group.name = 'bomb';
  const disc = softDisc();
  const [chunkCount, shardCount] = DEBRIS_COUNT[profile.id];

  /* ------------------------------------------------------- plane and bomb */
  const planeGeo = merged(planeParts(true, true));
  const painted = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x3a4248, emissiveIntensity: 0.5 });
  const plane = new THREE.Mesh(planeGeo, painted);
  plane.frustumCulled = false;
  /** Seen only by the sun: slides over the garden straight below the plane. */
  const planeShadow = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  planeShadow.castShadow = true;
  planeShadow.frustumCulled = false;
  const bomb = new THREE.Group();
  const chute = new THREE.Mesh(chuteGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x554a40, emissiveIntensity: 0.5 }));
  bomb.add(new THREE.Mesh(bombGeometry(), painted), chute);
  group.add(plane, planeShadow, bomb);

  /* ------------------------------------------------------------- fireball */
  const fireUniforms = { uT: { value: 0 }, uSwell: { value: 0.42 }, uHeat: { value: 0 } };
  const fireball = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1, profile.id === 'turbo' ? 12 : 24),
    new THREE.ShaderMaterial({ uniforms: fireUniforms, vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG, side: THREE.DoubleSide }),
  );
  fireball.frustumCulled = false;
  const glowMat = new THREE.SpriteMaterial({ map: disc, color: 0xff7a26, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const glow = new THREE.Sprite(glowMat);
  glow.renderOrder = 3;
  /* The shock front: a wall of lit dust that stopped out over the sea. */
  const frontGeo = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true);
  const frontCol: number[] = [];
  for (let i = 0; i < frontGeo.attributes.position.count; i++) {
    const k = frontGeo.attributes.position.getY(i) > 0 ? 0 : 1;
    frontCol.push(k, k * 0.55, k * 0.28);
  }
  frontGeo.setAttribute('color', new THREE.Float32BufferAttribute(frontCol, 3));
  const front = new THREE.Mesh(frontGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  front.frustumCulled = false;
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffb27a, transparent: true, opacity: 0.16, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.055, 10, 72).rotateX(Math.PI / 2), ringMat);
  ring.frustumCulled = false;
  group.add(fireball, glow, front, ring);

  /* --------------------------------------------------------------- debris */
  const chunks = scatter(chunkCount, 817, 9, 38, (r) => {
    const s = r() < 0.05 ? 1.1 + r() * 1.2 : 0.14 + Math.pow(r(), 2.4) * 0.75;
    return new THREE.Vector3(s, s * (0.3 + r() * 0.5), s * (0.5 + r() * 0.7));
  });
  const chunkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), chunkCount);
  const shards = scatter(shardCount, 1945, 8, 30, (r) => {
    const s = 0.035 + r() * 0.07;
    return new THREE.Vector3(s, s * 0.25, s * (1 + r() * 1.4));
  });
  const shardMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshBasicMaterial({ color: 0xffffff }), shardCount);
  {
    const r = seeded(99);
    const c = new THREE.Color();
    const tints = [0xb9a98c, 0x8d7f6c, 0xa65f45, 0x5c5048, 0xcabb9d];
    for (let i = 0; i < chunkCount; i++) chunkMesh.setColorAt(i, c.setHex(tints[Math.floor(r() * tints.length)]));
    for (let i = 0; i < shardCount; i++) shardMesh.setColorAt(i, c.setHSL(0.06 + r() * 0.07, 1, 0.45 + r() * 0.5));
  }
  for (const m of [chunkMesh, shardMesh]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    group.add(m);
  }

  /* --------------------------------------------------------- frozen water */
  const waterMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const waveNorth = new THREE.Mesh(waveGeometry(Math.PI * 1.06, Math.PI * 1.94), waterMat);
  const waveSouth = new THREE.Mesh(waveGeometry(Math.PI * 0.04, Math.PI * 0.96), waterMat);
  for (const w of [waveNorth, waveSouth]) {
    w.renderOrder = 2;
    group.add(w);
  }
  /* Drops torn off the crest, hanging where you can walk between them. */
  if (profile.id !== 'turbo') {
    const r = seeded(31);
    const drop = new THREE.SphereGeometry(0.04, 6, 5);
    const water = new THREE.MeshBasicMaterial({ color: 0xbdf0f4, transparent: true, opacity: 0.7, depthWrite: false });
    [[waveNorth, Math.PI * 1.06, Math.PI * 1.94], [waveSouth, Math.PI * 0.04, Math.PI * 0.96]].forEach(([wave, from, to]) => {
      const drops = new THREE.InstancedMesh(drop, water, 220);
      const at = new THREE.Matrix4();
      for (let i = 0; i < 220; i++) {
        const a = (from as number) + r() * ((to as number) - (from as number));
        const out = 0.8 + r() * 2.6;
        const s = 0.5 + r() * r() * 1.8;
        drops.setMatrixAt(i, at.makeScale(s, s * 1.3, s).setPosition(Math.cos(a) * (8.2 + out), LIFT + 2.2 + r() * 4.4, 9 + Math.sin(a) * (5 + out)));
      }
      (wave as THREE.Mesh).add(drops);
    });
  }

  /* ------------------------------------------------------ things that fall */
  const carBoxes = stageTwo.filter((b) => b.name === FALLING_CAR);
  const car: THREE.Mesh = new THREE.Mesh(
    merged(carBoxes.map((b) => [
      box(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, (b.minX + b.maxX) / 2 - CAR_LANDS.x, (b.minY + b.maxY) / 2 - CAR_LANDS.y, (b.minZ + b.maxZ) / 2 - CAR_LANDS.z),
      0xc8402e,
    ])),
    painted,
  );
  const markMat = new THREE.MeshBasicMaterial({ map: disc, color: 0x000000, transparent: true, opacity: 0, depthWrite: false });
  const mark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), markMat);
  mark.renderOrder = 1;
  const puffs = Array.from({ length: 14 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc, color: 0xa08a74, transparent: true, opacity: 0, depthWrite: false }));
    s.userData.a = (i / 14) * Math.PI * 2;
    group.add(s);
    return s;
  });
  group.add(car, mark);
  const setCar = (geometry: THREE.BufferGeometry, material: THREE.Material): void => {
    car.geometry.dispose();
    car.geometry = geometry;
    car.material = material;
  };

  /* --------------------------------------------------------------- update */
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  let drawnAt = -1;
  let shadowMoving = false;
  let fire = 0;
  let clock = 0;
  let puffT = 9;
  const puffAt = new THREE.Vector3();
  let puffSize = 1;
  let lastSlipT = -1;

  const placePieces = (mesh: THREE.InstancedMesh, pieces: Piece[], k: number, falling: boolean): void => {
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      v.copy(p.to).sub(p.from).multiplyScalar(k).add(p.from);
      if (!falling && k > 0.98 && v.y < p.floor) v.y = p.floor;
      q.setFromAxisAngle(p.axis, p.spin * k);
      mesh.setMatrixAt(i, m4.compose(v, q, p.scale));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };

  const dust = (x: number, y: number, z: number, size: number): void => {
    puffAt.set(x, y, z);
    puffSize = size;
    puffT = 0;
  };

  const hideAll = (): void => {
    for (const o of group.children) o.visible = false;
  };
  hideAll();

  return {
    group,
    get shadowMoving() {
      return shadowMoving;
    },
    get fire() {
      return fire;
    },
    reset: () => {
      hideAll();
      drawnAt = -1;
      shadowMoving = false;
      fire = 0;
      puffT = 9;
      lastSlipT = -1;
    },
    setCar,
    update: (ev, dt, stage) => {
      clock += dt;
      const siren = ev.phase === 'siren';
      // A finale run backwards ends with no blast at all.
      const exploded = (ev.phase === 'blast' || ev.phase === 'frozen' || ev.phase === 'finale' || ev.phase === 'over') && !(ev.rewinding && ev.blastTime <= 0);

      /* plane */
      const c = ev.countdown;
      plane.visible = siren && c < 14.4 && c > 4;
      shadowMoving = false;
      planeShadow.visible = false;
      if (plane.visible) {
        const z = BLAST.z + (c - DROP_AT) * PLANE_SPEED;
        plane.position.set(BLAST.x, PLANE_Y, z);
        plane.rotation.z = Math.sin(clock * 0.9) * 0.03;
        if (z > -60 && z < 70) {
          shadowMoving = true;
          planeShadow.visible = true;
          planeShadow.position.set(BLAST.x, 0, z).addScaledVector(sunDir, PLANE_Y / sunDir.y);
        }
      }

      /* bomb */
      bomb.visible = siren && c <= DROP_AT;
      if (bomb.visible) {
        const fallen = DROP_AT - c;
        const open = Math.min(1, Math.max(0, (fallen - 0.7) / 0.5));
        const sway = Math.sin(clock * 1.5) * 0.09 * open;
        bomb.position.set(BLAST.x + sway * 9, PLANE_Y - 2 - (PLANE_Y - 2 - (LIFT + 14)) * (fallen / DROP_AT), BLAST.z);
        bomb.rotation.z = -sway;
        chute.scale.setScalar(0.05 + 0.95 * open);
      }

      /* fireball */
      for (const o of [fireball, glow, front, ring, chunkMesh, shardMesh]) o.visible = exploded;
      waveNorth.visible = exploded && stage > 0 && ev.phase !== 'over';
      waveSouth.visible = waveNorth.visible && (stage < 3 || ev.phase === 'finale');
      if (exploded) {
        const e = ev.blastTime;
        const run = Math.min(1, e / FREEZE_AT);
        const extra = Math.max(0, e - FREEZE_AT);
        const end = !ev.rewinding && (ev.phase === 'finale' || ev.phase === 'over') ? ev.finaleT : 0;
        const slipping = ev.slipT >= 0 ? Math.sin((ev.slipT / SLIP_SECONDS) * Math.PI) : 0;
        const worry = ev.warning > 0 ? 1 - ev.warning / SLIP_WARNING : 0;

        const grown = 1 - Math.pow(1 - run, 2.6);
        const radius = 0.2 + 7.6 * grown + Math.min(1.5, extra) * 0.5 + ev.progress * 1.1 + Math.pow(end, 3) * 0.78;
        fireball.position.set(BLAST.x, FIRE_Y + Math.min(1.8, radius * 0.2 - 1.5), BLAST.z);
        fireball.scale.setScalar(radius);
        fireball.rotation.y = e * 0.1;
        // Alive, but only just: the frozen fire creeps at a fiftieth of its speed.
        fireUniforms.uT.value = e * 1.4 + clock * 0.02 + worry * 0.25;
        fireUniforms.uHeat.value = (1 - run) * 0.7 + slipping * 0.3 + Math.min(0.5, end * 0.2);
        fire = 1 + (1 - run) * 1.8 + slipping * 0.6 + worry * 0.14 * Math.sin(clock * 11) + end * 0.7;
        glow.position.copy(fireball.position);
        glow.scale.setScalar(radius * (4.4 + slipping));
        glowMat.opacity = Math.min(0.85, 0.34 * fire);

        const reach = Math.max(0.1, (Math.min(FREEZE_AT, e) - 0.3) * 40 + extra * 6 + end * 40);
        front.position.set(BLAST.x, LIFT + 2.4, BLAST.z);
        front.scale.set(reach, 5 + reach * 0.08, reach);
        ring.position.set(BLAST.x, LIFT + 27, BLAST.z);
        ring.scale.setScalar(6 + 38 * grown + extra * 4 + end * 26);

        const k = 1 - Math.pow(1 - run, 2.2) + extra * 0.09 + end * end * 0.3 + end * 0.12;
        if (Math.abs(k - drawnAt) > 1e-4) {
          drawnAt = k;
          placePieces(chunkMesh, chunks, k, end > 0);
          placePieces(shardMesh, shards, k, end > 0);
        }
        const rise = 1 - Math.pow(1 - run, 3);
        waveNorth.position.y = (rise - 1) * 5 - end * end * 0.6;
        waveSouth.position.y = waveNorth.position.y;
        if (ev.slip === 2 && ev.slipT >= 0) waveSouth.position.y -= 7 * Math.pow(ev.slipT / SLIP_SECONDS, 2);
      } else {
        fire = 0;
      }

      /* the car, and the shadow that warns of it and of the slab */
      const next = ev.nextSlip;
      const carFalls = (ev.slip === 1 || (ev.slip === 2 && stage === 1)) && ev.slipT >= 0;
      car.visible = stage === 1 && exploded && ev.phase !== 'over';
      if (car.visible) {
        const f = carFalls ? Math.min(1, ev.slipT / CAR_FALL) : 0;
        const launch = 1 - Math.pow(1 - Math.min(1, ev.blastTime / FREEZE_AT), 2);
        car.position.set(CAR_LANDS.x, CAR_LANDS.y + CAR_HANGS * launch * (1 - f * f) + ev.finaleT * ev.finaleT, CAR_LANDS.z);
        car.rotation.set(0.32 * (1 - f), 0.5 * (1 - f) + ev.finaleT, -0.42 * (1 - f));
      }
      const target = next === 3 || (ev.slip === 3 && ev.slipT >= 0) ? SLAB_LANDS : stage === 1 && (next === 1 || next === 2) ? CAR_LANDS : null;
      const grow = ev.phase !== 'frozen' || !target ? 0 : ev.warning > 0 ? 1 - ev.warning / SLIP_WARNING : ev.slipT >= 0 ? 1 : 0;
      mark.visible = grow > 0;
      if (target && grow > 0) {
        mark.position.set(target.x, target.y + 0.03, target.z);
        const w = 2 + grow * 4;
        mark.scale.set(w * 1.3, 1, w);
        markMat.opacity = grow * 0.75;
      }

      /* dust where something lands */
      if (lastSlipT < 0 && ev.slipT >= 0 && ev.slip === 3) dust(SLAB_LANDS.x, SLAB_LANDS.y + 0.5, SLAB_LANDS.z, 1.5);
      if (lastSlipT >= 0 && ev.slipT < 0 && ev.phase === 'frozen' && (ev.slip === 1 || (ev.slip === 2 && next === 0))) {
        dust(CAR_LANDS.x, CAR_LANDS.y + 0.3, CAR_LANDS.z, 1);
      }
      lastSlipT = ev.slipT;
      puffT += dt;
      const life = puffT / 1.5;
      for (const p of puffs) {
        p.visible = life < 1;
        if (life >= 1) continue;
        const a = p.userData.a as number;
        const d = (1.2 + 2.6 * (1 - Math.pow(1 - life, 3))) * puffSize;
        p.position.set(puffAt.x + Math.cos(a) * d * 1.3, puffAt.y + life * 1.1, puffAt.z + Math.sin(a) * d);
        p.scale.setScalar((1.2 + life * 2.2) * puffSize);
        p.material.opacity = 0.4 * (1 - life);
      }
    },
    dispose: () => {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | undefined;
        if (mat) mat.dispose();
      });
      chunkMesh.dispose();
      shardMesh.dispose();
      disc.dispose();
    },
  };
}
