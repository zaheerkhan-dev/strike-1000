/**
 * CS 1.6 arsenal — five weapons with deterministic recoil tables.
 * Values are authoritative (see math-and-balance §6).
 */
import type { WeaponId } from '../types';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  short: string;
  slot: number;
  auto: boolean;
  mag: number;
  reserve: number;
  rpm: number;
  interval: number;
  damage: number;
  headMult: number;
  legMult: number;
  /** CS 1.6 armor penetration ratio (fraction of raw damage passing directly to HP vs kevlar/helmet). */
  armorPen: number;
  maxSpeed: number;
  baseSpread: number;
  moveSpread: number;
  airSpread: number;
  burstSpread: number;
  crouchBonus: number;
  scopeSpreadMult: number;
  zoomFovs: number[];
  rangeModifier: number;
  reloadTime: number;
  recoil: Float32Array; // [pitch, yaw] pairs
  recoilRecovery: number;
  canSilence: boolean;
  silencedSpreadMult: number;
  boltTime: number;
  drawTime: number;
  tracerColor: number;
  /** damage falloff reference distance (m) */
  falloffRef: number;
  /** Ballistic kill knockback impulse scale (m/s) — scales ragdoll impact force by caliber. */
  impactForce: number;
  /** Upward kinetic shock lift on heavy-caliber kills (m/s). */
  impactLift: number;
}

type Pair = [number, number];

const AK: Pair[] = [
  [0.55, 0.0], [0.62, 0.04], [0.7, -0.06], [0.78, 0.1], [0.86, -0.12],
  [0.95, 0.16], [1.05, -0.18], [1.2, 0.22], [0.35, 0.55], [0.2, 0.72],
  [0.14, 0.8], [0.1, 0.62], [0.08, 0.3], [0.06, -0.2], [0.05, -0.55],
  [0.04, -0.78], [0.03, -0.85], [0.02, -0.62], [0.02, -0.28], [0.01, 0.22],
  [0.01, 0.58], [0.0, 0.74], [0.0, 0.66], [0.0, 0.32], [0.0, -0.18],
  [0.0, -0.52], [0.0, -0.7], [0.0, -0.48], [0.0, -0.12], [0.0, 0.24],
];

const M4: Pair[] = [
  [0.42, 0.0], [0.48, 0.03], [0.54, -0.04], [0.6, 0.07], [0.66, -0.09],
  [0.72, 0.12], [0.8, -0.13], [0.9, 0.16], [0.28, 0.42], [0.16, 0.55],
  [0.11, 0.62], [0.08, 0.48], [0.06, 0.22], [0.05, -0.16], [0.04, -0.42],
  [0.03, -0.6], [0.02, -0.66], [0.02, -0.48], [0.01, -0.2], [0.01, 0.18],
  [0.01, 0.45], [0.0, 0.58], [0.0, 0.5], [0.0, 0.24], [0.0, -0.14],
  [0.0, -0.4], [0.0, -0.54], [0.0, -0.36], [0.0, -0.08], [0.0, 0.2],
];

const MP5: Pair[] = [
  [0.3, 0.0], [0.34, 0.03], [0.38, -0.04], [0.42, 0.06], [0.46, -0.08],
  [0.5, 0.1], [0.55, -0.11], [0.6, 0.13], [0.2, 0.3], [0.12, 0.4],
  [0.09, 0.46], [0.07, 0.36], [0.05, 0.16], [0.04, -0.12], [0.03, -0.3],
  [0.03, -0.42], [0.02, -0.48], [0.02, -0.34], [0.01, -0.14], [0.01, 0.14],
  [0.01, 0.32], [0.0, 0.42], [0.0, 0.36], [0.0, 0.16], [0.0, -0.1],
  [0.0, -0.28], [0.0, -0.38], [0.0, -0.26], [0.0, -0.06], [0.0, 0.14],
];

const DEAGLE: Pair[] = [
  [1.95, 0.0], [2.15, 0.12], [2.3, -0.16], [2.4, 0.2], [2.5, -0.24],
  [2.55, 0.28], [2.6, -0.3], [2.65, 0.32], [2.7, -0.34], [2.72, 0.36],
  [2.74, -0.38], [2.76, 0.4], [2.78, -0.4], [2.8, 0.42], [2.8, -0.42],
  [2.8, 0.44], [2.8, -0.44], [2.8, 0.44], [2.8, -0.44], [2.8, 0.44],
  [2.8, -0.44], [2.8, 0.44], [2.8, -0.44], [2.8, 0.44], [2.8, -0.44],
  [2.8, 0.44], [2.8, -0.44], [2.8, 0.44], [2.8, -0.44], [2.8, 0.44],
];

const AWP: Pair[] = [
  [3.4, 0.0], [3.6, 0.2], [3.8, -0.24], [4.0, 0.28], [4.1, -0.3],
  [4.2, 0.32], [4.3, -0.34], [4.4, 0.36], [4.4, -0.36], [4.5, 0.38],
  [4.5, -0.38], [4.5, 0.4], [4.5, -0.4], [4.5, 0.4], [4.5, -0.4],
  [4.5, 0.4], [4.5, -0.4], [4.5, 0.4], [4.5, -0.4], [4.5, 0.4],
  [4.5, -0.4], [4.5, 0.4], [4.5, -0.4], [4.5, 0.4], [4.5, -0.4],
  [4.5, 0.4], [4.5, -0.4], [4.5, 0.4], [4.5, -0.4], [4.5, 0.4],
];

const SHOTGUN: Pair[] = [
  [3.1, 0.0], [3.3, 0.35], [3.4, -0.4], [3.5, 0.45], [3.5, -0.45], [3.6, 0.5], [3.6, -0.5],
];

const flat = (p: Pair[]): Float32Array => {
  const a = new Float32Array(p.length * 2);
  p.forEach((v, i) => {
    a[i * 2] = v[0];
    a[i * 2 + 1] = v[1];
  });
  return a;
};

const base = {
  headMult: 4.0,
  legMult: 0.75,
  auto: true,
  canSilence: false,
  silencedSpreadMult: 1,
  boltTime: 0,
  airSpread: 0.055,
  burstSpread: 0.012,
  crouchBonus: 0.0016,
  falloffRef: 12.5,
};

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  1: {
    ...base,
    id: 1,
    name: 'AK-47',
    short: 'AK47',
    slot: 1,
    mag: 30,
    reserve: 90,
    rpm: 600,
    interval: 0.1,
    damage: 36,
    headMult: 4.0,
    armorPen: 0.775,
    maxSpeed: 5.35,
    baseSpread: 0.0032,
    moveSpread: 0.055,
    scopeSpreadMult: 0.34,
    zoomFovs: [58],
    rangeModifier: 0.98,
    reloadTime: 2.5,
    recoil: flat(AK),
    recoilRecovery: 9.5,
    drawTime: 0.55,
    tracerColor: 0xffb15a,
    impactForce: 1.45,
    impactLift: 0.08,
  },
  2: {
    ...base,
    id: 2,
    name: 'Maverick M4A1',
    short: 'M4A1',
    slot: 2,
    mag: 30,
    reserve: 90,
    rpm: 666,
    interval: 60 / 666,
    damage: 33,
    headMult: 3.7,
    armorPen: 0.7,
    maxSpeed: 5.45,
    baseSpread: 0.0026,
    moveSpread: 0.046,
    scopeSpreadMult: 0.3,
    zoomFovs: [55],
    rangeModifier: 0.97,
    reloadTime: 3.05,
    recoil: flat(M4),
    recoilRecovery: 10.5,
    canSilence: true,
    silencedSpreadMult: 0.72,
    drawTime: 0.5,
    tracerColor: 0xffd08a,
    impactForce: 1.15,
    impactLift: 0.05,
  },
  3: {
    ...base,
    id: 3,
    name: 'MP5-Navy',
    short: 'MP5',
    slot: 3,
    mag: 30,
    reserve: 120,
    rpm: 800,
    interval: 0.075,
    damage: 24,
    headMult: 3.5,
    armorPen: 0.5,
    maxSpeed: 5.85,
    baseSpread: 0.004,
    moveSpread: 0.03,
    scopeSpreadMult: 0.4,
    zoomFovs: [60],
    rangeModifier: 0.84,
    reloadTime: 2.1,
    recoil: flat(MP5),
    recoilRecovery: 12.0,
    drawTime: 0.42,
    tracerColor: 0xffc070,
    impactForce: 0.75,
    impactLift: 0.0,
  },
  4: {
    ...base,
    id: 4,
    name: 'Desert Eagle .50',
    short: 'DEAGLE',
    slot: 4,
    auto: false,
    mag: 12,
    reserve: 60,
    rpm: 267,
    interval: 0.225,
    damage: 44,
    headMult: 3.36,
    armorPen: 0.93,
    maxSpeed: 5.85,
    baseSpread: 0.0016,
    moveSpread: 0.07,
    scopeSpreadMult: 0.42,
    zoomFovs: [56],
    rangeModifier: 0.81,
    reloadTime: 2.2,
    recoil: flat(DEAGLE),
    recoilRecovery: 7.0,
    drawTime: 0.35,
    tracerColor: 0xffcf7a,
    impactForce: 1.95,
    impactLift: 0.14,
  },
  5: {
    ...base,
    id: 5,
    name: 'Magnum Sniper',
    short: 'AWP',
    slot: 5,
    auto: false,
    mag: 10,
    reserve: 30,
    rpm: 41,
    interval: 1.45,
    damage: 115,
    headMult: 3.65,
    armorPen: 0.975,
    maxSpeed: 5.05,
    baseSpread: 0.0012,
    moveSpread: 0.15,
    airSpread: 0.22,
    burstSpread: 0.02,
    crouchBonus: 0.0008,
    scopeSpreadMult: 0.04,
    zoomFovs: [24, 10],
    rangeModifier: 0.99,
    reloadTime: 3.4,
    recoil: flat(AWP),
    recoilRecovery: 5.5,
    boltTime: 1.45,
    drawTime: 0.8,
    tracerColor: 0xfff0c0,
    impactForce: 3.95,
    impactLift: 0.36,
  },
  6: {
    ...base,
    id: 6,
    name: 'Pump Shotgun',
    short: 'SHOTGUN',
    // 6, 7 and 8 are the grenades.
    slot: 9,
    auto: false,
    mag: 7,
    reserve: 28,
    rpm: 72,
    interval: 0.82,
    // Of one pellet out of eight: see `shotgun.ts`.
    damage: 20,
    headMult: 1.8,
    armorPen: 0.75,
    maxSpeed: 5.3,
    baseSpread: 0.07,
    moveSpread: 0.012,
    airSpread: 0.02,
    burstSpread: 0,
    crouchBonus: 0.006,
    scopeSpreadMult: 0.9,
    zoomFovs: [64],
    rangeModifier: 0.62,
    // An empty tube, shell by shell.
    reloadTime: 4.77,
    recoil: flat(SHOTGUN),
    recoilRecovery: 6,
    boltTime: 0.59,
    drawTime: 0.6,
    tracerColor: 0xffc070,
    impactForce: 3.2,
    impactLift: 0.3,
  },
  // Swings, reach and real damage are in `knife.ts`; this is what every weapon must have.
  7: {
    ...base,
    id: 7,
    name: 'Combat Knife',
    short: 'KNIFE',
    slot: 7,
    mag: 1,
    reserve: 0,
    rpm: 133,
    interval: 0.45,
    damage: 40,
    headMult: 1,
    legMult: 1,
    armorPen: 0.85,
    maxSpeed: 6.2,
    baseSpread: 0.004,
    moveSpread: 0,
    airSpread: 0,
    burstSpread: 0,
    crouchBonus: 0,
    scopeSpreadMult: 1,
    zoomFovs: [78],
    rangeModifier: 1,
    reloadTime: 0.1,
    recoil: flat([[0, 0]]),
    recoilRecovery: 12,
    drawTime: 0.4,
    tracerColor: 0xe9eef3,
    impactForce: 0.7,
    impactLift: 0,
  },
};

/** Everybody has it, whatever else is locked; never on a pad and never a starting weapon. */
export const KNIFE: WeaponId = 7;
export const WEAPON_ORDER: WeaponId[] = [1, 2, 3, 4, 5, 6, 7];

export function patternAt(spec: WeaponSpec, shotIndex: number): [number, number] {
  const n = spec.recoil.length / 2;
  const i = (shotIndex % n) * 2;
  return [spec.recoil[i], spec.recoil[i + 1]];
}

/** Dynamic angular spread (radians). */
export function computeSpread(
  spec: WeaponSpec,
  horizSpeed: number,
  grounded: boolean,
  crouching: boolean,
  recoilHeat: number,
  scoped: boolean,
  silenced: boolean,
): number {
  let s =
    spec.baseSpread +
    (horizSpeed / spec.maxSpeed) * spec.moveSpread +
    (grounded ? 0 : spec.airSpread) +
    Math.min(recoilHeat, 1) * spec.burstSpread -
    (crouching ? spec.crouchBonus : 0);
  if (scoped) s *= spec.scopeSpreadMult;
  if (spec.id === 5) {
    /* AWP is inaccurate hip-fired or while moving even when scoped. */
    if (!scoped) s += 0.065;
    if (horizSpeed > 1.2) s += 0.09;
  }
  if (silenced) s *= spec.silencedSpreadMult;
  return Math.max(0.0004, s);
}

/**
 * CS 1.6 armor penetration formula:
 *  - Leg hits bypass kevlar completely.
 *  - Head/torso hits deal `raw * armorPen` to HP and drain `(raw - hpLoss) * 0.5` from armor.
 *  - If armor breaks mid-hit, remaining unabsorbed damage bleeds cleanly into HP.
 */
export function computeArmorDamage(
  rawDamage: number,
  armor: number,
  armorPen: number,
  isLeg: boolean,
): { hpLoss: number; armorLoss: number } {
  if (rawDamage <= 0) return { hpLoss: 0, armorLoss: 0 };
  if (isLeg || armor <= 0) return { hpLoss: rawDamage, armorLoss: 0 };
  let hpLoss = rawDamage * armorPen;
  let armorLoss = (rawDamage - hpLoss) * 0.5;
  if (armorLoss > armor) {
    const absorbed = armor * 2;
    hpLoss = Math.max(0, rawDamage - absorbed);
    armorLoss = armor;
  }
  return { hpLoss, armorLoss };
}
