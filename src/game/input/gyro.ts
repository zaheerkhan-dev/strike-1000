/**
 * STRIKE 1000 — gyro aim.
 *
 * DeviceOrientation → device quaternion → per-event delta → Euler yaw/pitch.
 * Deltas are small (<2° at 60–120 Hz) so extracting `YXZ` Euler angles from the
 * delta quaternion is stable at any absolute pitch: no gimbal jitter and no
 * drift to correct, because nothing is integrated.
 *
 * Emitted radians are handed to the engine, which divides them by the same look
 * unit it uses for the mouse. That means gyro inherits zoom sensitivity scaling
 * and the ±89° pitch clamp for free.
 *
 * Zero per-event allocation: every quaternion/Euler is a reused instance.
 */
import * as THREE from '../three';
import type { GyroMode } from '../types';

const DEG = Math.PI / 180;

/** Camera looks out of the back of the phone. */
const Q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const ZEE = new THREE.Vector3(0, 0, 1);

/** Escape hatches if a handset reports an inverted axis. */
const INVERT_YAW = false;
const INVERT_PITCH = false;

export type GyroStatus = 'idle' | 'granted' | 'denied' | 'unsupported' | 'error';

export interface GyroConfig {
  mode: GyroMode;
  /** Hip multiplier. */
  sens: number;
  /** Scoped multiplier — stacks on the engine's zoom_sensitivity_ratio. */
  scopeSens: number;
  /** 0 = raw, 1 = heavy. */
  smooth: number;
}

type LookSink = (yawRad: number, pitchRad: number) => void;

interface OrientationEventCtor {
  requestPermission?: () => Promise<string>;
}

class GyroController {
  private sink: LookSink | null = null;
  private listening = false;
  private hasPrev = false;
  private status: GyroStatus = 'idle';
  private samples = 0;
  private lastEventMs = 0;

  /** Low-pass residual — preserves total rotation, only delays it. */
  private resYaw = 0;
  private resPitch = 0;

  private euler = new THREE.Euler();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private qPrev = new THREE.Quaternion();
  private qDelta = new THREE.Quaternion();
  private qInv = new THREE.Quaternion();

  private simRaf = 0;

  config: GyroConfig = { mode: 'off', sens: 1, scopeSens: 0.7, smooth: 0.35 };
  /** True while the player is scoped — set by the engine host. */
  scopedFn: (() => boolean) | null = null;
  /** True while the simulation is paused. */
  pausedFn: (() => boolean) | null = null;

  /* ------------------------------------------------------------- state */
  isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    return 'DeviceOrientationEvent' in window;
  }

  getStatus(): GyroStatus {
    return this.status;
  }

  getSamples(): number {
    return this.samples;
  }

  isListening(): boolean {
    return this.listening;
  }

  setConfig(c: Partial<GyroConfig>): void {
    this.config = { ...this.config, ...c };
    if (this.config.mode === 'off') {
      this.hasPrev = false;
      this.resYaw = 0;
      this.resPitch = 0;
    }
  }

  /** Wired once by the host so gyro output reaches the camera. */
  attach(sink: LookSink): void {
    this.sink = sink;
    this.listen();
  }

  detach(): void {
    this.sink = null;
    this.stopSim();
    if (this.listening) {
      window.removeEventListener('deviceorientation', this.onOrientation);
      this.listening = false;
    }
  }

  /**
   * iOS 13+ gates the sensor behind a gesture-scoped permission prompt.
   * MUST be invoked synchronously from a tap handler — never after an await.
   */
  async requestPermission(): Promise<boolean> {
    if (!this.isSupported()) {
      this.status = 'unsupported';
      return false;
    }
    const ctor = (window as unknown as { DeviceOrientationEvent: OrientationEventCtor })
      .DeviceOrientationEvent;
    if (typeof ctor?.requestPermission === 'function') {
      try {
        const result = await ctor.requestPermission();
        if (result !== 'granted') {
          this.status = 'denied';
          return false;
        }
      } catch {
        this.status = 'denied';
        return false;
      }
    }
    this.status = 'granted';
    this.listen();
    return true;
  }

  /** Zero the delta baseline — call after pausing, spawning or resuming. */
  recenter(): void {
    this.hasPrev = false;
    this.resYaw = 0;
    this.resPitch = 0;
  }

  /* ------------------------------------------------------------ sensor */
  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    window.addEventListener('deviceorientation', this.onOrientation, { passive: true });
    this.listening = true;
    const ctor = (window as unknown as { DeviceOrientationEvent?: OrientationEventCtor })
      .DeviceOrientationEvent;
    if (this.status === 'idle' && typeof ctor?.requestPermission !== 'function') {
      this.status = 'granted';
    }
  }

  private onOrientation = (e: DeviceOrientationEvent): void => {
    const sink = this.sink;
    if (!sink) return;
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    if (this.config.mode === 'off') return;
    if (this.pausedFn?.()) {
      // Re-baseline and flush residuals so unpausing never snaps the camera.
      this.recenter();
      return;
    }

    const scoped = this.scopedFn?.() ?? false;
    if (this.config.mode === 'scope' && !scoped) {
      // Re-baseline and flush residuals so scoping in never applies banked rotation.
      this.recenter();
      return;
    }

    const orient =
      (typeof screen !== 'undefined' && screen.orientation
        ? screen.orientation.angle
        : 0) * DEG;

    this.euler.set(e.beta * DEG, e.alpha * DEG, -e.gamma * DEG, 'YXZ');
    this.q.setFromEuler(this.euler);
    this.q.multiply(Q1);
    this.q.multiply(this.q2.setFromAxisAngle(ZEE, -orient));

    const now = typeof performance !== 'undefined' ? performance.now() : 0;

    if (!this.hasPrev) {
      this.qPrev.copy(this.q);
      this.hasPrev = true;
      this.lastEventMs = now;
      return;
    }

    this.qInv.copy(this.qPrev).invert();
    // World-frame delta keeps horizon yaw stable; device-local delta keeps pitch consistent at all headings!
    this.qDelta.copy(this.q).multiply(this.qInv);
    const worldYaw = this.euler.setFromQuaternion(this.qDelta, 'YXZ').y;
    this.qDelta.copy(this.qInv).multiply(this.q);
    const localPitch = this.euler.setFromQuaternion(this.qDelta, 'YXZ').x;
    this.qPrev.copy(this.q);

    const sens = scoped ? this.config.scopeSens : this.config.sens;
    const yaw = (INVERT_YAW ? 1 : -1) * worldYaw * sens;
    const pitch = (INVERT_PITCH ? 1 : -1) * localPitch * sens;

    this.samples++;
    this.emit(yaw, pitch, now);
  };

  /** First-order low-pass on the residual so total rotation is preserved. */
  private emit(yaw: number, pitch: number, now: number): void {
    const sink = this.sink;
    if (!sink) return;
    let dt = (now - this.lastEventMs) / 1000;
    this.lastEventMs = now;
    if (!(dt > 0) || dt > 0.1) dt = 1 / 60;

    const rate = 60 - this.config.smooth * 52;
    const s = 1 - Math.exp(-rate * dt);

    this.resYaw += yaw;
    this.resPitch += pitch;
    const outYaw = this.resYaw * s;
    const outPitch = this.resPitch * s;
    this.resYaw -= outYaw;
    this.resPitch -= outPitch;

    if (outYaw === 0 && outPitch === 0) return;
    sink(outYaw, outPitch);
  }

  /* --------------------------------------------------- synthetic driver */
  /**
   * `?gyro=sim` — no sensor exists in headless Chrome, so this sweeps the view
   * at a constant rate to prove the injection path, the sign convention and the
   * zoom scaling all work end to end.
   */
  startSim(): void {
    if (this.simRaf) return;
    this.status = 'granted';
    const tick = (): void => {
      this.simRaf = requestAnimationFrame(tick);
      if (!this.sink) return;
      if (this.config.mode === 'off') return;
      if (this.pausedFn?.()) return;
      const scoped = this.scopedFn?.() ?? false;
      if (this.config.mode === 'scope' && !scoped) return;
      this.samples++;
      const sens = scoped ? this.config.scopeSens : this.config.sens;
      // Constant sweep plus a slow pitch drift — both axes provable in a test.
      this.sink(0.0045 * sens, 0.0012 * sens);
    };
    this.simRaf = requestAnimationFrame(tick);
  }

  stopSim(): void {
    if (this.simRaf) {
      cancelAnimationFrame(this.simRaf);
      this.simRaf = 0;
    }
  }
}

/** Single shared instance — the host attaches it, settings screens talk to it. */
export const gyro = new GyroController();

export type { GyroController };
