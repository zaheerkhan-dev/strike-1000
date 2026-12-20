/**
 * STRIKE 1000 — Dynamic Nearest-N Lighting Director.
 *
 * Replaces permanent WebGL PointLights with a strictly budgeted real-light slot
 * pool (`profile.arenaPointLights + 1` burst slot):
 *   - Ultra:    6 arena + 1 burst = 7 PointLights
 *   - High:     4 arena + 1 burst = 5 PointLights (-55% PBR PointLight frag ALU)
 *   - Balanced: 4 arena + 1 burst = 5 PointLights
 *   - Turbo:    2 arena + 1 burst = 3 PointLights (-73% PBR PointLight frag ALU)
 *
 * Every torch mount is its own virtual light, derived from `TORCHES` (never a
 * literal list), so re-scaling the floorplan can never leave a light behind.
 * The nearest / most view-relevant virtual lights smoothly inhabit the real
 * WebGL slots with hysteresis & cross-fade dimming, so local brightness matches
 * 100% with zero light pops.
 */
import * as THREE from '../three';
import { TORCH_Y } from '../constants';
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

/** Base intensity of a full-scale (1.0) sconce. */
const TORCH_INTENSITY = 24;
/** How far the light sits out in front of the wall plate, along the sconce normal. */
const TORCH_LIGHT_OUT = 0.5;
/** How far the light sits above the wall plate. */
const TORCH_LIGHT_UP = 0.25;
/** Point-light falloff radius (m). */
const LIGHT_DISTANCE = 30;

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
  private wantMask: Uint8Array;
  private claimedMask: Uint8Array;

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

    /* One virtual light per sconce, floating just off its wall plate */
    this.wantMask = new Uint8Array(torches.length);
    this.claimedMask = new Uint8Array(torches.length);
    for (let i = 0; i < torches.length; i++) {
      const t = torches[i];
      this.virtuals.push({
        x: t.x + Math.sin(t.yaw) * TORCH_LIGHT_OUT,
        y: TORCH_Y + TORCH_LIGHT_UP,
        z: t.z + Math.cos(t.yaw) * TORCH_LIGHT_OUT,
        baseIntensity: TORCH_INTENSITY * t.scale,
        phase: i * 2.3 + ((i * 0.37) % 1),
        linkedTorches: [i],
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

  private dirty = true;

  private resizeSlotPool(targetCount: number): void {
    const count = Math.max(1, Math.min(this.virtuals.length, targetCount));
    while (this.slots.length < count) {
      const light = new THREE.PointLight(0xffc07c, 0, LIGHT_DISTANCE, 2);
      light.position.set(0, -999, 0);
      light.castShadow = false;
      this.group.add(light);
      this.slots.push({
        light,
        assignedIdx: -1,
        pendingIdx: -1,
        curIntensity: 0,
      });
    }
    while (this.slots.length > count) {
      const removed = this.slots.pop()!;
      this.group.remove(removed.light);
      removed.light.dispose();
    }
    this.dirty = true;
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

  private computeAliveRatio(vi: number, lightFactors: Float32Array): number {
    const linked = this.virtuals[vi].linkedTorches;
    if (linked.length === 0) return 1;
    let sum = 0;
    for (let k = 0; k < linked.length; k++) sum += lightFactors[linked[k]] ?? 1;
    return sum / linked.length;
  }

  private computeVirtualTarget(vi: number, time: number, lightFactors: Float32Array): number {
    const v = this.virtuals[vi];
    const aliveRatio = this.computeAliveRatio(vi, lightFactors);
    const p = v.phase;
    const flicker =
      0.84 +
      0.11 * Math.sin(time * 8.7 + p) +
      0.05 * Math.sin(time * 19.3 + p * 1.9) +
      0.03 * Math.sin(time * 2.6 + p * 0.6);
    return v.baseIntensity * flicker * aliveRatio;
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
    if (safeDt <= 0 && !this.dirty) return;
    const wasDirty = this.dirty;
    this.dirty = false;
    const slotCount = this.slots.length;
    const vCount = this.virtuals.length;

    /* 1. Score every virtual torch light by distance, view-cone, stickiness & live intensity */
    this.wantMask.fill(0);
    this.claimedMask.fill(0);
    for (let s = 0; s < slotCount; s++) {
      const a = this.slots[s].assignedIdx;
      if (a >= 0) this.claimedMask[a] = 1;
    }

    for (let i = 0; i < vCount; i++) {
      const v = this.virtuals[i];
      const alive = this.computeAliveRatio(i, lightFactors);
      if (alive <= 0.01) {
        v.score = 0;
      } else {
        const dx = v.x - camX;
        const dz = v.z - camZ;
        const dist2 = dx * dx + dz * dz;
        const invD = dist2 > 1e-4 ? 1 / Math.sqrt(dist2) : 0;
        const fwdDot = dist2 > 1e-4 ? (dx * camFwdX + dz * camFwdZ) * invD : 1;
        const viewBias = 0.58 + 0.42 * Math.max(0, fwdDot);
        const stickiness = this.claimedMask[i] ? 0.14 : 0;
        v.score = ((1 / (1 + dist2 / 64)) * viewBias + stickiness) * alive;
      }
      this.rankOrder[i] = i;
    }

    /* In-place insertion sort (zero allocation) */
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

    /* 2. Reassign evicted slots to newly desired virtual lights (preventing duplicate stacking) */
    this.claimedMask.fill(0);
    for (let s = 0; s < slotCount; s++) {
      const sl = this.slots[s];
      if (sl.assignedIdx >= 0 && this.wantMask[sl.assignedIdx] && !this.claimedMask[sl.assignedIdx]) {
        sl.pendingIdx = -1;
        this.claimedMask[sl.assignedIdx] = 1;
      } else if (sl.pendingIdx >= 0 && this.wantMask[sl.pendingIdx] && !this.claimedMask[sl.pendingIdx]) {
        this.claimedMask[sl.pendingIdx] = 1;
      } else {
        // Duplicate or unwanted assignment — evict cleanly
        if (sl.assignedIdx >= 0 && this.claimedMask[sl.assignedIdx]) sl.assignedIdx = -1;
        sl.pendingIdx = -1;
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
    const fadeDown = wasDirty && safeDt <= 0 ? 1 : 1 - Math.exp(-16 * safeDt);
    const fadeUp = wasDirty && safeDt <= 0 ? 1 : 1 - Math.exp(-10 * safeDt);

    for (let s = 0; s < slotCount; s++) {
      const sl = this.slots[s];
      if (sl.pendingIdx >= 0 && sl.pendingIdx !== sl.assignedIdx) {
        sl.curIntensity += (0 - sl.curIntensity) * fadeDown;
        if (sl.curIntensity <= 0.45) {
          sl.assignedIdx = sl.pendingIdx;
          sl.pendingIdx = -1;
          const v = this.virtuals[sl.assignedIdx];
          sl.light.position.set(v.x, v.y, v.z);
          sl.curIntensity = wasDirty && safeDt <= 0 ? this.computeVirtualTarget(sl.assignedIdx, time, lightFactors) : 0;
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
    this.dirty = true;
  }

  dispose(): void {
    for (let i = 0; i < this.slots.length; i++) this.slots[i].light.dispose();
    this.burstLight.dispose();
    this.group.clear();
    this.slots.length = 0;
  }
}
