/**
 * STRIKE 1000 — Dynamic Nearest-N Lighting Director.
 *
 * Replaces 11 permanent WebGL PointLights (8 arena + 3 blast) with a strictly
 * budgeted real-light slot pool (`profile.arenaPointLights + 1` burst slot):
 *   - Ultra:    6 arena + 1 burst = 7 PointLights
 *   - High:     4 arena + 1 burst = 5 PointLights (-55% PBR PointLight frag ALU)
 *   - Balanced: 4 arena + 1 burst = 5 PointLights
 *   - Turbo:    2 arena + 1 burst = 3 PointLights (-73% PBR PointLight frag ALU)
 *
 * All 8 virtual corridor torch clusters remain physically simulated with exact
 * flicker and brazier-destruction dimming; the top-N nearest/view-relevant
 * clusters smoothly inhabit the real WebGL light slots with hysteresis &
 * cross-fade dimming so local brightness matches 100% with zero light pops.
 */
import * as THREE from '../three';
import type { TorchMount } from '../types';
import type { PerfProfile } from './perf-config';

interface VirtualCorridorLight {
  x: number;
  y: number;
  z: number;
  baseIntensity: number;
  phase: number;
  linkedTorches: number[];
  score: number;
}

interface PhysicalSlot {
  light: THREE.PointLight;
  assignedIdx: number;
  pendingIdx: number;
  curIntensity: number;
}

const VIRTUAL_LIGHT_DEFS: readonly { x: number; y: number; z: number; intensity: number }[] = [
  { x: 0, y: 2.55, z: -2.6, intensity: 25 },
  { x: 0, y: 2.55, z: 2.6, intensity: 25 },
  { x: -7.6, y: 2.5, z: 0, intensity: 20 },
  { x: 7.6, y: 2.5, z: 0, intensity: 20 },
  { x: -14.2, y: 2.45, z: 0, intensity: 17 },
  { x: 14.2, y: 2.45, z: 0, intensity: 17 },
  { x: 0, y: 2.5, z: -13.2, intensity: 20 },
  { x: 0, y: 2.5, z: 13.2, intensity: 20 },
];

const BASE_AMBIENT = 0.64;
const BASE_HEMI = 0.80;
const BASE_FILL = 0.48;
const BASE_BOUNCE = 0.62;

export class LightingDirector {
  readonly group = new THREE.Group();

  private ambient: THREE.AmbientLight;
  private hemi: THREE.HemisphereLight;
  private fill: THREE.DirectionalLight;
  private bounce: THREE.DirectionalLight;

  private virtuals: VirtualCorridorLight[] = [];
  private slots: PhysicalSlot[] = [];
  private rankOrder: number[] = [];
  private wantMask = new Uint8Array(VIRTUAL_LIGHT_DEFS.length);
  private claimedMask = new Uint8Array(VIRTUAL_LIGHT_DEFS.length);

  /* Single shared burst PointLight for HE fireballs & M84 flashbang strobes */
  private burstLight: THREE.PointLight;
  private burstActive = false;
  private burstAge = 1;
  private burstDur = 0.35;
  private burstPeak = 0;

  constructor(torches: TorchMount[], profile: PerfProfile) {
    this.group.name = 'lighting-director';

    /* Calm subterranean fill + sky/ground bounce */
    this.ambient = new THREE.AmbientLight(0x9b8e7e, BASE_AMBIENT * profile.ambientBoost);
    this.hemi = new THREE.HemisphereLight(0xb2a592, 0x625342, BASE_HEMI * profile.ambientBoost);
    this.fill = new THREE.DirectionalLight(0xc8d6e8, BASE_FILL);
    this.fill.position.set(0.4, 1, 0.25);
    this.bounce = new THREE.DirectionalLight(0xe0ceb5, BASE_BOUNCE);
    this.bounce.position.set(0.15, -1, 0.2);
    this.group.add(this.ambient, this.hemi, this.fill, this.bounce);

    /* Bind each virtual corridor cluster to its nearest destructible wall braziers */
    for (let i = 0; i < VIRTUAL_LIGHT_DEFS.length; i++) {
      const d = VIRTUAL_LIGHT_DEFS[i];
      const scored = torches
        .map((t, ti) => ({ ti, dist: Math.hypot(t.x - d.x, t.z - d.z) }))
        .sort((a, b) => a.dist - b.dist);
      const nearby = scored.filter((s) => s.dist <= 9.2).map((s) => s.ti);
      this.virtuals.push({
        x: d.x,
        y: d.y,
        z: d.z,
        baseIntensity: d.intensity,
        phase: i * 2.3 + ((i * 0.37) % 1),
        linkedTorches: nearby.length > 0 ? nearby : scored.slice(0, 2).map((s) => s.ti),
        score: 0,
      });
      this.rankOrder.push(i);
    }

    /* Dedicated dynamic burst slot (serves M67 HE + M84 Stun bursts) */
    this.burstLight = new THREE.PointLight(0xff9438, 0, 18, 1.7);
    this.burstLight.position.set(0, -999, 0);
    this.group.add(this.burstLight);

    this.resizeSlotPool(profile.arenaPointLights);
  }

  /** Adjust real PointLight pool count & ambient fill cleanly on preset switch. */
  setProfile(profile: PerfProfile): void {
    this.ambient.intensity = BASE_AMBIENT * profile.ambientBoost;
    this.hemi.intensity = BASE_HEMI * profile.ambientBoost;
    this.resizeSlotPool(profile.arenaPointLights);
  }

  private resizeSlotPool(targetCount: number): void {
    const count = Math.max(1, Math.min(this.virtuals.length, targetCount));
    while (this.slots.length < count) {
      const idx = this.slots.length;
      const v = this.virtuals[idx];
      const light = new THREE.PointLight(0xffc07c, v.baseIntensity, 25, 2);
      light.position.set(v.x, v.y, v.z);
      light.castShadow = false;
      this.group.add(light);
      this.slots.push({
        light,
        assignedIdx: idx,
        pendingIdx: -1,
        curIntensity: v.baseIntensity,
      });
    }
    while (this.slots.length > count) {
      const removed = this.slots.pop()!;
      this.group.remove(removed.light);
    }
  }

  /** Trigger shared HE blast or M84 flashbang corridor strobe light. */
  triggerBurst(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    peak: number,
    duration: number,
    distance: number,
  ): void {
    const curVal = this.burstActive ? this.burstLight.intensity : 0;
    if (this.burstActive && peak < curVal * 0.85) return;
    this.burstActive = true;
    this.burstAge = 0;
    this.burstDur = Math.max(0.05, duration);
    this.burstPeak = peak;
    this.burstLight.color.setHex(colorHex);
    this.burstLight.distance = distance;
    this.burstLight.position.set(x, y, z);
    this.burstLight.intensity = peak;
  }

  private computeVirtualTarget(vi: number, time: number, lightFactors: Float32Array): number {
    const v = this.virtuals[vi];
    const linked = v.linkedTorches;
    let sum = 0;
    for (let k = 0; k < linked.length; k++) sum += lightFactors[linked[k]] ?? 1;
    const aliveRatio = linked.length > 0 ? sum / linked.length : 1;
    const p = v.phase;
    const flicker =
      0.84 +
      0.11 * Math.sin(time * 8.7 + p) +
      0.05 * Math.sin(time * 19.3 + p * 1.9) +
      0.03 * Math.sin(time * 2.6 + p * 0.6);
    return v.baseIntensity * flicker * (0.16 + 0.84 * aliveRatio);
  }

  update(
    time: number,
    dt: number,
    camX: number,
    camZ: number,
    camFwdX: number,
    camFwdZ: number,
    lightFactors: Float32Array,
  ): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    const slotCount = this.slots.length;
    const vCount = this.virtuals.length;

    /* 1. Score all 8 virtual corridor clusters by distance, view-cone & stickiness */
    this.wantMask.fill(0);
    this.claimedMask.fill(0);
    for (let s = 0; s < slotCount; s++) {
      const a = this.slots[s].assignedIdx;
      if (a >= 0) this.claimedMask[a] = 1;
    }

    for (let i = 0; i < vCount; i++) {
      const v = this.virtuals[i];
      const dx = v.x - camX;
      const dz = v.z - camZ;
      const dist2 = dx * dx + dz * dz;
      const invD = dist2 > 1e-4 ? 1 / Math.sqrt(dist2) : 0;
      const fwdDot = dist2 > 1e-4 ? (dx * camFwdX + dz * camFwdZ) * invD : 1;
      const viewBias = 0.58 + 0.42 * Math.max(0, fwdDot);
      const stickiness = this.claimedMask[i] ? 0.14 : 0;
      v.score = (1 / (1 + dist2 / 64)) * viewBias + stickiness;
      this.rankOrder[i] = i;
    }

    /* Simple in-place insertion sort over 8 elements (zero allocation) */
    for (let i = 1; i < vCount; i++) {
      const key = this.rankOrder[i];
      const keyScore = this.virtuals[key].score;
      let j = i - 1;
      while (j >= 0 && this.virtuals[this.rankOrder[j]].score < keyScore) {
        this.rankOrder[j + 1] = this.rankOrder[j];
        j--;
      }
      this.rankOrder[j + 1] = key;
    }

    for (let k = 0; k < slotCount; k++) {
      this.wantMask[this.rankOrder[k]] = 1;
    }

    /* 2. Reassign evicted slots to newly desired virtual clusters */
    this.claimedMask.fill(0);
    for (let s = 0; s < slotCount; s++) {
      const sl = this.slots[s];
      if (sl.assignedIdx >= 0 && this.wantMask[sl.assignedIdx]) {
        sl.pendingIdx = -1;
        this.claimedMask[sl.assignedIdx] = 1;
      } else if (sl.pendingIdx >= 0 && this.wantMask[sl.pendingIdx]) {
        this.claimedMask[sl.pendingIdx] = 1;
      }
    }

    for (let s = 0; s < slotCount; s++) {
      const sl = this.slots[s];
      if (sl.assignedIdx >= 0 && this.wantMask[sl.assignedIdx]) continue;
      if (sl.pendingIdx >= 0 && this.wantMask[sl.pendingIdx]) continue;
      // Pick first unclaimed wanted virtual light
      for (let k = 0; k < slotCount; k++) {
        const vi = this.rankOrder[k];
        if (!this.claimedMask[vi]) {
          sl.pendingIdx = vi;
          this.claimedMask[vi] = 1;
          break;
        }
      }
    }

    /* 3. Smoothly fade out evicted slots, snap position near zero, and fade up new targets */
    const fadeDown = 1 - Math.exp(-16 * safeDt);
    const fadeUp = 1 - Math.exp(-10 * safeDt);

    for (let s = 0; s < slotCount; s++) {
      const sl = this.slots[s];
      if (sl.pendingIdx >= 0 && sl.pendingIdx !== sl.assignedIdx) {
        sl.curIntensity += (0 - sl.curIntensity) * fadeDown;
        if (sl.curIntensity <= 0.45) {
          sl.assignedIdx = sl.pendingIdx;
          sl.pendingIdx = -1;
          const v = this.virtuals[sl.assignedIdx];
          sl.light.position.set(v.x, v.y, v.z);
          sl.curIntensity = 0;
        }
        sl.light.intensity = sl.curIntensity;
      } else if (sl.assignedIdx >= 0) {
        const target = this.computeVirtualTarget(sl.assignedIdx, time, lightFactors);
        sl.curIntensity += (target - sl.curIntensity) * fadeUp;
        sl.light.intensity = sl.curIntensity;
      }
    }

    /* 4. Step shared HE/M84 dynamic burst PointLight */
    if (this.burstActive) {
      this.burstAge += safeDt;
      const p = this.burstAge / this.burstDur;
      if (p >= 1) {
        this.burstActive = false;
        this.burstLight.intensity = 0;
        this.burstLight.position.y = -999;
      } else {
        this.burstLight.intensity = this.burstPeak * Math.pow(1 - p, 2.1);
      }
    }
  }

  get activeLightCount(): number {
    return this.slots.length + 1;
  }

  reset(): void {
    this.burstActive = false;
    this.burstLight.intensity = 0;
    this.burstLight.position.y = -999;
  }

  dispose(): void {
    this.group.clear();
    this.slots.length = 0;
  }
}
