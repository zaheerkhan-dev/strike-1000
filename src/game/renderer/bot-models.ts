/**
 * Articulated low-poly CT / T combatants.
 *
 * Silhouettes are built from tapered cylinders, spheres and capsules — no raw
 * boxes — then merged into one vertex-coloured buffer per animated segment.
 * Segment geometries are cached per team, so a 12-bot match costs 7 geometry
 * builds and ~12 draw calls per bot. Proportions match the hitboxes in
 * ballistics.ts: 1.78 m tall, head from ~1.52, torso 0.89–1.53, legs below.
 *
 * `mergeGeometries` in scene-builder only copies position/normal/uv, so this
 * module carries its own colour-aware merge.
 */
import * as THREE from '../three';
import { TEAM_CT_COLOR, TEAM_T_COLOR } from '../constants';
import type { Team } from '../types';

/* ----------------------------------------------------------- dimensions */

const HIP_Y = 0.9;
const KNEE_DROP = 0.42;
const SHIN_LEN = 0.4;
const HEAD_Y = 0.725;
const SHOULDER_X = 0.205;
const SHOULDER_Y = 0.545;
const HIP_X = 0.105;
const GUN_Y = 0.36;
const GUN_Z = -0.34;
/** Shoulder→hand reach of the pre-posed arm segment, and its swing angle. */
const ARM_PITCH = 1.15;
const ARM_INWARD = 0.22;

/* -------------------------------------------------------------- palette */

const SKIN = 0xb08868;
const GLOVE = 0x1a1815;
const DARK = 0x15130f;
const METAL = 0x2b2825;
const GLASS = 0x0f1418;
const WOOD = 0x5a3a22;

/* ------------------------------------------------------------ materials */

const bodyMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.88,
  metalness: 0.03,
});

const gearMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.46,
  metalness: 0.45,
});

const shadowMat = new THREE.MeshBasicMaterial({
  color: 0x000000,
  transparent: true,
  opacity: 0.32,
  depthWrite: false,
});

/**
 * Soft radial falloff. A solid additive quad reads as a hard white card when a
 * bot is close to the camera, which is exactly what a bare PlaneGeometry did.
 */
function makeFlashTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,246,220,1)');
    g.addColorStop(0.38, 'rgba(255,192,112,0.72)');
    g.addColorStop(1, 'rgba(255,140,50,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const flashTex = makeFlashTexture();

const flashMat = new THREE.MeshBasicMaterial({
  map: flashTex,
  transparent: true,
  opacity: 0.9,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});

const shadowGeo = new THREE.CircleGeometry(0.38, 14);
const flashGeo = new THREE.PlaneGeometry(0.34, 0.34);

/* ------------------------------------------------------- geometry utils */

interface Part {
  geo: THREE.BufferGeometry;
  color: number;
}

/** Flat per-vertex colour. `THREE.Color` converts sRGB→linear for us. */
function paint(geo: THREE.BufferGeometry, color: number): void {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

/** Merge parts into one non-indexed vertex-coloured buffer. Disposes inputs. */
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  for (const { geo, color } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    paint(g, color);

    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute | undefined;
    const c = g.attributes.color as THREE.BufferAttribute;

    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
      col.push(c.getX(i), c.getY(i), c.getZ(i));
    }
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Tapered cylinder, optionally squashed on Z to read as an ellipse. */
function limb(rTop: number, rBot: number, len: number, radial = 10, zSquash = 1): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, len, radial, 1);
  if (zSquash !== 1) g.scale(1, 1, zSquash);
  return g;
}

function at(geo: THREE.BufferGeometry, x: number, y: number, z = 0): THREE.BufferGeometry {
  geo.translate(x, y, z);
  return geo;
}

/* ------------------------------------------------------ segment builders */

function buildPelvis(cloth: number): THREE.BufferGeometry {
  return mergeParts([
    { geo: at(limb(0.163, 0.176, 0.26, 12, 0.86), 0, 0.02), color: cloth },
    { geo: at(limb(0.179, 0.179, 0.055, 12, 0.86), 0, 0.115), color: DARK },
  ]);
}

function buildChest(cloth: number, vest: number, team: number): THREE.BufferGeometry {
  const parts: Part[] = [
    // waist → chest taper
    { geo: at(limb(0.176, 0.168, 0.2, 12, 0.84), 0, 0.18), color: cloth },
    { geo: at(limb(0.234, 0.19, 0.3, 14, 0.74), 0, 0.4), color: cloth },
    // body armour
    { geo: at(limb(0.244, 0.204, 0.26, 14, 0.76), 0, 0.4), color: vest },
    // rig stripe across the chest
    { geo: at(new THREE.BoxGeometry(0.3, 0.042, 0.03), 0, 0.505, -0.176), color: team },
    // radio pack
    { geo: at(new THREE.BoxGeometry(0.1, 0.16, 0.06), 0.1, 0.42, 0.166), color: DARK },
  ];

  // three mag pouches
  for (let i = -1; i <= 1; i++) {
    parts.push({
      geo: at(new THREE.BoxGeometry(0.082, 0.1, 0.055), i * 0.11, 0.3, -0.176),
      color: DARK,
    });
  }

  // shoulder caps
  for (const sx of [-1, 1]) {
    const cap = new THREE.SphereGeometry(0.076, 10, 8);
    cap.scale(1, 0.9, 1);
    parts.push({ geo: at(cap, sx * SHOULDER_X, SHOULDER_Y), color: cloth });
  }

  return mergeParts(parts);
}

function buildHead(cloth: number): THREE.BufferGeometry {
  const skull = new THREE.SphereGeometry(0.105, 14, 12);
  skull.scale(1, 1.08, 1.04);

  const hood = new THREE.SphereGeometry(0.109, 14, 10, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.6);
  const dome = new THREE.SphereGeometry(0.129, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);

  return mergeParts([
    { geo: at(limb(0.058, 0.064, 0.1, 8), 0, -0.055), color: SKIN },
    { geo: at(skull, 0, 0.02), color: SKIN },
    // balaclava over the lower face
    { geo: at(hood, 0, 0.02), color: DARK },
    // helmet dome + rim
    { geo: at(dome, 0, 0.026), color: cloth },
    { geo: at(limb(0.133, 0.137, 0.03, 16), 0, 0.024), color: cloth },
    // goggles
    { geo: at(new THREE.BoxGeometry(0.17, 0.05, 0.03), 0, 0.036, -0.105), color: GLASS },
    // NVG stub
    { geo: at(new THREE.BoxGeometry(0.052, 0.042, 0.06), 0, 0.118, -0.1), color: DARK },
  ]);
}

function buildThigh(cloth: number): THREE.BufferGeometry {
  const knee = new THREE.SphereGeometry(0.066, 10, 8);
  return mergeParts([
    { geo: at(limb(0.089, 0.073, KNEE_DROP, 10), 0, -KNEE_DROP / 2), color: cloth },
    { geo: at(knee, 0, -KNEE_DROP), color: cloth },
  ]);
}

function buildShin(cloth: number): THREE.BufferGeometry {
  return mergeParts([
    { geo: at(limb(0.069, 0.052, SHIN_LEN, 10), 0, -SHIN_LEN / 2), color: cloth },
    { geo: at(new THREE.BoxGeometry(0.116, 0.1, 0.235), 0, -SHIN_LEN, -0.032), color: DARK },
  ]);
}

/**
 * One arm segment, pre-posed so the glove lands on the weapon. Built hanging
 * down −Y; the mesh is then pitched forward by ARM_PITCH in `BotModel`.
 */
function buildArm(cloth: number): THREE.BufferGeometry {
  const elbow = new THREE.SphereGeometry(0.053, 8, 6);
  return mergeParts([
    { geo: at(limb(0.059, 0.051, 0.26, 8), 0, -0.13), color: cloth },
    { geo: at(elbow, 0, -0.26), color: cloth },
    { geo: at(limb(0.051, 0.044, 0.24, 8), 0, -0.38), color: cloth },
    { geo: at(new THREE.BoxGeometry(0.076, 0.092, 0.076), 0, -0.52), color: GLOVE },
  ]);
}

/** Rifle silhouette, muzzle toward −Z, origin at the grip. */
function buildGun(): THREE.BufferGeometry {
  const barrel = new THREE.CylinderGeometry(0.018, 0.018, 0.3, 8);
  barrel.rotateX(Math.PI / 2);
  const mag = new THREE.BoxGeometry(0.055, 0.16, 0.08);
  mag.rotateX(-0.22);
  const grip = new THREE.BoxGeometry(0.05, 0.11, 0.06);
  grip.rotateX(0.3);

  return mergeParts([
    { geo: at(new THREE.BoxGeometry(0.075, 0.09, 0.3), 0, 0, -0.1), color: METAL },
    { geo: at(barrel, 0, 0.012, -0.34), color: METAL },
    { geo: at(new THREE.BoxGeometry(0.066, 0.072, 0.2), 0, 0.004, -0.26), color: WOOD },
    { geo: at(new THREE.BoxGeometry(0.06, 0.075, 0.24), 0, -0.012, 0.16), color: WOOD },
    { geo: at(mag, 0, -0.1, -0.06), color: METAL },
    { geo: at(grip, 0, -0.088, 0.05), color: DARK },
    { geo: at(new THREE.BoxGeometry(0.016, 0.046, 0.016), 0, 0.05, -0.3), color: METAL },
  ]);
}

/* ---------------------------------------------------------------- cache */

const geoCache = new Map<string, THREE.BufferGeometry>();

function cached(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = build();
    geoCache.set(key, g);
  }
  return g;
}

/* ------------------------------------------------------------------ pose */

export interface BotPose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number; // 0..1
  move: number; // 0..1 stride amplitude
  phase: number; // stride phase
  dead: boolean;
  deathT: number;
  firing: number; // 0..1 muzzle flash timer
}

export class BotModel {
  readonly group = new THREE.Group();
  private root = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private thighL = new THREE.Group();
  private thighR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;
  private gun: THREE.Mesh;
  private flash: THREE.Mesh;
  private shadow: THREE.Mesh;

  constructor(team: Team) {
    const cloth = team === 'CT' ? TEAM_CT_COLOR : TEAM_T_COLOR;
    const vest = team === 'CT' ? 0x1d2f44 : 0x3d3722;

    const pelvisGeo = cached(`pelvis-${team}`, () => buildPelvis(cloth));
    const chestGeo = cached(`chest-${team}`, () => buildChest(cloth, vest, cloth));
    const headGeo = cached(`head-${team}`, () => buildHead(cloth));
    const thighGeo = cached(`thigh-${team}`, () => buildThigh(cloth));
    const shinGeo = cached(`shin-${team}`, () => buildShin(cloth));
    const armGeo = cached(`arm-${team}`, () => buildArm(cloth));
    const gunGeo = cached('gun', () => buildGun());

    this.shadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.015;
    this.group.add(this.shadow, this.root);

    this.hips.position.y = HIP_Y;
    this.root.add(this.hips);
    this.hips.add(new THREE.Mesh(pelvisGeo, bodyMat));

    /* legs — hip pivot → thigh, knee pivot → shin */
    this.thighL.position.set(-HIP_X, 0, 0);
    this.thighR.position.set(HIP_X, 0, 0);
    this.thighL.add(new THREE.Mesh(thighGeo, bodyMat));
    this.thighR.add(new THREE.Mesh(thighGeo, bodyMat));
    this.shinL.position.y = -KNEE_DROP;
    this.shinR.position.y = -KNEE_DROP;
    this.shinL.add(new THREE.Mesh(shinGeo, bodyMat));
    this.shinR.add(new THREE.Mesh(shinGeo, bodyMat));
    this.thighL.add(this.shinL);
    this.thighR.add(this.shinR);
    this.hips.add(this.thighL, this.thighR);

    /* torso carries chest, head, arms and weapon so aim pitch stays coherent */
    this.hips.add(this.torso);
    this.torso.add(new THREE.Mesh(chestGeo, gearMat));

    this.head.position.y = HEAD_Y;
    this.head.add(new THREE.Mesh(headGeo, gearMat));
    this.torso.add(this.head);

    this.armL = new THREE.Mesh(armGeo, bodyMat);
    this.armL.position.set(-SHOULDER_X, SHOULDER_Y, 0);
    this.armL.rotation.set(ARM_PITCH, 0, ARM_INWARD);
    this.armR = new THREE.Mesh(armGeo, bodyMat);
    this.armR.position.set(SHOULDER_X, SHOULDER_Y, 0);
    this.armR.rotation.set(ARM_PITCH, 0, -ARM_INWARD);
    this.torso.add(this.armL, this.armR);

    this.gun = new THREE.Mesh(gunGeo, gearMat);
    this.gun.position.set(0.02, GUN_Y, GUN_Z);
    this.torso.add(this.gun);

    this.flash = new THREE.Mesh(flashGeo, flashMat);
    this.flash.position.set(0.02, GUN_Y + 0.012, GUN_Z - 0.5);
    this.flash.visible = false;
    this.torso.add(this.flash);
  }

  /** Update pose from simulation state. */
  apply(p: BotPose): void {
    this.group.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.yaw;

    const crouch = Math.max(0, Math.min(1, p.crouch));
    const bob = Math.sin(p.phase * 2) * 0.012 * p.move;
    this.hips.position.y = HIP_Y - crouch * 0.34 + bob;

    if (p.dead) {
      const t = Math.min(1, p.deathT / 0.6);
      const eased = 1 - Math.pow(1 - t, 3);
      this.root.rotation.x = -eased * (Math.PI / 2) * 0.94;
      this.root.position.y = -eased * 0.12;
      this.torso.rotation.x = 0;
      this.head.rotation.x = 0;
      this.thighL.rotation.x = 0;
      this.thighR.rotation.x = 0;
      this.shinL.rotation.x = 0;
      this.shinR.rotation.x = 0;
      this.gun.rotation.x = 0;
      this.flash.visible = false;
      this.shadow.visible = false;
      this.group.visible = p.deathT < 6;
      return;
    }

    this.root.rotation.x = 0;
    this.root.position.y = 0;
    this.shadow.visible = true;
    this.group.visible = true;

    /* stride — thighs swing about the hip, shins flex about the knee */
    const swing = Math.sin(p.phase) * 0.62 * p.move;
    const flexL = Math.max(0, Math.sin(p.phase + 1.9)) * 0.85 * p.move;
    const flexR = Math.max(0, Math.sin(p.phase + 1.9 + Math.PI)) * 0.85 * p.move;
    const thighBend = crouch * 0.85;
    const kneeBend = crouch * 1.55;

    this.thighL.rotation.x = swing + thighBend;
    this.thighR.rotation.x = -swing + thighBend;
    this.shinL.rotation.x = -(flexL + kneeBend);
    this.shinR.rotation.x = -(flexR + kneeBend);

    /* aim — torso leans, head tracks pitch independently */
    const pitch = Math.max(-0.85, Math.min(0.85, p.pitch));
    this.torso.rotation.x = pitch * 0.3 + crouch * 0.1;
    this.head.rotation.x = pitch * 0.45;
    this.gun.rotation.x = pitch * 0.42;

    /* weapon bob + arm sway */
    this.gun.position.y = GUN_Y + bob * 0.9;
    this.armL.rotation.x = ARM_PITCH + bob * 0.6;
    this.armR.rotation.x = ARM_PITCH + bob * 0.6;

    this.flash.visible = p.firing > 0;
    if (p.firing > 0) {
      const s = 0.6 + p.firing * 0.55;
      this.flash.scale.set(s, s, s);
      flashMat.opacity = 0.55 + p.firing * 0.4;
    }
  }

  reset(): void {
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.hips.position.y = HIP_Y;
    this.torso.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.thighL.rotation.set(0, 0, 0);
    this.thighR.rotation.set(0, 0, 0);
    this.shinL.rotation.set(0, 0, 0);
    this.shinR.rotation.set(0, 0, 0);
    this.gun.rotation.set(0, 0, 0);
    this.flash.visible = false;
    this.group.visible = true;
    this.shadow.visible = true;
  }

  /** Geometries and materials are shared per team — detach only. */
  dispose(): void {
    this.group.removeFromParent();
    this.group.clear();
  }
}

/** Drop the per-team geometry and material caches. */
export function disposeBotMaterials(): void {
  geoCache.forEach((g) => g.dispose());
  geoCache.clear();
  bodyMat.dispose();
  gearMat.dispose();
  shadowMat.dispose();
  flashMat.dispose();
  shadowGeo.dispose();
  flashGeo.dispose();
  flashTex.dispose();
}
