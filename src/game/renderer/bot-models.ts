/**
 * Articulated low-poly CT / T combatants.
 *
 * Silhouettes are built from tapered cylinders, spheres and capsules — no raw
 * boxes — then merged into one vertex-coloured buffer per animated segment.
 * Segment geometries are cached per team, so a 12-bot match costs 17 geometry
 * builds and ~14 draw calls per bot. Proportions match the hitboxes in
 * ballistics.ts: 1.78 m tall, head from ~1.52, torso 0.89–1.53, legs below.
 *
 * Both arms are split at the elbow and posed by **two-bone IK** rather than
 * fixed Euler angles. That is not a flourish: the segments are now sized from
 * real anatomy (0.30 upper + 0.25 forearm + 0.075 wrist→grip = 0.625 m, against
 * 0.78 m shoulder-to-fingertip for a 1.78 m male), which is longer than the
 * shoulder→weapon distance of 0.43 m. A hand-authored pose would have to be
 * re-tuned by hand every time a length changed; the solver lands the grip on the
 * weapon for any segment length and pushes the elbow toward a pole vector so it
 * hangs down-and-out instead of folding through the ribcage.
 *
 * Each hand is a palm with four two-segment fingers and an opposed thumb curled
 * around the grip. The previous rig terminated the forearm in a 0.076 m cube —
 * a fist-sized block with no fingers and no wrist taper, which read as a stump
 * at close range and as a doll at distance.
 *
 * `mergeGeometries` in scene-builder only copies position/normal/uv, so this
 * module carries its own colour-aware merge.
 */
import * as THREE from '../three';
import { TEAM_CT_COLOR, TEAM_T_COLOR } from '../constants';
import { SOLIDS } from '../map/map-1000';
import type { AABB, Team } from '../types';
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
  RG_SHOULDER_L,
  RG_SHOULDER_R,
  RG_TOE_L,
  RG_TOE_R,
} from './ragdoll';

/* ----------------------------------------------------------- dimensions */

const HIP_Y = 0.9;
const KNEE_DROP = 0.42;
const SHIN_LEN = 0.4;
const HEAD_Y = 0.725;

/**
 * Ankle joint height above the sole, derived so the rest pose lands exactly on
 * HIP_Y: hip − thigh − shin = 0.9 − 0.42 − 0.40 = 0.08. The sole therefore sits
 * at world y = 0 when the legs are straight, which is what lets the hip height
 * be *solved* from the legs instead of guessed.
 */
const ANKLE_Y = HIP_Y - KNEE_DROP - SHIN_LEN;
/** Heel and toe extent from the ankle joint, in the foot's own frame. */
const HEEL_Z = 0.065;
const TOE_Z = -0.19;
const TAU = Math.PI * 2;
/**
 * Fraction of the gait cycle spent in stance. Human walking is ~0.62; the
 * faster the gait, the shorter the stance and the longer the airborne phase.
 */
const STANCE_DUTY = 0.58;
const SHOULDER_X = 0.205;
const SHOULDER_Y = 0.545;
const HIP_X = 0.105;
/**
 * Rifle grip position in the torso frame. `GUN_Z` is chosen so the stock butt
 * (which sits +0.28 behind the grip in gun space) lands on the shoulder plane at
 * z ≈ 0 — a shouldered rifle, not one held out at arm's length. Pulling it from
 * -0.34 to -0.26 also folds the elbows more, which is what stops the arms
 * reading as a pair of straight planks.
 */
const GUN_X = 0.02;
const GUN_Y = 0.42;
const GUN_Z = -0.26;

/**
 * Arm segments, sized from a 1.78 m human: upper arm 0.30, forearm 0.25, and
 * 0.075 from the wrist to the weapon centreline where the palm wraps the grip.
 */
const UPPER_LEN = 0.30;
const FORE_LEN = 0.25;
const HAND_GRIP = 0.075;

/** The support hand rides the handguard, forward of and below the firing grip. */
const SUPPORT_Y = GUN_Y - 0.02;
const SUPPORT_Z = GUN_Z - 0.16;

/* -------------------------------------------------------------- palette */

const SKIN = 0xb08868;
const GLOVE = 0x1a1815;
const DARK = 0x15130f;
const METAL = 0x2b2825;
const GLASS = 0x0f1418;
const WOOD = 0x5a3a22;

/**
 * Lighten (`amt` > 0) or darken (`amt` < 0) a packed RGB colour.
 *
 * Garments need panel-to-panel variation to read as cut cloth rather than as a
 * single extruded tube. Because the renderer is vertex-coloured with no texture
 * stage, the only way to express a seam, a gusset or a webbing strap is a
 * different shade on a different piece of geometry.
 */
function shade(hex: number, amt: number): number {
  const r = Math.max(0, Math.min(255, Math.round(((hex >> 16) & 255) * (1 + amt))));
  const g = Math.max(0, Math.min(255, Math.round(((hex >> 8) & 255) * (1 + amt))));
  const b = Math.max(0, Math.min(255, Math.round((hex & 255) * (1 + amt))));
  return (r << 16) | (g << 8) | b;
}

/* ------------------------------------------------------------ materials */

/**
 * Cloth. The previous rig drew the chest with `gearMat` at metalness 0.45 and
 * roughness 0.46, so a fabric plate carrier rendered as polished plastic — the
 * single largest contributor to "they are not wearing clothes". Real cordura is
 * rough and completely dielectric, so metalness is zero and roughness sits high.
 */
const bodyMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.94,
  metalness: 0.0,
});

/** Hard kit: helmet shell, rifle, buckles. A little sheen, still not chrome. */
const gearMat = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.56,
  metalness: 0.16,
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

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

/**
 * Tapered segment spanning two points, used for finger phalanges. `rBase` is the
 * radius at `a`, `rTip` at `b`, so a finger narrows toward its tip.
 */
function bone(a: THREE.Vector3, b: THREE.Vector3, rTip: number, rBase: number): THREE.BufferGeometry {
  const dir = b.clone().sub(a);
  const len = Math.max(1e-4, dir.length());
  const g = new THREE.CylinderGeometry(rTip, rBase, len, 6, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/* ------------------------------------------------------------- arm solve */

interface ArmPose {
  shoulder: THREE.Quaternion;
  elbow: THREE.Quaternion;
}

/**
 * Two-bone IK in the torso frame.
 *
 * Law of cosines gives the shoulder offset `alpha` from the shoulder→grip line
 * in closed form — no iteration, and it runs once per bot at construction.
 * `pole` picks which way the elbow points: the perpendicular component of the
 * pole relative to the reach line, which keeps the elbow outboard and low.
 */
function solveArm(shoulder: THREE.Vector3, grip: THREE.Vector3, pole: THREE.Vector3): ArmPose {
  const a = UPPER_LEN;
  const b = FORE_LEN + HAND_GRIP;

  const toGrip = grip.clone().sub(shoulder);
  /* Clamp inside the reachable annulus so a bad target can never emit a NaN. */
  const d = Math.max(Math.abs(a - b) + 1e-3, Math.min(a + b - 1e-3, toGrip.length()));
  const w = toGrip.normalize();

  const cosAlpha = (a * a + d * d - b * b) / (2 * a * d);
  const alpha = Math.acos(Math.max(-1, Math.min(1, cosAlpha)));

  const perp = pole.clone().addScaledVector(w, -pole.dot(w));
  if (perp.lengthSq() < 1e-8) perp.copy(DOWN).addScaledVector(w, -DOWN.dot(w));
  perp.normalize();

  const upperDir = w
    .clone()
    .multiplyScalar(Math.cos(alpha))
    .addScaledVector(perp, Math.sin(alpha))
    .normalize();

  const elbowPos = shoulder.clone().addScaledVector(upperDir, a);
  const foreDir = grip.clone().sub(elbowPos).normalize();

  const shoulderQ = new THREE.Quaternion().setFromUnitVectors(DOWN, upperDir);
  const foreLocal = foreDir.applyQuaternion(shoulderQ.clone().invert());
  const elbowQ = new THREE.Quaternion().setFromUnitVectors(DOWN, foreLocal);

  return { shoulder: shoulderQ, elbow: elbowQ };
}

/* ------------------------------------------------------ segment builders */

function buildPelvis(cloth: number): THREE.BufferGeometry {
  const belt = shade(cloth, -0.58);
  const pouch = shade(cloth, -0.44);
  return mergeParts([
    { geo: at(limb(0.163, 0.176, 0.26, 12, 0.86), 0, 0.02), color: cloth },
    // seat gusset — a darker panel so the hip is not one smooth extrusion
    { geo: at(limb(0.169, 0.177, 0.11, 12, 0.86), 0, -0.03), color: shade(cloth, -0.1) },
    // webbing belt
    { geo: at(limb(0.179, 0.179, 0.055, 12, 0.86), 0, 0.115), color: belt },
    // buckle
    { geo: at(new THREE.BoxGeometry(0.052, 0.04, 0.026), 0, 0.115, -0.152), color: METAL },
    // belt pouches either side of the buckle
    { geo: at(new THREE.BoxGeometry(0.06, 0.072, 0.052), -0.128, 0.098, -0.118), color: pouch },
    { geo: at(new THREE.BoxGeometry(0.06, 0.072, 0.052), 0.128, 0.098, -0.118), color: pouch },
  ]);
}

function buildChest(cloth: number, vest: number, team: number): THREE.BufferGeometry {
  const webbing = shade(cloth, -0.62);
  const plate = shade(vest, -0.16);
  const parts: Part[] = [
    // waist → chest taper
    { geo: at(limb(0.176, 0.168, 0.2, 12, 0.84), 0, 0.18), color: cloth },
    { geo: at(limb(0.234, 0.19, 0.3, 14, 0.74), 0, 0.4), color: cloth },
    // body armour — a fabric carrier, so it belongs on the cloth material
    { geo: at(limb(0.244, 0.204, 0.26, 14, 0.76), 0, 0.4), color: vest },
    // hard front plate standing proud of the carrier
    { geo: at(new THREE.BoxGeometry(0.196, 0.2, 0.028), 0, 0.415, -0.172), color: plate },
    // cumberbund band around the waist
    { geo: at(limb(0.226, 0.212, 0.068, 14, 0.78), 0, 0.285), color: webbing },
    // rig stripe across the chest
    { geo: at(new THREE.BoxGeometry(0.3, 0.042, 0.03), 0, 0.505, -0.176), color: team },
    // radio pack
    { geo: at(new THREE.BoxGeometry(0.1, 0.16, 0.06), 0.1, 0.42, 0.166), color: DARK },
    // collar — cloth ring where the neck leaves the chest
    { geo: at(limb(0.074, 0.084, 0.062, 10), 0, 0.548), color: shade(cloth, -0.16) },
  ];

  // shoulder straps running over the deltoids, front to back
  for (const sx of [-1, 1]) {
    parts.push({
      geo: at(new THREE.BoxGeometry(0.058, 0.028, 0.22), sx * 0.148, 0.512, 0),
      color: webbing,
    });
  }

  // three mag pouches
  for (let i = -1; i <= 1; i++) {
    parts.push({
      geo: at(new THREE.BoxGeometry(0.082, 0.1, 0.055), i * 0.11, 0.3, -0.176),
      color: DARK,
    });
  }

  /**
   * Deltoid, not a ball joint. The old rig capped each shoulder with a 0.076 m
   * sphere — a 15 cm ball centred on the acromion, which is the single strongest
   * reason the silhouette read as a toy. A real deltoid is a downward-outward
   * slope: widest at the acromion, tapering into the upper arm ~0.15 m below.
   */
  for (const sx of [-1, 1]) {
    const delt = new THREE.CylinderGeometry(0.062, 0.047, 0.15, 10, 1);
    delt.scale(1, 1, 0.94);
    delt.translate(0, -0.075, 0);
    delt.rotateZ(sx * 0.3);
    delt.translate(sx * (SHOULDER_X - 0.012), SHOULDER_Y + 0.02, 0);
    parts.push({ geo: delt, color: cloth });

    const acromion = new THREE.SphereGeometry(0.062, 10, 8);
    acromion.scale(1, 0.72, 0.94);
    parts.push({ geo: at(acromion, sx * (SHOULDER_X - 0.012), SHOULDER_Y + 0.022), color: cloth });

    /*
     * Trapezius. Without it the neck rises straight out of the chest and the two
     * deltoids read as balls parked on the corners — the gap between neck and
     * shoulder is exactly what the eye reads as "not a person". A real shoulder
     * line slopes from the neck base down and out to the acromion.
     */
    const trap = new THREE.CylinderGeometry(0.044, 0.056, 0.2, 8, 1);
    trap.scale(1, 1, 0.86);
    trap.translate(0, 0.1, 0);
    trap.rotateZ(sx * 1.36);
    trap.translate(sx * (SHOULDER_X - 0.012), SHOULDER_Y + 0.014, 0);
    parts.push({ geo: trap, color: cloth });
  }

  return mergeParts(parts);
}

function buildHead(cloth: number): THREE.BufferGeometry {
  const skull = new THREE.SphereGeometry(0.105, 14, 12);
  skull.scale(1, 1.08, 1.04);

  const hood = new THREE.SphereGeometry(0.109, 14, 10, 0, Math.PI * 2, Math.PI * 0.42, Math.PI * 0.6);
  const dome = new THREE.SphereGeometry(0.129, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const helmet = shade(cloth, -0.18);

  const parts: Part[] = [
    { geo: at(limb(0.058, 0.064, 0.1, 8), 0, -0.055), color: SKIN },
    { geo: at(skull, 0, 0.02), color: SKIN },
    // balaclava over the lower face
    { geo: at(hood, 0, 0.02), color: DARK },
    // helmet dome + rim
    { geo: at(dome, 0, 0.026), color: helmet },
    { geo: at(limb(0.133, 0.137, 0.03, 16), 0, 0.024), color: helmet },
    // helmet band over the shell
    { geo: at(limb(0.132, 0.132, 0.02, 16), 0, 0.056), color: DARK },
    // goggles
    { geo: at(new THREE.BoxGeometry(0.17, 0.05, 0.03), 0, 0.036, -0.105), color: GLASS },
    // NVG stub
    { geo: at(new THREE.BoxGeometry(0.052, 0.042, 0.06), 0, 0.118, -0.1), color: DARK },
    // neck gaiter / shemagh
    { geo: at(limb(0.068, 0.078, 0.075, 10), 0, -0.1), color: shade(cloth, -0.32) },
  ];

  // chin strap down each side of the jaw
  for (const sx of [-1, 1]) {
    parts.push({
      geo: at(new THREE.BoxGeometry(0.012, 0.095, 0.012), sx * 0.082, -0.022, -0.024),
      color: DARK,
    });
  }

  return mergeParts(parts);
}

function buildThigh(cloth: number): THREE.BufferGeometry {
  const knee = new THREE.SphereGeometry(0.066, 10, 8);

  /* Hard knee pad. Both reference poses show a moulded shell strapped over the
     joint, and it is the clearest at-a-glance "dressed for combat" cue on an
     otherwise plain trouser leg. */
  const pad = new THREE.SphereGeometry(0.074, 10, 8);
  pad.scale(1.0, 1.12, 0.86);
  pad.translate(0, -KNEE_DROP, -0.026);

  return mergeParts([
    { geo: at(limb(0.089, 0.073, KNEE_DROP, 10), 0, -KNEE_DROP / 2), color: cloth },
    { geo: at(knee, 0, -KNEE_DROP), color: cloth },
    // cargo pocket on the outer face of the thigh
    { geo: at(new THREE.BoxGeometry(0.028, 0.115, 0.088), 0.078, -0.19, -0.008), color: shade(cloth, -0.12) },
    // thigh strap for a drop-leg rig
    { geo: at(limb(0.079, 0.079, 0.022, 10), 0, -0.315), color: shade(cloth, -0.6) },
    { geo: pad, color: DARK },
  ]);
}

function buildShin(cloth: number): THREE.BufferGeometry {
  return mergeParts([
    // calf → ankle, tapering into a real 7.6 cm ankle instead of a 10.4 cm stump
    { geo: at(limb(0.069, 0.038, SHIN_LEN, 10), 0, -SHIN_LEN / 2), color: cloth },
    // trouser leg bloused over the boot top — fabric gathers wider than the calf
    { geo: at(limb(0.056, 0.068, 0.08, 10), 0, -SHIN_LEN + 0.05), color: shade(cloth, -0.07) },
    // boot cuff
    { geo: at(limb(0.046, 0.042, 0.055, 10), 0, -SHIN_LEN + 0.004), color: DARK },
    { geo: at(new THREE.SphereGeometry(0.04, 8, 6), 0, -SHIN_LEN), color: DARK },
  ]);
}

/**
 * Boot, authored in **foot space** with the origin at the ankle joint.
 *
 * The previous rig welded a 0.116 × 0.100 × 0.235 box straight into the shin
 * buffer, so the foot was permanently perpendicular to the shin and no ankle
 * existed at all — at heel strike the toe stabbed the floor, and at toe-off the
 * heel did. The sole now sits exactly `ANKLE_Y` below the joint, which is what
 * lets the hip height be solved as a closed chain instead of guessed.
 */
function buildFoot(): THREE.BufferGeometry {
  const sole = ANKLE_Y;
  const toe = limb(0.05, 0.042, 0.1, 8, 0.62);
  toe.rotateX(Math.PI / 2);

  const parts: Part[] = [
    // heel block, behind the joint
    { geo: at(new THREE.BoxGeometry(0.092, 0.076, 0.1), 0, -sole + 0.038, HEEL_Z - 0.02), color: DARK },
    // midfoot
    { geo: at(new THREE.BoxGeometry(0.1, 0.07, 0.13), 0, -sole + 0.036, -0.045), color: DARK },
    // tapered toe box
    { geo: at(toe, 0, -sole + 0.03, TOE_Z + 0.05), color: DARK },
    // sole plate — the actual contact surface
    { geo: at(new THREE.BoxGeometry(0.104, 0.018, 0.25), 0, -sole + 0.009, -0.055), color: METAL },
    // padded ankle collar
    { geo: at(limb(0.05, 0.054, 0.05, 8), 0, -sole + 0.102), color: shade(DARK, 0.1) },
    // tongue
    { geo: at(new THREE.BoxGeometry(0.05, 0.062, 0.048), 0, -sole + 0.086, -0.078), color: shade(DARK, 0.16) },
  ];

  /* Laces: four bars climbing the tongue. Without a fastening a boot is just a
     box, which is exactly what it read as before. */
  for (let i = 0; i < 4; i++) {
    parts.push({
      geo: at(new THREE.BoxGeometry(0.062, 0.007, 0.011), 0, -sole + 0.058 + i * 0.017, -0.09 - i * 0.007),
      color: METAL,
    });
  }

  return mergeParts(parts);
}

/**
 * Upper arm, authored hanging −Y from the shoulder and oriented by the IK solve.
 * Tapers 0.048 → 0.042 so it flows out of the deltoid instead of butting into it.
 */
function buildUpperArm(cloth: number): THREE.BufferGeometry {
  return mergeParts([
    { geo: at(limb(0.048, 0.042, UPPER_LEN, 10), 0, -UPPER_LEN / 2), color: cloth },
    // rolled sleeve cuff just above the elbow
    { geo: at(limb(0.046, 0.047, 0.038, 10), 0, -UPPER_LEN + 0.032), color: shade(cloth, -0.14) },
  ]);
}

/**
 * Forearm + gloved hand, authored hanging −Y from the elbow.
 *
 * The forearm now tapers 0.048 → 0.030 into an actual wrist; it previously ran
 * 0.051 → 0.044 and stopped flat, so there was no wrist at all. The hand is a
 * palm carrying four two-segment fingers and an opposed thumb, curled around the
 * weapon at `HAND_GRIP` from the wrist.
 *
 * `side` mirrors the thumb: the left support hand approaches the handguard from
 * the opposite side, so a single shared buffer would put both thumbs on the same
 * edge and read wrong from the front.
 */
function buildForearm(cloth: number, side: 1 | -1): THREE.BufferGeometry {
  const parts: Part[] = [
    { geo: at(new THREE.SphereGeometry(0.050, 8, 6), 0, 0), color: cloth },
    { geo: at(limb(0.048, 0.030, FORE_LEN, 10), 0, -FORE_LEN / 2), color: cloth },
    // sleeve cuff — the fabric has to end somewhere before the glove starts
    { geo: at(limb(0.034, 0.033, 0.032, 10), 0, -FORE_LEN + 0.038), color: shade(cloth, -0.14) },
    // wrist
    { geo: at(new THREE.SphereGeometry(0.030, 8, 6), 0, -FORE_LEN), color: GLOVE },
  ];

  /* palm — rounded slab from the wrist to the knuckles, sitting behind the grip */
  const wristY = -FORE_LEN;
  parts.push({ geo: at(new THREE.BoxGeometry(0.076, 0.084, 0.032), 0, wristY - 0.03, -0.004), color: GLOVE });

  /* four fingers wrapping the weapon, side by side across the palm */
  const knuckleY = wristY - 0.072;
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.021;
    const p0 = new THREE.Vector3(x, knuckleY, -0.006);
    const p1 = new THREE.Vector3(x, knuckleY - 0.03, -0.042);
    const p2 = new THREE.Vector3(x, knuckleY - 0.016, -0.074);
    parts.push({ geo: bone(p0, p1, 0.0104, 0.0118), color: GLOVE });
    parts.push({ geo: at(new THREE.SphereGeometry(0.0104, 6, 5), p1.x, p1.y, p1.z), color: GLOVE });
    parts.push({ geo: bone(p1, p2, 0.0092, 0.0104), color: GLOVE });
    parts.push({ geo: at(new THREE.SphereGeometry(0.0092, 6, 5), p2.x, p2.y, p2.z), color: GLOVE });
  }

  /* opposed thumb, crossing the near side of the grip */
  const t0 = new THREE.Vector3(side * 0.038, wristY - 0.022, 0.006);
  const t1 = new THREE.Vector3(side * 0.048, wristY - 0.058, -0.026);
  const t2 = new THREE.Vector3(side * 0.03, wristY - 0.058, -0.056);
  parts.push({ geo: bone(t0, t1, 0.0128, 0.0142), color: GLOVE });
  parts.push({ geo: bone(t1, t2, 0.0112, 0.0128), color: GLOVE });
  parts.push({ geo: at(new THREE.SphereGeometry(0.0112, 6, 5), t2.x, t2.y, t2.z), color: GLOVE });

  return mergeParts(parts);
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

/* ------------------------------------------------------------ gait maths */

/**
 * Raised-cosine window over a cyclic domain: 1 at `centre`, 0 beyond
 * ±`halfWidth`. Used for the two knee-flexion humps, because a human knee is not
 * a rectified sine — it has a small loading bump just after heel strike and a
 * large swing bump before the foot passes under the body.
 */
function hump(u: number, centre: number, halfWidth: number): number {
  let d = u - centre;
  d -= Math.floor(d + 0.5); // wrap to [-0.5, 0.5]
  const x = Math.min(1, Math.abs(d) / halfWidth);
  const c = Math.cos((x * Math.PI) / 2);
  return c * c;
}

/** Smoothstep interpolation through a piecewise keyframe curve. */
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

/**
 * Ankle keyframes over the cycle, radians, positive = plantarflexion (toe down).
 * Dorsiflexed at heel strike, flat through mid-stance, driving hard at push-off,
 * then dorsiflexed again through swing so the toe clears the ground.
 */
const ANKLE_KEYS = [
  [0.0, -0.09],
  [0.1, 0.0],
  [0.4, 0.1],
  [STANCE_DUTY, 0.38],
  [0.72, 0.02],
  [0.9, -0.06],
  [1.0, -0.09],
] as const;

interface LegAngles {
  /** hip flexion, + forward */
  hip: number;
  /** knee flexion, + bends the shin backward */
  knee: number;
  /** ankle, + toe down */
  ankle: number;
  /** vertical distance from the hip joint to the lowest point of the sole */
  drop: number;
}

/**
 * One leg's joint angles at normalised cycle position `u`.
 *
 * Hip: a cosine sweep through stance (flexed at strike, extended at toe-off) and
 * a mirrored sweep through swing. Knee: baseline flex plus the two anatomical
 * humps. Drop: the closed-chain vertical span `L1·cos θ + L2·cos(θ − κ)` plus
 * however far the rotated sole reaches below the ankle — so the caller can set
 * hip height from geometry rather than from a decorative sine.
 */
function gaitLeg(u: number, amp: number, run: number, crouch: number, gaitW: number): LegAngles {
  let hipSwing: number;
  if (u < STANCE_DUTY) {
    hipSwing = amp * Math.cos((Math.PI * u) / STANCE_DUTY);
  } else {
    const s = (u - STANCE_DUTY) / (1 - STANCE_DUTY);
    hipSwing = -amp * Math.cos(Math.PI * s);
  }

  /* A knee is never locked: ~3° baseline, rising to ~20° at speed, because a
     runner lands with the joint already loaded. */
  const base = 0.05 + 0.3 * run;
  const kneeSwing =
    base +
    (0.3 + 0.25 * run) * hump(u, 0.12, 0.26) +
    (1.05 + 0.25 * run) * hump(u, 0.72, 0.24);

  /* Crouch deepens both joints; the hip height then falls out of the geometry.
     `gaitW` fades the whole cycle out as the bot slows, so a standing bot holds
     a settled pose instead of cycling the swing curves on the spot. */
  const h = hipSwing * gaitW + crouch * 0.92;
  const k = 0.05 + (kneeSwing - 0.05) * gaitW + crouch * 1.8;

  /*
   * Ankle. `h − k` is the shin's angle from vertical, so cancelling it holds the
   * sole parallel to the floor; the keyframe curve then layers heel-strike and
   * push-off on top of that flat reference. Previously the sole depth was taken
   * from the ankle angle alone, ignoring the thigh and shin entirely, so a
   * crouched bot's feet floated or sank. Dorsiflexion is clamped to a plausible
   * 23° — past that a real heel lifts, and letting it lift is more honest than
   * rotating the foot through the floor.
   */
  const swing = u < STANCE_DUTY ? 0 : Math.min(1, (u - STANCE_DUTY) / 0.2);
  const grounded = 1 - swing * swing * (3 - 2 * swing) * gaitW;
  const ankle = Math.max(
    -0.4,
    Math.min(0.62, (h - k) * grounded + curveAt(u, ANKLE_KEYS) * gaitW),
  );

  const legDrop = KNEE_DROP * Math.cos(h) + SHIN_LEN * Math.cos(h - k);

  /* Lowest point of the sole, measured down from the ankle, using the foot's
     true world pitch `h − k − ankle`. */
  const a = h - k - ankle;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const heel = -ANKLE_Y * ca - HEEL_Z * sa;
  const toe = -ANKLE_Y * ca - TOE_Z * sa;
  const sole = -Math.min(heel, toe);

  return { hip: h, knee: k, ankle, drop: legDrop + sole };
}

/* -------------------------------------------------------------- death */

/**
 * Death is no longer a timeline.
 *
 * This block used to hold the phase boundaries of a scripted collapse — buckle
 * at 0.34 s, topple by 1.0 s, settle after — plus the easing helpers that drove
 * them. All of it is gone. `ragdoll.ts` integrates the body under gravity at a
 * fixed 120 Hz and the pose is whatever the solver settles into, so there is no
 * timeline to tune and no shared shape for two deaths to collapse into.
 */

export interface BotPose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number; // 0..1
  move: number; // 0..1 stride amplitude
  phase: number; // stride phase, radians (2π = one full cycle = two steps)
  dead: boolean;
  deathT: number;
  /** world position of the killing shot — the body falls away from it */
  deathFromX?: number;
  deathFromZ?: number;
  /** the killing blow took the head: collapses instantly instead of staggering */
  deathHeadshot?: boolean;
  firing: number; // 0..1 muzzle flash timer
  /** true horizontal speed in m/s — drives stride length and cadence */
  speed?: number;
  /** holding a target: squares the shoulders and stills the gait */
  aiming?: boolean;
}

export class BotModel {
  readonly group = new THREE.Group();
  private root = new THREE.Group();
  private hips = new THREE.Group();
  /** lumbar — bends the trunk independently of the pelvis */
  private spine = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private thighL = new THREE.Group();
  private thighR = new THREE.Group();
  private shinL = new THREE.Group();
  private shinR = new THREE.Group();
  /** ankle joints — the reason the foot is a separate buffer */
  private footL = new THREE.Group();
  private footR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private foreL = new THREE.Group();
  private foreR = new THREE.Group();
  private gun: THREE.Mesh;
  private flash: THREE.Mesh;
  private shadow: THREE.Mesh;

  /* IK rest poses, so animation offsets compose instead of overwriting them */
  private armBaseL = new THREE.Quaternion();
  private armBaseR = new THREE.Quaternion();
  private foreBaseL = new THREE.Quaternion();
  private foreBaseR = new THREE.Quaternion();
  /** previous yaw, for gaze lead — the head starts a turn before the body */
  private prevYaw = 0;
  /**
   * The rifle is released on death and reparented to `group`, so it falls under
   * its own gravity instead of inheriting the corpse's 90° tilt — as a child of
   * the torso it ended up standing on end, driving its muzzle through the floor.
   */
  private gunAttached = true;
  private gunRestY = GUN_Y;

  /**
   * Segment meshes the death floor-probe measures. The rifle is deliberately
   * absent: it is released on death and lands under its own gravity, so folding
   * it into the body measurement would lift the corpse to keep the *gun* off
   * the floor.
   */
  private bodyMeshes: THREE.Mesh[] = [];
  /**
   * Decimated vertex samples per segment, in that segment's local space.
   *
   * A bounding *box* is not good enough here: the corner of a cylinder's box
   * sits at r√2 from the axis, so a head rolled to 40° would report a dip ~5 cm
   * deeper than the skull actually reaches — and because the correction lifts
   * the whole root, every corpse would hover. Sampling the real surface is
   * exact to within a few millimetres and costs ~600 point transforms.
   */
  private bodySamples: Float32Array[] = [];
  /** Re-rolled on each new death so the same bot never falls identically twice. */
  private deathSeed = 0.5;
  private wasDead = false;

  /**
   * Verlet ragdoll that drives the corpse once a bot dies.
   *
   * The previous death was a scripted pose: pelvis dropped, trunk rotated, limbs
   * eased to authored angles. Every corpse therefore settled into the same shape
   * and the body was not constrained by anything — which is why it arched,
   * hovered and repeated. This solves the fall instead of drawing it.
   */
  private rag = new Ragdoll();
  private prevDeathT = 0;
  /** Walls near the corpse, filtered once at death rather than every substep. */
  private deathSolids: AABB[] = [];

  /** Register a segment mesh for the death floor probe, with its vertex samples. */
  private track(m: THREE.Mesh): THREE.Mesh {
    this.bodyMeshes.push(m);
    const pos = m.geometry.attributes.position;
    const n = pos.count;
    const stride = Math.max(1, Math.floor(n / 48));
    const out: number[] = [];
    for (let i = 0; i < n; i += stride) {
      out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    this.bodySamples.push(new Float32Array(out));
    return m;
  }

  constructor(team: Team) {
    const cloth = team === 'CT' ? TEAM_CT_COLOR : TEAM_T_COLOR;
    const vest = team === 'CT' ? 0x1d2f44 : 0x3d3722;

    const pelvisGeo = cached(`pelvis-${team}`, () => buildPelvis(cloth));
    const chestGeo = cached(`chest-${team}`, () => buildChest(cloth, vest, cloth));
    const headGeo = cached(`head-${team}`, () => buildHead(cloth));
    const thighGeo = cached(`thigh-${team}`, () => buildThigh(cloth));
    const shinGeo = cached(`shin-${team}`, () => buildShin(cloth));
    const upperGeo = cached(`upperarm-${team}`, () => buildUpperArm(cloth));
    const foreGeoR = cached(`forearm-${team}-r`, () => buildForearm(cloth, 1));
    const foreGeoL = cached(`forearm-${team}-l`, () => buildForearm(cloth, -1));
    const footGeo = cached('foot', () => buildFoot());
    const gunGeo = cached('gun', () => buildGun());

    this.shadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.015;
    this.group.add(this.shadow, this.root);

    this.hips.position.y = HIP_Y;
    this.root.add(this.hips);
    this.hips.add(this.track(new THREE.Mesh(pelvisGeo, bodyMat)));

    /* legs — hip pivot → thigh, knee pivot → shin, ankle pivot → foot */
    this.thighL.position.set(-HIP_X, 0, 0);
    this.thighR.position.set(HIP_X, 0, 0);
    this.thighL.add(this.track(new THREE.Mesh(thighGeo, bodyMat)));
    this.thighR.add(this.track(new THREE.Mesh(thighGeo, bodyMat)));
    this.shinL.position.y = -KNEE_DROP;
    this.shinR.position.y = -KNEE_DROP;
    this.shinL.add(this.track(new THREE.Mesh(shinGeo, bodyMat)));
    this.shinR.add(this.track(new THREE.Mesh(shinGeo, bodyMat)));
    this.footL.position.y = -SHIN_LEN;
    this.footR.position.y = -SHIN_LEN;
    this.footL.add(this.track(new THREE.Mesh(footGeo, bodyMat)));
    this.footR.add(this.track(new THREE.Mesh(footGeo, bodyMat)));
    this.shinL.add(this.footL);
    this.shinR.add(this.footR);
    this.thighL.add(this.shinL);
    this.thighR.add(this.shinR);
    this.hips.add(this.thighL, this.thighR);

    /* torso carries chest, head, arms and weapon so aim pitch stays coherent */
    this.hips.add(this.spine);
    this.spine.add(this.torso);
    /* The carrier is cordura, so it belongs on the cloth material. Drawing it
       with the hard-kit material was what made the torso look like moulded
       plastic rather than webbing. */
    this.torso.add(this.track(new THREE.Mesh(chestGeo, bodyMat)));

    this.head.position.y = HEAD_Y;
    this.head.add(this.track(new THREE.Mesh(headGeo, gearMat)));
    this.torso.add(this.head);

    /* arms — solved so each glove lands on its grip, elbow hung down and out */
    const poseR = solveArm(
      new THREE.Vector3(SHOULDER_X, SHOULDER_Y, 0),
      new THREE.Vector3(GUN_X, GUN_Y, GUN_Z),
      new THREE.Vector3(0.9, -0.45, 0.2),
    );
    const poseL = solveArm(
      new THREE.Vector3(-SHOULDER_X, SHOULDER_Y, 0),
      new THREE.Vector3(GUN_X, SUPPORT_Y, SUPPORT_Z),
      new THREE.Vector3(-0.9, -0.45, 0.2),
    );

    this.armBaseR.copy(poseR.shoulder);
    this.armBaseL.copy(poseL.shoulder);
    this.foreBaseR.copy(poseR.elbow);
    this.foreBaseL.copy(poseL.elbow);

    this.armL.position.set(-SHOULDER_X, SHOULDER_Y, 0);
    this.armL.quaternion.copy(poseL.shoulder);
    this.armL.add(this.track(new THREE.Mesh(upperGeo, bodyMat)));
    this.foreL.position.y = -UPPER_LEN;
    this.foreL.quaternion.copy(poseL.elbow);
    this.foreL.add(this.track(new THREE.Mesh(foreGeoL, bodyMat)));
    this.armL.add(this.foreL);

    this.armR.position.set(SHOULDER_X, SHOULDER_Y, 0);
    this.armR.quaternion.copy(poseR.shoulder);
    this.armR.add(this.track(new THREE.Mesh(upperGeo, bodyMat)));
    this.foreR.position.y = -UPPER_LEN;
    this.foreR.quaternion.copy(poseR.elbow);
    this.foreR.add(this.track(new THREE.Mesh(foreGeoR, bodyMat)));
    this.armR.add(this.foreR);

    this.torso.add(this.armL, this.armR);

    this.gun = new THREE.Mesh(gunGeo, gearMat);
    this.gun.position.set(GUN_X, GUN_Y, GUN_Z);
    this.torso.add(this.gun);

    this.flash = new THREE.Mesh(flashGeo, flashMat);
    this.flash.position.set(GUN_X, GUN_Y + 0.012, GUN_Z - 0.5);
    this.flash.visible = false;
    this.torso.add(this.flash);
  }

  /**
   * Authored joint offsets, captured once from the freshly built rig.
   *
   * `apply` writes only *rotations* on the limb joints, so their positions are
   * written exclusively by the ragdoll bridge. Nothing used to put them back:
   * after a bot's first death its arms, shins and feet stayed displaced by the
   * solver for the rest of the match, and the *next* death then measured bone
   * lengths off that wreckage. That is the corruption — limbs in impossible
   * places, and a corpse that jitters because its constraints were built from
   * garbage it could never satisfy.
   */
  private rigBase: { n: THREE.Object3D; x: number; y: number; z: number }[] | null = null;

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

  /** Update pose from simulation state. */
  apply(p: BotPose): void {
    if (this.rigBase === null) this.captureRigBase();
    this.group.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.yaw;

    const crouch = Math.max(0, Math.min(1, p.crouch));
    const move = Math.max(0, Math.min(1, p.move));

    /* ---- gait driver -------------------------------------------------- */
    /* Stride length is a linear fit to human gait data; hip amplitude is then
       *derived* from it, so the foot excursion equals the ground the body
       actually covers. That is what stops the feet skating. */
    const speed = p.speed ?? move * 3.2;
    const run = Math.max(0, Math.min(1, (speed - 2.2) / 2.6));
    const stepLen = Math.min(1.05, 0.3 + 0.21 * speed);
    const legLen = KNEE_DROP + SHIN_LEN;

    /* Crouching shortens the step. Without this the legs keep swinging through
       the full standing stride while the hips are 25 cm lower, which is what
       produced the wide lunge in the crouch strip rather than a crouch. */
    const gaitW = Math.min(1, move / 0.18);
    const amp = Math.asin(Math.min(0.8, stepLen / (2 * legLen))) * (1 - crouch * 0.72);

    const cyc = (((p.phase / TAU) % 1) + 1) % 1;
    const legR = gaitLeg(cyc, amp, run, crouch, gaitW);
    const legL = gaitLeg((cyc + 0.5) % 1, amp, run, crouch, gaitW);

    /* ---- hip height solved from the legs ------------------------------ */
    /* The pelvis sits exactly as high as the most extended leg allows, so the
       stance sole stays on the floor and the vertical bob is a *consequence* of
       the joint angles rather than a decorative sine. The old code clamped this
       upward with a crouch-dependent `floorY`, which could raise the pelvis
       above what the legs could reach — lifting both feet off the ground. */
    const solvedY = Math.max(legL.drop, legR.drop);
    const hipY = Math.max(0.34, Math.min(HIP_Y + 0.03, solvedY));
    const hipDev = hipY - HIP_Y;

    /* Weight shifts onto the stance leg (~2.5 cm) and the pelvis performs the
       transverse rotation of normal gait (±4.3°), blading away from the target
       when the bot is actually aiming. */
    const strideNow = Math.min(1, move / 0.18);
    const swayX = 0.025 * Math.sin(TAU * cyc) * strideNow;
    const pelvisYaw = p.aiming
      ? -0.12
      : 0.075 * Math.sin(TAU * cyc) * strideNow;
    const pelvisList = 0.085 * Math.sin(TAU * cyc + Math.PI / 2) * strideNow;

    if (p.dead) {
      this.applyDeath(p);
      return;
    }
    this.wasDead = false;

    /* Full euler reset, not just x. The death branch writes the tilt through a
       quaternion, which leaves `rotation.z` non-zero; clearing only x let a
       revived bot keep a lean from the pose it died in. */
    this.root.rotation.set(0, p.yaw, 0);
    this.root.position.y = 0;
    this.shadow.visible = true;
    this.group.visible = true;

    /* pelvis carries the legs, so the weight shift and both rotations land here.
       Crouching also carries the hips back over the heels — the counterweight to
       the forward trunk lean below. The thigh pivots are pushed forward by the
       same amount, so only the pelvis travels and the feet stay put. */
    const hipBack = crouch * 0.06;
    const stag = crouch * 0.075;
    this.hips.position.set(swayX, hipY, hipBack);
    this.hips.rotation.set(0, pelvisYaw, pelvisList);

    /* Staggered stance: right foot forward, left back, both a little wider.
       Translating a hip pivot in Z shifts the whole leg without changing its
       vertical extent, so both soles stay planted without a per-leg knee solve. */
    this.thighR.position.set(HIP_X + crouch * 0.022, 0, -hipBack - stag);
    this.thighL.position.set(-HIP_X - crouch * 0.022, 0, -hipBack + stag);

    /* legs — hip, knee and ankle each driven by their own anatomical curve */
    this.thighL.rotation.set(legL.hip, 0, 0);
    this.thighR.rotation.set(legR.hip, 0, 0);
    this.shinL.rotation.x = -legL.knee;
    this.shinR.rotation.x = -legR.knee;
    this.footL.rotation.x = -legL.ankle;
    this.footR.rotation.x = -legR.ankle;

    /* ---- trunk -------------------------------------------------------- */
    const pitch = Math.max(-0.85, Math.min(0.85, p.pitch));

    /* The thorax counter-rotates against the pelvis. That opposition is the
       clearest "this is a body, not a mannequin" cue — and because the rifle is
       a child of the thorax, it is rotated back by the same amount so the muzzle
       still points exactly where the bullets go. */
    const thoraxYaw = -pelvisYaw * 1.25;
    const trunkYaw = pelvisYaw + thoraxYaw;

    /* Crouch posture: the lumbar spine flexes forward and the thoracic spine
       extends back against it, which is how a person actually ducks — hips back,
       lower back rounded, chest and head still up on the target. The previous
       code applied *positive* X to both segments, and +X tilts the trunk toward
       +Z, i.e. backward. That is the recline that read as leaning away. */
    this.spine.rotation.set(
      -crouch * 0.3 + pitch * 0.12,
      thoraxYaw * 0.35,
      -pelvisList * 0.25,
    );
    this.torso.rotation.set(pitch * 0.3 + crouch * 0.16, thoraxYaw * 0.65, -pelvisList * 0.3);

    /* Gaze stabilisation: the head cancels most of the trunk's yaw so the eyes
       stay level, and leads the turn before the body follows. */
    let dy = p.yaw - this.prevYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.prevYaw = p.yaw;
    const lead = Math.max(-0.38, Math.min(0.38, dy * 6));
    this.head.rotation.set(
      pitch * 0.45,
      -trunkYaw * 0.55 + lead,
      -pelvisList * 0.4,
    );

    /* Cancel the residual crouch pitch so the rifle stays level while the body
       ducks. The gun rotates about its grip origin, so the firing hand stays on
       it and only the muzzle end lifts. */
    this.gun.rotation.set(pitch * 0.42 + crouch * 0.14, -trunkYaw, 0);

    /* ---- arms --------------------------------------------------------- */
    const recoil = p.firing > 0 ? p.firing : 0;
    /* The weapon is braced: as the body drops the elbows absorb, which is what
       keeps a carried rifle roughly level. Kept small because the hip drop is now
       a translation of the pelvis, not a rotation of the trunk. */
    const absorb = -hipDev * 0.5;
    this.gun.position.y = GUN_Y;

    tmpEuler.set(absorb * 0.6 + recoil * 0.15, 0, 0);
    this.armR.quaternion.copy(this.armBaseR).multiply(tmpQuat.setFromEuler(tmpEuler));
    tmpEuler.set(absorb * 0.6 + recoil * 0.09, 0, 0);
    this.armL.quaternion.copy(this.armBaseL).multiply(tmpQuat.setFromEuler(tmpEuler));

    tmpEuler.set(-crouch * 0.16 + pitch * 0.07 + absorb * 0.5, 0, 0);
    this.foreR.quaternion.copy(this.foreBaseR).multiply(tmpQuat.setFromEuler(tmpEuler));
    tmpEuler.set(-crouch * 0.24 + pitch * 0.1 + absorb * 0.4, 0, 0);
    this.foreL.quaternion.copy(this.foreBaseL).multiply(tmpQuat.setFromEuler(tmpEuler));

    this.flash.visible = p.firing > 0;
    if (p.firing > 0) {
      const s = 0.6 + p.firing * 0.55;
      this.flash.scale.set(s, s, s);
      flashMat.opacity = 0.55 + p.firing * 0.4;
    }
  }

  /**
   * Death choreography — impact → buckle → topple → settle.
   *
   * The previous version rotated a fully rigid plank 84.6° about its own feet
   * and pushed it 12 cm further down. Two things were wrong with that. The pivot
   * was at the ankles, so the chest swept *through* the floor (a point at height
   * y and depth z lands at 0.094y + 0.996z, which puts the chest front 13 cm
   * under). And nothing below the root ever moved, so the body fell as one piece
   * with its knees locked and its rifle still shouldered.
   *
   * Death is solved, not drawn.
   *
   * `ragdoll.ts` integrates 17 joint particles under gravity at a fixed 120 Hz
   * and this method maps the result onto the rig. There is no timeline, no
   * phase table and no shared pose — so two deaths cannot collapse into the same
   * shape, and the body conforms to the floor instead of being posed above or
   * through it.
   *
   * Direction comes from the killing shot, which `damageBot` already receives.
   * The *magnitude* of the impulse is art direction, not physics: a 7.62×39
   * round carries ~5.7 kg·m/s, which against a 78 kg body is 0.073 m/s. Real
   * gunshot victims are not thrown. The direction is honest; the strength is
   * turned up so the hit reads.
   */
  private applyDeath(p: BotPose): void {
    const t = p.deathT;
    const head = p.deathHeadshot === true;

    /* ---- physics ------------------------------------------------------ */
    /* Seed once, from the pose the bot actually died in. Bone lengths are
       measured off the living rig at that instant, so the first frame of physics
       is identical to the last frame of animation — no pop at the transition. */
    if (!this.rag.ready) {
      this.seedRagdoll(p, head);
      this.prevDeathT = 0;
      this.wasDead = true;
    }
    const dt = Math.max(0, Math.min(0.1, t - this.prevDeathT));
    this.prevDeathT = t;

    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.rag.advance(dt, this.deathSolids);
    this.poseFromRagdoll();

    /* The authored pose blocks that used to live here — root tilt, buckle drop,
       leg fold, trunk bend, arm slerp — are all gone. Every one of them was a
       hand-chosen angle, which is precisely why every corpse settled into the
       same shape. `poseFromRagdoll` above now derives the whole skeleton from
       solved particle positions instead. */

    /* ---- the rifle is released --------------------------------------- */
    /* Reparenting to `group` is what stops the weapon standing on end: as a
       child of the torso it inherited the 90° tilt, so the muzzle drove into
       the floor while the butt pointed at the ceiling. */
    if (this.gunAttached && t > 0.16) {
      this.group.attach(this.gun);
      this.gunAttached = false;
      this.gunRestY = this.gun.position.y;
    }
    if (!this.gunAttached) {
      const dt = Math.max(0, t - 0.16);
      const y = this.gunRestY - 0.5 * 9.81 * dt * dt;
      if (y <= 0.05) {
        this.gun.position.y = 0.05;
        /* The weapon's long axis is already horizontal, so lying flat needs
           only a yaw — pitching it would stand it back up. */
        this.gun.rotation.set(0, 0.85, 0.08);
      } else {
        this.gun.position.y = y;
        this.gun.rotation.set(dt * 4.2, dt * 1.6, dt * 2.9);
      }
    }

    this.flash.visible = false;
    /* The contact shadow tracks the solved chest, not the shot direction. A blob
       parked at a fixed offset from the impact line drifts away from the body as
       soon as the corpse rolls, which is most of the time. */
    this.shadow.position.set(
      this.rag.x[RG_CHEST] - this.group.position.x,
      0.015,
      this.rag.z[RG_CHEST] - this.group.position.z,
    );
    this.shadow.scale.set(1.35, 1.35, 1);
    this.shadow.visible = true;

    /* ---- floor clamp -------------------------------------------------- */
    /* Measured from the posed geometry, not from a rigid-trunk table. Zero the
       root first so the measurement is taken in floor space, then lift by
       exactly the depth of the lowest vertex. */
    this.root.position.y = 0;
    this.root.position.y = -this.floorDepth();

    this.group.visible = t < 6;
  }

  /**
   * Snapshot the living rig into ragdoll particles, then apply the killing
   * impulse.
   *
   * Every particle position is read from the rig's *current world matrices*, so
   * the ragdoll inherits the exact pose the bot died in — including a rifle at
   * the shoulder, a half-turned torso, whatever the gait happened to be doing.
   * That is why there is no snap at the handover.
   */
  private seedRagdoll(p: BotPose, headshot: boolean): void {
    this.group.updateMatrixWorld(true);

    const flat = seedFlat;
    const put = (i: number, v: THREE.Vector3): void => {
      flat[i * 3] = v.x;
      flat[i * 3 + 1] = v.y;
      flat[i * 3 + 2] = v.z;
    };

    this.hips.getWorldPosition(tmpV1);
    put(RG_PELVIS, tmpV1);

    /* The thorax group sits at the pelvis origin — the chest mesh is drawn
       upward from it — so the chest particle is placed 0.35 m up the trunk axis
       rather than at the group's own origin, which would collapse it onto the
       pelvis and make the spine bone zero-length. */
    this.torso.getWorldPosition(tmpV1);
    this.torso.getWorldQuaternion(tmpQ1);
    tmpV2.set(0, 0.35, 0).applyQuaternion(tmpQ1);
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

    /* No hand joint exists in the rig — the glove is drawn at the forearm's
       tip — so the hand particle is the far end of the forearm bone. */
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

    /* Toes sit at the front of the sole — ANKLE_Y below and TOE_Z ahead of the
       ankle, in the foot's own frame. */
    this.footL.getWorldQuaternion(tmpQ1);
    this.footL.getWorldPosition(tmpV1);
    tmpV2.set(0, -ANKLE_Y, TOE_Z).applyQuaternion(tmpQ1);
    put(RG_TOE_L, tmpV3.copy(tmpV1).add(tmpV2));

    this.footR.getWorldQuaternion(tmpQ1);
    this.footR.getWorldPosition(tmpV1);
    tmpV2.set(0, -ANKLE_Y, TOE_Z).applyQuaternion(tmpQ1);
    put(RG_TOE_R, tmpV3.copy(tmpV1).add(tmpV2));

    this.rag.seed(flat);

    /* ---- killing impulse --------------------------------------------- */
    /* A 7.62×39 round carries ~5.7 kg·m/s; against a 78 kg body that is
       0.073 m/s, so real gunshot victims are not thrown. This is therefore art
       direction, not physics — but the *direction* is not invented: the body
       gives way along the line of the shot and the head gives way most. */
    this.deathSeed = Math.random();
    const sd = this.deathSeed;
    const wx = p.x - (p.deathFromX ?? p.x);
    const wz = p.z - (p.deathFromZ ?? p.z - 1);
    const wl = Math.hypot(wx, wz);
    const fx = wl > 1e-3 ? wx / wl : 0;
    const fz = wl > 1e-3 ? wz / wl : 1;
    /* Lateral bias: a round that catches one shoulder spins the body as it
       drops. Seeded, so the same bot never spins the same way twice. */
    const lat = (sd - 0.5) * 1.6;
    const sx = fx - fz * lat;
    const sz = fz + fx * lat;
    /* Small on purpose. The round carries ~5.7 kg·m/s, which against 78 kg is
       0.073 m/s — what actually brings a body down is that its muscles stop
       holding it up, not the bullet pushing it. So the impulse only has to break
       the balance and pick a direction; gravity does the rest.
       The old values were 1.25–2.3 m/s on the chest and 1.5× that on the head,
       up to 36× and 54× physical. The head outran the chest by more than a metre
       per second, which on a 0.27 m neck meant the skull was dragged through the
       torso every substep — the inverted, twisted corpse in the report. */
    const push = (headshot ? 0.5 : 0.34) * (0.85 + sd * 0.3);

    this.rag.kick(RG_CHEST, sx * push, 0.05, sz * push);
    this.rag.kick(RG_HEAD, sx * push * 1.25, 0.1, sz * push * 1.25);
    /* The pelvis is driven *down*, not along the shot: postural tone fails
       first and the legs give way, which is what makes a body drop instead of
       being shoved. */
    this.rag.kick(RG_PELVIS, sx * push * 0.4, -0.45, sz * push * 0.4);
    this.rag.kick(RG_KNEE_L, 0, -0.2, 0);
    this.rag.kick(RG_KNEE_R, 0, -0.2, 0);

    /* ---- nearby geometry --------------------------------------------- */
    /* Filtered once here rather than tested every substep: a corpse only ever
       touches the handful of boxes within a couple of metres of where it fell,
       and the arena has dozens. */
    this.deathSolids.length = 0;
    for (let i = 0; i < SOLIDS.length; i++) {
      const s = SOLIDS[i];
      if (s.maxX < p.x - 2.5 || s.minX > p.x + 2.5) continue;
      if (s.maxZ < p.z - 2.5 || s.minZ > p.z + 2.5) continue;
      this.deathSolids.push(s);
    }
  }

  /**
   * Drive the rig from solved particle positions.
   *
   * Each joint's world orientation is built from the vector to its child, then
   * converted to a local quaternion against its parent. Joint positions are read
   * straight from the solver as well, so a millimetre of constraint error cannot
   * accumulate into a visible offset at the fingertips.
   */
  private poseFromRagdoll(): void {
    const R = this.rag;
    const gx = this.group.position.x;
    const gz = this.group.position.z;

    /* ---- pelvis frame: up = pelvis→chest, right = hip to hip ---------- */
    vUp.set(
      R.x[RG_CHEST] - R.x[RG_PELVIS],
      R.y[RG_CHEST] - R.y[RG_PELVIS],
      R.z[RG_CHEST] - R.z[RG_PELVIS],
    ).normalize();
    vRight.set(
      R.x[RG_HIP_R] - R.x[RG_HIP_L],
      R.y[RG_HIP_R] - R.y[RG_HIP_L],
      R.z[RG_HIP_R] - R.z[RG_HIP_L],
    );
    vRight.addScaledVector(vUp, -vRight.dot(vUp)).normalize();
    vFwd.crossVectors(vRight, vUp);
    m4.makeBasis(vRight, vUp, vFwd);
    qPelvis.setFromRotationMatrix(m4);

    this.hips.position.set(R.x[RG_PELVIS] - gx, R.y[RG_PELVIS], R.z[RG_PELVIS] - gz);
    this.hips.quaternion.copy(qPelvis);

    /* ---- thorax ------------------------------------------------------- */
    /* The pelvis→chest rotation is split across the lumbar and thoracic joints
       by slerp fraction. Quaternion powers compose, so slerp(id, q, 0.55)
       followed by slerp(id, q, 0.45) is exactly q — the trunk bends across two
       joints and the chest still lands where the solver put it. */
    vRight2.copy(vRight).addScaledVector(vUp, -vRight.dot(vUp)).normalize();
    vFwd2.crossVectors(vRight2, vUp);
    m4.makeBasis(vRight2, vUp, vFwd2);
    qChest.setFromRotationMatrix(m4);

    qTmp.copy(qPelvis).invert().multiply(qChest);
    this.spine.quaternion.copy(qIdent).slerp(qTmp, 0.55);
    this.torso.quaternion.copy(qIdent).slerp(qTmp, 0.45);

    /* ---- head: follows the neck axis, so it droops on its own --------- */
    vUp2.set(
      R.x[RG_HEAD] - R.x[RG_CHEST],
      R.y[RG_HEAD] - R.y[RG_CHEST],
      R.z[RG_HEAD] - R.z[RG_CHEST],
    ).normalize();
    vRight3.copy(vRight2).addScaledVector(vUp2, -vRight2.dot(vUp2)).normalize();
    vFwd3.crossVectors(vRight3, vUp2);
    m4.makeBasis(vRight3, vUp2, vFwd3);
    qHead.setFromRotationMatrix(m4);
    qTmp.copy(qChest).invert().multiply(qHead);
    this.head.quaternion.copy(qTmp);

    /* ---- arms --------------------------------------------------------- */
    this.solveLimb(
      RG_SHOULDER_R,
      RG_ELBOW_R,
      RG_HAND_R,
      qChest,
      this.armR,
      this.foreR,
    );
    this.solveLimb(
      RG_SHOULDER_L,
      RG_ELBOW_L,
      RG_HAND_L,
      qChest,
      this.armL,
      this.foreL,
    );

    /* ---- legs --------------------------------------------------------- */
    this.solveLimb(RG_HIP_R, RG_KNEE_R, RG_FOOT_R, qPelvis, this.thighR, this.shinR);
    this.solveLimb(RG_HIP_L, RG_KNEE_L, RG_FOOT_L, qPelvis, this.thighL, this.shinL);

    /* ---- feet: toe forward, sole flat --------------------------------- */
    this.solveFoot(RG_HIP_R, RG_KNEE_R, RG_FOOT_R, RG_TOE_R, this.footR);
    this.solveFoot(RG_HIP_L, RG_KNEE_L, RG_FOOT_L, RG_TOE_L, this.footL);
  }

  /**
   * Three-point limb: orient the upper segment from `a`→`b`, the lower from
   * `b`→`c`, and place each child joint at the solved position.
   *
   * The rig builds every limb along −Y, so the rotation is whatever takes −Y
   * onto the bone vector. That is a minimal rotation and leaves roll
   * unspecified, which is fine for a corpse — the elbow and knee bend in a plane
   * fixed by the hinge constraint, so the missing degree of freedom never shows.
   */
  private solveLimb(
    a: number,
    b: number,
    c: number,
    parentQuat: THREE.Quaternion,
    upper: THREE.Group,
    lower: THREE.Group,
  ): void {
    const R = this.rag;
    const gx = this.group.position.x;
    const gz = this.group.position.z;

    vDir.set(R.x[b] - R.x[a], R.y[b] - R.y[a], R.z[b] - R.z[a]).normalize();
    qUpper.setFromUnitVectors(vDown, vDir);
    qTmp.copy(parentQuat).invert().multiply(qUpper);
    upper.quaternion.copy(qTmp);

    vTmp
      .set(R.x[a] - gx, R.y[a], R.z[a] - gz)
      .sub(this.hips.position)
      .applyQuaternion(qInv.copy(parentQuat).invert());
    upper.position.copy(vTmp);

    vDir.set(R.x[c] - R.x[b], R.y[c] - R.y[b], R.z[c] - R.z[b]).normalize();
    qFore.setFromUnitVectors(vDown, vDir);
    qTmp.copy(qUpper).invert().multiply(qFore);
    lower.quaternion.copy(qTmp);

    vTmp.set(R.x[b] - R.x[a], R.y[b] - R.y[a], R.z[b] - R.z[a]);
    vTmp.applyQuaternion(qInv.copy(qUpper).invert());
    lower.position.copy(vTmp);
  }

  /**
   * Foot orientation from the ankle→toe vector.
   *
   * One direction is not enough for a foot: it needs a roll, or the sole points
   * wherever the shin happens to be. The shin supplies the second axis, which is
   * also physically right — a foot follows the leg it hangs from.
   *
   * The shin's world orientation is recomputed from the particles rather than
   * read back with `getWorldQuaternion`, because the scene graph's matrices are
   * not refreshed until the renderer runs — reading them here returns the
   * previous frame's pose and the feet lag one frame behind the legs.
   */
  private solveFoot(
    hip: number,
    knee: number,
    ankle: number,
    toe: number,
    foot: THREE.Group,
  ): void {
    const R = this.rag;

    vDir.set(R.x[knee] - R.x[hip], R.y[knee] - R.y[hip], R.z[knee] - R.z[hip]).normalize();
    qThigh.setFromUnitVectors(vDown, vDir);
    vDir.set(R.x[ankle] - R.x[knee], R.y[ankle] - R.y[knee], R.z[ankle] - R.z[knee]).normalize();
    qShin.setFromUnitVectors(vDown, vDir);
    qTmp.copy(qThigh).invert().multiply(qShin);
    qShin.copy(qThigh).multiply(qTmp);

    /* Forward is ankle→toe. The foot mesh points along −Z, so the basis Z
       column is *backward*. */
    vAlt
      .set(R.x[toe] - R.x[ankle], R.y[toe] - R.y[ankle], R.z[toe] - R.z[ankle])
      .normalize();
    vUp.set(
      R.x[ankle] - R.x[knee],
      R.y[ankle] - R.y[knee],
      R.z[ankle] - R.z[knee],
    ).normalize();
    vUp.addScaledVector(vAlt, -vUp.dot(vAlt)).normalize();
    vDir.copy(vAlt).negate();
    vRight.crossVectors(vUp, vDir);
    m4.makeBasis(vRight, vUp, vDir);
    qFoot.setFromRotationMatrix(m4);

    qTmp.copy(qShin).invert().multiply(qFoot);
    foot.quaternion.copy(qTmp);

    vTmp.set(R.x[ankle] - R.x[knee], R.y[ankle] - R.y[knee], R.z[ankle] - R.z[knee]);
    vTmp.applyQuaternion(qInv.copy(qShin).invert());
    foot.position.copy(vTmp);
  }

  /**
   * Depth of the lowest point of the *posed* body below the floor, as a
   * non-positive number.
   *
   * The previous clamp was analytic: six probes on a rigid-trunk assumption,
   * evaluated as `h·cosθ − d·sinθ`. That is exact only if the trunk is one
   * immovable stick — but the head rolls up to 40° on its own joint, the arms
   * slerp to a hang and the legs fold, none of which the table knew about. The
   * pelvis probe therefore reported clearance while the skull sat 8–15 cm under
   * the floor. This measures the real thing: every segment's geometry box,
   * transformed by its current world matrix.
   *
   * Runs only while a bot is dead, over 13 segments sampled to ~48 vertices
   * each.
   */
  private floorDepth(): number {
    this.group.updateMatrixWorld(true);
    let minY = 0;
    for (let i = 0; i < this.bodyMeshes.length; i++) {
      const e = this.bodyMeshes[i].matrixWorld.elements;
      const s = this.bodySamples[i];
      /* Only world Y is needed, so this is the one row of the matrix that
         matters — three multiply-adds per sample instead of a full transform. */
      for (let j = 0; j < s.length; j += 3) {
        const wy = e[1] * s[j] + e[5] * s[j + 1] + e[9] * s[j + 2] + e[13];
        if (wy < minY) minY = wy;
      }
    }
    return minY;
  }

  reset(): void {
    if (!this.gunAttached) {
      this.torso.add(this.gun);
      this.gunAttached = true;
    }
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.hips.position.set(0, HIP_Y, 0);
    this.hips.rotation.set(0, 0, 0);
    this.thighL.position.set(-HIP_X, 0, 0);
    this.thighR.position.set(HIP_X, 0, 0);
    this.spine.rotation.set(0, 0, 0);
    this.torso.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.thighL.rotation.set(0, 0, 0);
    this.thighR.rotation.set(0, 0, 0);
    this.shinL.rotation.set(0, 0, 0);
    this.shinR.rotation.set(0, 0, 0);
    this.footL.rotation.set(0, 0, 0);
    this.footR.rotation.set(0, 0, 0);
    this.armL.quaternion.copy(this.armBaseL);
    this.armR.quaternion.copy(this.armBaseR);
    this.foreL.quaternion.copy(this.foreBaseL);
    this.foreR.quaternion.copy(this.foreBaseR);
    this.gun.rotation.set(0, 0, 0);
    this.gun.position.set(GUN_X, GUN_Y, GUN_Z);
    this.prevYaw = 0;
    this.wasDead = false;
    /* Clear the ragdoll so the next death seeds from a fresh living pose. Left
       armed, a revived bot would keep the solver's last corpse state and
       collapse the instant it took its first step. */
    this.rag.ready = false;
    this.rag.settled = false;
    this.prevDeathT = 0;
    this.flash.visible = false;
    this.group.visible = true;
    this.shadow.position.set(0, 0.015, 0);
    this.shadow.scale.set(1, 1, 1);
    this.shadow.visible = true;

    /* Every joint offset the solver may have written, back to the authored rig.
       Without this a revived bot kept its corpse's arm, shin and foot offsets —
       detached limbs that the living pose could never correct, because it only
       ever writes rotations. */
    if (this.rigBase !== null) {
      for (let i = 0; i < this.rigBase.length; i++) {
        const b = this.rigBase[i];
        b.n.position.set(b.x, b.y, b.z);
      }
    }
  }

  /** Geometries and materials are shared per team — detach only. */
  dispose(): void {
    this.group.removeFromParent();
    this.group.clear();
  }
}

/* Scratch objects — `apply` runs for every bot every frame. */
const tmpEuler = new THREE.Euler();
const tmpQuat = new THREE.Quaternion();

/* Ragdoll bridge scratch. Seeding and posing run once per dead bot per frame,
   and a corpse allocates nothing: every vector and quaternion below is reused. */
const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpQ1 = new THREE.Quaternion();

const vUp = new THREE.Vector3();
const vUp2 = new THREE.Vector3();
const vRight = new THREE.Vector3();
const vRight2 = new THREE.Vector3();
const vRight3 = new THREE.Vector3();
const vFwd = new THREE.Vector3();
const vFwd2 = new THREE.Vector3();
const vFwd3 = new THREE.Vector3();
const vDir = new THREE.Vector3();
const vAlt = new THREE.Vector3();
const vTmp = new THREE.Vector3();
/** Limb bones are built along −Y, so this is the "from" axis for every solve. */
const vDown = new THREE.Vector3(0, -1, 0);

const qPelvis = new THREE.Quaternion();
const qChest = new THREE.Quaternion();
const qHead = new THREE.Quaternion();
const qUpper = new THREE.Quaternion();
const qFore = new THREE.Quaternion();
const qThigh = new THREE.Quaternion();
const qShin = new THREE.Quaternion();
const qFoot = new THREE.Quaternion();
const qTmp = new THREE.Quaternion();
const qInv = new THREE.Quaternion();
const qIdent = new THREE.Quaternion();
const m4 = new THREE.Matrix4();
/** 17 particles × xyz, filled by `seedRagdoll`. */
const seedFlat = new Float32Array(17 * 3);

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
