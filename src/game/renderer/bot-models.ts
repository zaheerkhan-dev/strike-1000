/**
 * Articulated tactical CT / T combatants.
 *
 * Sculpted multi-ring organic body segments with baked ambient occlusion,
 * procedural ripstop fabric + bump textures, distinct CT (SWAT FAST helmet,
 * Peltor comms, curved ballistic visor, plate carrier, radio antenna) and T
 * (wrapped desert shemagh, balaclava, amber ballistic shades, desert combat
 * jacket, tactical chest rig, crimson armband) silhouettes, per-weapon 3rd-
 * person rifles, real-time 2-bone arm IK, directional locomotion, cover-matched
 * tactical crouching, hit flinch, reload motion, and stable 15-particle Verlet
 * ragdoll deaths.
 */
import { farSoldier } from './far-soldier';
import { simpler } from './simpler';
import * as THREE from '../three';
import { CEILING_Y } from '../constants';
import { SOLIDS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import type { Team, WeaponId } from '../types';
import { disposeBotTextures, getBotTextures } from './bot-textures';
import { disposeBotWeapons, getBotWeapon, type BotWeaponSpec } from './bot-weapons';
import {
  SkinnedBotRig,
  disposeSkinnedBots,
  loadSkinnedCharacter,
  loadWorldWeaponGlb,
} from './skinned-bot';
import {
  loadWeaponSocketLod,
  registerWorldWeaponClone,
  unregisterWorldWeaponClone,
} from './weapon-models';
import { WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import type { AnimatedPoseInput } from './operator-animator';
import {
  Ragdoll,
  RG_CHEST,
  RG_ELBOW_L,
  RG_ELBOW_R,
  RG_FOOT_L,
  RG_FOOT_R,
  RG_HAND_L,
  RG_HAND_R,
  RG_HEAD,
  RG_HIP_L,
  RG_HIP_R,
  RG_KNEE_L,
  RG_KNEE_R,
  RG_PELVIS,
  RG_RAD,
  RG_SHOULDER_L,
  RG_SHOULDER_R,
} from './ragdoll';

/* ----------------------------------------------------------- dimensions */

const HIP_Y = 0.9;
const HIP_X = 0.1;
const THIGH_LEN = 0.42;
const SHIN_LEN = 0.4;
/** Ankle joint height above sole: 0.90 − 0.42 − 0.40 = 0.08 → sole rests on y=0. */
const ANKLE_Y = HIP_Y - THIGH_LEN - SHIN_LEN;
const HEEL_Z = 0.068;
const TOE_Z = -0.188;

/** Spine hierarchy: waist sits 0.14 above pelvis, thorax 0.15 above waist. */
const SPINE_Y = 0.14;
const TORSO_Y = 0.15;
const SHOULDER_X = 0.21;
const SHOULDER_Y = 0.265;
const HEAD_Y = 0.415;

/** Realistic athletic arm segments for a 1.78 m operator. */
const UPPER_LEN = 0.295;
const FORE_LEN = 0.255;
const HAND_GRIP = 0.055;

/** Right-shouldered rifle grip anchor in torso space (stock seats cleanly into shoulder pocket). */
const GUN_X = 0.072;
const GUN_Y = 0.162;
const GUN_Z = -0.17;

/** Extra rifle clearance when modular CT plate-carrier front pouches (`minZ = -0.264 m`) are active. */
const SKINNED_GUN_DX = 0.024;
const SKINNED_GUN_DY = 0.014;
const SKINNED_GUN_DZ = -0.078;

const TAU = Math.PI * 2;
const STANCE_DUTY = 0.58;

/* -------------------------------------------------------------- palette */

interface TeamPalette {
  jacket: number;
  pants: number;
  vest: number;
  webbing: number;
  pouches: number;
  accent: number;
  helmet: number;
  mask: number;
  boot: number;
  glove: number;
  lens: number;
  skin: number;
}

const CT_PALETTE: TeamPalette = {
  jacket: 0x3b5c82, // High-contrast tactical slate navy
  pants: 0x2c4159, // Darker urban navy BDU trousers
  vest: 0x1e2631, // Matte charcoal ballistic Kevlar
  webbing: 0x141920,
  pouches: 0x242c37,
  accent: 0x6ba6de, // Crisp tactical steel-blue IFF patch / stripe
  helmet: 0x263140, // Slate-charcoal FAST shell
  mask: 0x1a1e24,
  boot: 0x191a1c,
  glove: 0x1e2024,
  lens: 0x346ca6, // Tinted ballistic visor blue sheen
  skin: 0xc29572,
};

const T_PALETTE: TeamPalette = {
  jacket: 0xb69866, // Distinct warm desert sand / khaki combat shirt
  pants: 0x4b4639, // Weathered dark olive-charcoal cargo trousers
  vest: 0x31281f, // Rugged dark brown tactical chest rig
  webbing: 0x221b15,
  pouches: 0x4a3d2d,
  accent: 0xb43f29, // Iconic crimson-rust tactical armband / shemagh trim
  helmet: 0x9c8258, // Desert shemagh headwrap base
  mask: 0x201d1a,
  boot: 0x5c4932, // Tan desert combat boots
  glove: 0x25211c,
  lens: 0x5c3a18, // Warm amber-smoke tactical shades
  skin: 0xbe8f6a,
};

const METAL = 0x454a50;
const DARK_METAL = 0x24272b;

function shade(hex: number, amt: number): number {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 255) * (1 + amt))));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 255) * (1 + amt))));
  const b = Math.max(0, Math.min(255, Math.round((hex & 255) * (1 + amt))));
  return (r << 16) | (g << 8) | b;
}

/* ------------------------------------------------------------ materials */

interface TeamMaterials {
  cloth: THREE.MeshStandardMaterial;
  gear: THREE.MeshStandardMaterial;
  skin: THREE.MeshStandardMaterial;
  lens: THREE.MeshStandardMaterial;
}

let sharedMats: Record<Team, TeamMaterials> | null = null;
let weaponMat: THREE.MeshStandardMaterial | null = null;
let shadowMat: THREE.MeshBasicMaterial | null = null;
let shadowGeo: THREE.PlaneGeometry | null = null;
let flashGeo: THREE.BufferGeometry | null = null;

function ensureMaterials(): {
  teams: Record<Team, TeamMaterials>;
  weapon: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshBasicMaterial;
  shadowGeo: THREE.PlaneGeometry;
  flashGeo: THREE.BufferGeometry;
} {
  if (!sharedMats) {
    const tex = getBotTextures();
    const makeTeam = (team: Team): TeamMaterials => ({
      cloth: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: team === 'CT' ? tex.clothCT : tex.clothT,
        bumpMap: tex.clothBump,
        bumpScale: 0.012,
        roughness: 0.88,
        metalness: 0.0,
        // Gentle ambient lift keeps silhouette details readable in dark arena corners
        emissive: new THREE.Color(team === 'CT' ? 0x101824 : 0x1d160e),
        emissiveIntensity: 0.32,
      }),
      gear: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.48,
        metalness: 0.24,
        emissive: new THREE.Color(0x0c0b0a),
        emissiveIntensity: 0.22,
      }),
      skin: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.74,
        metalness: 0.0,
        emissive: new THREE.Color(0x1f140d),
        emissiveIntensity: 0.22,
      }),
      lens: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.14,
        metalness: 0.42,
        emissive: new THREE.Color(team === 'CT' ? 0x163858 : 0x2c1b09),
        emissiveIntensity: 0.65,
      }),
    });

    sharedMats = { CT: makeTeam('CT'), T: makeTeam('T') };

    weaponMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.46,
      metalness: 0.34,
      emissive: new THREE.Color(0x100e0c),
      emissiveIntensity: 0.22,
    });

    shadowMat = new THREE.MeshBasicMaterial({
      map: tex.shadow,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });

    shadowGeo = new THREE.PlaneGeometry(0.92, 0.92);

    // Crossed 3-plane star flash so gunshots read cleanly from front, side, and 3/4 angles
    const p1 = new THREE.PlaneGeometry(0.32, 0.32);
    const p2 = new THREE.PlaneGeometry(0.32, 0.32);
    p2.rotateY(Math.PI / 2);
    const p3 = new THREE.PlaneGeometry(0.32, 0.32);
    p3.rotateX(Math.PI / 2);
    flashGeo = mergeUntinted([p1, p2, p3]);
  }

  return {
    teams: sharedMats,
    weapon: weaponMat!,
    shadowMat: shadowMat!,
    shadowGeo: shadowGeo!,
    flashGeo: flashGeo!,
  };
}

/* ------------------------------------------------------- geometry utils */

interface Part {
  geo: THREE.BufferGeometry;
  color: number;
  /** Optional vertex AO brightness multiplier (default 1). */
  ao?: number;
}

interface TubeRing {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
  /** Per-ring ambient occlusion multiplier (0.65–1.08). */
  ao?: number;
}

/**
 * Multi-ring sculpted organic limb / torso segment with **smooth analytical
 * vertex normals** (zero flat polygonal faceting), clean cylindrical UVs, and
 * baked vertical ambient occlusion.
 */
function sculptTube(
  rings: readonly TubeRing[],
  radialSegs: number,
  color: number,
  capTop = true,
  capBot = true,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const baseC = new THREE.Color(color);
  const rc = new THREE.Color();

  const nRings = rings.length;
  const yMin = rings[0].y;
  const ySpan = Math.max(1e-4, rings[nRings - 1].y - yMin);

  const ringPt = (ri: number, si: number): [number, number, number] => {
    const r = rings[ri];
    const ang = (si / radialSegs) * TAU;
    return [
      (r.ox ?? 0) + Math.cos(ang) * r.rx,
      r.y,
      (r.oz ?? 0) + Math.sin(ang) * r.rz,
    ];
  };

  /** Smooth analytical outward surface normal at ring `ri`, sector `si`. */
  const ringNor = (ri: number, si: number): [number, number, number] => {
    const r = rings[ri];
    const rPrev = rings[Math.max(0, ri - 1)];
    const rNext = rings[Math.min(nRings - 1, ri + 1)];
    const ang = (si / radialSegs) * TAU;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    // Circumferential tangent dP/dθ
    const tx = -sa * r.rx;
    const tz = ca * r.rz;
    // Vertical tangent dP/dy across neighbouring rings
    const dy = Math.max(1e-4, rNext.y - rPrev.y);
    const vx = ((rNext.ox ?? 0) - (rPrev.ox ?? 0) + (rNext.rx - rPrev.rx) * ca) / dy;
    const vz = ((rNext.oz ?? 0) - (rPrev.oz ?? 0) + (rNext.rz - rPrev.rz) * sa) / dy;

    // Outward normal = (vx, 1, vz) × (tx, 0, tz) -> verify at ca=1, sa=0, vx=vz=0: (0,1,0)×(0,0,rz) = (+rz, 0, 0) ✓
    let nx = tz;
    let ny = vz * tx - vx * tz;
    let nz = -tx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    return [nx, ny, nz];
  };

  const pushTri = (
    a: [number, number, number],
    na: [number, number, number],
    ua: [number, number],
    aoA: number,
    b: [number, number, number],
    nb: [number, number, number],
    ub: [number, number],
    aoB: number,
    c: [number, number, number],
    nc: [number, number, number],
    uc: [number, number],
    aoC: number,
  ): void => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    nor.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
    uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    rc.copy(baseC).multiplyScalar(aoA);
    col.push(rc.r, rc.g, rc.b);
    rc.copy(baseC).multiplyScalar(aoB);
    col.push(rc.r, rc.g, rc.b);
    rc.copy(baseC).multiplyScalar(aoC);
    col.push(rc.r, rc.g, rc.b);
  };

  for (let ri = 0; ri < nRings - 1; ri++) {
    const r0 = rings[ri];
    const r1 = rings[ri + 1];
    const v0 = (r0.y - yMin) / ySpan;
    const v1 = (r1.y - yMin) / ySpan;
    const ao0 = r0.ao ?? 1;
    const ao1 = r1.ao ?? 1;

    for (let si = 0; si < radialSegs; si++) {
      const sNext = (si + 1) % radialSegs;
      const u0 = si / radialSegs;
      const u1 = (si + 1) / radialSegs;

      const p00 = ringPt(ri, si);
      const p10 = ringPt(ri, sNext);
      const p01 = ringPt(ri + 1, si);
      const p11 = ringPt(ri + 1, sNext);

      const n00 = ringNor(ri, si);
      const n10 = ringNor(ri, sNext);
      const n01 = ringNor(ri + 1, si);
      const n11 = ringNor(ri + 1, sNext);

      pushTri(p00, n00, [u0, v0], ao0, p01, n01, [u0, v1], ao1, p11, n11, [u1, v1], ao1);
      pushTri(p00, n00, [u0, v0], ao0, p11, n11, [u1, v1], ao1, p10, n10, [u1, v0], ao0);
    }
  }

  const downN: [number, number, number] = [0, -1, 0];
  const upN: [number, number, number] = [0, 1, 0];

  if (capBot) {
    const r = rings[0];
    const center: [number, number, number] = [r.ox ?? 0, r.y, r.oz ?? 0];
    const ao = (r.ao ?? 1) * 0.85;
    for (let si = 0; si < radialSegs; si++) {
      const p0 = ringPt(0, si);
      const p1 = ringPt(0, (si + 1) % radialSegs);
      pushTri(center, downN, [0.5, 0.5], ao, p0, downN, [0, 0], ao, p1, downN, [1, 0], ao);
    }
  }
  if (capTop) {
    const r = rings[nRings - 1];
    const center: [number, number, number] = [r.ox ?? 0, r.y, r.oz ?? 0];
    const ao = r.ao ?? 1;
    for (let si = 0; si < radialSegs; si++) {
      const p0 = ringPt(nRings - 1, si);
      const p1 = ringPt(nRings - 1, (si + 1) % radialSegs);
      pushTri(center, upN, [0.5, 0.5], ao, p1, upN, [1, 1], ao, p0, upN, [0, 1], ao);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Merge geometries preserving existing vertex colours or applying a solid colour. */
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const baseC = new THREE.Color();

  for (const { geo, color, ao = 1 } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();

    const p = g.attributes.position as THREE.BufferAttribute;
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute | undefined;
    const existingCol = g.attributes.color as THREE.BufferAttribute | undefined;
    baseC.setHex(color).multiplyScalar(ao);

    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
      if (existingCol) {
        col.push(existingCol.getX(i) * ao, existingCol.getY(i) * ao, existingCol.getZ(i) * ao);
      } else {
        col.push(baseC.r, baseC.g, baseC.b);
      }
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

function mergeUntinted(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (const geo of geos) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t.getX(i), t.getY(i));
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}

function at(geo: THREE.BufferGeometry, x: number, y: number, z = 0): THREE.BufferGeometry {
  geo.translate(x, y, z);
  return geo;
}

function boxAt(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function cylAt(
  rTop: number,
  rBot: number,
  len: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  zSquash = 1,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, len, seg, 1);
  if (zSquash !== 1) g.scale(1, 1, zSquash);
  g.translate(x, y, z);
  return g;
}

/* ------------------------------------------------------ segment builders */

/** Pelvis & tactical duty belt — tapered cleanly into upper thighs with hip sockets. */
function buildPelvis(pal: TeamPalette): THREE.BufferGeometry {
  const parts: Part[] = [
    {
      geo: sculptTube(
        [
          { y: -0.09, rx: 0.145, rz: 0.105, oz: 0.005, ao: 0.74 },
          { y: -0.03, rx: 0.168, rz: 0.132, oz: 0.006, ao: 0.9 },
          { y: 0.04, rx: 0.172, rz: 0.138, oz: 0.004, ao: 0.98 },
          // Tucks cleanly inside the duty belt — zero Z-fighting against spine bridge!
          { y: 0.125, rx: 0.15, rz: 0.122, oz: 0.0, ao: 0.88 },
        ],
        16,
        pal.pants,
      ),
      color: pal.pants,
    },
    // Overlapping groin/seat gusset so thigh bends never expose a hollow seam
    {
      geo: at(new THREE.SphereGeometry(0.118, 12, 8).scale(1.18, 0.78, 0.98), 0, -0.04, 0.006),
      color: shade(pal.pants, -0.14),
    },
    // Tactical duty belt
    {
      geo: sculptTube(
        [
          { y: 0.088, rx: 0.175, rz: 0.143, ao: 0.9 },
          { y: 0.142, rx: 0.174, rz: 0.141, ao: 1.0 },
        ],
        16,
        pal.webbing,
      ),
      color: pal.webbing,
    },
    // Cobra belt buckle
    { geo: boxAt(0.056, 0.042, 0.022, 0, 0.115, -0.143), color: METAL },
    { geo: boxAt(0.028, 0.026, 0.026, 0, 0.115, -0.145), color: DARK_METAL },
    // Front hip pouches angled along the curve of the belt
    { geo: boxAt(0.058, 0.072, 0.046, -0.128, 0.092, -0.095, 0, 0.45, 0), color: pal.pouches },
    { geo: boxAt(0.058, 0.072, 0.046, 0.128, 0.092, -0.095, 0, -0.45, 0), color: pal.pouches },
    // Rear dump pouch
    { geo: boxAt(0.11, 0.095, 0.05, -0.04, 0.065, 0.138, 0.08, -0.12, 0), color: pal.pouches },
  ];
  return mergeParts(parts);
}

/** Lower lumbar sleeve rising cleanly from inside the duty belt into the ribcage. */
function buildSpineBridge(pal: TeamPalette): THREE.BufferGeometry {
  return mergeParts([
    {
      geo: sculptTube(
        [
          { y: -0.025, rx: 0.162, rz: 0.132, ao: 0.84 },
          { y: 0.05, rx: 0.166, rz: 0.135, ao: 0.96 },
          { y: 0.145, rx: 0.176, rz: 0.136, ao: 0.98 },
          // Tucks cleanly inside the chest base (slightly narrower than chest's 0.178/0.136)
          { y: 0.195, rx: 0.17, rz: 0.13, ao: 0.9 },
        ],
        16,
        pal.jacket,
      ),
      color: pal.jacket,
    },
  ]);
}

/** Upper chest, anatomical shoulder yoke (no hanging arm stumps!), tactical vest/rig. */
function buildChest(team: Team, pal: TeamPalette): { cloth: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const clothParts: Part[] = [
    // Athletic V-taper thorax (origin = TORSO_Y above spine = mid-ribcage)
    {
      geo: sculptTube(
        [
          { y: -0.04, rx: 0.178, rz: 0.136, ao: 0.84 },
          { y: 0.06, rx: 0.205, rz: 0.146, oz: -0.006, ao: 0.96 },
          { y: 0.17, rx: 0.228, rz: 0.15, oz: -0.008, ao: 1.04 },
          { y: 0.255, rx: 0.222, rz: 0.134, oz: -0.004, ao: 1.02 },
          { y: 0.31, rx: 0.165, rz: 0.105, oz: 0.0, ao: 0.96 },
          { y: 0.355, rx: 0.082, rz: 0.078, oz: 0.0, ao: 0.86 },
        ],
        16,
        pal.jacket,
      ),
      color: pal.jacket,
    },
    // Soft trapezius neck-to-shoulder bridge (smoothly blends neck into clavicles)
    {
      geo: at(new THREE.SphereGeometry(0.115, 12, 8).scale(1.65, 0.56, 0.85), 0, 0.305, 0.005),
      color: pal.jacket,
    },
    // Raised tactical collar
    {
      geo: sculptTube(
        [
          { y: 0.325, rx: 0.088, rz: 0.084, ao: 0.84 },
          { y: 0.378, rx: 0.078, rz: 0.076, ao: 0.96 },
        ],
        12,
        shade(pal.jacket, -0.18),
      ),
      color: shade(pal.jacket, -0.18),
    },
  ];

  const gearParts: Part[] = [];

  if (team === 'CT') {
    // Contoured SWAT Kevlar Plate Carrier (hugs the curved thorax!)
    clothParts.push(
      {
        geo: sculptTube(
          [
            { y: 0.0, rx: 0.206, rz: 0.15, ao: 0.86 },
            { y: 0.1, rx: 0.224, rz: 0.16, oz: -0.006, ao: 0.98 },
            { y: 0.21, rx: 0.23, rz: 0.16, oz: -0.008, ao: 1.04 },
            { y: 0.275, rx: 0.195, rz: 0.138, oz: -0.004, ao: 0.95 },
          ],
          16,
          pal.vest,
        ),
        color: pal.vest,
      },
      // Cummerbund side straps
      {
        geo: sculptTube(
          [
            { y: 0.005, rx: 0.214, rz: 0.156, ao: 0.84 },
            { y: 0.078, rx: 0.22, rz: 0.158, ao: 0.94 },
          ],
          14,
          pal.webbing,
        ),
        color: pal.webbing,
      },
    );

    // Beveled front & back SAPI armor plates
    const plateCol = shade(pal.vest, 0.12);
    gearParts.push(
      { geo: boxAt(0.195, 0.22, 0.028, 0, 0.145, -0.158, -0.04), color: plateCol },
      { geo: boxAt(0.155, 0.055, 0.026, 0, 0.26, -0.144, -0.24), color: plateCol },
      // Rear SAPI plate + hydration / radio pack
      { geo: boxAt(0.195, 0.23, 0.032, 0, 0.15, 0.156, 0.04), color: plateCol },
      { geo: boxAt(0.135, 0.19, 0.055, 0.01, 0.14, 0.19, 0.02), color: pal.pouches },
      // Tactical comms radio + compact whip antenna (stays under cover height when crouching)
      { geo: boxAt(0.055, 0.125, 0.038, -0.125, 0.13, 0.165, 0, 0.22, 0), color: DARK_METAL },
      { geo: cylAt(0.003, 0.005, 0.17, 6, -0.132, 0.255, 0.155), color: DARK_METAL },
      // IFF steel-blue chest patch (instant CT team read!)
      { geo: boxAt(0.125, 0.036, 0.012, 0, 0.235, -0.172, -0.08), color: pal.accent },
      // Sloped ballistic shoulder pads / vest straps conforming to trapezius
      { geo: boxAt(0.052, 0.024, 0.165, -0.13, 0.298, -0.004, 0.08, 0, 0.22), color: pal.webbing },
      { geo: boxAt(0.052, 0.024, 0.165, 0.13, 0.298, -0.004, 0.08, 0, -0.22), color: pal.webbing },
    );

    // Three contoured rifle mag pouches across lower carrier
    for (let i = -1; i <= 1; i++) {
      const ang = -i * 0.18;
      gearParts.push(
        { geo: boxAt(0.062, 0.105, 0.044, i * 0.072, 0.068, -0.174 + Math.abs(i) * 0.01, 0, ang, 0), color: pal.pouches },
        { geo: boxAt(0.058, 0.022, 0.048, i * 0.072, 0.118, -0.176 + Math.abs(i) * 0.01, 0.12, ang, 0), color: pal.webbing },
      );
    }
  } else {
    // T: Rugged lower-profile tactical chest rig + crossed ammo bandolier + draped scarf tails
    clothParts.push(
      // Lower chest rig apron
      {
        geo: sculptTube(
          [
            { y: 0.01, rx: 0.208, rz: 0.152, ao: 0.84 },
            { y: 0.13, rx: 0.222, rz: 0.158, oz: -0.006, ao: 0.98 },
          ],
          16,
          pal.vest,
        ),
        color: pal.vest,
      },
      // Draped desert shemagh scarf V-fold over the collarbone
      {
        geo: sculptTube(
          [
            { y: 0.245, rx: 0.125, rz: 0.12, oz: -0.025, ao: 0.9 },
            { y: 0.315, rx: 0.13, rz: 0.115, oz: -0.012, ao: 1.02 },
            { y: 0.365, rx: 0.095, rz: 0.092, oz: -0.005, ao: 0.96 },
          ],
          14,
          pal.helmet,
        ),
        color: pal.helmet,
      },
      // Crimson-rust woven trim band on shemagh collar
      {
        geo: sculptTube(
          [
            { y: 0.275, rx: 0.131, rz: 0.121, oz: -0.02, ao: 0.96 },
            { y: 0.302, rx: 0.132, rz: 0.119, oz: -0.016, ao: 1.02 },
          ],
          14,
          pal.accent,
        ),
        color: pal.accent,
      },
    );

    gearParts.push(
      // H-harness chest rig straps running continuously over shoulders down front & back
      { geo: boxAt(0.044, 0.022, 0.21, -0.122, 0.292, 0.002, 0.06, 0, 0.22), color: pal.webbing },
      { geo: boxAt(0.044, 0.022, 0.21, 0.122, 0.292, 0.002, 0.06, 0, -0.22), color: pal.webbing },
      { geo: boxAt(0.042, 0.16, 0.02, -0.115, 0.205, -0.148, -0.08), color: pal.webbing },
      { geo: boxAt(0.042, 0.16, 0.02, 0.115, 0.205, -0.148, -0.08), color: pal.webbing },
      { geo: boxAt(0.042, 0.16, 0.02, -0.105, 0.21, 0.142, 0.08), color: pal.webbing },
      { geo: boxAt(0.042, 0.16, 0.02, 0.105, 0.21, 0.142, 0.08), color: pal.webbing },
      // Rear tactical pack
      { geo: boxAt(0.175, 0.215, 0.075, 0, 0.135, 0.175, 0.05), color: pal.pouches },
      { geo: boxAt(0.18, 0.032, 0.08, 0, 0.215, 0.176, 0.05), color: pal.webbing },
    );

    // Four AK magazine pouches across the rig
    for (let i = 0; i < 4; i++) {
      const lx = (i - 1.5) * 0.068;
      const ang = -lx * 1.4;
      gearParts.push(
        { geo: boxAt(0.054, 0.115, 0.046, lx, 0.072, -0.172 + Math.abs(lx) * 0.18, 0, ang, 0), color: pal.pouches },
        { geo: boxAt(0.052, 0.024, 0.05, lx, 0.124, -0.174 + Math.abs(lx) * 0.18, 0.14, ang, 0), color: pal.webbing },
      );
    }
  }

  return { cloth: mergeParts(clothParts), gear: mergeParts(gearParts) };
}

/**
 * Distinct, sculpted tactical heads — NO shiny plastic skin, NO bug-eyed balaclava seams!
 *
 * CT: High-cut FAST ballistic helmet + ARC rails + Peltor comms headset + boom mic
 *     + curved wraparound ballistic goggles + dark balaclava.
 * T:  Sculpted wrapped desert shemagh/headscarf + charcoal balaclava + sleek
 *     wraparound amber-smoke tactical shades over realistic bridge/brow.
 */
function buildHead(team: Team, pal: TeamPalette): {
  cloth: THREE.BufferGeometry;
  gear: THREE.BufferGeometry;
  skin: THREE.BufferGeometry;
  lens: THREE.BufferGeometry;
} {
  const clothParts: Part[] = [];
  const gearParts: Part[] = [];
  const skinParts: Part[] = [];
  const lensParts: Part[] = [];

  // Realistic human skull + tapered jaw base (origin = head pivot at base of skull)
  const cranium = new THREE.SphereGeometry(0.1, 14, 12);
  cranium.scale(0.95, 1.06, 1.05);
  cranium.translate(0, 0.045, 0.004);

  const jaw = new THREE.SphereGeometry(0.078, 12, 8);
  jaw.scale(0.88, 1.02, 0.98);
  jaw.translate(0, -0.028, -0.022);

  // Full dark balaclava shell wrapping neck + head seamlessly
  clothParts.push(
    {
      geo: sculptTube(
        [
          { y: -0.095, rx: 0.068, rz: 0.068, ao: 0.78 },
          { y: -0.045, rx: 0.063, rz: 0.064, ao: 0.88 },
          { y: 0.01, rx: 0.074, rz: 0.082, oz: -0.005, ao: 0.96 },
        ],
        12,
        pal.mask,
      ),
      color: pal.mask,
    },
    { geo: cranium, color: pal.mask },
    { geo: jaw, color: pal.mask },
  );

  // Subtle sculpted upper-face skin band (only exposed on T around tactical shades; CT wears full-seal balaclava + panoramic goggles)
  if (team === 'T') {
    const faceBand = new THREE.CylinderGeometry(0.095, 0.092, 0.044, 14, 1, false, Math.PI * 0.74, Math.PI * 0.52);
    faceBand.scale(0.96, 1, 1.06);
    faceBand.translate(0, 0.043, -0.004);
    skinParts.push(
      { geo: faceBand, color: pal.skin },
      { geo: boxAt(0.02, 0.032, 0.024, 0, 0.036, -0.097, -0.2), color: shade(pal.skin, -0.08) },
      { geo: boxAt(0.034, 0.01, 0.012, -0.032, 0.056, -0.094, 0, 0.25, -0.06), color: shade(pal.skin, -0.45) },
      { geo: boxAt(0.034, 0.01, 0.012, 0.032, 0.056, -0.094, 0, -0.25, 0.06), color: shade(pal.skin, -0.45) },
    );
  } else {
    // Tiny placeholder triangle hidden inside skull so headSkin buffer stays valid non-empty
    skinParts.push({ geo: boxAt(0.01, 0.01, 0.01, 0, 0.03, 0), color: pal.skin });
  }

  if (team === 'CT') {
    // High-cut OPS-CORE FAST ballistic helmet shell
    const dome = new THREE.SphereGeometry(0.122, 16, 12, 0, TAU, 0, Math.PI * 0.56);
    dome.scale(0.98, 1.04, 1.09);
    dome.translate(0, 0.052, 0.008);

    // Rear lower ballistic nape guard
    const nape = new THREE.CylinderGeometry(0.118, 0.114, 0.058, 14, 1, false, -Math.PI * 0.42, Math.PI * 0.84);
    nape.scale(0.98, 1, 1.08);
    nape.translate(0, 0.018, 0.012);

    // Seamless curved panoramic ballistic goggles rubber frame & single-piece visor lens
    const goggleTop = new THREE.CylinderGeometry(0.109, 0.109, 0.011, 16, 1, false, Math.PI * 0.66, Math.PI * 0.68);
    goggleTop.scale(0.98, 1, 1.08);
    goggleTop.translate(0, 0.064, -0.004);
    const goggleBot = new THREE.CylinderGeometry(0.109, 0.109, 0.011, 16, 1, false, Math.PI * 0.66, Math.PI * 0.68);
    goggleBot.scale(0.98, 1, 1.08);
    goggleBot.translate(0, 0.024, -0.004);
    const goggleHousing = new THREE.CylinderGeometry(0.104, 0.104, 0.044, 16, 1, false, Math.PI * 0.64, Math.PI * 0.72);
    goggleHousing.scale(0.98, 1, 1.08);
    goggleHousing.translate(0, 0.044, -0.004);

    const visorLens = new THREE.CylinderGeometry(0.111, 0.111, 0.032, 16, 1, false, Math.PI * 0.68, Math.PI * 0.64);
    visorLens.scale(0.98, 1, 1.08);
    visorLens.translate(0, 0.044, -0.005);

    gearParts.push(
      { geo: dome, color: pal.helmet },
      { geo: nape, color: pal.helmet },
      // Helmet brow visor rim
      { geo: cylAt(0.122, 0.126, 0.024, 16, 0, 0.062, 0.004, 1.06), color: shade(pal.helmet, -0.14) },
      // Side ARC rails & rear battery counterweight pack
      { geo: boxAt(0.016, 0.026, 0.105, -0.116, 0.066, 0.005, 0.08), color: DARK_METAL },
      { geo: boxAt(0.016, 0.026, 0.105, 0.116, 0.066, 0.005, 0.08), color: DARK_METAL },
      { geo: boxAt(0.072, 0.044, 0.034, 0, 0.056, 0.132, -0.18), color: pal.pouches },
      // Sleek low-profile NVG shroud on forehead
      { geo: boxAt(0.046, 0.042, 0.02, 0, 0.106, -0.112, -0.35), color: DARK_METAL },
      { geo: boxAt(0.028, 0.024, 0.026, 0, 0.104, -0.122, -0.25), color: METAL },
      // Peltor tactical comms headset (cupped earpro on both sides + boom mic)
      { geo: cylAt(0.04, 0.036, 0.032, 10, -0.112, 0.014, 0.005).rotateZ(Math.PI / 2), color: pal.pouches },
      { geo: cylAt(0.04, 0.036, 0.032, 10, 0.112, 0.014, 0.005).rotateZ(Math.PI / 2), color: pal.pouches },
      { geo: boxAt(0.014, 0.014, 0.085, -0.095, -0.018, -0.042, 0.12, -0.45, 0), color: DARK_METAL },
      // Chin strap
      { geo: boxAt(0.01, 0.085, 0.012, -0.082, -0.02, -0.026, 0, 0, 0.14), color: DARK_METAL },
      { geo: boxAt(0.01, 0.085, 0.012, 0.082, -0.02, -0.026, 0, 0, -0.14), color: DARK_METAL },
      // Seamless curved goggle gasket
      { geo: goggleHousing, color: DARK_METAL },
      { geo: goggleTop, color: DARK_METAL },
      { geo: goggleBot, color: DARK_METAL },
    );

    lensParts.push({ geo: visorLens, color: pal.lens });
  } else {
    // T: Iconic wrapped desert shemagh / tactical headscarf + crimson head-band + sleek curved tactical shades
    const wrapCrown = new THREE.SphereGeometry(0.114, 14, 10, 0, TAU, 0, Math.PI * 0.52);
    wrapCrown.scale(0.98, 1.0, 1.07);
    wrapCrown.translate(0, 0.052, 0.005);

    clothParts.push(
      { geo: wrapCrown, color: pal.helmet },
      // Layered folded brow wrap
      {
        geo: sculptTube(
          [
            { y: 0.062, rx: 0.114, rz: 0.122, oz: 0.002, ao: 0.9 },
            { y: 0.092, rx: 0.118, rz: 0.124, oz: 0.004, ao: 1.04 },
            { y: 0.118, rx: 0.106, rz: 0.112, oz: 0.006, ao: 0.98 },
          ],
          16,
          shade(pal.helmet, 0.08),
        ),
        color: shade(pal.helmet, 0.08),
      },
      // Crimson-rust woven headband cord (high-contrast T read)
      {
        geo: sculptTube(
          [
            { y: 0.072, rx: 0.12, rz: 0.126, oz: 0.002, ao: 0.96 },
            { y: 0.096, rx: 0.121, rz: 0.127, oz: 0.003, ao: 1.04 },
          ],
          16,
          pal.accent,
        ),
        color: pal.accent,
      },
      // Lower face cloth wrap tucked into neck scarf
      {
        geo: sculptTube(
          [
            { y: -0.075, rx: 0.084, rz: 0.09, oz: -0.006, ao: 0.86 },
            { y: -0.025, rx: 0.092, rz: 0.102, oz: -0.012, ao: 0.96 },
            { y: 0.022, rx: 0.097, rz: 0.109, oz: -0.014, ao: 1.02 },
          ],
          16,
          shade(pal.helmet, -0.14),
        ),
        color: shade(pal.helmet, -0.14),
      },
      // Draped scarf tail down the back of the neck
      { geo: boxAt(0.11, 0.09, 0.028, 0.01, -0.02, 0.105, 0.28, 0.1, 0), color: pal.helmet },
    );

    // Sleek curved wraparound ballistic shades (curved continuous shield + thin temple arms)
    const shadesFrame = new THREE.CylinderGeometry(0.108, 0.108, 0.008, 16, 1, false, Math.PI * 0.72, Math.PI * 0.56);
    shadesFrame.scale(0.98, 1, 1.08);
    shadesFrame.translate(0, 0.056, -0.004);
    const shadesLens = new THREE.CylinderGeometry(0.107, 0.107, 0.024, 16, 1, false, Math.PI * 0.74, Math.PI * 0.52);
    shadesLens.scale(0.98, 1, 1.08);
    shadesLens.translate(0, 0.043, -0.005);

    gearParts.push(
      { geo: shadesFrame, color: DARK_METAL },
      { geo: boxAt(0.009, 0.009, 0.105, -0.094, 0.048, -0.032, 0, 0.12, 0), color: DARK_METAL },
      { geo: boxAt(0.009, 0.009, 0.105, 0.094, 0.048, -0.032, 0, -0.12, 0), color: DARK_METAL },
    );
    lensParts.push({ geo: shadesLens, color: pal.lens });
  }

  return {
    cloth: mergeParts(clothParts),
    gear: mergeParts(gearParts),
    skin: mergeParts(skinParts),
    lens: mergeParts(lensParts),
  };
}

/**
 * Mirrored thigh (`side`: −1 = left, +1 = right) so cargo pockets sit on the
 * OUTSIDE of each leg instead of colliding inside the crotch!
 */
function buildThigh(
  pal: TeamPalette,
  side: -1 | 1,
): { cloth: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const clothParts: Part[] = [
    // Hip ball seamlessly seated inside pelvis socket
    { geo: at(new THREE.SphereGeometry(0.088, 10, 8), 0, -0.01, 0), color: shade(pal.pants, -0.08) },
    // Sculpted anatomical quadriceps / hamstring taper
    {
      geo: sculptTube(
        [
          { y: -THIGH_LEN, rx: 0.066, rz: 0.066, ao: 0.84 },
          { y: -THIGH_LEN * 0.72, rx: 0.075, rz: 0.078, oz: -0.006, ao: 0.96 },
          { y: -THIGH_LEN * 0.35, rx: 0.088, rz: 0.092, oz: -0.008, ao: 1.03 },
          { y: 0.0, rx: 0.094, rz: 0.094, ao: 0.9 },
        ],
        12,
        pal.pants,
      ),
      color: pal.pants,
    },
    // Outer cargo pocket on the TRUE outer side (`side * 0.08`)
    {
      geo: boxAt(0.026, 0.125, 0.092, side * 0.082, -0.195, -0.006, 0, 0, -side * 0.06),
      color: shade(pal.pants, -0.12),
    },
    {
      geo: boxAt(0.03, 0.024, 0.094, side * 0.084, -0.135, -0.006),
      color: shade(pal.pants, -0.2),
    },
    // Rounded knee cap core
    { geo: at(new THREE.SphereGeometry(0.066, 10, 8), 0, -THIGH_LEN, 0), color: pal.pants },
  ];

  // Ergonomic moulded tactical knee pad + leg straps (+ drop-leg holster on right thigh!)
  const pad = new THREE.SphereGeometry(0.064, 10, 8, 0, TAU, 0, Math.PI);
  pad.scale(0.92, 1.15, 0.56);
  pad.translate(0, -THIGH_LEN + 0.004, -0.052);

  const gearParts: Part[] = [
    { geo: pad, color: pal.webbing },
    // Knee pad retention straps
    { geo: cylAt(0.069, 0.069, 0.018, 10, 0, -THIGH_LEN + 0.048, 0.002), color: pal.webbing },
    { geo: cylAt(0.066, 0.066, 0.018, 10, 0, -THIGH_LEN - 0.038, 0.002), color: pal.webbing },
  ];

  if (side === 1) {
    // Tactical drop-leg pistol holster on right thigh
    gearParts.push(
      { geo: cylAt(0.086, 0.083, 0.022, 10, 0, -0.15, 0), color: pal.webbing },
      { geo: cylAt(0.08, 0.078, 0.022, 10, 0, -0.24, 0), color: pal.webbing },
      { geo: boxAt(0.036, 0.13, 0.066, 0.095, -0.19, -0.012, 0.08), color: pal.pouches },
    );
  }

  return { cloth: mergeParts(clothParts), gear: mergeParts(gearParts) };
}

/** Anatomical calf & bloused trouser cuff meeting a rugged leather boot shaft. */
function buildShin(pal: TeamPalette): { cloth: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const clothParts: Part[] = [
    {
      geo: sculptTube(
        [
          { y: -SHIN_LEN + 0.065, rx: 0.062, rz: 0.064, oz: 0.0, ao: 0.86 }, // bloused trouser cuff
          { y: -SHIN_LEN + 0.125, rx: 0.056, rz: 0.058, oz: 0.006, ao: 0.94 },
          { y: -SHIN_LEN * 0.42, rx: 0.068, rz: 0.074, oz: 0.012, ao: 1.03 }, // gastrocnemius calf swell
          { y: 0.0, rx: 0.064, rz: 0.064, ao: 0.9 },
        ],
        12,
        pal.pants,
      ),
      color: pal.pants,
    },
  ];

  const gearParts: Part[] = [
    // Leather boot shaft & ankle ball
    {
      geo: sculptTube(
        [
          { y: -SHIN_LEN, rx: 0.044, rz: 0.048, ao: 0.88 },
          { y: -SHIN_LEN + 0.075, rx: 0.051, rz: 0.054, ao: 0.98 },
        ],
        10,
        pal.boot,
      ),
      color: pal.boot,
    },
    { geo: at(new THREE.SphereGeometry(0.045, 8, 6), 0, -SHIN_LEN, 0), color: pal.boot },
  ];

  return { cloth: mergeParts(clothParts), gear: mergeParts(gearParts) };
}

/** Sculpted tactical combat boot (leather upper + lugged rubber sole) on gearMat. */
function buildFoot(pal: TeamPalette): THREE.BufferGeometry {
  const sole = ANKLE_Y;
  const toeCap = new THREE.SphereGeometry(0.048, 10, 8);
  toeCap.scale(1.06, 0.68, 1.38);
  toeCap.translate(0, -sole + 0.036, -0.125);

  const parts: Part[] = [
    // Heel counter & vamp seated cleanly flush over the rubber outsole (zero rear overhang!)
    { geo: boxAt(0.088, 0.068, 0.088, 0, -sole + 0.046, 0.018), color: pal.boot },
    { geo: boxAt(0.094, 0.064, 0.125, 0, -sole + 0.042, -0.052, 0.06), color: pal.boot },
    { geo: toeCap, color: shade(pal.boot, -0.1) },
    // Padded ankle collar & boot tongue
    { geo: cylAt(0.048, 0.052, 0.046, 10, 0, -sole + 0.092, 0.002), color: shade(pal.boot, 0.12) },
    { geo: boxAt(0.046, 0.054, 0.04, 0, -sole + 0.076, -0.066, -0.25), color: shade(pal.boot, 0.16) },
    // Chunky rubber lugged outsole aligned from heel (+0.064) to toe (-0.181)
    { geo: boxAt(0.098, 0.02, 0.245, 0, -sole + 0.01, -0.058), color: DARK_METAL },
  ];
  return mergeParts(parts);
}

/**
 * Upper arm WITH its anatomical deltoid cap attached directly to the arm pivot!
 *
 * Keeping the deltoid on the arm (instead of static on the chest) means raising
 * the rifle or collapsing into a ragdoll NEVER leaves fake hanging shoulder stumps.
 */
function buildUpperArm(team: Team, pal: TeamPalette, side: -1 | 1): THREE.BufferGeometry {
  const parts: Part[] = [
    // Deltoid shoulder dome rotating seamlessly with the humerus
    {
      geo: at(new THREE.SphereGeometry(0.066, 12, 10).scale(0.96, 1.06, 0.96), 0, -0.008, 0),
      color: pal.jacket,
    },
    // Sculpted deltoid → bicep → elbow taper
    {
      geo: sculptTube(
        [
          { y: -UPPER_LEN, rx: 0.044, rz: 0.045, ao: 0.86 },
          { y: -UPPER_LEN * 0.56, rx: 0.054, rz: 0.057, oz: -0.004, ao: 1.02 },
          { y: -UPPER_LEN * 0.2, rx: 0.06, rz: 0.06, ao: 1.04 },
          { y: 0.0, rx: 0.062, rz: 0.06, ao: 0.92 },
        ],
        12,
        pal.jacket,
      ),
      color: pal.jacket,
    },
    // Rolled tactical sleeve band near elbow
    {
      geo: cylAt(0.048, 0.046, 0.032, 10, 0, -UPPER_LEN + 0.028, 0),
      color: shade(pal.jacket, -0.16),
    },
  ];

  // Team IFF shoulder patch (CT: steel-blue patch; T: bold crimson armband on left bicep!)
  if (team === 'CT') {
    parts.push({
      geo: boxAt(0.012, 0.046, 0.056, side * 0.059, -0.088, 0, 0, 0, -side * 0.08),
      color: pal.accent,
    });
  } else if (side === -1) {
    parts.push({
      geo: sculptTube(
        [
          { y: -0.145, rx: 0.059, rz: 0.061, ao: 0.95 },
          { y: -0.085, rx: 0.062, rz: 0.063, ao: 1.04 },
        ],
        12,
        pal.accent,
      ),
      color: pal.accent,
    });
  }

  return mergeParts(parts);
}

/**
 * Forearm + compact sculpted tactical gloved hand (no spider-prong claws!).
 *
 * Authored hanging −Y from elbow, with the palm facing inward/forward cleanly
 * when aligned by the real-time IK twist frame.
 */
function buildForearm(
  pal: TeamPalette,
  side: -1 | 1,
): { cloth: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const wristY = -FORE_LEN;

  const clothParts: Part[] = [
    // Elbow cap
    { geo: at(new THREE.SphereGeometry(0.047, 10, 8), 0, 0, 0), color: shade(pal.jacket, -0.06) },
    // Anatomical forearm swell tapering into wrist
    {
      geo: sculptTube(
        [
          { y: wristY + 0.015, rx: 0.031, rz: 0.029, ao: 0.88 },
          { y: -FORE_LEN * 0.55, rx: 0.042, rz: 0.04, ao: 0.98 },
          { y: -FORE_LEN * 0.16, rx: 0.048, rz: 0.047, ao: 1.03 },
          { y: 0.0, rx: 0.046, rz: 0.046, ao: 0.92 },
        ],
        10,
        pal.jacket,
      ),
      color: pal.jacket,
    },
    // Tactical velcro cuff
    { geo: cylAt(0.035, 0.034, 0.026, 10, 0, wristY + 0.028, 0), color: pal.webbing },
  ];

  // Compact tactical gloved hand (moulded knuckle shell + curled finger block + thumb)
  const knuckle = new THREE.SphereGeometry(0.034, 8, 6);
  knuckle.scale(0.86, 0.9, 1.05);
  knuckle.translate(0, wristY - 0.042, -0.008);

  const gearParts: Part[] = [
    // Subtle fitted protective elbow pad on the posterior (+Z) face
    {
      geo: at(new THREE.SphereGeometry(0.036, 8, 6).scale(0.84, 1.0, 0.48), 0, -0.004, 0.024),
      color: pal.webbing,
    },
    // Glove cuff & wrist
    { geo: at(new THREE.SphereGeometry(0.031, 8, 6), 0, wristY, 0), color: pal.glove },
    // Sculpted palm & knuckle guard
    { geo: boxAt(0.044, 0.064, 0.058, 0, wristY - 0.032, -0.004), color: pal.glove },
    { geo: knuckle, color: shade(pal.glove, 0.18) },
    // Curled fingers wrapping cleanly around the weapon grip / handguard
    { geo: boxAt(0.04, 0.046, 0.042, -side * 0.012, wristY - 0.064, -0.02, 0.35), color: pal.glove },
    // Opposed thumb gripping the inner face
    { geo: boxAt(0.022, 0.044, 0.026, -side * 0.024, wristY - 0.04, -0.024, 0.25, 0, side * 0.3), color: pal.glove },
  ];

  return { cloth: mergeParts(clothParts), gear: mergeParts(gearParts) };
}

/* ---------------------------------------------------------------- cache */

interface TeamGeoSet {
  pelvis: THREE.BufferGeometry;
  spine: THREE.BufferGeometry;
  chestCloth: THREE.BufferGeometry;
  chestGear: THREE.BufferGeometry;
  headCloth: THREE.BufferGeometry;
  headGear: THREE.BufferGeometry;
  headSkin: THREE.BufferGeometry;
  headLens: THREE.BufferGeometry;
  thighLCloth: THREE.BufferGeometry;
  thighLGear: THREE.BufferGeometry;
  thighRCloth: THREE.BufferGeometry;
  thighRGear: THREE.BufferGeometry;
  shinCloth: THREE.BufferGeometry;
  shinGear: THREE.BufferGeometry;
  foot: THREE.BufferGeometry;
  upperL: THREE.BufferGeometry;
  upperR: THREE.BufferGeometry;
  foreLCloth: THREE.BufferGeometry;
  foreLGear: THREE.BufferGeometry;
  foreRCloth: THREE.BufferGeometry;
  foreRGear: THREE.BufferGeometry;
}

const geoCache = new Map<Team, TeamGeoSet>();

function getTeamGeos(team: Team): TeamGeoSet {
  let set = geoCache.get(team);
  if (set) return set;

  const pal = team === 'CT' ? CT_PALETTE : T_PALETTE;
  const chest = buildChest(team, pal);
  const head = buildHead(team, pal);
  const thighL = buildThigh(pal, -1);
  const thighR = buildThigh(pal, 1);
  const shin = buildShin(pal);
  const foreL = buildForearm(pal, -1);
  const foreR = buildForearm(pal, 1);

  set = {
    pelvis: buildPelvis(pal),
    spine: buildSpineBridge(pal),
    chestCloth: chest.cloth,
    chestGear: chest.gear,
    headCloth: head.cloth,
    headGear: head.gear,
    headSkin: head.skin,
    headLens: head.lens,
    thighLCloth: thighL.cloth,
    thighLGear: thighL.gear,
    thighRCloth: thighR.cloth,
    thighRGear: thighR.gear,
    shinCloth: shin.cloth,
    shinGear: shin.gear,
    foot: buildFoot(pal),
    upperL: buildUpperArm(team, pal, -1),
    upperR: buildUpperArm(team, pal, 1),
    foreLCloth: foreL.cloth,
    foreLGear: foreL.gear,
    foreRCloth: foreR.cloth,
    foreRGear: foreR.gear,
  };
  geoCache.set(team, set);
  return set;
}

/* ----------------------------------------------------------- math utils */

/**
 * Build a rotation quaternion whose local −Y points along `boneDir` and whose
 * local +X aligns as closely as possible with `refRight` (twist-free!).
 */
function orientBoneDown(
  boneDir: THREE.Vector3,
  refRight: THREE.Vector3,
  outQ: THREE.Quaternion,
): void {
  // Local +Y = -boneDir
  vBasisY.copy(boneDir).negate().normalize();
  // Project refRight perpendicular to Y
  vBasisX.copy(refRight).addScaledVector(vBasisY, -refRight.dot(vBasisY));
  if (vBasisX.lengthSq() < 1e-6) {
    // Fallback perpendicular axis if refRight is collinear with bone
    vBasisX.set(1, 0, 0);
    if (Math.abs(vBasisY.x) > 0.9) vBasisX.set(0, 0, 1);
    vBasisX.addScaledVector(vBasisY, -vBasisX.dot(vBasisY));
  }
  vBasisX.normalize();
  vBasisZ.crossVectors(vBasisX, vBasisY).normalize();
  m4.makeBasis(vBasisX, vBasisY, vBasisZ);
  outQ.setFromRotationMatrix(m4);
}

/**
 * Allocation-free real-time 2-bone arm IK in torso space.
 * Places the palm cleanly onto `target` with twist aligned to the elbow bend plane.
 */
function solveArmRealtime(
  shoulderX: number,
  shoulderY: number,
  target: THREE.Vector3,
  poleX: number,
  poleY: number,
  poleZ: number,
  side: -1 | 1,
  armNode: THREE.Group,
  foreNode: THREE.Group,
): void {
  const a = UPPER_LEN;
  const b = FORE_LEN + HAND_GRIP;

  vIkTo.set(target.x - shoulderX, target.y - shoulderY, target.z);
  const rawDist = vIkTo.length();
  const minD = Math.abs(a - b) + 0.015;
  const maxD = a + b - 0.008;
  const d = Math.max(minD, Math.min(maxD, rawDist));
  if (rawDist > 1e-6) vIkTo.multiplyScalar(1 / rawDist);
  else vIkTo.set(0, -1, 0);

  const cosAlpha = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
  const alpha = Math.acos(cosAlpha);

  vIkPole.set(poleX, poleY, poleZ);
  vIkPerp.copy(vIkPole).addScaledVector(vIkTo, -vIkPole.dot(vIkTo));
  if (vIkPerp.lengthSq() < 1e-6) vIkPerp.set(side, -1, 0).addScaledVector(vIkTo, -vIkTo.y);
  vIkPerp.normalize();

  // Direction from shoulder to elbow
  vIkUpper
    .copy(vIkTo)
    .multiplyScalar(Math.cos(alpha))
    .addScaledVector(vIkPerp, Math.sin(alpha))
    .normalize();

  // Elbow position in torso space
  vIkElbow.set(
    shoulderX + vIkUpper.x * a,
    shoulderY + vIkUpper.y * a,
    vIkUpper.z * a,
  );

  // Direction from elbow to target grip
  vIkFore.set(
    target.x - vIkElbow.x,
    target.y - vIkElbow.y,
    target.z - vIkElbow.z,
  );
  if (vIkFore.lengthSq() < 1e-6) vIkFore.copy(vIkUpper);
  else vIkFore.normalize();

  // Bend plane normal keeps elbow pad pointing outward-back and palm facing weapon
  vIkNormal.crossVectors(vIkUpper, vIkFore);
  if (vIkNormal.lengthSq() < 1e-6) vIkNormal.set(side, 0, 0);
  else vIkNormal.normalize();
  // Ensure consistent handedness for left vs right arm
  if (vIkNormal.x * side < 0) vIkNormal.negate();

  // Upper arm: local −Y = vIkUpper, local +Z ≈ bend outward (vIkPerp)
  vBasisY.copy(vIkUpper).negate();
  vBasisZ.copy(vIkPerp).addScaledVector(vBasisY, -vIkPerp.dot(vBasisY));
  if (vBasisZ.lengthSq() < 1e-6) vBasisZ.set(0, 0, 1);
  vBasisZ.normalize();
  vBasisX.crossVectors(vBasisY, vBasisZ).normalize();
  m4.makeBasis(vBasisX, vBasisY, vBasisZ);
  qUpper.setFromRotationMatrix(m4);
  armNode.quaternion.copy(qUpper);

  // Forearm: local −Y = vIkFore, local +Z faces outward/elbow-back so curled fingers wrap weapon
  vBasisY.copy(vIkFore).negate();
  vBasisZ.copy(vIkPerp).addScaledVector(vBasisY, -vIkPerp.dot(vBasisY));
  if (vBasisZ.lengthSq() < 1e-6) vBasisZ.set(0, 0, 1);
  vBasisZ.normalize();
  vBasisX.crossVectors(vBasisY, vBasisZ).normalize();
  m4.makeBasis(vBasisX, vBasisY, vBasisZ);
  qFore.setFromRotationMatrix(m4);

  foreNode.quaternion.copy(qUpper).invert().multiply(qFore);
}

/* ------------------------------------------------------------ gait maths */

function hump(u: number, centre: number, halfWidth: number): number {
  let d = u - centre;
  d -= Math.floor(d + 0.5);
  const x = Math.min(1, Math.abs(d) / halfWidth);
  const c = Math.cos((x * Math.PI) / 2);
  return c * c;
}

function curveAt(u: number, keys: readonly (readonly [number, number])[]): number {
  for (let i = 0; i < keys.length - 1; i++) {
    const [u0, v0] = keys[i];
    const [u1, v1] = keys[i + 1];
    if (u >= u0 && u <= u1) {
      const t = u1 > u0 ? (u - u0) / (u1 - u0) : 0;
      return v0 + (v1 - v0) * (t * t * (3 - 2 * t));
    }
  }
  return keys[keys.length - 1][1];
}

const ANKLE_KEYS = [
  [0.0, -0.08],
  [0.12, 0.0],
  [0.42, 0.09],
  [STANCE_DUTY, 0.34],
  [0.74, 0.02],
  [0.9, -0.05],
  [1.0, -0.08],
] as const;

interface LegAngles {
  hip: number;
  knee: number;
  ankle: number;
  drop: number;
}

/**
 * Compute one leg's anatomical pitch angles + closed-chain sole depth.
 *
 * When `crouch > 0`, deepens both hip and knee flexion cleanly into a compact
 * tactical combat crouch (~1.15 m total height, matching 1.20 m brick cover).
 */
const scratchLegR: LegAngles = { hip: 0, knee: 0, ankle: 0, drop: 0 };
const scratchLegL: LegAngles = { hip: 0, knee: 0, ankle: 0, drop: 0 };

function gaitLeg(
  u: number,
  amp: number,
  run: number,
  crouch: number,
  gaitW: number,
  isRearCrouchLeg: boolean,
  out: LegAngles,
): LegAngles {
  let hipSwing: number;
  if (u < STANCE_DUTY) {
    hipSwing = amp * Math.cos((Math.PI * u) / STANCE_DUTY);
  } else {
    const s = (u - STANCE_DUTY) / (1 - STANCE_DUTY);
    hipSwing = -amp * Math.cos(Math.PI * s);
  }

  const base = 0.08 + 0.24 * run;
  const kneeSwing =
    base +
    (0.28 + 0.22 * run) * hump(u, 0.12, 0.26) +
    (0.95 + 0.22 * run) * hump(u, 0.72, 0.24);

  // Tactical crouch: front leg bends deep forward, rear leg drops low toward a combat kneel
  const stillCrouch = crouch * (1 - gaitW * 0.72);
  const crouchHip = isRearCrouchLeg
    ? crouch * 1.48 - stillCrouch * 1.18
    : crouch * 1.48;
  const crouchKnee = isRearCrouchLeg
    ? crouch * 2.32 - stillCrouch * 0.44
    : crouch * 2.32;

  const h = hipSwing * gaitW + crouchHip;
  const k = Math.min(
    2.35,
    Math.max(0.08, 0.08 + (kneeSwing - 0.08) * gaitW * (1 - crouch * 0.65) + crouchKnee),
  );

  const swing = u < STANCE_DUTY ? 0 : Math.min(1, (u - STANCE_DUTY) / 0.2);
  const grounded = 1 - swing * swing * (3 - 2 * swing) * gaitW;
  const ankle = Math.max(
    -0.55,
    Math.min(0.65, (h - k) * grounded + curveAt(u, ANKLE_KEYS) * gaitW),
  );

  const legDrop = THIGH_LEN * Math.cos(h) + SHIN_LEN * Math.cos(h - k);
  const a = h - k - ankle;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const heel = -ANKLE_Y * ca - HEEL_Z * sa;
  const toe = -ANKLE_Y * ca - TOE_Z * sa;
  const sole = -Math.min(heel, toe);
  // When kneeling on the rear leg, the knee itself is the lowest contact (~0.065 radius)
  const kneeContact = THIGH_LEN * Math.cos(h) + 0.065;
  const drop = isRearCrouchLeg && stillCrouch > 0.4 ? Math.max(kneeContact, legDrop + 0.04) : legDrop + sole;

  out.hip = h;
  out.knee = k;
  out.ankle = ankle;
  out.drop = drop;
  return out;
}

/* ---------------------------------------------------------------- model */

export interface BotPose {
  consoleHand?: THREE.Vector3;
  x: number;
  /** Feet height; 0 when left out. */
  y?: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number; // 0..1
  move: number; // 0..1 stride amplitude
  phase: number; // stride phase, radians
  dead: boolean;
  deathT: number;
  /** World position of the killing shot — body collapses away from it. */
  deathFromX?: number;
  deathFromZ?: number;
  /** Headshot kill collapses faster with sharp skull knockback. */
  deathHeadshot?: boolean;
  /** Struck anatomical region on the killing blow ('head' | 'chest' | 'legs' | 'blast'). */
  deathZone?: 'head' | 'chest' | 'legs' | 'blast';
  /** Calibrated ballistic knockback speed (m/s) from weapon caliber & range; 0 for HE blasts. */
  deathImpulse?: number;
  /** Upward kinetic shock lift (m/s) from heavy-caliber kills. */
  deathLift?: number;
  /** Signed lateral hit offset across victim torso (-1 left .. +1 right) for off-center torque spin. */
  deathHitOffset?: number;
  /** HE blast launch impulse (m/s). Non-zero only when a frag killed this bot. */
  deathKickX?: number;
  deathKickY?: number;
  deathKickZ?: number;
  firing: number; // 0..1 muzzle flash timer
  /** True horizontal speed in m/s. */
  speed?: number;
  /** World velocity components for directional strafing and ragdoll momentum. */
  velX?: number;
  velZ?: number;
  /** Holding a target: engages bladed tactical shooting stance. */
  aiming?: boolean;
  /** Active weapon id (1..5) for 3rd-person model & hand IK anchors. */
  weapon?: WeaponId;
  /** Reload state: moves support hand smoothly to magazine well. */
  reloading?: boolean;
  reloadProgress?: number; // 0..1
  /** Hit flinch intensity (0..1) when freshly struck by a bullet. */
  hitFlinch?: number;
  /** M84 flashbang blindness intensity (0..1): raises left hand over visor. */
  blinded?: number;
  /** Frame delta time in seconds for real-time V9 AnimationMixer stepping. */
  dt?: number;
  /** Frustum-culled offscreen bot: skip expensive gait/IK trig & hide skinned GPU draw calls. */
  skipDetail?: boolean;
  /** World distance from active camera (m) for modular accessory/morph detail scaling. */
  camDist?: number;
  /** Profile distance threshold (m) beyond which sub-pixel accessories & knee morphs throttle. */
  farDetailDist?: number;
  /** Further off than this he is drawn in one piece. Zoomed in, he counts as closer. */
  simpleDist?: number;
  /** How much bigger the scope makes things; 1 without one. */
  zoom?: number;
}

export class BotModel {
  readonly group = new THREE.Group();
  private root = new THREE.Group();
  private hips = new THREE.Group();
  private spine = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private thighL = new THREE.Group();
  private thighR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  private footL = new THREE.Group();
  private footR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private foreL = new THREE.Group();
  private foreR = new THREE.Group();

  private gun: THREE.Group;
  private gunProcMesh: THREE.Mesh;
  private gunGlbNodes = new Map<WeaponId, THREE.Object3D>();
  private weaponId: WeaponId;
  private weaponSpec: BotWeaponSpec;
  private flash: THREE.Mesh;
  private flashMat: THREE.MeshBasicMaterial;
  private shadow: THREE.Mesh;

  /** High-detail rigged PBR SkinnedMesh (swaps in automatically when modular assets load). */
  private skinned: SkinnedBotRig | null = null;
  private simple = false;
  private socketWeaponMode = false;
  private procMeshes: THREE.Mesh[] = [];
  private disposed = false;
  /** Resolves once the async PBR character & weapon `.glb` assets finish loading (or fallback). */
  readonly ready: Promise<void>;
  private lastX = 0;
  private lastZ = 0;
  private animInputScratch: AnimatedPoseInput = {
    dt: 0,
    yaw: 0,
    pitch: 0,
    crouch: 0,
    speed: 0,
    velX: 0,
    velZ: 0,
    weapon: 2,
    reloading: false,
    reloadProgress: 0,
    firing: 0,
    hitFlinch: 0,
    blinded: 0,
    farDetail: false,
  };

  private prevYaw = 0;
  private lastSkipDetail = false;
  private wasDead = false;
  private prevDeathT = 0;

  /* Ragdoll & dropped-weapon physics */
  private rag = new Ragdoll();
  private gunAttached = true;
  private gunPos = new THREE.Vector3();
  private gunVel = new THREE.Vector3();
  private gunAng = new THREE.Vector3();
  private gunQuat = new THREE.Quaternion();
  private gunSettled = false;

  /* Authored living joint offsets so respawns restore 100% cleanly */
  private rigBase: { n: THREE.Object3D; x: number; y: number; z: number }[] = [];
  /** Body meshes + decimated vertex samples for exact corpse floor clearance (excludes gun & flash). */
  private bodyMeshes: THREE.Mesh[] = [];
  private bodySamples: Float32Array[] = [];
  private floorLift = 0;
  private ragPoseDirty = true;
  private deathImpulseCached = 0;
  private deathDirX = 0;
  private deathDirZ = -1;
  private skinnedPoseScratch = {
    yaw: 0,
    pitch: 0,
    crouch: 0,
    move: 0,
    hipY: 0,
    hipX: 0,
    hipZ: 0,
    pelvisYaw: 0,
    pelvisList: 0,
    spinePitch: 0,
    spineYaw: 0,
    spineRoll: 0,
    torsoPitch: 0,
    torsoYaw: 0,
    torsoRoll: 0,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    legLHip: 0,
    legLKnee: 0,
    legLAnkle: 0,
    legLSpread: 0,
    legRHip: 0,
    legRKnee: 0,
    legRAnkle: 0,
    legRSpread: 0,
    gripRWorld: vGripRWorld,
    gripLWorld: vGripLWorld,
    blinded: 0,
    farDetail: false,
  };

  private trackBody(m: THREE.Mesh): THREE.Mesh {
    this.procMeshes.push(m);
    this.bodyMeshes.push(m);
    const pos = m.geometry.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    const stride = Math.max(1, Math.floor(n / 36));
    const out: number[] = [];
    for (let i = 0; i < n; i += stride) {
      out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    this.bodySamples.push(new Float32Array(out));
    return m;
  }

  private trackProc(m: THREE.Mesh): THREE.Mesh {
    this.procMeshes.push(m);
    return m;
  }

  /** `look`: which of the team's outfits this one wears. */
  constructor(team: Team, initialWeapon: WeaponId = team === 'CT' ? 2 : 1, look = 0, private readonly echo = false) {
    const mats = ensureMaterials();
    const tm = mats.teams[team];
    const geos = getTeamGeos(team);

    // Soft radial contact shadow (no hard polygon disc!)
    this.shadow = new THREE.Mesh(mats.shadowGeo, mats.shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.012;
    this.group.add(this.shadow, this.root);

    // Pelvis
    this.hips.position.set(0, HIP_Y, 0);
    this.root.add(this.hips);
    this.hips.add(this.trackBody(new THREE.Mesh(geos.pelvis, tm.cloth)));

    // Legs (mirrored L/R thighs!)
    this.thighL.position.set(-HIP_X, 0, 0);
    this.thighR.position.set(HIP_X, 0, 0);
    this.thighL.add(this.trackBody(new THREE.Mesh(geos.thighLCloth, tm.cloth)), this.trackProc(new THREE.Mesh(geos.thighLGear, tm.gear)));
    this.thighR.add(this.trackBody(new THREE.Mesh(geos.thighRCloth, tm.cloth)), this.trackProc(new THREE.Mesh(geos.thighRGear, tm.gear)));

    this.shinL.position.set(0, -THIGH_LEN, 0);
    this.shinR.position.set(0, -THIGH_LEN, 0);
    this.shinL.add(this.trackBody(new THREE.Mesh(geos.shinCloth, tm.cloth)), this.trackProc(new THREE.Mesh(geos.shinGear, tm.gear)));
    this.shinR.add(this.trackBody(new THREE.Mesh(geos.shinCloth, tm.cloth)), this.trackProc(new THREE.Mesh(geos.shinGear, tm.gear)));

    this.footL.position.set(0, -SHIN_LEN, 0);
    this.footR.position.set(0, -SHIN_LEN, 0);
    this.footL.add(this.trackBody(new THREE.Mesh(geos.foot, tm.gear)));
    this.footR.add(this.trackBody(new THREE.Mesh(geos.foot, tm.gear)));

    this.shinL.add(this.footL);
    this.shinR.add(this.footR);
    this.thighL.add(this.shinL);
    this.thighR.add(this.shinR);
    this.hips.add(this.thighL, this.thighR);

    // Spine (waist pivot) → Torso (ribcage pivot) → Head & Arms
    this.spine.position.set(0, SPINE_Y, 0);
    this.spine.add(this.trackProc(new THREE.Mesh(geos.spine, tm.cloth)));
    this.hips.add(this.spine);

    this.torso.position.set(0, TORSO_Y, 0);
    this.torso.add(this.trackBody(new THREE.Mesh(geos.chestCloth, tm.cloth)), this.trackProc(new THREE.Mesh(geos.chestGear, tm.gear)));
    this.spine.add(this.torso);

    this.head.position.set(0, HEAD_Y, 0);
    this.head.add(
      this.trackBody(new THREE.Mesh(geos.headCloth, tm.cloth)),
      this.trackBody(new THREE.Mesh(geos.headGear, tm.gear)),
      this.trackProc(new THREE.Mesh(geos.headSkin, tm.skin)),
      this.trackProc(new THREE.Mesh(geos.headLens, tm.lens)),
    );
    this.torso.add(this.head);

    // Arms (deltoid is part of upper arm so it moves naturally with the shoulder!)
    this.armL.position.set(-SHOULDER_X, SHOULDER_Y, 0);
    this.armL.add(this.trackBody(new THREE.Mesh(geos.upperL, tm.cloth)));
    this.foreL.position.set(0, -UPPER_LEN, 0);
    this.foreL.add(this.trackBody(new THREE.Mesh(geos.foreLCloth, tm.cloth)), this.trackBody(new THREE.Mesh(geos.foreLGear, tm.gear)));
    this.armL.add(this.foreL);

    this.armR.position.set(SHOULDER_X, SHOULDER_Y, 0);
    this.armR.add(this.trackBody(new THREE.Mesh(geos.upperR, tm.cloth)));
    this.foreR.position.set(0, -UPPER_LEN, 0);
    this.foreR.add(this.trackBody(new THREE.Mesh(geos.foreRCloth, tm.cloth)), this.trackBody(new THREE.Mesh(geos.foreRGear, tm.gear)));
    this.armR.add(this.foreR);

    this.torso.add(this.armL, this.armR);

    // Per-weapon 3rd-person firearm + per-bot crossed-plane muzzle flash
    this.weaponId = initialWeapon;
    this.weaponSpec = getBotWeapon(initialWeapon);
    this.gun = new THREE.Group();
    this.gunProcMesh = new THREE.Mesh(this.weaponSpec.geo, mats.weapon);
    this.gun.add(this.gunProcMesh);
    this.gun.position.set(GUN_X, GUN_Y, GUN_Z);
    this.torso.add(this.gun);

    this.flashMat = new THREE.MeshBasicMaterial({
      map: getBotTextures().flash,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flash = new THREE.Mesh(mats.flashGeo, this.flashMat);
    this.flash.position.copy(this.weaponSpec.muzzle);
    this.flash.visible = false;
    // Parenting flash to gun ensures it tracks aim pitch, crouch, and recoil automatically!
    this.gun.add(this.flash);

    this.captureRigBase();

    if (echo) {
      this.shadow.visible = false;
      this.ready = Promise.resolve();
      return;
    }
    // Stream high-detail rigged PBR character & GLB weapon asynchronously (instant procedural fallback)
    const pChar = loadSkinnedCharacter(team, look).then((cached) => {
      if (this.disposed || !cached) return;
      this.skinned = new SkinnedBotRig(cached);
      this.root.add(this.skinned.root);
      for (let i = 0; i < this.procMeshes.length; i++) {
        this.procMeshes[i].visible = false;
      }
      let pSocket: Promise<void> | undefined;
      if (this.skinned.weaponSocket) {
        pSocket = this.enableSocketWeaponMode();
      }
      if (this.rag.ready) {
        this.skinned.suspendForRagdoll();
        this.ragPoseDirty = true;
        this.skinned.applyFromRagdoll(this.rag, this.group.position.x, this.group.position.z);
      }
      const { operator } = this.skinned;
      const pFar = farSoldier(cached, () => operator.shownParts(), operator.skeleton).then((geo) => {
        if (geo && !this.disposed) operator.addOnePiece(geo);
      });
      return Promise.all([pSocket, pFar]).then(() => undefined);
    });
    const pWep = this.ensureWeaponGlb(initialWeapon);
    this.ready = Promise.all([pChar, pWep]).then(() => undefined);
  }

  /**
   * Switch `this.gun` from procedural torso mounting onto `OperatorRig`'s exact
   * `WeaponSocket` under `RightHand` so fingers lock onto trigger/rail/mag to 0.002 mm!
   */
  private enableSocketWeaponMode(): Promise<void> {
    const sock = this.skinned?.weaponSocket;
    if (!sock || this.socketWeaponMode) return Promise.resolve();
    this.socketWeaponMode = true;

    // Clear any torso-scaled world LOD2 clones loaded before modular rig resolved
    this.gunGlbNodes.forEach((node, id) => {
      unregisterWorldWeaponClone(id, node);
      node.removeFromParent();
    });
    this.gunGlbNodes.clear();

    if (this.gunAttached) {
      this.gun.position.set(0, 0, 0);
      this.gun.rotation.set(0, 0, 0);
      sock.add(this.gun);
    }
    this.syncSocketWeaponOffsets();
    this.refreshWeaponVisual();
    return this.ensureWeaponGlb(this.weaponId);
  }

  private syncSocketWeaponOffsets(): void {
    if (!this.socketWeaponMode) {
      this.gunProcMesh.position.set(0, 0, 0);
      this.flash.position.copy(this.weaponSpec.muzzle);
      return;
    }
    const fit = WEAPON_3D_CONFIGS[this.weaponId].socketFit;
    // Placeholder origin is the grip centre; the socket origin is the top of the grip.
    this.gunProcMesh.position.set(0, -0.035, 0);
    this.flash.position.set(fit.muzzleSocket[0], fit.muzzleSocket[1], fit.muzzleSocket[2]);
  }

  private async ensureWeaponGlb(id: WeaponId): Promise<void> {
    if (this.gunGlbNodes.has(id)) {
      this.refreshWeaponVisual();
      return;
    }
    const useSocket = this.socketWeaponMode;
    const tpl = useSocket ? await loadWeaponSocketLod(id) : await loadWorldWeaponGlb(id);
    if (this.disposed || !tpl) return;
    // Guard against async race where socketWeaponMode flipped mid-await
    if (useSocket !== this.socketWeaponMode) return;
    if (!this.gunGlbNodes.has(id)) {
      const inst = tpl.clone(true);
      registerWorldWeaponClone(id, inst);
      this.gun.add(inst);
      this.gunGlbNodes.set(id, inst);
      if (useSocket) {
        this.skinned?.registerSocketWeapon(id, inst);
      }
    }
    this.refreshWeaponVisual();
  }

  private refreshWeaponVisual(): void {
    let hasGlb = false;
    this.gunGlbNodes.forEach((node, wid) => {
      const active = wid === this.weaponId;
      node.visible = active;
      if (active) hasGlb = true;
    });
    this.gunProcMesh.visible = !hasGlb;
  }

  private captureRigBase(): void {
    const nodes: THREE.Object3D[] = [
      this.hips,
      this.spine,
      this.torso,
      this.head,
      this.armL,
      this.armR,
      this.foreL,
      this.foreR,
      this.thighL,
      this.thighR,
      this.shinL,
      this.shinR,
      this.footL,
      this.footR,
      this.gun,
    ];
    this.rigBase = nodes.map((n) => ({
      n,
      x: n.position.x,
      y: n.position.y,
      z: n.position.z,
    }));
  }

  private restoreRigOffsets(): void {
    if (!this.gunAttached) {
      const targetParent = this.socketWeaponMode && this.skinned?.weaponSocket
        ? this.skinned.weaponSocket
        : this.torso;
      targetParent.add(this.gun);
      this.gunAttached = true;
    }
    for (let i = 0; i < this.rigBase.length; i++) {
      const b = this.rigBase[i];
      if (this.socketWeaponMode && b.n === this.gun) continue;
      b.n.position.set(b.x, b.y, b.z);
    }
    if (this.socketWeaponMode) {
      this.gun.position.set(0, 0, 0);
      this.gun.rotation.set(0, 0, 0);
      this.syncSocketWeaponOffsets();
    }
  }

  /** Swap 3rd-person weapon mesh when bot loadout differs from initial default. */
  private syncWeapon(id?: WeaponId): void {
    if (!id || id === this.weaponId) return;
    this.weaponId = id;
    this.weaponSpec = getBotWeapon(id);
    this.gunProcMesh.geometry = this.weaponSpec.geo;
    this.syncSocketWeaponOffsets();
    this.refreshWeaponVisual();
    if (!this.echo) void this.ensureWeaponGlb(id);
  }

  /** One piece from afar, all his parts close up. */
  private setSimple(p: BotPose): void {
    const far = (p.camDist ?? 0) / Math.max(1, p.zoom ?? 1) > (p.simpleDist ?? 1e6) + (this.simple ? -1 : 1);
    const now = this.skinned?.operator.setSimple(far) ?? false;
    if (now === this.simple) return;
    this.simple = now;
    this.gunGlbNodes.forEach((node) => node.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const full = (mesh.userData.full ??= mesh.geometry) as THREE.BufferGeometry;
      if (!now) mesh.geometry = full;
      else void simpler(full, 0.16, 0.05).then((geo) => {
        if (geo && this.simple && !this.disposed) mesh.geometry = geo;
      });
    }));
  }

  /** World-space position of the rifle barrel tip, for accurate tracer spawn. */
  getMuzzleWorldPos(out: { x: number; y: number; z: number }): boolean {
    if (!this.gunAttached || !this.group.visible) return false;
    if (this.lastSkipDetail) {
      const yaw = this.root.rotation.y;
      out.x = this.group.position.x - Math.sin(yaw) * 0.55;
      out.y = this.group.position.y + 1.32;
      out.z = this.group.position.z - Math.cos(yaw) * 0.55;
      return true;
    }
    this.gun.updateWorldMatrix(true, false);
    if (this.socketWeaponMode) {
      const mz = WEAPON_3D_CONFIGS[this.weaponId].socketFit.muzzleSocket;
      tmpV1.set(mz[0], mz[1], mz[2]).applyMatrix4(this.gun.matrixWorld);
    } else {
      tmpV1.copy(this.weaponSpec.muzzle).applyMatrix4(this.gun.matrixWorld);
    }
    out.x = tmpV1.x;
    out.y = tmpV1.y;
    out.z = tmpV1.z;
    return true;
  }

  /** Current world-space centre of a fallen corpse (ragdoll pelvis), for frustum culling & blast LOS. */
  getCorpseCenter(out: { x: number; y: number; z: number }): boolean {
    if (!this.rag.ready) return false;
    out.x = this.rag.x[RG_PELVIS];
    out.y = this.rag.y[RG_PELVIS];
    out.z = this.rag.z[RG_PELVIS];
    return true;
  }

  /**
   * Shove a fallen body with an explosion. Returns true when the blast actually
   * reached the corpse. Living bots return false — their motion is the AI
   * controller's job, not the ragdoll's.
   */
  blastKick(cx: number, cy: number, cz: number, radius: number, power: number): boolean {
    if (!this.rag.ready) return false;
    if (this.rag.blast(cx, cy, cz, radius, power) <= 0) return false;
    this.ragPoseDirty = true;

    /* A rifle that already slipped out of the hand rides the same shockwave (even if previously settled!). */
    if (!this.gunAttached) {
      const gx = this.group.position.x + this.gunPos.x - cx;
      const gz = this.group.position.z + this.gunPos.z - cz;
      const d = Math.hypot(gx, gz);
      if (d < radius) {
        const f = (1 - d / radius) * power * 0.55;
        const inv = d > 1e-3 ? 1 / d : 0;
        this.gunVel.x += gx * inv * f;
        this.gunVel.z += gz * inv * f;
        this.gunVel.y += f * 0.5;
        this.gunSettled = false;
      }
    }
    return true;
  }

  /** Update pose from simulation state. */
  apply(p: BotPose): void {
    this.syncWeapon(p.weapon);
    const moveX = p.x - this.lastX;
    const moveZ = p.z - this.lastZ;
    this.lastX = p.x;
    this.lastZ = p.z;
    /* The ragdoll and the dropped rifle solve in world space, so a body's group
       drops back to y = 0 once the ragdoll has been seeded from the live pose. */
    this.group.position.set(p.x, p.dead && this.rag.ready ? 0 : (p.y ?? 0), p.z);

    if (p.dead) {
      this.setSimple(p);
      this.applyDeath(p);
      return;
    }

    // Safety guard: if transitioning back to alive without an explicit reset(), restore rig cleanly
    if (this.wasDead || this.rag.ready) {
      this.reset();
      this.group.position.set(p.x, p.y ?? 0, p.z);
    }

    this.root.rotation.set(0, p.yaw, 0);
    this.root.position.set(0, 0, 0);
    this.shadow.position.set(0, 0.012, 0);
    this.shadow.scale.set(1, 1, 1);
    this.group.visible = true;

    if (p.skipDetail) {
      // SkinnedMesh sets frustumCulled=false, so hide root explicitly to submit 0 GPU draw calls offscreen!
      // Keep group.visible=true so getMuzzleWorldPos() fast-path still emits incoming tracers accurately.
      this.root.visible = false;
      this.shadow.visible = false;
      this.prevYaw = p.yaw;
      this.lastSkipDetail = true;
      this.flash.visible = false;
      return;
    }
    this.root.visible = true;
    this.shadow.visible = !this.echo;
    this.lastSkipDetail = false;
    this.setSimple(p);

    /* ---- Fast path: Baked 20-clip V9 OperatorAnimator + WeaponSocket ---- */
    if (this.skinned?.animator && this.socketWeaponMode) {
      const farDist = p.farDetailDist ?? 20;
      const isFar = farDist <= 0 || (p.camDist !== undefined && p.camDist > farDist);
      this.skinned.setFarDetail(isFar);

      const ai = this.animInputScratch;
      ai.consoleHand = p.consoleHand;
      ai.dt = p.dt ?? 0;
      ai.yaw = p.yaw;
      ai.pitch = p.pitch;
      ai.crouch = Math.max(0, Math.min(1, p.crouch));
      ai.speed = p.speed ?? Math.max(0, Math.min(1, p.move)) * 3.2;
      ai.velX = p.velX ?? 0;
      ai.velZ = p.velZ ?? 0;
      ai.weapon = this.weaponId;
      ai.reloading = p.reloading === true;
      ai.reloadProgress = p.reloadProgress ?? 0;
      ai.firing = p.firing > 0 ? p.firing : 0;
      ai.hitFlinch = p.hitFlinch ?? 0;
      ai.blinded = p.blinded ?? 0;
      ai.farDetail = isFar;
      ai.moveX = moveX;
      ai.moveZ = moveZ;
      ai.aiming = p.aiming === true;

      this.skinned.applyAnimated(ai);
      this.prevYaw = p.yaw;

      this.flash.visible = p.firing > 0 && this.weaponId !== 7;
      if (p.firing > 0) {
        const s = 0.72 + p.firing * 0.62;
        this.flash.scale.set(s, s, s);
        this.flash.rotation.z = Math.random() * TAU;
        this.flashMat.opacity = 0.5 + p.firing * 0.48;
      }
      return;
    }

    const crouch = Math.max(0, Math.min(1, p.crouch));
    const move = Math.max(0, Math.min(1, p.move));
    const speed = p.speed ?? move * 3.2;

    /* ---- directional velocity decomposition (forward vs lateral strafe) ---- */
    let fwdDot = 1;
    let strafeFrac = 0;
    if (p.velX !== undefined && p.velZ !== undefined && speed > 0.15) {
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const fwdSpd = p.velX * fx + p.velZ * fz;
      const latSpd = p.velX * rx + p.velZ * rz;
      fwdDot = fwdSpd / speed;
      strafeFrac = latSpd / speed;
    }

    const run = Math.max(0, Math.min(1, (speed - 2.2) / 2.6));
    const stepLen = Math.min(1.02, 0.28 + 0.2 * speed);
    const legLen = THIGH_LEN + SHIN_LEN;
    const gaitW = Math.min(1, move / 0.18);

    // Reverse stride when backpedaling, dampen forward kick when strafing laterally
    const dirSign = fwdDot < -0.25 ? -1 : 1;
    const fwdWeight = Math.max(0.32, Math.abs(fwdDot));
    const amp =
      Math.asin(Math.min(0.75, stepLen / (2 * legLen))) *
      (1 - crouch * 0.65) *
      fwdWeight *
      dirSign;

    const cyc = (((p.phase / TAU) % 1) + 1) % 1;
    const legR = gaitLeg(cyc, amp, run, crouch, gaitW, false, scratchLegR);
    const legL = gaitLeg((cyc + 0.5) % 1, amp, run, crouch, gaitW, true, scratchLegL);

    /* ---- hip height solved from the stance leg ------------------------ */
    const solvedY = Math.max(legL.drop, legR.drop);
    const hipY = Math.max(0.38, Math.min(HIP_Y + 0.02, solvedY));
    const hipDev = hipY - HIP_Y;

    const strideNow = gaitW;
    const swayX = 0.022 * Math.sin(TAU * cyc) * strideNow;
    const pelvisList = 0.065 * Math.sin(TAU * cyc + Math.PI / 2) * strideNow;

    // Bladed combat stance when aiming (left shoulder slightly forward, right back)
    const stanceBlade = p.aiming ? -0.24 : -0.14;
    const pelvisYaw = stanceBlade + 0.065 * Math.sin(TAU * cyc) * strideNow * fwdWeight;

    const hipBack = crouch * 0.045;
    this.hips.position.set(swayX, hipY, hipBack);
    this.hips.rotation.set(0, pelvisYaw, pelvisList);

    // Keep thighs seated in their hip sockets (small stance width, zero detachment gap!)
    const stanceWide = crouch * 0.015;
    this.thighL.position.set(-HIP_X - stanceWide, 0, 0);
    this.thighR.position.set(HIP_X + stanceWide, 0, 0);

    // Lateral strafe hip abduction + counter-roll against pelvisList so legs stay grounded
    const strafeStep = Math.sin(TAU * cyc) * strafeFrac * strideNow * 0.24;
    const idleSpread = (1 - strideNow) * 0.045;
    this.thighL.rotation.set(legL.hip, 0, -pelvisList - idleSpread + strafeStep);
    this.thighR.rotation.set(legR.hip, 0, -pelvisList + idleSpread + strafeStep);
    this.shinL.rotation.set(-legL.knee, 0, 0);
    this.shinR.rotation.set(-legR.knee, 0, 0);
    this.footL.rotation.set(-legL.ankle, -0.08 * (1 - strideNow), 0);
    this.footR.rotation.set(-legR.ankle, 0.08 * (1 - strideNow), 0);

    /* ---- trunk, crouch lean, strafe bank & hit flinch ----------------- */
    const pitch = Math.max(-0.85, Math.min(0.85, p.pitch));
    const flinch = Math.max(0, Math.min(1, p.hitFlinch ?? 0));
    const flinchKick = Math.sin(flinch * Math.PI) * 0.24;

    const counterYaw = -pelvisYaw * 0.85;
    const trunkYaw = pelvisYaw + counterYaw;
    const strafeBank = -strafeFrac * strideNow * 0.09;

    // Compact tactical crouch leans spine + thorax forward so head ducks below 1.20 m brick
    this.spine.rotation.set(
      -crouch * 0.62 + pitch * 0.14 + flinchKick * 0.5,
      counterYaw * 0.4,
      -pelvisList * 0.35 + strafeBank * 0.5,
    );
    this.torso.rotation.set(
      -crouch * 0.26 + pitch * 0.32 + flinchKick * 0.5,
      counterYaw * 0.6,
      -pelvisList * 0.35 + strafeBank * 0.5,
    );

    // Head stays level on target, leads turns slightly, and snaps slightly on hit flinch
    let dy = p.yaw - this.prevYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.prevYaw = p.yaw;
    const lead = Math.max(-0.34, Math.min(0.34, dy * 5.5));
    const blind = Math.max(0, Math.min(1, p.blinded ?? 0));
    const blindEase = blind * blind * (3 - 2 * blind);
    this.head.rotation.set(
      crouch * 0.8 + pitch * 0.45 + flinchKick * 0.8 - blindEase * 0.22,
      -trunkYaw * 0.85 + lead + blindEase * 0.36,
      -pelvisList * 0.3 - strafeBank * 0.6 + blindEase * 0.14,
    );

    /* ---- rifle pose & recoil / reload --------------------------------- */
    const recoil = p.firing > 0 ? p.firing : 0;
    const reloadArc = p.reloading ? Math.sin(Math.max(0, Math.min(1, p.reloadProgress ?? 0)) * Math.PI) : 0;
    const breath = Math.sin(p.phase * 0.5) * 0.004 * (1 - strideNow);

    // Keep weapon horizontal and pointed downrange even during deep crouch
    const gunPitch = crouch * 0.86 + pitch * 0.52 + recoil * 0.14 - reloadArc * 0.26 - blindEase * 0.32;
    const gunYaw = -trunkYaw - blindEase * 0.18;
    const gunRoll = reloadArc * 0.36 + blindEase * 0.26;

    const gunDx = this.skinned ? SKINNED_GUN_DX : 0;
    const gunDy = this.skinned ? SKINNED_GUN_DY : 0;
    const gunDz = this.skinned ? SKINNED_GUN_DZ : 0;

    this.gun.position.set(
      GUN_X + gunDx - reloadArc * 0.03 + blindEase * 0.035,
      GUN_Y + gunDy + breath - hipDev * 0.06 - reloadArc * 0.04 - blindEase * 0.055,
      GUN_Z + gunDz + recoil * 0.032 + blindEase * 0.025,
    );
    this.gun.rotation.set(gunPitch, gunYaw, gunRoll);

    /* ---- real-time 2-bone arm IK (hands locked to weapon or shielding eyes!) ---- */
    if (this.skinned) {
      const farDist = p.farDetailDist ?? 20;
      const isFar = farDist <= 0 || (p.camDist !== undefined && p.camDist > farDist);
      this.skinned.setFarDetail(isFar);

      // Update ONLY ancestor chain up to gun (and head if blinded) instead of full 60-node hierarchy!
      this.gun.updateWorldMatrix(true, false);
      vGripRWorld.copy(this.weaponSpec.grip).applyMatrix4(this.gun.matrixWorld);
      vGripLWorld
        .copy(this.weaponSpec.support)
        .lerp(this.weaponSpec.mag, reloadArc * 0.92);
      // Cradle gloved support palm slightly beneath the handguard rail (0 mm when grabbing mag)
      vGripLWorld.y -= 0.024 * (1 - reloadArc);
      vGripLWorld.applyMatrix4(this.gun.matrixWorld);
      if (blindEase > 0.01) {
        this.head.updateWorldMatrix(true, false);
        // Shield CT smoked goggles cleanly (-0.225 m clears protruding goggle lens at -0.185 m!)
        tmpV1.set(0.02, 0.035, -0.225).applyMatrix4(this.head.matrixWorld);
        vGripLWorld.lerp(tmpV1, blindEase);
      }

      const sp = this.skinnedPoseScratch;
      sp.yaw = p.yaw;
      sp.pitch = pitch;
      sp.crouch = crouch;
      sp.move = move;
      sp.hipY = hipY;
      sp.hipX = swayX;
      sp.hipZ = hipBack;
      sp.pelvisYaw = pelvisYaw;
      sp.pelvisList = pelvisList;
      sp.spinePitch = this.spine.rotation.x;
      sp.spineYaw = this.spine.rotation.y;
      sp.spineRoll = this.spine.rotation.z;
      sp.torsoPitch = this.torso.rotation.x;
      sp.torsoYaw = this.torso.rotation.y;
      sp.torsoRoll = this.torso.rotation.z;
      sp.headPitch = this.head.rotation.x;
      sp.headYaw = this.head.rotation.y;
      sp.headRoll = this.head.rotation.z;
      sp.legLHip = legL.hip;
      sp.legLKnee = legL.knee;
      sp.legLAnkle = legL.ankle;
      sp.legLSpread = -pelvisList - idleSpread + strafeStep;
      sp.legRHip = legR.hip;
      sp.legRKnee = legR.knee;
      sp.legRAnkle = legR.ankle;
      sp.legRSpread = -pelvisList + idleSpread + strafeStep;
      sp.blinded = blindEase;
      sp.farDetail = isFar;
      this.skinned.applyLiving(sp);
    } else {
      // Transform weapon grip & support anchors directly into torso space
      this.gun.updateMatrix();
      vIkGripR.copy(this.weaponSpec.grip).applyMatrix4(this.gun.matrix);
      vIkGripL
        .copy(this.weaponSpec.support)
        .lerp(this.weaponSpec.mag, reloadArc * 0.92)
        .applyMatrix4(this.gun.matrix);
      if (blindEase > 0.01) {
        // Smoothly lift left gloved hand straight in front of actual visor/eyes while blinded!
        this.group.updateMatrixWorld(true);
        tmpV1.set(0.02, 0.03, -0.175).applyMatrix4(this.head.matrixWorld);
        this.torso.worldToLocal(tmpV1);
        vIkGripL.lerp(tmpV1, blindEase);
      }

      solveArmRealtime(
        SHOULDER_X,
        SHOULDER_Y,
        vIkGripR,
        0.88,
        -0.62,
        0.34,
        1,
        this.armR,
        this.foreR,
      );
      solveArmRealtime(
        -SHOULDER_X,
        SHOULDER_Y,
        vIkGripL,
        -0.88,
        -0.62 + blindEase * 0.85,
        0.34 - blindEase * 0.55,
        -1,
        this.armL,
        this.foreL,
      );
    }

    /* ---- per-bot crossed-plane muzzle flash --------------------------- */
    this.flash.visible = p.firing > 0 && this.weaponId !== 7;
    if (p.firing > 0) {
      const s = 0.72 + p.firing * 0.62;
      this.flash.scale.set(s, s, s);
      this.flash.rotation.z = Math.random() * TAU;
      this.flashMat.opacity = 0.5 + p.firing * 0.48;
    }
  }

  /* -------------------------------------------------------------- death */

  private applyDeath(p: BotPose): void {
    const t = p.deathT;
    if (t >= 6.0) {
      this.group.visible = false;
      this.flash.visible = false;
      return;
    }
    const head = p.deathHeadshot === true;

    if (!this.rag.ready) {
      this.seedRagdoll(p, head);
      this.group.position.y = 0;
      this.prevDeathT = 0;
      this.floorLift = 0;
      this.ragPoseDirty = true;
      this.wasDead = true;
    }

    const dt = Math.max(0, Math.min(0.08, t - this.prevDeathT));
    this.prevDeathT = t;

    const wasSettled = this.rag.settled;
    this.rag.advance(dt, SOLIDS);
    if (!wasSettled || !this.rag.settled) this.ragPoseDirty = true;

    // Offscreen dead corpse: keep physics advancing & weapon releasing cleanly, but skip GPU skinning/draw calls!
    const offscreenDead = p.skipDetail === true && !this.gunAttached && t > 0.25;
    if (offscreenDead) {
      if (!this.gunSettled && dt > 0) this.stepDroppedGun(dt);
      this.root.visible = false;
      this.shadow.visible = false;
      this.flash.visible = false;
      this.group.visible = true;
      return;
    }

    this.root.visible = true;
    if (this.ragPoseDirty) {
      this.root.position.set(0, 0, 0);
      this.root.quaternion.identity();
      this.poseFromRagdoll();

      /* Exact visible-body floor clearance (excludes dropped gun & flash), gently
         damped and capped so fallen boots never sink through the arena floor. */
      this.corpseFloor = supportTop(
        solidsNear(SOLIDS, this.rag.x[RG_PELVIS], this.rag.z[RG_PELVIS]),
        this.rag.x[RG_PELVIS],
        this.rag.z[RG_PELVIS],
        0.05,
        this.rag.y[RG_PELVIS] + 0.1,
      );
      const floorDepth = this.skinned
        ? this.skinned.getFloorDepth(this.corpseFloor)
        : this.bodyFloorDepth();
      const targetLift = Math.min(0.11, Math.max(0, -floorDepth));
      this.floorLift += (targetLift - this.floorLift) * (dt > 0 ? 1 - Math.exp(-16 * dt) : 1);
      if (this.rag.settled && Math.abs(targetLift - this.floorLift) < 1e-4) {
        this.floorLift = targetLift;
        this.ragPoseDirty = false;
      }
    }
    this.root.position.y = this.floorLift;

    /* ---- dropped rifle simulation (coupled to the releasing hand!) ---- */
    const detachDelay = this.deathImpulseCached >= 3.0 ? 0.045 : 0.14;
    if (this.gunAttached && t > detachDelay) {
      this.group.updateMatrixWorld(true);
      this.gun.getWorldPosition(this.gunPos);
      this.gun.getWorldQuaternion(this.gunQuat);
      this.group.add(this.gun);
      this.gunPos.x -= this.group.position.x;
      this.gunPos.z -= this.group.position.z;
      this.gun.position.copy(this.gunPos);
      this.gun.quaternion.copy(this.gunQuat);
      this.gunAttached = false;
      this.gunSettled = false;

      // Inherit the releasing right hand's real ragdoll velocity; heavy-caliber kills
      // jar the rifle loose harder with extra directional shock & tumble spin.
      this.rag.getVel(RG_HAND_R, tmpV1);
      const sideX = Math.cos(p.yaw);
      const sideZ = -Math.sin(p.yaw);
      const heavyShock = Math.max(0, this.deathImpulseCached - 2.0);
      const handShare = heavyShock > 0 ? 0.82 : 0.62;
      const shockPush = heavyShock * 0.34;
      const spinMult = 1 + heavyShock * 0.28;
      this.gunVel.set(
        tmpV1.x * handShare + this.deathDirX * shockPush + sideX * (0.22 + heavyShock * 0.12) + (Math.random() - 0.5) * 0.2,
        Math.max(-0.4, Math.min(1.65, tmpV1.y * 0.48 + 0.12 + heavyShock * 0.16)),
        tmpV1.z * handShare + this.deathDirZ * shockPush + sideZ * (0.22 + heavyShock * 0.12) + (Math.random() - 0.5) * 0.2,
      );
      this.gunAng.set(
        (Math.random() - 0.5) * 2.2 * spinMult,
        (Math.random() - 0.5) * 2.6 * spinMult,
        (Math.random() < 0.5 ? 1 : -1) * (2.4 + Math.random() * 1.4) * spinMult,
      );
    }

    if (!this.gunAttached && !this.gunSettled && dt > 0) {
      this.stepDroppedGun(dt);
    }

    this.flash.visible = false;

    // Track soft contact shadow smoothly beneath the fallen chest/pelvis midpoint
    const midX = 0.5 * (this.rag.x[RG_CHEST] + this.rag.x[RG_PELVIS]) - this.group.position.x;
    const midZ = 0.5 * (this.rag.z[RG_CHEST] + this.rag.z[RG_PELVIS]) - this.group.position.z;
    this.shadow.position.set(midX, this.corpseFloor + 0.012, midZ);
    this.shadow.scale.set(1.65, 1.35, 1);
    this.shadow.visible = true;

    // Gentle sink out during the last 0.6 s of ELIMINATION corpse lifetime (no sudden pop)
    if (t > 5.4) {
      const fade = Math.min(1, (t - 5.4) / 0.6);
      this.root.position.y = this.floorLift - fade * 0.38;
      if (!this.gunAttached) this.gun.position.y = Math.max(-0.2, this.gunPos.y - fade * 0.25);
      this.shadow.visible = fade < 0.8;
    }
    this.group.visible = t < 6.0;
  }

  /** Height of the floor the fallen body lies on. */
  private corpseFloor = 0;

  /** Lowest Y among visible body segment meshes relative to that floor (non-positive). */
  private bodyFloorDepth(): number {
    this.group.updateMatrixWorld(true);
    let minY = this.corpseFloor;
    for (let i = 0; i < this.bodyMeshes.length; i++) {
      const e = this.bodyMeshes[i].matrixWorld.elements;
      const s = this.bodySamples[i];
      for (let j = 0; j < s.length; j += 3) {
        const wy = e[1] * s[j] + e[5] * s[j + 1] + e[9] * s[j + 2] + e[13];
        if (wy < minY) minY = wy;
      }
    }
    return minY - this.corpseFloor;
  }

  private stepDroppedGun(dt: number): void {
    const restY = this.weaponSpec.restHalfWidth;
    const prevY = this.gunPos.y;
    this.gunVel.y -= 13.8 * dt;
    this.gunPos.x += this.gunVel.x * dt;
    this.gunPos.y += this.gunVel.y * dt;
    this.gunPos.z += this.gunVel.z * dt;

    if (this.gunPos.y > CEILING_Y - restY) {
      this.gunPos.y = CEILING_Y - restY;
      if (this.gunVel.y > 0) this.gunVel.y *= -0.35;
    }

    // Keep dropped rifle out of walls with shortest-axis push-out + brick-top support
    const wx = this.group.position.x + this.gunPos.x;
    const wz = this.group.position.z + this.gunPos.z;
    const r = 0.14;
    let supportY = 0;
    const solids = solidsNear(SOLIDS, wx, wz);
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (wx + r <= s.minX || wx - r >= s.maxX || wz + r <= s.minZ || wz - r >= s.maxZ) continue;
      if (s.maxY < CEILING_Y - 0.25 && prevY - restY >= s.maxY - 0.08 && this.gunPos.y - restY <= s.maxY) {
        if (s.maxY > supportY) supportY = s.maxY;
        continue;
      }
      if (this.gunPos.y - restY > s.maxY || this.gunPos.y + restY < s.minY) continue;
      const pL = wx + r - s.minX;
      const pR = s.maxX - (wx - r);
      const pB = wz + r - s.minZ;
      const pF = s.maxZ - (wz - r);
      const m = Math.min(pL, pR, pB, pF);
      // Shallower from above than from any side: it is a floor, not a wall.
      if (s.maxY - (this.gunPos.y - restY) < m) {
        supportY = Math.max(supportY, s.maxY);
        continue;
      }
      if (m === pL) { this.gunPos.x -= pL; this.gunVel.x = -Math.abs(this.gunVel.x) * 0.35; }
      else if (m === pR) { this.gunPos.x += pR; this.gunVel.x = Math.abs(this.gunVel.x) * 0.35; }
      else if (m === pB) { this.gunPos.z -= pB; this.gunVel.z = -Math.abs(this.gunVel.z) * 0.35; }
      else { this.gunPos.z += pF; this.gunVel.z = Math.abs(this.gunVel.z) * 0.35; }
    }

    const floorY = supportY + restY;
    if (this.gunPos.y <= floorY) {
      this.gunPos.y = floorY;
      if (Math.abs(this.gunVel.y) > 0.6) {
        this.gunVel.y *= -0.22;
      } else {
        this.gunVel.y = 0;
      }
      const drag = Math.exp(-9 * dt);
      this.gunVel.x *= drag;
      this.gunVel.z *= drag;
      this.gunAng.multiplyScalar(Math.exp(-10 * dt));

      // Gently lie flat on its side once on the floor (true YXZ yaw denominator avoids ±90° snap at roll = π/2!)
      const yaw = Math.atan2(
        2 * (this.gunQuat.y * this.gunQuat.w + this.gunQuat.x * this.gunQuat.z),
        1 - 2 * (this.gunQuat.x * this.gunQuat.x + this.gunQuat.y * this.gunQuat.y),
      );
      tmpEuler.set(0, yaw, Math.PI / 2, 'YXZ');
      qTmp.setFromEuler(tmpEuler);
      this.gunQuat.slerp(qTmp, 1 - Math.exp(-12 * dt));

      if (this.gunVel.lengthSq() < 0.002 && this.gunAng.lengthSq() < 0.02) {
        this.gunQuat.copy(qTmp);
        this.gunSettled = true;
      }
    } else {
      tmpEuler.set(this.gunAng.x * dt, this.gunAng.y * dt, this.gunAng.z * dt);
      qTmp.setFromEuler(tmpEuler);
      this.gunQuat.multiply(qTmp).normalize();
    }

    this.gun.position.copy(this.gunPos);
    this.gun.quaternion.copy(this.gunQuat);
  }

  /** Snapshot the living 15-joint world pose into the Verlet ragdoll. */
  private seedRagdoll(p: BotPose, headshot: boolean): void {
    this.group.updateMatrixWorld(true);

    const flat = seedFlat;
    if (this.skinned) {
      this.skinned.captureRagdollSeed(flat);
      this.skinned.suspendForRagdoll();
    } else {
      const put = (i: number, v: THREE.Vector3): void => {
        flat[i * 3] = v.x;
        flat[i * 3 + 1] = v.y;
        flat[i * 3 + 2] = v.z;
      };

      this.hips.getWorldPosition(tmpV1);
      put(RG_PELVIS, tmpV1);

      // Chest particle sits at mid-upper thorax (between shoulders)
      this.torso.getWorldPosition(tmpV1);
      this.torso.getWorldQuaternion(tmpQ1);
      tmpV2.set(0, 0.2, 0).applyQuaternion(tmpQ1);
      put(RG_CHEST, tmpV3.copy(tmpV1).add(tmpV2));

      this.head.getWorldPosition(tmpV1);
      put(RG_HEAD, tmpV1);

      this.armL.getWorldPosition(tmpV1);
      put(RG_SHOULDER_L, tmpV1);
      this.armR.getWorldPosition(tmpV1);
      put(RG_SHOULDER_R, tmpV1);

      this.foreL.getWorldPosition(tmpV1);
      put(RG_ELBOW_L, tmpV1);
      this.foreR.getWorldPosition(tmpV1);
      put(RG_ELBOW_R, tmpV1);

      this.foreL.getWorldQuaternion(tmpQ1);
      this.foreL.getWorldPosition(tmpV1);
      tmpV2.set(0, -FORE_LEN, 0).applyQuaternion(tmpQ1);
      put(RG_HAND_L, tmpV3.copy(tmpV1).add(tmpV2));

      this.foreR.getWorldQuaternion(tmpQ1);
      this.foreR.getWorldPosition(tmpV1);
      tmpV2.set(0, -FORE_LEN, 0).applyQuaternion(tmpQ1);
      put(RG_HAND_R, tmpV3.copy(tmpV1).add(tmpV2));

      this.thighL.getWorldPosition(tmpV1);
      put(RG_HIP_L, tmpV1);
      this.thighR.getWorldPosition(tmpV1);
      put(RG_HIP_R, tmpV1);

      this.shinL.getWorldPosition(tmpV1);
      put(RG_KNEE_L, tmpV1);
      this.shinR.getWorldPosition(tmpV1);
      put(RG_KNEE_R, tmpV1);

      this.footL.getWorldPosition(tmpV1);
      put(RG_FOOT_L, tmpV1);
      this.footR.getWorldPosition(tmpV1);
      put(RG_FOOT_R, tmpV1);
    }

    const initFwdX = -Math.sin(p.yaw);
    const initFwdZ = -Math.cos(p.yaw);
    const initRightX = Math.cos(p.yaw);
    const initRightZ = -Math.sin(p.yaw);
    this.rag.seed(flat, initFwdX, initFwdZ);

    /* ---- natural loss-of-balance topple & varied death momentum ------- */
    // Running momentum carries more strongly in the upper body than the planted
    // feet, producing a real stumbling pivot instead of collapsing straight down.
    const mvX = p.velX ?? 0;
    const mvZ = p.velZ ?? 0;
    this.rag.kick(RG_CHEST, mvX * 0.85, 0, mvZ * 0.85);
    this.rag.kick(RG_HEAD, mvX * 0.9, 0, mvZ * 0.9);
    this.rag.kick(RG_SHOULDER_L, mvX * 0.85, 0, mvZ * 0.85);
    this.rag.kick(RG_SHOULDER_R, mvX * 0.85, 0, mvZ * 0.85);
    this.rag.kick(RG_PELVIS, mvX * 0.65, 0, mvZ * 0.65);
    this.rag.kick(RG_HIP_L, mvX * 0.6, 0, mvZ * 0.6);
    this.rag.kick(RG_HIP_R, mvX * 0.6, 0, mvZ * 0.6);
    this.rag.kick(RG_KNEE_L, mvX * 0.42, 0, mvZ * 0.42);
    this.rag.kick(RG_KNEE_R, mvX * 0.42, 0, mvZ * 0.42);
    this.rag.kick(RG_FOOT_L, mvX * 0.18, 0, mvZ * 0.18);
    this.rag.kick(RG_FOOT_R, mvX * 0.18, 0, mvZ * 0.18);

    // Direction away from the killing shot
    const wx = p.x - (p.deathFromX ?? p.x);
    const wz = p.z - (p.deathFromZ ?? p.z - 1);
    const wl = Math.hypot(wx, wz);
    const fx = wl > 1e-3 ? wx / wl : -initFwdX;
    const fz = wl > 1e-3 ? wz / wl : -initFwdZ;

    const imp = p.deathImpulse ?? 0;
    const lift = p.deathLift ?? 0;
    const zone = p.deathZone ?? (headshot ? 'head' : 'chest');
    const latRaw = p.deathHitOffset ?? 0;
    const lat = Math.max(-1, Math.min(1, latRaw));
    this.deathImpulseCached = imp;
    this.deathDirX = fx;
    this.deathDirZ = fz;

    // Varied organic deflection & roll archetype per death so multiple corpses
    // settle into genuinely different poses (prone sprawl, back sprawl, side roll).
    // High-energy rounds (AWM) stay tightly aligned with the true ballistic vector.
    const r0 = Math.random();
    const r1 = Math.random();
    const r2 = Math.random();
    const spinSign = Math.abs(lat) > 0.15 ? (lat > 0 ? 1 : -1) : r0 < 0.5 ? -1 : 1;
    const deflectScale = Math.max(0.2, 1 - imp * 0.14);
    const deflect = (r1 - 0.5) * 1.45 * deflectScale;
    const cd = Math.cos(deflect);
    const sd = Math.sin(deflect);
    const sx = fx * cd - fz * sd;
    const sz = fx * sd + fz * cd;
    // Perpendicular roll axis
    const tx = -sz * spinSign;
    const tz = sx * spinSign;

    const topple = (headshot ? 3.1 : 2.55) * (0.86 + r2 * 0.3);
    // Subtle stagger lift on upper body so the soldier tips over their centre of
    // balance cleanly before the upper torso hits the floor first
    const staggerLift = headshot ? 0.55 : 0.36 + r1 * 0.24;

    this.rag.kick(RG_CHEST, sx * topple, staggerLift, sz * topple);
    this.rag.kick(
      RG_HEAD,
      sx * topple * (headshot ? 1.38 : 1.08) + tx * 0.4,
      staggerLift + (headshot ? 0.5 : 0.12),
      sz * topple * (headshot ? 1.38 : 1.08) + tz * 0.4,
    );

    // Asymmetric shoulder twist: spins & rolls the torso naturally mid-fall so
    // some deaths twist prone/sideways and others land squarely on their back
    const twistStrength = 0.75 + r0 * 1.15;
    this.rag.kick(
      RG_SHOULDER_L,
      sx * topple * (0.95 + spinSign * 0.28) + tx * twistStrength,
      staggerLift * 0.8 + spinSign * 0.35,
      sz * topple * (0.95 + spinSign * 0.28) + tz * twistStrength,
    );
    this.rag.kick(
      RG_SHOULDER_R,
      sx * topple * (0.95 - spinSign * 0.28) - tx * twistStrength,
      staggerLift * 0.8 - spinSign * 0.35,
      sz * topple * (0.95 - spinSign * 0.28) - tz * twistStrength,
    );

    // Pelvis carries smoothly along the fall (NO sharp downward accordion slam!)
    this.rag.kick(RG_PELVIS, sx * topple * 0.48, 0.08, sz * topple * 0.48);
    this.rag.kick(RG_HIP_L, sx * topple * 0.44 + tx * 0.22, 0.04, sz * topple * 0.44 + tz * 0.22);
    this.rag.kick(RG_HIP_R, sx * topple * 0.44 - tx * 0.22, 0.04, sz * topple * 0.44 - tz * 0.22);

    // Legs trail behind the toppling hips with gentle natural parting (never splits!)
    // One leg lifts slightly on the stagger so the upper body hits first while legs settle after.
    const legSpread = 0.16 + r2 * 0.18;
    const liftLeftLeg = r0 > 0.5;
    this.rag.kick(
      RG_KNEE_L,
      sx * topple * 0.24 - initRightX * legSpread,
      liftLeftLeg ? 0.34 : 0.04,
      sz * topple * 0.24 - initRightZ * legSpread,
    );
    this.rag.kick(
      RG_KNEE_R,
      sx * topple * 0.28 + initRightX * legSpread,
      liftLeftLeg ? 0.04 : 0.34,
      sz * topple * 0.28 + initRightZ * legSpread,
    );
    this.rag.kick(
      RG_FOOT_L,
      -sx * 0.22 - initRightX * legSpread * 0.55,
      liftLeftLeg ? 0.42 : 0.0,
      -sz * 0.22 - initRightZ * legSpread * 0.55,
    );
    this.rag.kick(
      RG_FOOT_R,
      -sx * 0.14 + initRightX * legSpread * 0.55,
      liftLeftLeg ? 0.0 : 0.42,
      -sz * 0.14 + initRightZ * legSpread * 0.55,
    );

    // Asymmetric arm reaction: ONE arm reaches outward/up slightly on loss of balance,
    // while the other arm drops lower beside the rifle (zero cheerleader Y-pose!).
    const flailLeft = r1 > 0.3;
    const armOutL = flailLeft ? 1.35 : 0.75;
    const armOutR = flailLeft ? 0.75 : 1.35;
    const armUpL = flailLeft ? 0.95 + r2 * 0.35 : -0.15;
    const armUpR = flailLeft ? -0.15 : 0.95 + r2 * 0.35;

    this.rag.kick(RG_ELBOW_L, sx * topple * 0.65 - initRightX * armOutL, armUpL * 0.75, sz * topple * 0.65 - initRightZ * armOutL);
    this.rag.kick(RG_HAND_L, sx * topple * 0.55 - initRightX * (armOutL * 1.15), armUpL, sz * topple * 0.55 - initRightZ * (armOutL * 1.15));
    this.rag.kick(RG_ELBOW_R, sx * topple * 0.65 + initRightX * armOutR, armUpR * 0.75, sz * topple * 0.65 + initRightZ * armOutR);
    this.rag.kick(RG_HAND_R, sx * topple * 0.55 + initRightX * (armOutR * 1.15), armUpR, sz * topple * 0.55 + initRightZ * (armOutR * 1.15));

    /* ---- caliber-scaled ballistic kinetic knockback -------------------
       Distributes stopping power anatomically around the struck region along the
       exact shot trajectory `(fx, fz)`. An MP5 (impactForce 0.75) leaves `excess = 0`
       so it collapses gently in place, rifles/Deagle add crisp stagger push-back,
       and the .338 AWM punches the struck zone violently backward — driving torso
       torque from off-center strikes, lifting trailing boots off the floor, and
       skidding/slamming the body into walls behind them. */
    const excess = Math.max(0, imp - 0.8);
    if (zone !== 'blast' && excess > 0.04) {
      // Off-center hit torque: striking the left side drives left shoulder harder backward (and vice versa).
      const latTorque = Math.abs(lat) > 0.08 ? lat : spinSign * 0.22;
      const shLScale = 1 - latTorque * 0.38;
      const shRScale = 1 + latTorque * 0.38;

      if (zone === 'head') {
        // Violent skull snap-back ripping the upper torso off its heels onto the floor
        const headSnap = excess * 1.32;
        this.rag.kick(RG_HEAD, fx * headSnap, lift * 1.15 + Math.min(0.32, excess * 0.08), fz * headSnap);
        this.rag.kick(RG_CHEST, fx * excess * 0.96, lift * 0.65, fz * excess * 0.96);
        this.rag.kick(RG_SHOULDER_L, fx * excess * 0.92 * shLScale, lift * 0.55, fz * excess * 0.92 * shLScale);
        this.rag.kick(RG_SHOULDER_R, fx * excess * 0.92 * shRScale, lift * 0.55, fz * excess * 0.92 * shRScale);
        this.rag.kick(RG_PELVIS, fx * excess * 0.68, lift * 0.22, fz * excess * 0.68);
        this.rag.kick(RG_HIP_L, fx * excess * 0.62, lift * 0.16, fz * excess * 0.62);
        this.rag.kick(RG_HIP_R, fx * excess * 0.62, lift * 0.16, fz * excess * 0.62);
        this.rag.kick(RG_ELBOW_L, fx * excess * 0.58, lift * 0.35, fz * excess * 0.58);
        this.rag.kick(RG_ELBOW_R, fx * excess * 0.58, lift * 0.35, fz * excess * 0.58);
        this.rag.kick(RG_HAND_L, fx * excess * 0.48, lift * 0.28, fz * excess * 0.48);
        this.rag.kick(RG_HAND_R, fx * excess * 0.48, lift * 0.28, fz * excess * 0.48);
        this.rag.kick(RG_KNEE_L, fx * excess * 0.3, 0.04, fz * excess * 0.3);
        this.rag.kick(RG_KNEE_R, fx * excess * 0.3, 0.04, fz * excess * 0.3);
        this.rag.kick(RG_FOOT_L, fx * excess * 0.1, 0, fz * excess * 0.1);
        this.rag.kick(RG_FOOT_R, fx * excess * 0.1, 0, fz * excess * 0.1);
      } else if (zone === 'legs') {
        // Legs swept violently out from under them along the shot vector while the upper torso slams down
        this.rag.kick(RG_KNEE_L, fx * excess * 1.08, lift * 0.55 + Math.min(0.28, excess * 0.07), fz * excess * 1.08);
        this.rag.kick(RG_KNEE_R, fx * excess * 1.08, lift * 0.55 + Math.min(0.28, excess * 0.07), fz * excess * 1.08);
        this.rag.kick(RG_FOOT_L, fx * excess * 0.96, lift * 0.65 + Math.min(0.32, excess * 0.08), fz * excess * 0.96);
        this.rag.kick(RG_FOOT_R, fx * excess * 0.96, lift * 0.65 + Math.min(0.32, excess * 0.08), fz * excess * 0.96);
        this.rag.kick(RG_PELVIS, fx * excess * 0.72, lift * 0.2, fz * excess * 0.72);
        this.rag.kick(RG_HIP_L, fx * excess * 0.72, lift * 0.2, fz * excess * 0.72);
        this.rag.kick(RG_HIP_R, fx * excess * 0.72, lift * 0.2, fz * excess * 0.72);
        this.rag.kick(RG_CHEST, fx * excess * 0.34, -0.15, fz * excess * 0.34);
        this.rag.kick(RG_SHOULDER_L, fx * excess * 0.34 * shLScale, -0.15, fz * excess * 0.34 * shLScale);
        this.rag.kick(RG_SHOULDER_R, fx * excess * 0.34 * shRScale, -0.15, fz * excess * 0.34 * shRScale);
        this.rag.kick(RG_HEAD, fx * excess * 0.22, -0.2, fz * excess * 0.22);
        this.rag.kick(RG_ELBOW_L, fx * excess * 0.34, lift * 0.25, fz * excess * 0.34);
        this.rag.kick(RG_ELBOW_R, fx * excess * 0.34, lift * 0.25, fz * excess * 0.34);
        this.rag.kick(RG_HAND_L, fx * excess * 0.3, lift * 0.3, fz * excess * 0.3);
        this.rag.kick(RG_HAND_R, fx * excess * 0.3, lift * 0.3, fz * excess * 0.3);
      } else {
        // Center-mass chest punch: thorax snaps backward hard, pelvis follows cleanly,
        // boots stay low and trail behind (never floating horizontally in midair), then shoulders slam & skid!
        this.rag.kick(RG_CHEST, fx * excess * 1.12, lift * 0.75, fz * excess * 1.12);
        this.rag.kick(RG_SHOULDER_L, fx * excess * 1.02 * shLScale, lift * 0.68, fz * excess * 1.02 * shLScale);
        this.rag.kick(RG_SHOULDER_R, fx * excess * 1.02 * shRScale, lift * 0.68, fz * excess * 1.02 * shRScale);
        this.rag.kick(RG_HEAD, fx * excess * 0.84, lift * 0.55, fz * excess * 0.84);
        this.rag.kick(RG_PELVIS, fx * excess * 0.78, lift * 0.28, fz * excess * 0.78);
        this.rag.kick(RG_HIP_L, fx * excess * (0.72 - latTorque * 0.16), lift * 0.22, fz * excess * (0.72 - latTorque * 0.16));
        this.rag.kick(RG_HIP_R, fx * excess * (0.72 + latTorque * 0.16), lift * 0.22, fz * excess * (0.72 + latTorque * 0.16));
        this.rag.kick(RG_ELBOW_L, fx * excess * 0.68, lift * 0.42, fz * excess * 0.68);
        this.rag.kick(RG_ELBOW_R, fx * excess * 0.68, lift * 0.42, fz * excess * 0.68);
        this.rag.kick(RG_HAND_L, fx * excess * 0.58, lift * 0.35, fz * excess * 0.58);
        this.rag.kick(RG_HAND_R, fx * excess * 0.58, lift * 0.35, fz * excess * 0.58);
        this.rag.kick(RG_KNEE_L, fx * excess * 0.36, 0.06, fz * excess * 0.36);
        this.rag.kick(RG_KNEE_R, fx * excess * 0.36, 0.06, fz * excess * 0.36);
        this.rag.kick(RG_FOOT_L, fx * excess * 0.14, 0, fz * excess * 0.14);
        this.rag.kick(RG_FOOT_R, fx * excess * 0.14, 0, fz * excess * 0.14);
      }

      if (excess >= 1.8) {
        // Give heavy AWM blowbacks/skids enough solver lifetime to finish slamming and settling naturally
        this.rag.wake(2.45);
      }
    }

    /* ---- HE blast launch ----------------------------------------------
       A frag kill is not a topple. `deathKick*` is the impulse the engine
       derived from the grenade's damage falloff, so a point-blank blast picks
       the body up and throws it along the shockwave while a fringe blast only
       staggers. Adding it on top of the topple keeps the limb splay natural. */
    const kx = p.deathKickX ?? 0;
    const ky = p.deathKickY ?? 0;
    const kz = p.deathKickZ ?? 0;
    if (kx * kx + ky * ky + kz * kz > 0.04) {
      this.rag.kickAll(kx, ky, kz);
      // Lead the head/shoulders ahead of the pelvis so the body rotates in
      // flight (a uniform push would translate it like a plank).
      const lead = 0.17;
      this.rag.kick(RG_HEAD, kx * lead * 1.2, ky * 0.08, kz * lead * 1.2);
      this.rag.kick(RG_SHOULDER_L, kx * lead, 0, kz * lead);
      this.rag.kick(RG_SHOULDER_R, kx * lead, 0, kz * lead);
      this.rag.kick(RG_FOOT_L, -kx * lead * 0.7, 0, -kz * lead * 0.7);
      this.rag.kick(RG_FOOT_R, -kx * lead * 0.7, 0, -kz * lead * 0.7);
      // The solver force-freezes at MAX_SIM_AGE; a body still airborne at 1.95 s
      // must not be cut out of the sky.
      this.rag.wake(2.6);
    }
  }

  /**
   * Drive the articulated rig cleanly from the 15 solved Verlet particles.
   *
   * Every bone uses a twist-free orthonormal basis derived from the braced torso
   * cage and limb bend planes — eliminating upside-down boots, inside-out knees,
   * and detached limbs.
   */
  private poseFromRagdoll(): void {
    const R = this.rag;
    const gx = this.group.position.x;
    const gz = this.group.position.z;

    // For skinned CT corpses, drive the rig directly from the ragdoll
    // (skipping all 14 hidden procedural nodes — weapon rides RightHand's WeaponSocket until detach!).
    if (this.skinned && (this.socketWeaponMode || !this.gunAttached)) {
      this.skinned.applyFromRagdoll(R, gx, gz);
      return;
    }

    /* ---- 1. Pelvis & Thorax frames (split smoothly across spine) ------ */
    vUp.set(
      R.x[RG_CHEST] - R.x[RG_PELVIS],
      R.y[RG_CHEST] - R.y[RG_PELVIS],
      R.z[RG_CHEST] - R.z[RG_PELVIS],
    ).normalize();

    vHipR.set(
      R.x[RG_HIP_R] - R.x[RG_HIP_L],
      R.y[RG_HIP_R] - R.y[RG_HIP_L],
      R.z[RG_HIP_R] - R.z[RG_HIP_L],
    );
    vShR.set(
      R.x[RG_SHOULDER_R] - R.x[RG_SHOULDER_L],
      R.y[RG_SHOULDER_R] - R.y[RG_SHOULDER_L],
      R.z[RG_SHOULDER_R] - R.z[RG_SHOULDER_L],
    );

    // Pelvis right axis from hips (blended gently with shoulders for rock-solid stability)
    vRight.copy(vHipR).multiplyScalar(0.75).addScaledVector(vShR, 0.25);
    vRight.addScaledVector(vUp, -vRight.dot(vUp));
    if (vRight.lengthSq() < 1e-6) vRight.set(1, 0, 0);
    vRight.normalize();
    // Right-handed basis: +X right, +Y up, +Z backward (character faces −Z)
    vBack.crossVectors(vRight, vUp).normalize();
    m4.makeBasis(vRight, vUp, vBack);
    qPelvis.setFromRotationMatrix(m4);

    this.hips.position.set(R.x[RG_PELVIS] - gx, R.y[RG_PELVIS], R.z[RG_PELVIS] - gz);
    this.hips.quaternion.copy(qPelvis);

    // Thorax right axis from shoulders (real upper-body twist!)
    vRight2.copy(vShR).addScaledVector(vUp, -vShR.dot(vUp));
    if (vRight2.lengthSq() < 1e-6) vRight2.copy(vRight);
    vRight2.normalize();
    vBack2.crossVectors(vRight2, vUp).normalize();
    m4.makeBasis(vRight2, vUp, vBack2);
    qChest.setFromRotationMatrix(m4);

    qTmp.copy(qPelvis).invert().multiply(qChest);
    this.spine.position.set(0, SPINE_Y, 0);
    this.torso.position.set(0, TORSO_Y, 0);
    this.spine.quaternion.copy(qIdent).slerp(qTmp, 0.5);
    this.torso.quaternion.copy(qIdent).slerp(qTmp, 0.5);

    /* ---- 2. Head: follows chest→head neck axis cleanly ---------------- */
    vUp2.set(
      R.x[RG_HEAD] - R.x[RG_CHEST],
      R.y[RG_HEAD] - R.y[RG_CHEST],
      R.z[RG_HEAD] - R.z[RG_CHEST],
    );
    if (vUp2.lengthSq() < 1e-6) vUp2.copy(vUp);
    else vUp2.normalize();
    vRight3.copy(vRight2).addScaledVector(vUp2, -vRight2.dot(vUp2));
    if (vRight3.lengthSq() < 1e-6) vRight3.copy(vRight2);
    vRight3.normalize();
    vBack3.crossVectors(vRight3, vUp2).normalize();
    m4.makeBasis(vRight3, vUp2, vBack3);
    qHead.setFromRotationMatrix(m4);
    this.head.quaternion.copy(qChest).invert().multiply(qHead);
    this.head.position.set(0, HEAD_Y, 0);

    /* ---- 3. Arms (attached cleanly to torso shoulder sockets!) -------- */
    this.armL.position.set(-SHOULDER_X, SHOULDER_Y, 0);
    this.armR.position.set(SHOULDER_X, SHOULDER_Y, 0);
    this.solveRagLimb(RG_SHOULDER_L, RG_ELBOW_L, RG_HAND_L, qChest, vRight2, -1, false, this.armL, this.foreL, UPPER_LEN);
    this.solveRagLimb(RG_SHOULDER_R, RG_ELBOW_R, RG_HAND_R, qChest, vRight2, 1, false, this.armR, this.foreR, UPPER_LEN);

    /* ---- 4. Legs & upright boots (attached cleanly to pelvis hips!) --- */
    this.thighL.position.set(-HIP_X, 0, 0);
    this.thighR.position.set(HIP_X, 0, 0);
    this.solveRagLimb(RG_HIP_L, RG_KNEE_L, RG_FOOT_L, qPelvis, vRight, -1, true, this.thighL, this.shinL, THIGH_LEN);
    this.solveRagLimb(RG_HIP_R, RG_KNEE_R, RG_FOOT_R, qPelvis, vRight, 1, true, this.thighR, this.shinR, THIGH_LEN);

    // Relaxed anatomical ankle angles (foot stays right-side-up on the shin, zero 180° flip!)
    this.footL.position.set(0, -SHIN_LEN, 0);
    this.footR.position.set(0, -SHIN_LEN, 0);
    this.footL.rotation.set(-0.24, -0.18, 0.08);
    this.footR.rotation.set(-0.24, 0.18, -0.08);

    if (this.skinned) {
      this.skinned.applyFromRagdoll(this.rag, gx, gz);
    }
  }

  /**
   * Twist-free 2-bone ragdoll limb orientation.
   *
   * Derives each segment's lateral +X axis from the actual limb bend plane
   * blended with the torso's right axis, so knee pads and elbows stay oriented
   * anatomically and never snap 180° around the bone axis.
   */
  private solveRagLimb(
    a: number,
    b: number,
    c: number,
    parentQuat: THREE.Quaternion,
    torsoRight: THREE.Vector3,
    side: -1 | 1,
    isLeg: boolean,
    upper: THREE.Group,
    lower: THREE.Group,
    upperLen: number,
  ): void {
    const R = this.rag;

    vDir1.set(R.x[b] - R.x[a], R.y[b] - R.y[a], R.z[b] - R.z[a]);
    if (vDir1.lengthSq() < 1e-6) vDir1.set(0, -1, 0);
    else vDir1.normalize();

    vDir2.set(R.x[c] - R.x[b], R.y[c] - R.y[b], R.z[c] - R.z[b]);
    if (vDir2.lengthSq() < 1e-6) vDir2.copy(vDir1);
    else vDir2.normalize();

    // Compute bend-plane normal to keep knee pads facing forward & elbow pads facing back
    vBend.crossVectors(vDir1, vDir2);
    const bendSin = vBend.length();
    if (bendSin > 0.12) {
      vBend.multiplyScalar(1 / bendSin);
      // For a normal knee bend (thigh forward, shin back), vDir1 × vDir2 points toward +Right
      if (isLeg && vBend.dot(torsoRight) < 0) vBend.negate();
      if (!isLeg && vBend.dot(torsoRight) * side < 0) vBend.negate();
      const w = Math.min(1, (bendSin - 0.12) / 0.35);
      vLimbRight.copy(torsoRight).lerp(vBend, w).normalize();
    } else {
      vLimbRight.copy(torsoRight);
    }

    orientBoneDown(vDir1, vLimbRight, qUpper);
    upper.quaternion.copy(parentQuat).invert().multiply(qUpper);

    orientBoneDown(vDir2, vLimbRight, qFore);
    lower.quaternion.copy(qUpper).invert().multiply(qFore);
    lower.position.set(0, -upperLen, 0);
  }

  private shield?: THREE.Mesh<THREE.CapsuleGeometry, THREE.ShaderMaterial>;

  /** A translucent, depth-tested shell follows the live body, including crouch and LOD changes. */
  setSpawnShield(seconds: number, height: number): void {
    if (seconds <= 0) {
      if (this.shield) this.shield.visible = false;
      return;
    }
    if (!this.shield) {
      const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { remaining: { value: seconds } },
        vertexShader: `
          varying float facing;
          varying float level;
          void main() {
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            facing = dot(normalize(normalMatrix * normal), normalize(-view.xyz));
            level = position.y;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          uniform float remaining;
          varying float facing;
          varying float level;
          void main() {
            float rim = pow(1.0 - clamp(facing, 0.0, 1.0), 2.0);
            float sweep = pow(max(0.0, cos(6.28 * (level + remaining * 1.6))), 16.0);
            float alpha = 0.12 + 0.74 * rim + 0.19 * sweep;
            gl_FragColor = vec4(mix(vec3(0.01, 0.63, 1.0), vec3(0.72, 1.0, 1.0), rim), alpha);
            #include <colorspace_fragment>
          }`,
      });
      this.shield = new THREE.Mesh(new THREE.CapsuleGeometry(0.52, 0.96, 6, 24), material);
      this.root.add(this.shield);
    }
    this.shield.visible = true;
    this.shield.position.y = height / 2;
    this.shield.scale.y = height / 2 + 0.09;
    this.shield.material.uniforms.remaining.value = seconds;
  }

  reset(): void {
    if (this.shield) this.shield.visible = false;
    this.restoreRigOffsets();
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.hips.position.set(0, HIP_Y, 0);
    this.hips.rotation.set(0, 0, 0);
    this.spine.rotation.set(0, 0, 0);
    this.torso.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.thighL.rotation.set(0, 0, 0);
    this.thighR.rotation.set(0, 0, 0);
    this.shinL.rotation.set(0, 0, 0);
    this.shinR.rotation.set(0, 0, 0);
    this.footL.rotation.set(0, 0, 0);
    this.footR.rotation.set(0, 0, 0);
    this.armL.rotation.set(0, 0, 0);
    this.armR.rotation.set(0, 0, 0);
    this.foreL.rotation.set(0, 0, 0);
    this.foreR.rotation.set(0, 0, 0);
    this.gun.rotation.set(0, 0, 0);
    if (!this.socketWeaponMode) {
      this.gun.position.set(GUN_X, GUN_Y, GUN_Z);
    }
    this.prevYaw = 0;
    this.wasDead = false;
    this.rag.ready = false;
    this.rag.settled = false;
    this.prevDeathT = 0;
    this.floorLift = 0;
    this.deathImpulseCached = 0;
    this.deathDirX = 0;
    this.deathDirZ = -1;
    this.gunSettled = false;
    this.flash.visible = false;
    this.root.visible = true;
    this.group.visible = true;
    this.shadow.position.set(0, 0.012, 0);
    this.shadow.scale.set(1, 1, 1);
    this.shadow.visible = true;
    if (this.skinned?.animator) {
      this.skinned.resetAnimator();
    } else {
      this.skinned?.resetToBind();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.skinned?.dispose();
    this.skinned = null;
    this.gunGlbNodes.forEach((node, id) => unregisterWorldWeaponClone(id, node));
    this.gunGlbNodes.clear();
    this.shield?.geometry.dispose();
    this.shield?.material.dispose();
    this.flashMat.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}

/* ----------------------------------------------------- scratch objects */

const tmpEuler = new THREE.Euler();
const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpQ1 = new THREE.Quaternion();

const vGripRWorld = new THREE.Vector3();
const vGripLWorld = new THREE.Vector3();
const vIkGripR = new THREE.Vector3();
const vIkGripL = new THREE.Vector3();
const vIkTo = new THREE.Vector3();
const vIkPole = new THREE.Vector3();
const vIkPerp = new THREE.Vector3();
const vIkUpper = new THREE.Vector3();
const vIkElbow = new THREE.Vector3();
const vIkFore = new THREE.Vector3();
const vIkNormal = new THREE.Vector3();

const vBasisX = new THREE.Vector3();
const vBasisY = new THREE.Vector3();
const vBasisZ = new THREE.Vector3();

const vUp = new THREE.Vector3();
const vUp2 = new THREE.Vector3();
const vHipR = new THREE.Vector3();
const vShR = new THREE.Vector3();
const vRight = new THREE.Vector3();
const vRight2 = new THREE.Vector3();
const vRight3 = new THREE.Vector3();
const vBack = new THREE.Vector3();
const vBack2 = new THREE.Vector3();
const vBack3 = new THREE.Vector3();
const vDir1 = new THREE.Vector3();
const vDir2 = new THREE.Vector3();
const vBend = new THREE.Vector3();
const vLimbRight = new THREE.Vector3();

const qPelvis = new THREE.Quaternion();
const qChest = new THREE.Quaternion();
const qHead = new THREE.Quaternion();
const qUpper = new THREE.Quaternion();
const qFore = new THREE.Quaternion();
const qTmp = new THREE.Quaternion();
const qIdent = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
const seedFlat = new Float32Array(15 * 3);

/** Drop all shared team geometries, weapons, materials and procedural textures. */
export function disposeBotMaterials(): void {
  geoCache.forEach((set) => {
    Object.values(set).forEach((g) => (g as THREE.BufferGeometry).dispose());
  });
  geoCache.clear();
  disposeBotWeapons();
  if (sharedMats) {
    for (const tm of [sharedMats.CT, sharedMats.T]) {
      tm.cloth.dispose();
      tm.gear.dispose();
      tm.skin.dispose();
      tm.lens.dispose();
    }
    sharedMats = null;
  }
  weaponMat?.dispose();
  weaponMat = null;
  shadowMat?.dispose();
  shadowMat = null;
  shadowGeo?.dispose();
  shadowGeo = null;
  flashGeo?.dispose();
  flashGeo = null;
  disposeBotTextures();
  disposeSkinnedBots();
  void RG_RAD;
}
