/**
 * STRIKE 1000 — Centralized Graphics & Performance Control Plane.
 *
 * Single source of truth governing pixel ratio, anisotropy, dynamic PointLight
 * budget, brazier culling distance, ember/smoke density, bot IK culling range,
 * and smooth hysteresis Dynamic Resolution Scaling (DRS) defending 60 fps.
 */
import type { GraphicsMode } from '../types';

export interface PerfProfile {
  /** Below the low setting: for phones that cannot hold it. Fewer shadows, plainer surfaces, far models only. */
  readonly lite?: boolean;
  /** Played on a phone. */
  readonly phone?: boolean;
  /** Little things narrower than this many points on the screen are left out. 0 draws them all. */
  readonly smallest?: number;
  readonly id: GraphicsMode;
  readonly label: string;
  /** Maximum renderer pixel ratio cap (clamped against `window.devicePixelRatio`). */
  readonly maxDpr: number;
  /** Minimum pixel ratio floor for Dynamic Resolution Scaling. */
  readonly minDpr: number;
  /** WebGL context antialias preference (evaluated at context creation). */
  readonly antialias: boolean;
  /** Texture anisotropy ceiling (clamped to GPU max anisotropy). */
  readonly anisotropyCap: number;
  /** Real WebGL PointLight slots allocated to dynamic nearest-N corridor torches. */
  readonly arenaPointLights: number;
  /** Dedicated shared dynamic PointLight slot for HE blasts & M84 flashbang strobes. */
  readonly blastPointLights: 1;
  /** Gentle ambient/hemisphere compensation when fewer PointLight slots are active. */
  readonly ambientBoost: number;
  /** Maximum distance (m) at which wall braziers & flames render. */
  readonly brazierMaxDist: number;
  /** Ambient rising torch sparks spawned per second across visible arena braziers. */
  readonly brazierEmberRate: number;
  /** Toggle curling soot smoke wisps above lit wall braziers. */
  readonly brazierSmokeWisps: boolean;
  /** Volumetric smoke puffs per M18 smoke cloud (all packed into 1 instanced draw call). */
  readonly smokePuffsPerCloud: number;
  /** Metres beyond which a soldier is drawn in one piece. */
  readonly simpleDist: number;
  /** Distance (m) within which bots run full 2-bone IK every frame. */
  readonly botIkFullDist: number;
  /** Distance (m) beyond which modular bots cull sub-pixel accessories (mic/holster) & knee morphs. */
  readonly botDetailDist: number;
  /** Offscreen retinal-burn snapshot dimensions for M84 stun capture. */
  readonly flashSnapWidth: number;
  readonly flashSnapHeight: number;
}

export const PERF_PROFILES: Record<GraphicsMode, PerfProfile> = {
  ultra: {
    id: 'ultra',
    label: 'ULTRA',
    maxDpr: 1.5,
    minDpr: 1.0,
    antialias: true,
    anisotropyCap: 8,
    arenaPointLights: 6,
    blastPointLights: 1,
    ambientBoost: 1.0,
    brazierMaxDist: 44,
    brazierEmberRate: 16,
    brazierSmokeWisps: true,
    smokePuffsPerCloud: 38,
    simpleDist: 60,
    botIkFullDist: 32,
    botDetailDist: 28,
    flashSnapWidth: 384,
    flashSnapHeight: 216,
  },
  high: {
    id: 'high',
    label: 'HIGH',
    maxDpr: 1.25,
    minDpr: 0.85,
    antialias: true,
    anisotropyCap: 4,
    arenaPointLights: 4,
    blastPointLights: 1,
    ambientBoost: 1.04,
    brazierMaxDist: 36,
    brazierEmberRate: 12,
    brazierSmokeWisps: true,
    smokePuffsPerCloud: 30,
    simpleDist: 38,
    botIkFullDist: 24,
    botDetailDist: 20,
    flashSnapWidth: 320,
    flashSnapHeight: 180,
  },
  balanced: {
    id: 'balanced',
    label: 'BALANCED',
    maxDpr: 1.0,
    minDpr: 0.72,
    antialias: false,
    anisotropyCap: 2,
    arenaPointLights: 4,
    blastPointLights: 1,
    ambientBoost: 1.06,
    brazierMaxDist: 30,
    brazierEmberRate: 8,
    brazierSmokeWisps: true,
    smokePuffsPerCloud: 24,
    simpleDist: 24,
    smallest: 2.5,
    botIkFullDist: 19,
    botDetailDist: 14,
    flashSnapWidth: 256,
    flashSnapHeight: 144,
  },
  turbo: {
    id: 'turbo',
    label: '60 TURBO',
    maxDpr: 1.0,
    minDpr: 0.65,
    antialias: false,
    anisotropyCap: 1,
    arenaPointLights: 2,
    blastPointLights: 1,
    ambientBoost: 1.14,
    brazierMaxDist: 24,
    brazierEmberRate: 4,
    brazierSmokeWisps: false,
    smokePuffsPerCloud: 18,
    simpleDist: 16,
    smallest: 4,
    botIkFullDist: 15,
    botDetailDist: 0,
    flashSnapWidth: 224,
    flashSnapHeight: 126,
  },
};

/** Normalize any persisted or external graphics string safely onto a valid `PerfProfile`. */
export function resolvePerfProfile(mode: string | undefined): PerfProfile {
  if (mode && mode in PERF_PROFILES) {
    return PERF_PROFILES[mode as GraphicsMode];
  }
  return PERF_PROFILES.high;
}

/**
 * A phone screen is small but very fine: one pixel per point is a blur, and an
 * enemy across the garden is made of that blur. So start sharp, and let the
 * governor take it back on a slow phone.
 */
export function forPhone(p: PerfProfile, lite: boolean): PerfProfile {
  if (lite) {
    return {
      ...PERF_PROFILES.turbo, lite: true, phone: true, smallest: 14, maxDpr: 1, minDpr: 0.55, botDetailDist: 7, botIkFullDist: 9, simpleDist: 7,
      arenaPointLights: 1, brazierMaxDist: 16, brazierEmberRate: 0, smokePuffsPerCloud: 10,
    };
  }
  const sharp: Record<GraphicsMode, number> = { turbo: 1.25, balanced: 1.5, high: 1.75, ultra: 2.2 };
  const smallest: Record<GraphicsMode, number> = { turbo: 9, balanced: 7, high: 5, ultra: 3 };
  return { ...p, phone: true, simpleDist: Math.min(20, p.simpleDist * 0.75), smallest: smallest[p.id], maxDpr: sharp[p.id], minDpr: Math.min(0.8, p.minDpr), botDetailDist: Math.max(10, p.botDetailDist) };
}

/**
 * Hysteresis-protected Dynamic Resolution Scaling (DRS) governor.
 * Steps DPR down cleanly when sustained frame time exceeds 19.2 ms (< 52 fps),
 * and recovers sharpness slowly after sustained >= 58 fps headroom (< 17.2 ms)
 * so 60 Hz VSync displays recover cleanly after transient spikes without oscillation.
 */
export class DynamicResolutionGovernor {
  private profile: PerfProfile;
  private deviceDpr: number;
  private enabled: boolean;
  /** The processor is what is slow, not the graphics card: a blurrier picture hardly helps. */
  cpuBound = false;
  private currentDpr: number;
  private emaMs = 16.0;
  private cooldown = 0.8;
  private slowStreak = 0;
  private fastStreak = 0;

  constructor(profile: PerfProfile, deviceDpr: number, enabled: boolean) {
    this.profile = profile;
    this.deviceDpr = Math.max(1, deviceDpr);
    this.enabled = enabled;
    this.currentDpr = Math.min(this.deviceDpr, profile.maxDpr);
  }

  configure(profile: PerfProfile, deviceDpr: number, enabled: boolean): number {
    this.profile = profile;
    this.deviceDpr = Math.max(1, deviceDpr);
    this.enabled = enabled;
    this.currentDpr = Math.min(this.deviceDpr, profile.maxDpr);
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.cooldown = 0.8;
    return this.currentDpr;
  }

  /** The window changed size. A phone's address bar does that all the time, so what was learned about its speed stays. */
  resized(profile: PerfProfile, deviceDpr: number): number {
    if (profile !== this.profile) return this.configure(profile, deviceDpr, this.enabled);
    this.deviceDpr = Math.max(1, deviceDpr);
    this.currentDpr = Math.min(this.currentDpr, this.deviceDpr, profile.maxDpr);
    return this.currentDpr;
  }

  private get floor(): number {
    const cap = Math.min(this.deviceDpr, this.profile.maxDpr);
    return Math.min(cap, Math.max(this.profile.minDpr, this.cpuBound ? cap * 0.8 : 0));
  }

  /** As blurred as it is worth going on this setting, and still well under 60. */
  get spent(): boolean {
    return this.emaMs > 21.5 && this.currentDpr <= this.floor + 0.02;
  }

  /** Feed raw wall-clock frame ms; returns new DPR only when hysteresis trips. */
  sample(rawFrameMs: number, dt: number): number | null {
    if (!this.enabled) return null;
    const clamped = Math.min(80, Math.max(4, rawFrameMs));
    this.emaMs += (clamped - this.emaMs) * 0.08;

    if (this.cooldown > 0) {
      this.cooldown -= dt;
      return null;
    }

    const maxCap = Math.min(this.deviceDpr, this.profile.maxDpr);
    const minCap = this.floor;

    if (this.emaMs > 19.2 && this.currentDpr > minCap + 0.01) {
      this.slowStreak++;
      this.fastStreak = 0;
      if (this.slowStreak >= (this.emaMs > 27 ? 10 : 24)) {
        this.currentDpr = Math.max(minCap, Math.round((this.currentDpr - (this.emaMs > 27 ? 0.2 : 0.08)) * 100) / 100);
        this.slowStreak = 0;
        this.cooldown = 1.25;
        return this.currentDpr;
      }
    } else if (this.emaMs < 17.2 && this.currentDpr < maxCap - 0.01) {
      this.fastStreak++;
      this.slowStreak = 0;
      if (this.fastStreak >= 150) {
        this.currentDpr = Math.min(maxCap, Math.round((this.currentDpr + 0.06) * 100) / 100);
        this.fastStreak = 0;
        this.cooldown = 3.0;
        return this.currentDpr;
      }
    } else {
      this.slowStreak = Math.max(0, this.slowStreak - 1);
      this.fastStreak = Math.max(0, this.fastStreak - 1);
    }
    return null;
  }

  get dpr(): number {
    return this.currentDpr;
  }
}
