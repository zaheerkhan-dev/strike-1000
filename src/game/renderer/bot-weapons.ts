/**
 * Third-person world weapon meshes for bots (AK-47, M4A1, MP5, Deagle, AWP).
 *
 * Every weapon shares one local convention:
 *   - Origin (0, 0, 0) sits on the firing hand's pistol grip centre.
 *   - Barrel points along −Z; top rail is +Y.
 *   - `support`, `mag`, and `muzzle` anchors are authored directly in weapon
 *     space so the bot's real-time 2-bone arm IK, reload animation, muzzle flash
 *     and bullet tracers all agree to the millimetre.
 */
import * as THREE from '../three';
import type { WeaponId } from '../types';
import { shotgunGeometry } from './shotgun-model';
import { knifeColor, knifePieces } from './knife-model';

export interface BotWeaponSpec {
  geo: THREE.BufferGeometry;
  /** Firing hand anchor in weapon space (always at origin). */
  grip: THREE.Vector3;
  /** Support hand anchor in weapon space (under handguard). */
  support: THREE.Vector3;
  /** Magazine well anchor in weapon space (reload target). */
  mag: THREE.Vector3;
  /** Barrel muzzle tip in weapon space (flash & tracer origin). */
  muzzle: THREE.Vector3;
  /** Half-thickness when lying flat on its side on the floor after death. */
  restHalfWidth: number;
}

const STEEL = 0x3b3d42;
const DARK_STEEL = 0x26282c;
const POLYMER = 0x1d1f22;
const WOOD = 0x7b4c28;
const WOOD_DARK = 0x5c361b;
const BAKELITE = 0x874525;
const OLIVE = 0x4e5b38;
const SILVER = 0x8f969e;
const LENS = 0x1d3444;

interface Part {
  geo: THREE.BufferGeometry;
  color: number;
}

function paintAndMerge(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();

  for (const { geo, color } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    c.setHex(color);

    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    const t = g.attributes.uv as THREE.BufferAttribute | undefined;

    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
      col.push(c.r, c.g, c.b);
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

function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

function barrel(r1: number, r2: number, len: number, x: number, y: number, z: number, seg = 8): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r2, len, seg);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

function buildAK47(): BotWeaponSpec {
  const parts: Part[] = [
    // Pistol grip centred around origin
    { geo: box(0.036, 0.115, 0.052, 0, -0.015, 0.005, -0.26), color: WOOD_DARK },
    // Trigger guard
    { geo: box(0.022, 0.01, 0.075, 0, 0.025, -0.05), color: DARK_STEEL },
    // Receiver & dust cover
    { geo: box(0.048, 0.068, 0.255, 0, 0.074, -0.085), color: DARK_STEEL },
    { geo: box(0.042, 0.024, 0.22, 0, 0.112, -0.075), color: STEEL },
    // Wooden stock angling slightly downward to seat into the shoulder
    { geo: box(0.042, 0.062, 0.23, 0, 0.058, 0.145, -0.1), color: WOOD },
    { geo: box(0.044, 0.092, 0.024, 0, 0.042, 0.26, -0.06), color: DARK_STEEL },
    // Lower & upper wood handguards
    { geo: box(0.046, 0.048, 0.185, 0, 0.07, -0.30), color: WOOD },
    { geo: barrel(0.017, 0.017, 0.16, 0, 0.104, -0.295), color: WOOD_DARK },
    // Gas tube & gas block
    { geo: barrel(0.011, 0.011, 0.11, 0, 0.106, -0.425), color: STEEL },
    { geo: box(0.024, 0.042, 0.032, 0, 0.095, -0.465), color: DARK_STEEL },
    // Barrel & slant muzzle brake
    { geo: barrel(0.012, 0.013, 0.27, 0, 0.082, -0.525), color: STEEL },
    { geo: barrel(0.015, 0.015, 0.036, 0, 0.082, -0.665), color: DARK_STEEL },
    // Front sight post
    { geo: box(0.014, 0.048, 0.022, 0, 0.112, -0.61), color: DARK_STEEL },
    // Selector lever, charging handle, rear sight, cleaning rod and sling
    { geo: box(0.006, 0.012, 0.11, 0.028, 0.08, -0.06, 0.1), color: STEEL },
    { geo: box(0.02, 0.012, 0.014, 0.032, 0.094, -0.14), color: STEEL },
    { geo: box(0.018, 0.016, 0.04, 0, 0.132, -0.16), color: DARK_STEEL },
    { geo: barrel(0.004, 0.004, 0.24, 0, 0.062, -0.51), color: DARK_STEEL },
    { geo: box(0.008, 0.008, 0.36, -0.028, 0.02, -0.06, -0.05), color: OLIVE },
    // Curved banana magazine (two angled segments)
    { geo: box(0.034, 0.115, 0.062, 0, -0.008, -0.145, 0.18), color: BAKELITE },
    { geo: box(0.033, 0.11, 0.06, 0, -0.102, -0.175, 0.42), color: BAKELITE },
  ];

  return {
    geo: paintAndMerge(parts),
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.015, 0.042, -0.30),
    mag: new THREE.Vector3(0, -0.06, -0.16),
    muzzle: new THREE.Vector3(0, 0.082, -0.69),
    restHalfWidth: 0.032,
  };
}

function buildM4A1(): BotWeaponSpec {
  const parts: Part[] = [
    // Ergonomic polymer pistol grip
    { geo: box(0.034, 0.11, 0.048, 0, -0.012, 0.004, -0.24), color: POLYMER },
    // Upper & lower receiver
    { geo: box(0.048, 0.072, 0.235, 0, 0.076, -0.075), color: DARK_STEEL },
    // Carry handle / optics rail & rear aperture
    { geo: box(0.034, 0.028, 0.16, 0, 0.126, -0.07), color: STEEL },
    { geo: box(0.038, 0.02, 0.042, 0, 0.138, 0.012), color: POLYMER },
    // Buffer tube & collapsible tactical stock
    { geo: barrel(0.018, 0.018, 0.21, 0, 0.088, 0.14), color: STEEL },
    { geo: box(0.042, 0.102, 0.115, 0, 0.066, 0.21), color: POLYMER },
    // Ribbed quad-rail handguard
    { geo: barrel(0.028, 0.028, 0.22, 0, 0.082, -0.30, 8), color: POLYMER },
    { geo: box(0.056, 0.016, 0.20, 0, 0.082, -0.30), color: DARK_STEEL },
    // Barrel & flash hider
    { geo: barrel(0.011, 0.012, 0.24, 0, 0.084, -0.52), color: STEEL },
    { geo: barrel(0.015, 0.014, 0.048, 0, 0.084, -0.645), color: DARK_STEEL },
    // Classic A-frame front sight triangle
    { geo: box(0.016, 0.058, 0.036, 0, 0.118, -0.445), color: DARK_STEEL },
    // Red dot, ejection cover, forward assist and sling loops
    { geo: barrel(0.02, 0.02, 0.09, 0, 0.165, -0.05, 10), color: POLYMER },
    { geo: barrel(0.017, 0.017, 0.006, 0, 0.165, -0.096, 10), color: LENS },
    { geo: box(0.004, 0.022, 0.07, 0.026, 0.078, -0.09), color: STEEL },
    { geo: barrel(0.008, 0.008, 0.03, 0.028, 0.102, -0.01), color: STEEL },
    { geo: box(0.006, 0.022, 0.012, -0.018, 0.05, -0.44), color: STEEL },
    { geo: box(0.006, 0.022, 0.012, -0.022, 0.012, 0.22), color: STEEL },
    // STANAG magazine
    { geo: box(0.032, 0.155, 0.062, 0, -0.024, -0.145, 0.14), color: STEEL },
  ];

  return {
    geo: paintAndMerge(parts),
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.015, 0.05, -0.30),
    mag: new THREE.Vector3(0, -0.05, -0.145),
    muzzle: new THREE.Vector3(0, 0.084, -0.675),
    restHalfWidth: 0.034,
  };
}

function buildMP5(): BotWeaponSpec {
  const parts: Part[] = [
    { geo: box(0.032, 0.105, 0.046, 0, -0.01, 0.004, -0.24), color: POLYMER },
    { geo: box(0.044, 0.064, 0.24, 0, 0.072, -0.08), color: DARK_STEEL },
    // Cocking tube above receiver
    { geo: barrel(0.015, 0.015, 0.22, 0, 0.108, -0.19), color: STEEL },
    // Tapered polymer forend
    { geo: box(0.044, 0.046, 0.15, 0, 0.066, -0.255), color: POLYMER },
    // Barrel & hooded sight
    { geo: barrel(0.013, 0.013, 0.12, 0, 0.076, -0.37), color: STEEL },
    { geo: box(0.018, 0.038, 0.02, 0, 0.11, -0.34), color: DARK_STEEL },
    // Retractable wire stock
    { geo: box(0.042, 0.014, 0.20, 0, 0.082, 0.13), color: STEEL },
    { geo: box(0.04, 0.095, 0.024, 0, 0.064, 0.235), color: POLYMER },
    // Drum sight, ejection port, sling loop and stock arms
    { geo: barrel(0.014, 0.014, 0.022, 0, 0.122, 0.0, 10), color: DARK_STEEL },
    { geo: box(0.004, 0.02, 0.055, 0.024, 0.084, -0.07), color: STEEL },
    { geo: box(0.006, 0.022, 0.012, -0.025, 0.07, 0.04), color: STEEL },
    { geo: box(0.006, 0.01, 0.17, -0.022, 0.066, 0.14), color: STEEL },
    { geo: box(0.006, 0.01, 0.17, 0.022, 0.066, 0.14), color: STEEL },
    // Curved slim 9mm mag
    { geo: box(0.026, 0.175, 0.044, 0, -0.032, -0.135, 0.18), color: DARK_STEEL },
  ];

  return {
    geo: paintAndMerge(parts),
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.012, 0.045, -0.24),
    mag: new THREE.Vector3(0, -0.06, -0.135),
    muzzle: new THREE.Vector3(0, 0.076, -0.44),
    restHalfWidth: 0.028,
  };
}

function buildDeagle(): BotWeaponSpec {
  const parts: Part[] = [
    { geo: box(0.034, 0.115, 0.054, 0, -0.008, 0.008, -0.26), color: POLYMER },
    { geo: box(0.036, 0.042, 0.23, 0, 0.062, -0.075), color: SILVER },
    { geo: box(0.032, 0.026, 0.16, 0, 0.034, -0.055), color: DARK_STEEL },
    { geo: box(0.012, 0.012, 0.018, 0, 0.086, -0.17), color: POLYMER },
    // Rear sight, hammer, trigger guard and the dark of the bore
    { geo: box(0.022, 0.012, 0.014, 0, 0.088, 0.028), color: POLYMER },
    { geo: box(0.01, 0.024, 0.016, 0, 0.066, 0.046, -0.5), color: DARK_STEEL },
    { geo: box(0.012, 0.008, 0.062, 0, 0.006, -0.05), color: DARK_STEEL },
    { geo: barrel(0.009, 0.009, 0.006, 0, 0.062, -0.192), color: POLYMER },
  ];

  return {
    geo: paintAndMerge(parts),
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.02, -0.004, -0.01),
    mag: new THREE.Vector3(0, -0.06, 0.01),
    muzzle: new THREE.Vector3(0, 0.062, -0.20),
    restHalfWidth: 0.022,
  };
}

function buildAWP(): BotWeaponSpec {
  const parts: Part[] = [
    // Thumbhole olive chassis & pistol grip
    { geo: box(0.038, 0.105, 0.052, 0, -0.008, 0.006, -0.2), color: OLIVE },
    { geo: box(0.05, 0.074, 0.42, 0, 0.072, -0.13), color: OLIVE },
    // Rear stock with cheek rest
    { geo: box(0.046, 0.095, 0.25, 0, 0.056, 0.17), color: OLIVE },
    { geo: box(0.048, 0.03, 0.12, 0, 0.112, 0.16), color: POLYMER },
    // Heavy fluted barrel & muzzle brake
    { geo: barrel(0.014, 0.017, 0.46, 0, 0.09, -0.56), color: DARK_STEEL },
    { geo: box(0.032, 0.03, 0.062, 0, 0.09, -0.81), color: STEEL },
    // Elevated sniper scope + rings + objective lens
    { geo: barrel(0.022, 0.022, 0.26, 0, 0.148, -0.11, 10), color: POLYMER },
    { geo: barrel(0.029, 0.024, 0.06, 0, 0.148, -0.25, 10), color: POLYMER },
    { geo: barrel(0.024, 0.027, 0.05, 0, 0.148, 0.03, 10), color: POLYMER },
    { geo: barrel(0.025, 0.025, 0.01, 0, 0.148, -0.28, 10), color: LENS },
    { geo: box(0.024, 0.032, 0.022, 0, 0.118, -0.18), color: STEEL },
    { geo: box(0.024, 0.032, 0.022, 0, 0.118, -0.03), color: STEEL },
    // Folded bipod, butt pad and bolt knob
    { geo: barrel(0.006, 0.006, 0.2, -0.014, 0.04, -0.43), color: DARK_STEEL },
    { geo: barrel(0.006, 0.006, 0.2, 0.014, 0.04, -0.43), color: DARK_STEEL },
    { geo: box(0.05, 0.11, 0.018, 0, 0.056, 0.302), color: POLYMER },
    { geo: box(0.022, 0.022, 0.022, 0.062, 0.09, 0.02), color: POLYMER },
    // Bolt handle & box magazine
    { geo: box(0.05, 0.014, 0.014, 0.032, 0.09, 0.02), color: SILVER },
    { geo: box(0.034, 0.085, 0.068, 0, 0.0, -0.11), color: DARK_STEEL },
  ];

  return {
    geo: paintAndMerge(parts),
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.016, 0.044, -0.32),
    mag: new THREE.Vector3(0, -0.03, -0.11),
    muzzle: new THREE.Vector3(0, 0.09, -0.85),
    restHalfWidth: 0.034,
  };
}

function buildShotgun(): BotWeaponSpec {
  const geo = shotgunGeometry();
  geo.translate(0, 0.035, 0);
  return {
    geo,
    grip: new THREE.Vector3(0, 0, 0),
    support: new THREE.Vector3(-0.016, 0.06, -0.35),
    mag: new THREE.Vector3(0, 0.05, -0.13),
    muzzle: new THREE.Vector3(0, 0.123, -0.66),
    restHalfWidth: 0.03,
  };
}

function buildKnife(): BotWeaponSpec {
  return {
    geo: paintAndMerge(knifePieces().map(({ geo, finish }) => ({ geo, color: knifeColor(finish) }))),
    grip: new THREE.Vector3(0, 0, 0.055),
    support: new THREE.Vector3(-0.2, 0, 0.05),
    mag: new THREE.Vector3(-0.2, 0, 0.05),
    muzzle: new THREE.Vector3(0, 0, -0.185),
    restHalfWidth: 0.013,
  };
}

const weaponCache = new Map<WeaponId, BotWeaponSpec>();

export function getBotWeapon(id: WeaponId): BotWeaponSpec {
  let spec = weaponCache.get(id);
  if (!spec) {
    if (id === 1) spec = buildAK47();
    else if (id === 2) spec = buildM4A1();
    else if (id === 3) spec = buildMP5();
    else if (id === 4) spec = buildDeagle();
    else if (id === 6) spec = buildShotgun();
    else if (id === 7) spec = buildKnife();
    else spec = buildAWP();
    weaponCache.set(id, spec);
  }
  return spec;
}

export function disposeBotWeapons(): void {
  weaponCache.forEach((s) => s.geo.dispose());
  weaponCache.clear();
}
