/**
 * STRIKE 1000 — Frame-Rate-Independent 2nd-Order Hooke's Law ViewModel Recoil Solver.
 *
 * Extracted cleanly from `viewmodel.ts` so recoil physics stay isolated, pure,
 * zero-allocation, and identical at 30 / 60 / 144 / 240 fps.
 */
import type { VmRecoilProfile } from '../weapons/weapon-3d-config';

export class ViewModelRecoilSolver {
  z = 0;
  zVel = 0;
  pitch = 0;
  pitchVel = 0;
  yaw = 0;
  yawVel = 0;
  roll = 0;
  rollVel = 0;

  reset(): void {
    this.z = 0;
    this.zVel = 0;
    this.pitch = 0;
    this.pitchVel = 0;
    this.yaw = 0;
    this.yawVel = 0;
    this.roll = 0;
    this.rollVel = 0;
  }

  /** Inject velocity impulses cleanly weighted between hip-fire and cheek-welded ADS. */
  impulse(prof: VmRecoilProfile, adsMix: number, suppressed: boolean): void {
    const supMult = suppressed ? 0.82 : 1.0;
    const zVel = (prof.hipZVel + (prof.adsZVel - prof.hipZVel) * adsMix) * supMult;
    const pVel = (prof.hipPitchVel + (prof.adsPitchVel - prof.hipPitchVel) * adsMix) * supMult;
    const yVel = (prof.hipYawVel + (prof.adsYawVel - prof.hipYawVel) * adsMix) * supMult;
    const rVel = prof.adsRollVel * (0.4 + 0.6 * adsMix) * supMult;

    this.zVel += zVel * (0.92 + Math.random() * 0.16);
    this.pitchVel += pVel * (0.9 + Math.random() * 0.2);
    this.yawVel += (Math.random() - 0.5) * 2 * yVel;
    this.rollVel += (Math.random() - 0.5) * 2 * rVel;
  }

  /** Closed-form analytical under-damped harmonic oscillator step across all 4 axes. */
  step(dt: number, prof: VmRecoilProfile, adsBlend: number): void {
    if (dt <= 0) return;
    const t = adsBlend;
    const omega = 22 + 6 * t;
    const zeta = 0.72 + 0.08 * t;
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * dt);
    const cosT = Math.cos(wd * dt);
    const sinT = Math.sin(wd * dt);
    const zwOverWd = (zeta * omega) / wd;
    const invWd = 1 / wd;
    const w2OverWd = (omega * omega) / wd;

    const zMax = prof.hipZMax + (prof.adsZMax - prof.hipZMax) * t;
    const pMax = prof.hipPitchMax + (prof.adsPitchMax - prof.hipPitchMax) * t;
    const yMax = prof.hipYawMax + (prof.adsYawMax - prof.hipYawMax) * t;
    const rMax = prof.adsRollMax * (0.45 + 0.55 * t);

    let x = this.z;
    let v = this.zVel;
    this.z = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.zVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.z > zMax) {
      this.z = zMax;
      if (this.zVel > 0) this.zVel = 0;
    } else if (this.z < -zMax * 0.25) {
      this.z = -zMax * 0.25;
      if (this.zVel < 0) this.zVel = 0;
    }

    x = this.pitch;
    v = this.pitchVel;
    this.pitch = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.pitchVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.pitch > pMax) {
      this.pitch = pMax;
      if (this.pitchVel > 0) this.pitchVel = 0;
    } else if (this.pitch < -pMax * 0.3) {
      this.pitch = -pMax * 0.3;
      if (this.pitchVel < 0) this.pitchVel = 0;
    }

    x = this.yaw;
    v = this.yawVel;
    this.yaw = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.yawVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.yaw > yMax) {
      this.yaw = yMax;
      if (this.yawVel > 0) this.yawVel = 0;
    } else if (this.yaw < -yMax) {
      this.yaw = -yMax;
      if (this.yawVel < 0) this.yawVel = 0;
    }

    x = this.roll;
    v = this.rollVel;
    this.roll = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.rollVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.roll > rMax) {
      this.roll = rMax;
      if (this.rollVel > 0) this.rollVel = 0;
    } else if (this.roll < -rMax) {
      this.roll = -rMax;
      if (this.rollVel < 0) this.rollVel = 0;
    }
  }
}
