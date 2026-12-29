/**
 * Draws every car on the map, their driver, and the mess they make.
 *
 * All cars share a handful of instanced draws: paint, trim, glass, lamps,
 * wheels. Only what is in view is filled in, and far cars use a lighter model,
 * so twenty parked cars cost about as much as one.
 */
import * as THREE from '../three';
import type { SoundEngine } from '../audio/sound-engine';
import { SOLIDS } from '../map/active-map';
import { solidsNear } from '../map/solid-grid';
import { supportTop } from '../map/walk';
import type { Vehicle, Vehicles } from '../systems/vehicles';
import { BODY } from '../systems/vehicle-specs';
import { raycastSolids } from '../weapons/ballistics';
import { buildCar } from './car-model';
import type { Flame, FlameField } from './flame-field';
import type { GlassShards } from './glass-shards';
import type { PerfProfile } from './perf-config';
import type { Puffs } from './puffs';
import { simpler } from './simpler';
import { loadSkinnedCharacter, SkinnedBotRig, type SkinnedPoseInput } from './skinned-bot';
import type { SparkCloud } from './spark-cloud';

const MAX = 24;
const SKIDS = 360;
const FAR = 30;

export interface Fx {
  sparks: SparkCloud;
  flames: FlameField;
  puffs: Puffs;
  glass: GlassShards;
}

type Layer = 'paint' | 'parts' | 'glass' | 'lamps' | 'tails' | 'doorPaint' | 'doorParts' | 'doorGlass' | 'wheel' | 'helm';

/** Roughness and metalness per vertex, so all the trim is one draw. */
function trimMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, envMapIntensity: 1.15 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nvarying vec2 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;');
  };
  m.customProgramCacheKey = () => 'car-trim';
  return m;
}

/** A soft dark patch the shape of a car. */
function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, 64, 128);
    g.filter = 'blur(7px)';
    g.fillStyle = '#fff';
    g.beginPath();
    g.roundRect(14, 14, 36, 100, 12);
    g.fill();
  }
  return new THREE.CanvasTexture(c);
}

interface Loose {
  p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; spin: number; t: number;
}

interface Burning {
  flame: Flame; x: number; y: number; z: number;
}

export class CarFleet {
  readonly group = new THREE.Group();
  private close = new Map<Layer, THREE.InstancedMesh>();
  private far = new Map<Layer, THREE.InstancedMesh>();
  /** Across the yard: the far ones with most of their triangles gone. */
  private tiny = new Map<Layer, THREE.InstancedMesh>();
  private shadows: THREE.InstancedMesh;
  private skids: THREE.InstancedMesh;
  private nextSkid = 0;
  private skidWait = 0;
  private puffWait = 0;
  private loose: Loose[] = [];
  private fires = new Map<number, Burning[]>();
  private mats: THREE.Material[] = [];

  private rig: SkinnedBotRig | null = null;
  private seat = new THREE.Group();
  private head: THREE.Bone | null = null;
  /** The driver's head in car space, as last drawn. */
  private headAt = new THREE.Vector3();
  private asked = false;
  /** Frames the driver is still drawn out of sight, so that the first drive does not stop to load anything. */
  private rehearse = 4;
  private eyeWas = new THREE.Vector3();

  private swap = 1;
  private wasDriving = false;
  private lastPos = new THREE.Vector3();
  private lastTurn = new THREE.Quaternion();
  private fromPos = new THREE.Vector3();
  private fromTurn = new THREE.Quaternion();
  private e2 = new THREE.Vector3();
  private lagYaw = 0;
  private back = 5;
  private kick = 0;

  /* scratch */
  private chassis = new THREE.Matrix4();
  private body = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3(1, 1, 1);
  private one = new THREE.Vector3(1, 1, 1);
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private c = new THREE.Color();
  private ball = new THREE.Sphere();
  private handL = new THREE.Vector3();
  private handR = new THREE.Vector3();
  private normal = { x: 0, y: 0, z: 0 };

  constructor(private cars: Vehicles, private fx: Fx, private sound: SoundEngine, private profile: PerfProfile, private calm: () => boolean) {
    this.group.name = 'cars';
    const plain = profile.id === 'turbo';
    const paint = plain
      ? new THREE.MeshStandardMaterial({ metalness: 0.3, roughness: 0.24, envMapIntensity: 1.3 })
      : new THREE.MeshPhysicalMaterial({ metalness: 0.42, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.045, envMapIntensity: 1.3 });
    const parts = trimMaterial();
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1518, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 2.2, specularIntensity: 1 });
    const lamps = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tails = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mats.push(paint, parts, glass, lamps, tails);
    const build = (low: boolean, into: Map<Layer, THREE.InstancedMesh>): void => {
      const car = buildCar(low);
      const put = (layer: Layer, geo: THREE.BufferGeometry, mat: THREE.Material, count = MAX, order = 0): void => {
        const mesh = new THREE.InstancedMesh(geo, mat, count);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.renderOrder = order;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.setColorAt(0, this.c.setHex(0xffffff));
        into.set(layer, mesh);
        this.group.add(mesh);
      };
      put('paint', car.paint, paint);
      put('parts', car.parts, parts);
      put('glass', car.glass, glass, MAX, 4);
      put('lamps', car.lamps, lamps);
      put('tails', car.tails, tails);
      put('wheel', car.wheel, parts, MAX * 4 + 12);
      if (low) {
        for (const g of [car.door.paint, car.door.parts, car.door.glass, car.helm]) g.dispose();
        return;
      }
      put('doorPaint', car.door.paint, paint);
      put('doorParts', car.door.parts, parts);
      put('doorGlass', car.door.glass, glass, MAX, 4);
      put('helm', car.helm, parts);
    };
    build(false, this.close);
    build(true, this.far);
    for (const [layer, mesh] of this.far) {
      // Until the thinner one is there, and for what is thin already, the far one does.
      this.tiny.set(layer, mesh);
      void simpler(mesh.geometry, 0.22, 0.05).then((geo) => {
        if (!geo || !this.group.parent) return;
        const thin = new THREE.InstancedMesh(geo, mesh.material, mesh.instanceMatrix.count);
        thin.count = 0;
        thin.frustumCulled = false;
        thin.renderOrder = mesh.renderOrder;
        thin.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        thin.setColorAt(0, this.c.setHex(0xffffff));
        this.tiny.set(layer, thin);
        this.group.add(thin);
      });
    }

    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const shade = new THREE.MeshBasicMaterial({ color: 0x05060a, alphaMap: shadowTexture(), transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.shadows = new THREE.InstancedMesh(flat, shade, MAX);
    const rubber = new THREE.MeshBasicMaterial({ color: 0x0a0a0b, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.skids = new THREE.InstancedMesh(flat.clone(), rubber, SKIDS);
    this.mats.push(shade, rubber);
    for (const mesh of [this.shadows, this.skids]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      this.group.add(mesh);
    }
    this.seat.visible = false;
    this.group.add(this.seat);

    cars.onScrape = (x, y, z, nx, nz, hard) => {
      const n = Math.min(26, Math.round(hard * 2));
      for (let i = 0; i < n; i++) {
        const v = 2 + Math.random() * hard * 0.6;
        fx.sparks.add(x, y + (Math.random() - 0.5) * 0.4, z, nx * v + (Math.random() - 0.5) * v, Math.random() * v, nz * v + (Math.random() - 0.5) * v, 0xffc36a, 0.3 + Math.random() * 0.4, 9);
      }
      if (hard > 5) fx.puffs.burst(4, 0.3, 1.6, { x, y, z, size: 0.4, grow: 1.5, seconds: 0.9, color: 0xb7ac98, alpha: 0.35 });
      this.kick = Math.min(1, this.kick + hard / 18);
    };
    cars.onGlass = (v) => this.shatter(v);
    cars.onWreck = (v) => this.wreck(v);
  }

  setProfile(profile: PerfProfile): void {
    this.profile = profile;
  }

  /** Everything that has to be there before the first drive. */
  prepare(): Promise<void> {
    if (this.asked) return Promise.resolve();
    this.asked = true;
    return loadSkinnedCharacter('CT').then((cached) => {
      if (!cached) return;
      this.rig = new SkinnedBotRig(cached);
      this.rig.operator.releaseHands();
      this.rig.root.traverse((o) => (o.frustumCulled = false));
      this.head = this.rig.operator.getBone('Head');
      this.seat.add(this.rig.root);
    });
  }

  /* ------------------------------------------------------------ the frame */

  private put(set: Map<Layer, THREE.InstancedMesh>, layer: Layer, matrix: THREE.Matrix4, color?: number, bright = 1): void {
    const mesh = set.get(layer);
    if (!mesh || mesh.count >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count, this.c.setHex(color ?? 0xffffff).multiplyScalar(bright));
    mesh.count++;
  }

  /** Where a car stands this frame: `chassis` on its wheels, `body` on its springs. */
  private pose(v: Vehicle, alpha: number): void {
    const w = v.was;
    const yaw = w.yaw + Math.atan2(Math.sin(v.yaw - w.yaw), Math.cos(v.yaw - w.yaw)) * alpha;
    this.p.set(w.x + (v.x - w.x) * alpha, w.y + (v.y - w.y) * alpha, w.z + (v.z - w.z) * alpha);
    this.q.setFromEuler(this.e.set(v.pitch, yaw, -v.roll));
    this.chassis.compose(this.p, this.q, this.one);
    this.s.set(...v.spec.scale);
    this.q.setFromEuler(this.e.set(v.squat, 0, v.lean));
    this.body.copy(this.chassis).multiply(this.m.compose(this.p.set(0, v.bounce, 0), this.q, this.s));
  }

  update(dt: number, alpha: number, time: number, camera: THREE.Camera, frustum: THREE.Frustum): void {
    for (const set of [this.close, this.far, this.tiny]) for (const mesh of set.values()) mesh.count = 0;
    this.shadows.count = 0;
    this.kick *= Math.exp(-6 * dt);
    const eye = camera.position;
    const lean = this.profile.id === 'turbo' || this.profile.id === 'balanced';
    for (const v of this.cars.list) {
      this.burn(v, dt, time);
      this.ball.center.set(v.x, v.y + 0.6, v.z);
      this.ball.radius = 3;
      if (v !== this.cars.driving && !frustum.intersectsSphere(this.ball)) continue;
      const away = Math.hypot(v.x - eye.x, v.z - eye.z);
      const near = away < (this.profile.lite ? (v === this.cars.driving ? 1e3 : 3) : this.profile.phone ? FAR * 0.3 : lean ? FAR * 0.55 : FAR);
      const thin = away > (this.profile.lite ? 7 : this.profile.phone ? 11 : lean ? 18 : 34);
      this.drawCar(v, alpha, near ? this.close : thin ? this.tiny : this.far, near);
    }
    this.stepLoose(dt);
    this.stepDriver(alpha, time);
    this.tracks(dt);
    for (const set of [this.close, this.far, this.tiny]) {
      for (const mesh of set.values()) {
        mesh.visible = mesh.count > 0;
        if (!mesh.visible) continue;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
    this.shadows.visible = this.shadows.count > 0;
    this.shadows.instanceMatrix.needsUpdate = true;
  }

  private drawCar(v: Vehicle, alpha: number, set: Map<Layer, THREE.InstancedMesh>, near: boolean): void {
    this.pose(v, alpha);
    const { body, chassis, m, m2 } = this;
    const burnt = v.wreck ? 0x171310 : undefined;
    const dents = v.wreck ? 1 : 0.55 + 0.45 * (v.health / v.spec.health);
    const on = v === this.cars.driving && !v.drowned;
    const braking = on && (v.hand || v.gas < -0.1);
    const whole = !v.wreck && v.health > v.spec.health * 0.45;
    this.put(set, 'paint', body, burnt ?? v.paint, dents);
    this.put(set, 'parts', body, burnt, v.wreck ? 1.4 : 1);
    if (whole) this.put(set, 'glass', body);
    this.put(set, 'lamps', body, burnt ?? (on ? 0xfff6e2 : 0x9aa6b2), on ? 1.7 : 0.8);
    this.put(set, 'tails', body, burnt ?? 0xff1608, braking ? 2.4 : on ? 0.85 : 0.32);
    if (near) {
      m.makeRotationY(-v.door * 1.12).setPosition(BODY.hinge.x, 0, BODY.hinge.z).premultiply(body);
      this.put(set, 'doorPaint', m, burnt ?? v.paint, dents);
      this.put(set, 'doorParts', m, burnt, v.wreck ? 1.4 : 1);
      if (whole) this.put(set, 'doorGlass', m);
      this.put(set, 'helm', this.helm(v, m), burnt);
    }
    const [sx, sy, sz] = v.spec.scale;
    // Two wheels of a wreck have already rolled off on their own.
    for (let i = 0; i < 4; i++) {
      if (v.wreck && i % 3 === 0) continue;
      const side = i % 2 ? 1 : -1;
      const front = i < 2;
      const turn = front ? -v.steer * v.spec.lock * 0.8 : 0;
      this.e.set(0, turn + (side < 0 ? Math.PI : 0), 0);
      m.makeRotationFromEuler(this.e).multiply(m2.makeRotationX(-v.rolled * side));
      m.setPosition(side * BODY.hubX * sx, BODY.wheelR * (v.wreck ? 0.7 : 1) * Math.min(1, sy), (front ? BODY.frontZ : BODY.rearZ) * sz);
      this.put(set, 'wheel', m.premultiply(chassis), burnt);
    }
    if (this.shadows.count < MAX) {
      this.p.setFromMatrixPosition(chassis);
      const ground = v.awake ? supportTop(solidsNear(SOLIDS, v.x, v.z).filter((b) => !this.cars.owns(b)), v.x, v.z, 0.5, v.y + 0.3) : v.y;
      this.q.setFromEuler(this.e.set(v.pitch, v.yaw, -v.roll));
      m.compose(this.p.setY(Math.max(ground, v.y - 1.4) + 0.012), this.q, this.s.set(2.75, 1, 5.7));
      this.shadows.setMatrixAt(this.shadows.count++, m);
    }
  }

  private helm(v: Vehicle, out: THREE.Matrix4): THREE.Matrix4 {
    this.e.set(-BODY.helm.tilt, 0, 0);
    out.makeRotationFromEuler(this.e).multiply(this.m2.makeRotationZ(-v.steer * 1.75));
    return out.setPosition(BODY.helm.x, BODY.helm.y, BODY.helm.z).premultiply(this.body);
  }

  /* ----------------------------------------------------------- the driver */

  private readonly sit: SkinnedPoseInput = {
    yaw: 0, pitch: 0, crouch: 0, move: 0, hipY: 0.31, hipX: 0, hipZ: 0, pelvisYaw: 0, pelvisList: 0,
    spinePitch: 0, spineYaw: 0, spineRoll: 0, torsoPitch: 0, torsoYaw: 0, torsoRoll: 0, headPitch: 0, headYaw: 0, headRoll: 0,
    legLHip: 0, legLKnee: 0, legLAnkle: 0, legLSpread: 0, legRHip: 0, legRKnee: 0, legRAnkle: 0, legRSpread: 0,
    gripRWorld: this.handR, gripLWorld: this.handL, blinded: 0, farDetail: false,
  };

  /** Climbs in, sits, steers with both hands, works the pedals and leans into corners. */
  private stepDriver(alpha: number, time: number): void {
    const v = this.cars.driving;
    this.seat.visible = v !== null && this.rig !== null;
    if (!v && this.rig && this.rehearse > 0) {
      this.rehearse--;
      this.seat.visible = true;
      this.seat.position.set(0, -60, 0);
      if (this.skids.count === 0) {
        this.skids.setMatrixAt(0, this.m.makeScale(0, 0, 0));
        this.skids.instanceMatrix.needsUpdate = true;
        this.skids.count = 1;
      }
    }
    if (!v || !this.rig) return;
    this.pose(v, alpha);
    this.body.decompose(this.seat.position, this.seat.quaternion, this.s);
    const ease = (a: number, b: number): number => {
      const t = Math.max(0, Math.min(1, (v.seated - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const over = ease(0.12, 0.72);
    const down = ease(0.2, 0.85);
    const legs = ease(0.3, 1);
    const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
    const s = this.sit;
    const root = this.rig.root.position;
    root.set(mix(-1.4, BODY.seat.x, over), 0, mix(0.3, BODY.seat.z, over));
    s.hipY = mix(0.93, BODY.seat.y, down);
    const duck = Math.sin(Math.PI * ease(0.1, 0.95));
    const g = v.lean * 1.6;
    s.spinePitch = mix(0, 0.16, legs) - duck * 0.5;
    s.torsoPitch = mix(0, 0.08, legs) - duck * 0.25 + v.squat * 0.5 + this.kick * -0.2;
    s.pelvisYaw = (1 - legs) * -0.7 * over;
    s.spineRoll = -g * 0.5;
    s.torsoRoll = -g;
    s.torsoYaw = -v.steer * 0.08;
    s.headRoll = g * 0.9;
    s.headYaw = -v.steer * 0.3;
    s.headPitch = -0.2 * legs + duck * 0.3 + this.kick * 0.25 + Math.sin(time * 1.7) * 0.008;
    // Right foot on the gas or the brake, left foot on its rest.
    s.legRHip = mix(0, 1.33 + Math.max(0, v.gas) * -0.03, legs);
    s.legRKnee = mix(0, 0.42 - Math.max(0, v.gas) * 0.12, legs);
    s.legRAnkle = mix(0, 0.1 - Math.max(0, v.gas) * 0.28 - (v.gas < -0.1 || v.hand ? 0.22 : 0), legs);
    s.legLHip = mix(0, 1.42, ease(0.45, 1));
    s.legLKnee = mix(0, 0.62, ease(0.45, 1));
    s.legLAnkle = mix(0, 0.1, legs);
    s.legLSpread = -0.1 * legs;
    s.legRSpread = 0.07 * legs;

    // Hands at a quarter to three. They ride the rim, and shuffle back on a big turn.
    this.helm(v, this.m);
    const slip = -v.steer * 1.75;
    const hold = Math.max(-1.05, Math.min(1.05, slip)) - slip;
    const r = BODY.helm.r + 0.012;
    const rim = (angle: number, out: THREE.Vector3): void => void out.set(Math.cos(angle) * r, Math.sin(angle) * r, 0.022).applyMatrix4(this.m);
    rim(Math.PI - 0.22 + hold, this.handL);
    rim(0.22 + hold, this.handR);
    if (v.hand && v.seated >= 1) this.handR.set(0.07, 0.56, 0.17).applyMatrix4(this.body);
    if (legs < 1) {
      this.p.set(-1.05, 0.95, -0.2).applyMatrix4(this.body);
      this.handR.lerpVectors(this.p, this.handR, ease(0.4, 0.95));
      this.p.set(-1.3, 0.85, -0.25).applyMatrix4(this.body);
      this.handL.lerpVectors(this.p, this.handL, ease(0.55, 1));
    }
    this.rig.root.updateWorldMatrix(true, false);
    this.rig.applyLiving(s);
    this.head?.getWorldPosition(this.headAt).applyMatrix4(this.m2.copy(this.body).invert());
  }

  /* ------------------------------------------------------------ the camera */

  /**
   * Puts the camera over the roof or behind the wheel, and glides between that
   * and the view on foot. Call after the ordinary camera has been set.
   */
  view(camera: THREE.PerspectiveCamera, alpha: number, dt: number, yaw: number, pitch: number): void {
    const v = this.cars.driving;
    // How far the eye on foot has come since the last frame: a glide that starts on the move keeps moving.
    const [ex, ey, ez] = [camera.position.x - this.eyeWas.x, camera.position.y - this.eyeWas.y, camera.position.z - this.eyeWas.z];
    this.eyeWas.copy(camera.position);
    if ((v !== null) !== this.wasDriving) {
      this.wasDriving = v !== null;
      this.swap = 0;
      this.fromPos.copy(this.lastPos);
      this.fromTurn.copy(this.lastTurn);
      this.lagYaw = yaw;
      this.back = 3.2;
    }
    if (v) {
      this.pose(v, alpha);
      // The player's yaw turned a whole step with the car; the car is only drawn part of the way there.
      yaw -= Math.atan2(Math.sin(v.yaw - v.was.yaw), Math.cos(v.yaw - v.was.yaw)) * (1 - alpha);
      if (this.cars.inside) this.fromTheSeat(camera, v, yaw, pitch);
      else this.fromBehind(camera, v, dt, yaw, pitch);
    }
    if (this.swap < 1) {
      if (this.swap > 0 && Math.hypot(ex, ey, ez) < 0.6) this.fromPos.add(this.e2.set(ex, ey, ez));
      this.swap = Math.min(1, this.swap + dt / (v ? 0.55 : 0.5));
      const k = this.swap * this.swap * (3 - 2 * this.swap);
      camera.position.lerpVectors(this.fromPos, camera.position, k);
      this.q.copy(camera.quaternion);
      camera.quaternion.slerpQuaternions(this.fromTurn, this.q, k);
    }
    this.lastPos.copy(camera.position);
    this.lastTurn.copy(camera.quaternion);
  }

  /** On the way between the seat and your own two feet. */
  get gliding(): boolean {
    return this.swap < 1;
  }

  private fromTheSeat(camera: THREE.PerspectiveCamera, v: Vehicle, yaw: number, pitch: number): void {
    const eye = this.p;
    if (this.head && v.seated >= 0.98) {
      eye.copy(this.headAt);
      eye.y += 0.075;
      eye.z -= 0.17;
      eye.applyMatrix4(this.body);
    } else eye.set(BODY.eye.x, BODY.eye.y, BODY.eye.z - 0.1).applyMatrix4(this.body);
    camera.position.copy(eye);
    camera.rotation.set(pitch + v.pitch + v.squat * 0.4, yaw, v.lean * -0.5 - v.roll, 'YXZ');
  }

  private fromBehind(camera: THREE.PerspectiveCamera, v: Vehicle, dt: number, yaw: number, pitch: number): void {
    const speed = Math.hypot(v.vx, v.vz) / v.spec.top;
    this.lagYaw += Math.atan2(Math.sin(yaw - this.lagYaw), Math.cos(yaw - this.lagYaw)) * (1 - Math.exp(-9 * dt));
    const tilt = Math.max(-0.95, Math.min(0.32, pitch - 0.17));
    const cp = Math.cos(tilt);
    const dx = Math.sin(this.lagYaw) * cp;
    const dy = -Math.sin(tilt);
    const dz = Math.cos(this.lagYaw) * cp;
    const at = this.p.setFromMatrixPosition(this.chassis);
    const top = at.y + 1.3;
    const want = 4.9 + speed * 1.3;
    const hit = raycastSolids(at.x, top, at.z, dx, dy, dz, want + 0.3, this.cars.walls, this.normal);
    const room = Math.max(1.1, (hit.surface === 'none' ? want + 0.3 : hit.t) - 0.3);
    // In at once, out gently.
    this.back = room < this.back ? room : this.back + (Math.min(room, want) - this.back) * (1 - Math.exp(-3.5 * dt));
    camera.position.set(at.x + dx * this.back, top + dy * this.back, at.z + dz * this.back);
    const shake = this.calm() ? 0 : speed * speed * 0.0025 + this.kick * 0.02;
    camera.rotation.set(tilt + (Math.random() - 0.5) * shake, this.lagYaw + (Math.random() - 0.5) * shake, -v.lean * 0.35, 'YXZ');
  }

  /* -------------------------------------------------------- smoke and fire */

  private at(v: Vehicle, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const s = Math.sin(v.yaw);
    const c = Math.cos(v.yaw);
    return out.set(v.x + c * x + s * z, v.y + y, v.z - s * x + c * z);
  }

  private tracks(dt: number): void {
    const v = this.cars.driving ?? this.cars.list.find((q) => q.awake && !q.wreck && q.slip > 0.3);
    this.skidWait -= dt;
    this.puffWait -= dt;
    if (!v || v.drowned) return;
    const speed = Math.hypot(v.vx, v.vz);
    if (v.slip > 0.3 && this.skidWait <= 0) {
      this.skidWait = Math.max(0.016, 0.16 / Math.max(1, speed));
      const way = speed > 0.5 ? Math.atan2(-v.vx, -v.vz) : v.yaw;
      for (const side of [-1, 1]) {
        const p = this.at(v, side * BODY.hubX, 0.02, BODY.rearZ, this.handL);
        this.m.compose(p, this.q.setFromEuler(this.e.set(0, way, 0)), this.s.set(0.19, 1, 0.3));
        this.skids.setMatrixAt(this.nextSkid, this.m);
        this.nextSkid = (this.nextSkid + 1) % SKIDS;
        this.skids.count = Math.min(SKIDS, this.skids.count + 1);
        this.skids.instanceMatrix.needsUpdate = true;
      }
    }
    if (this.puffWait > 0) return;
    this.puffWait = v.slip > 0.3 ? 0.045 : 0.13;
    if (v.slip > 0.3) {
      for (const side of [-1, 1]) {
        const p = this.at(v, side * BODY.hubX, 0.12, BODY.rearZ + 0.2, this.handL);
        this.fx.puffs.add({ x: p.x, y: p.y, z: p.z, vx: v.vx * 0.25, vy: 0.5, vz: v.vz * 0.25, size: 0.45, grow: 2.3, seconds: 1.3, color: 0xe4e2de, alpha: 0.3 * v.slip + 0.08 });
      }
    } else if (v.seated > 0.9 && (speed < 4 || v.gas > 0.7)) {
      for (const side of [-1, 1]) {
        const p = this.at(v, side * 0.42, 0.29, 2.4, this.handL);
        this.fx.puffs.add({ x: p.x, y: p.y, z: p.z, vx: Math.sin(v.yaw) * 0.9 + v.vx * 0.4, vy: 0.1, vz: Math.cos(v.yaw) * 0.9 + v.vz * 0.4, size: 0.12, grow: 0.55, seconds: 0.7, color: 0x9a9ca0, alpha: 0.14 });
      }
    }
  }

  /** Smoke from a hurt engine, flames from a dying one, and both from a wreck. */
  private burn(v: Vehicle, dt: number, time: number): void {
    const share = v.health / v.spec.health;
    const hot = v.fuse >= 0;
    let list = this.fires.get(v.id);
    if (hot && !list) {
      list = [];
      this.fires.set(v.id, list);
      for (const [x, z, k] of [[0, -1.55, 1.5], [0.4, -1.2, 1.1], [-0.4, -1.3, 1.2]] as const) list.push({ flame: this.fx.flames.add(v.x, v.y, v.z, k, 4, true, 1.15), x, y: 0.78, z });
    }
    if (list) {
      for (const f of list) {
        this.at(v, f.x, f.y, f.z, this.handL);
        f.flame.x = this.handL.x;
        f.flame.y = this.handL.y;
        f.flame.z = this.handL.z;
      }
      if (list.every((f) => f.flame.left <= 0)) this.fires.delete(v.id);
    }
    const smoking = v.wreck ? v.lostFor < 20 : !v.drowned && share < 0.5;
    if (!smoking || (time * 60) % (v.wreck || hot ? 5 : 11) >= 60 * dt) return;
    const p = this.at(v, (Math.random() - 0.5) * 0.7, v.wreck ? 0.9 : 0.85, v.wreck ? (Math.random() - 0.5) * 2.4 : -1.5, this.handL);
    const dark = v.wreck || hot || share < 0.25;
    this.fx.puffs.add({ x: p.x, y: p.y, z: p.z, vx: v.vx * 0.3 + 0.3, vy: 1.5, vz: v.vz * 0.3, size: 0.4, grow: dark ? 2.6 : 1.5, seconds: dark ? 2.6 : 1.5, color: dark ? 0x1b1917 : 0xc9ccd0, alpha: dark ? 0.5 : 0.26, fall: -0.7 });
  }

  private shatter(v: Vehicle): void {
    // Car glass does not make knives: it goes to crumbs, all the way round the cabin.
    for (let i = 0; i < 16; i++) {
      const round = (i / 16) * Math.PI * 2;
      const p = this.at(v, Math.cos(round) * 0.7, 1.08 + Math.random() * 0.2, Math.sin(round) * 0.95, this.handL);
      this.fx.glass.crumbs(this.profile.id === 'turbo' ? 4 : 10, p.x, p.y, p.z, 0.16, v.vx * 0.75, 0.2, v.vz * 0.75, 1.1, 0.012);
    }
    const c = this.lastPos;
    this.sound.glassBreak(Math.hypot(v.x - c.x, v.z - c.z), 0);
  }

  private wreck(v: Vehicle): void {
    const { flames, sparks, puffs } = this.fx;
    const list: Burning[] = [];
    const spots: [number, number, number, number][] = [[0, 0.7, -1.4, 2.3], [0.45, 0.6, -0.8, 1.7], [-0.45, 0.6, -0.2, 2], [0.1, 0.6, 0.5, 1.9], [0.3, 0.8, 1.3, 1.6], [-0.4, 0.75, 1.1, 1.4]];
    spots.forEach(([x, y, z, k], i) => list.push({ flame: flames.add(v.x, v.y, v.z, k, 15 - i * 1.5, true, 1.2), x, y, z }));
    this.fires.set(v.id, list);
    const few = this.calm() || this.profile.id === 'turbo';
    sparks.burst(v.x, v.y + 0.8, v.z, few ? 40 : 130, 12, 0xffb04a, 1.2, 8);
    puffs.burst(few ? 6 : 14, 0.8, 5, { x: v.x, y: v.y + 0.8, z: v.z, size: 1.1, grow: 4.2, seconds: 1, color: 0xff9a3c, alpha: 0.75, glow: 1, fall: -1.5 });
    puffs.burst(few ? 6 : 16, 1, 3.4, { x: v.x, y: v.y + 1, z: v.z, size: 1.4, grow: 5.4, seconds: 3.4, color: 0x24201d, alpha: 0.6, fall: -0.9 });
    for (const side of [-1, 1]) {
      const p = this.at(v, side * 0.9, 0.5, side < 0 ? -1.3 : 1.3, new THREE.Vector3());
      const a = Math.random() * Math.PI * 2;
      this.loose.push({ p, v: new THREE.Vector3(Math.cos(a) * 5, 6 + Math.random() * 4, Math.sin(a) * 5), r: new THREE.Euler(0, a, Math.random()), spin: 9, t: 0 });
    }
  }

  /** Wheels that left without the car. */
  private stepLoose(dt: number): void {
    const { m } = this;
    for (let i = this.loose.length - 1; i >= 0; i--) {
      const w = this.loose[i];
      w.t += dt;
      w.v.y -= 14 * dt;
      w.p.addScaledVector(w.v, dt);
      const floor = supportTop(solidsNear(SOLIDS, w.p.x, w.p.z), w.p.x, w.p.z, 0.1, w.p.y + 0.3) + (w.t > 2.5 ? 0.12 : BODY.wheelR);
      if (w.p.y < floor && w.v.y < 0) {
        w.p.y = floor;
        w.v.y = w.v.y < -2 ? -w.v.y * 0.42 : 0;
        w.v.x *= 0.75;
        w.v.z *= 0.75;
        w.spin *= 0.75;
        if (w.v.y === 0) w.r.z += (Math.PI / 2 - w.r.z) * (1 - Math.exp(-4 * dt));
      }
      w.r.x += w.spin * dt;
      this.q.setFromEuler(w.r);
      this.put(this.close, 'wheel', m.compose(w.p, this.q, this.one), 0x3a3634);
      if (w.t > 16) this.loose.splice(i, 1);
    }
  }

  reset(): void {
    this.loose.length = 0;
    this.fires.clear();
    this.skids.count = 0;
    this.nextSkid = 0;
    this.kick = 0;
  }

  dispose(): void {
    for (const set of [this.close, this.far]) {
      for (const mesh of set.values()) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
    }
    for (const mesh of [this.shadows, this.skids]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    for (const m of this.mats) {
      (m as THREE.MeshBasicMaterial).alphaMap?.dispose();
      m.dispose();
    }
    this.rig?.dispose();
    this.group.removeFromParent();
  }
}
