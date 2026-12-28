/**
 * How the mansion's reacting things look: doors that swing, the chandelier,
 * glass, fire, mist, rockets, gas bottles and the zip line.
 */
import * as THREE from '../three';
import { ACTIVE_MAP } from '../map/active-map';
import { isSunk } from '../map/map-def';
import { CHANDELIER, LIFT, ZIP } from '../map/map-long-second';
import type { AABB } from '../types';
import { BOTTLE_FIRE, doorTurn, LAMP_Y, VALVES, type Door, type Reactive } from '../systems/reactive';
import { bottleCluster } from './bottle-model';
import { doorLeaf } from './door-model';
import { FlameField, type Flame } from './flame-field';
import type { PerfProfile } from './perf-config';
import { Puffs } from './puffs';
import { glowDisc, SparkCloud } from './spark-cloud';

/** Boxes the block builder must leave to this file. */
export const MOVING = /^(door|chandelier|Gas bottles|secret bookcase|Drive \w+ car \d+)$/;

const ROCKET_COLORS = [0xff5a3c, 0xffd23c, 0x5cd6ff, 0xb98cff, 0x7cff9a, 0xff8ad0];
const ROCKET_RISE = 0.7;
const MIST_PUFFS = 150;

interface Rocket {
  x: number; y: number; z: number; top: number; t: number; color: number;
}

/** A gas bottle on its way somewhere else. */
interface Flyer {
  mesh: THREE.Mesh; v: THREE.Vector3; spin: THREE.Vector3; t: number; flame: Flame;
}

export class ReactiveVisuals {
  readonly group = new THREE.Group();
  /** Shared with the cars and anything else that burns, sparks or kicks up dust. */
  readonly sparks = new SparkCloud();
  readonly puffs: Puffs;
  private doors: { door: Door; hinge: THREE.Group }[] = [];
  private stageGroup = new THREE.Group();
  private lamp = new THREE.Group();
  private chain: THREE.Mesh;
  private candles = new THREE.MeshBasicMaterial({ color: 0xffd58a, fog: false });
  private bottles: THREE.Object3D[] = [];
  private mist: THREE.Points;
  private mistMat: THREE.PointsMaterial;
  private trolley: THREE.Mesh;
  private rockets: Rocket[] = [];
  private fireGlow: THREE.SpriteMaterial[] = [];
  readonly flames = new FlameField();
  private flyers: Flyer[] = [];
  private jet: Flame | null = null;
  private emberWait = 0;
  private bottleGeo = new THREE.CapsuleGeometry(0.15, 0.78, 6, 16);

  private wood = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.55 });
  private brass = new THREE.MeshStandardMaterial({ color: 0xc99a3f, metalness: 0.85, roughness: 0.3 });
  private steel = new THREE.MeshStandardMaterial({ color: 0x5b6066, metalness: 0.7, roughness: 0.4 });
  private red = new THREE.MeshStandardMaterial({ color: 0xb3261e, metalness: 0.25, roughness: 0.42 });
  private label = new THREE.MeshStandardMaterial({ color: 0xf0d45a, roughness: 0.6 });
  private cylinders = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.4 });
  private doorWood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
  private doorBrass = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.3 });
  private char = new THREE.MeshStandardMaterial({ color: 0x1c130e, roughness: 0.95 });
  private ember = new THREE.MeshBasicMaterial({ color: 0xff7a1e, fog: false });
  private soot = new THREE.MeshBasicMaterial({ color: 0x0b0706, transparent: true, opacity: 0.75, depthWrite: false });

  constructor(private things: Reactive, private profile: PerfProfile, private reducedFx: () => boolean) {
    this.group.name = 'reactive';
    this.puffs = new Puffs(profile.id === 'turbo' ? 70 : 220);
    this.group.add(this.puffs.mesh, this.sparks.points, this.stageGroup, this.lamp, this.flames.group);
    this.buildLamp();
    this.chain = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 6), this.brass);
    this.group.add(this.chain);

    const pos = new Float32Array(MIST_PUFFS * 3);
    for (let i = 0; i < MIST_PUFFS; i++) pos.set([(Math.random() - 0.5) * 27, LIFT + 0.4 + Math.random() * 2.3, -4 + Math.random() * 8.4], i * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mistMat = new THREE.PointsMaterial({ size: 4.4, map: glowDisc(), color: 0xe9f1f2, transparent: true, opacity: 0, depthWrite: false });
    this.mist = new THREE.Points(geo, this.mistMat);
    this.mist.frustumCulled = false;
    this.mist.visible = false;
    this.mist.renderOrder = 6;

    this.group.add(this.mist);

    this.trolley = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.07), this.red);
    this.buildZip();
    for (const v of VALVES) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.028, 8, 20), this.red);
      wheel.position.set(v.x, v.y, v.z);
      wheel.rotation.y = Math.PI / 2;
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, v.y - LIFT, 8), this.steel);
      pipe.position.set(v.x, (v.y + LIFT) / 2, v.z);
      const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.04, 12), this.steel);
      flange.position.set(v.x, LIFT + 0.02, v.z);
      const union = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 8), this.brass);
      union.position.set(v.x, v.y - 0.3, v.z);
      const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.05, 18).rotateZ(Math.PI / 2), this.brass);
      gauge.position.set(v.x, v.y - 0.3, v.z + 0.11);
      for (const side of [-1, 1]) {
        const face = new THREE.Mesh(new THREE.CircleGeometry(0.062, 18).rotateY((side * Math.PI) / 2), this.label);
        face.position.set(v.x + side * 0.027, v.y - 0.3, v.z + 0.11);
        this.group.add(face);
      }
      for (let i = 0; i < 3; i++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.28, 0.02).rotateX((i * Math.PI) / 3), this.red);
        spoke.position.set(v.x, v.y, v.z);
        this.group.add(spoke);
      }
      this.group.add(wheel, pipe, flange, union, gauge);
    }

    things.onRocket = (x, y, z, top) => {
      if (this.rockets.length < 14) this.rockets.push({ x, y, z, top, t: 0, color: ROCKET_COLORS[Math.floor(Math.random() * ROCKET_COLORS.length)] });
    };
    things.onGlass = (p) => {
      for (let i = 0; i < 26; i++) {
        const at = (a: number, b: number): number => a + (b - a) * Math.random();
        this.sparks.add(at(p.minX, p.maxX), at(p.minY, p.maxY), at(p.minZ, p.maxZ), (Math.random() - 0.5) * 2.4, Math.random() * 1.2, (Math.random() - 0.5) * 2.4, 0x9fc7cf, 0.7 + Math.random() * 0.4, 9);
      }
    };
    things.onBottles = (x, z) => this.blowBottles(x, z);
    things.onKicked = (d) => this.splinter(d);
    this.setStage();
  }

  /** A boot has gone through the lock: splinters at the handle, dust off the frame. */
  private splinter(d: Door): void {
    const at = new THREE.Vector3();
    this.things.handle(d, at);
    const n = this.reducedFx() ? 8 : 26;
    const out = d.swing * 3;
    for (let i = 0; i < n; i++) {
      this.sparks.add(at.x, at.y + (Math.random() - 0.5) * 0.3, at.z, (d.alongX ? 0 : out) + (Math.random() - 0.5) * 3, Math.random() * 2.4, (d.alongX ? out : 0) + (Math.random() - 0.5) * 3, i % 3 ? 0x8a5f38 : 0xffc27a, 0.5 + Math.random() * 0.4, 10);
    }
    for (let i = 0; i < 9; i++) {
      const a = (i / 8 - 0.5) * 1.2;
      this.puffs.add({
        x: d.x + (d.alongX ? a : 0), y: d.y + 0.2 + Math.random() * 2, z: d.z + (d.alongX ? 0 : a),
        vx: (d.alongX ? 0 : out * 0.5) + (Math.random() - 0.5) * 0.5, vy: 0.15, vz: (d.alongX ? out * 0.5 : 0) + (Math.random() - 0.5) * 0.5,
        size: 0.3, grow: 1.3, seconds: 1.5, color: 0xcabfae, alpha: 0.3, fall: 0.12, drag: 2.4,
      });
    }
  }

  /** The bottles go off: flame and sparks up, two of them take off, and the floor burns. */
  private blowBottles(x: number, z: number): void {
    const y = LIFT;
    const small = this.reducedFx() || this.profile.id === 'turbo';
    this.sparks.burst(x, y + 0.7, z, small ? 50 : 150, 13, 0xffb04a, 1.1, 7);
    this.sparks.burst(x, y + 0.7, z, small ? 20 : 60, 7, 0xff5a1c, 1.7, 1.5);
    this.flames.pile(x, y, z, 0.95, BOTTLE_FIRE, small);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + Math.random();
      const r = 1.3 + Math.random() * 1.7;
      this.flames.add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0.8 + Math.random() * 0.7, 3 + Math.random() * 4, false);
    }
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.Mesh(this.bottleGeo, this.red);
      mesh.castShadow = true;
      mesh.position.set(x, y + 0.8, z);
      const a = Math.random() * Math.PI * 2;
      this.group.add(mesh);
      this.flyers.push({ mesh, t: 0, v: new THREE.Vector3(Math.cos(a) * 4.5, 12 + i * 4, Math.sin(a) * 4.5), spin: new THREE.Vector3(7 + Math.random() * 6, 0, 5 + Math.random() * 6), flame: this.flames.add(x, y + 0.8, z, 1.5, 6, true, 1.3) });
    }
  }

  private stepBottles(dt: number): void {
    // One about to go: a roaring jet from the valve while the cluster rattles.
    const lit = this.things.bottles.find((b) => b.fuse > 0 && !b.gone);
    if (lit) {
      const k = 1 - lit.fuse;
      this.jet ??= this.flames.add(lit.x, LIFT + 1.22, lit.z, 0.6, 2, false, 1.3);
      this.jet.scale = 0.7 + k * 2.6;
      this.jet.left = 2;
      for (const b of this.bottles) {
        if (b.userData.solid !== lit.solid) continue;
        b.rotation.set((Math.random() - 0.5) * 0.13 * (0.3 + k), 0, (Math.random() - 0.5) * 0.13 * (0.3 + k));
        b.position.y = LIFT + Math.random() * 0.05 * k;
      }
      for (let i = 0; i < 3; i++) this.sparks.add(lit.x, LIFT + 1.3, lit.z, (Math.random() - 0.5) * 2.4, 5 + Math.random() * 5, (Math.random() - 0.5) * 2.4, i ? 0xffa03c : 0xdfe8ea, 0.5, 2);
    } else if (this.jet) {
      this.jet.left = 0;
      this.jet = null;
    }
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      f.t += dt;
      const p = f.mesh.position;
      f.v.y -= 15 * dt;
      p.addScaledVector(f.v, dt);
      f.mesh.rotation.x += f.spin.x * dt;
      f.mesh.rotation.z += f.spin.z * dt;
      if (p.y < LIFT + 0.16 && f.v.y < 0) {
        p.y = LIFT + 0.16;
        f.v.set(f.v.x * 0.5, Math.abs(f.v.y) > 2 ? -f.v.y * 0.34 : 0, f.v.z * 0.5);
        f.spin.multiplyScalar(0.45);
        if (f.v.y === 0) f.mesh.rotation.x = Math.PI / 2;
      }
      f.flame.x = p.x;
      f.flame.y = p.y;
      f.flame.z = p.z;
      if (f.t < 1.6) this.sparks.add(p.x, p.y, p.z, (Math.random() - 0.5) * 2, -1, (Math.random() - 0.5) * 2, 0xffa03c, 0.6, 2);
      if (f.t < 14) continue;
      this.group.remove(f.mesh);
      this.flyers.splice(i, 1);
    }
  }

  /** Sparks lifting off everything that burns. */
  private stepEmbers(dt: number): void {
    this.emberWait -= dt;
    if (this.emberWait > 0 || this.flames.flames.length === 0 || this.reducedFx()) return;
    this.emberWait = 0.07;
    const f = this.flames.flames[Math.floor(Math.random() * this.flames.flames.length)];
    this.sparks.add(f.x + (Math.random() - 0.5) * 0.3, f.y + f.scale * 0.3, f.z + (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.7, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 0.7, 0xff8a2c, 1.4, -0.5);
  }

  private buildLamp(): void {
    const ring = (r: number, y: number, n: number): void => {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(r, 0.035, 8, 36).rotateX(Math.PI / 2), this.brass);
      hoop.position.y = y;
      this.lamp.add(hoop);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.17, 6), this.candles);
        candle.position.set(Math.cos(a) * r, y + 0.11, Math.sin(a) * r);
        const drop = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), this.steel);
        drop.scale.y = 1.9;
        drop.position.set(Math.cos(a) * r, y - 0.13, Math.sin(a) * r);
        this.lamp.add(candle, drop);
      }
    };
    ring(0.92, -0.22, 14);
    ring(0.58, 0.12, 9);
    ring(0.3, 0.38, 5);
    const bead = new THREE.OctahedronGeometry(0.022);
    for (const [r, y, n, sag] of [[0.92, -0.25, 14, 0.14], [0.58, 0.09, 9, 0.11]] as const) {
      for (let i = 0; i < n; i++) {
        for (let k = 1; k < 5; k++) {
          const a = ((i + k / 5) / n) * Math.PI * 2;
          const drop = new THREE.Mesh(bead, this.steel);
          drop.position.set(Math.cos(a) * r, y - Math.sin((k / 5) * Math.PI) * sag, Math.sin(a) * r);
          this.lamp.add(drop);
        }
      }
    }
    const tail = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), this.steel);
    tail.scale.y = 1.7;
    tail.position.y = -0.66;
    this.lamp.add(tail);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.12, 0.95, 10), this.brass);
    this.lamp.add(stem);
    for (let i = 0; i < 6; i++) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.96, 6).rotateZ(Math.PI / 2), this.brass);
      const a = (i / 6) * Math.PI * 2;
      arm.position.set(Math.cos(a) * 0.46, -0.22, Math.sin(a) * 0.46);
      arm.rotation.y = -a;
      this.lamp.add(arm);
    }
  }

  private buildZip(): void {
    const { from, to } = ZIP;
    const a = new THREE.Vector3(from.x, from.y + 0.12, from.z);
    const b = new THREE.Vector3(to.x, to.y + 0.12, to.z);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, a.distanceTo(b), 6).rotateX(Math.PI / 2), this.steel);
    rope.position.copy(a).add(b).multiplyScalar(0.5);
    rope.lookAt(b);
    const post = (p: THREE.Vector3, foot: number): void => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, p.y - foot + 0.15, 10), this.wood);
      m.position.set(p.x, (p.y + foot + 0.15) / 2, p.z);
      m.castShadow = true;
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.34), this.steel);
      base.position.set(p.x, foot + 0.03, p.z);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8), this.brass);
      cap.position.set(p.x, p.y + 0.15, p.z);
      this.group.add(m, base, cap);
    };
    post(a, LIFT);
    post(b, 0);
    // The pulleys that ride the rope, and the plates that hang the bar from them.
    for (const dz of [-0.07, 0.07]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.012, 6, 14).rotateY(Math.PI / 2), this.steel);
      wheel.position.set(0, 0.11, dz);
      const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.12, 0.018), this.brass);
      hanger.position.set(0, 0.06, dz);
      this.trolley.add(wheel, hanger);
    }
    for (const dx of [-0.17, 0.17]) {
      const end = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), this.wood);
      end.position.x = dx;
      this.trolley.add(end);
    }
    this.group.add(rope, this.trolley);
  }

  /** Rebuild what belongs to the stage that is live. */
  setStage(): void {
    this.stageGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.stageGroup.clear();
    this.doors = [];
    this.bottles = [];
    this.fireGlow = [];
    this.flames.clear();
    this.jet = null;
    for (const d of this.things.doors) this.addDoor(d);
    for (const b of this.things.bottles) this.addBottles(b.solid, b.x, b.z);
    for (const f of ACTIVE_MAP.fires) this.addFire(f.x, f.y, f.z);
    const party = ACTIVE_MAP.stage === 0;
    this.lamp.visible = this.chain.visible = party;
  }

  private addDoor(d: Door): void {
    const s = d.solid;
    const w = d.alongX ? s.maxX - s.minX : s.maxZ - s.minZ;
    const h = s.maxY - s.minY;
    const hinge = new THREE.Group();
    hinge.position.set(d.alongX ? d.x - w / 2 : d.x, d.y, d.alongX ? d.z : d.z - w / 2);
    // Double doors: two leaves, the second hung from the far side.
    const leaves = w > 1.5 ? 2 : 1;
    for (let i = 0; i < leaves; i++) {
      const leafW = w / leaves - 0.015;
      const pivot = new THREE.Group();
      const dir = i === 0 ? 1 : -1;
      const model = doorLeaf(leafW, h);
      for (const [geo, mat] of [[model.wood, this.doorWood], [model.brass, this.doorBrass]] as const) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = mesh.receiveShadow = true;
        // Built along +x from its hinge: turned for doors that run along z, mirrored for the far leaf.
        if (!d.alongX) mesh.rotation.y = -Math.PI / 2;
        mesh.scale.x = dir;
        pivot.add(mesh);
      }
      if (i === 1) pivot.position.set(d.alongX ? w : 0, 0, d.alongX ? 0 : w);
      hinge.add(pivot);
    }
    this.stageGroup.add(hinge);
    this.doors.push({ door: d, hinge });
  }

  private addBottles(s: AABB, x: number, z: number): void {
    const g = new THREE.Mesh(bottleCluster(), this.cylinders);
    g.castShadow = g.receiveShadow = true;
    g.position.set(x, LIFT, z);
    g.userData.solid = s;
    this.stageGroup.add(g);
    this.bottles.push(g);
  }

  /** A bonfire of the house's own timber, with its glow. */
  private addFire(x: number, y: number, z: number): void {
    this.flames.pile(x, y, z, 0.85, Infinity, this.profile.id === 'turbo');
    const burnt = new THREE.Mesh(new THREE.CircleGeometry(1.05, 24).rotateX(-Math.PI / 2), this.soot);
    burnt.position.set(x, y + 0.015, z);
    burnt.renderOrder = 1;
    const mat = new THREE.SpriteMaterial({ map: glowDisc(), color: 0xff6a1c, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const glow = new THREE.Sprite(mat);
    glow.scale.setScalar(2.8);
    glow.position.set(x, y + 0.5, z);
    this.fireGlow.push(mat);
    for (let i = 0; i < 6; i++) {
      const a = i * 1.13 + x;
      const plank = new THREE.Mesh(new THREE.BoxGeometry(0.62 - (i % 3) * 0.09, 0.045, 0.09), this.char);
      plank.position.set(x + Math.cos(a) * 0.62, y + 0.045 + (i % 2) * 0.02, z + Math.sin(a) * 0.62);
      plank.rotation.set(0, -a + (i % 2 ? 0.9 : -0.4), (i % 3 - 1) * 0.07);
      this.stageGroup.add(plank);
    }
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4;
      const d = 0.55 + ((i * 29) % 11) / 22;
      const ember = new THREE.Mesh(new THREE.TetrahedronGeometry(0.028), this.ember);
      ember.position.set(x + Math.cos(a) * d, y + 0.032, z + Math.sin(a) * d);
      ember.rotation.set(a, a * 2, 0);
      this.stageGroup.add(ember);
    }
    this.stageGroup.add(burnt, glow);
  }

  update(dt: number, time: number): void {
    const t = this.things;
    for (const { door, hinge } of this.doors) {
      const turn = doorTurn(door);
      hinge.children.forEach((leaf, i) => {
        leaf.rotation.y = i === 0 ? turn : -turn;
      });
    }

    if (this.lamp.visible) {
      const k = t.lampDown ? 1 : t.lampT > 0 ? Math.min(1, t.lampT) : 0;
      const top = LIFT + 10.4;
      const y = LAMP_Y + (LIFT + 0.55 - LAMP_Y) * k * k;
      this.lamp.position.set(CHANDELIER.x, y, CHANDELIER.z);
      this.lamp.rotation.z = t.lampDown ? 0.16 : Math.sin(time * 0.7) * 0.012 + k * 0.1;
      this.chain.visible = t.lampT < 0;
      this.chain.position.set(CHANDELIER.x, (LAMP_Y + 0.4 + top) / 2, CHANDELIER.z);
      this.chain.scale.y = top - LAMP_Y - 0.4;
      this.candles.color.setHex(t.powerCut > 0 || t.lampDown ? 0x40382c : 0xffd58a);
    }

    for (const b of this.bottles) b.visible = !isSunk(b.userData.solid as AABB);

    this.mist.visible = t.mist > 0.01;
    this.mistMat.opacity = t.mist * 0.34;
    this.mist.position.x = Math.sin(time * 0.35) * 0.5;

    const k = Math.max(0, t.zip);
    this.trolley.position.set(ZIP.from.x + (ZIP.to.x - ZIP.from.x) * k, ZIP.from.y + (ZIP.to.y - ZIP.from.y) * k + 0.06, ZIP.from.z + (ZIP.to.z - ZIP.from.z) * k);

    const calm = this.reducedFx();
    for (const m of this.fireGlow) m.opacity = calm ? 0.35 : 0.4 + Math.sin(time * 9.1) * 0.05 + Math.sin(time * 14.7) * 0.04;
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.t += dt;
      const f = Math.min(1, r.t / ROCKET_RISE);
      const y = r.y + (r.top - r.y) * (1 - (1 - f) * (1 - f));
      this.sparks.add(r.x, y, r.z, (Math.random() - 0.5) * 0.6, -1.5, (Math.random() - 0.5) * 0.6, 0xffc070, 0.35, 0);
      if (f < 1) continue;
      this.sparks.burst(r.x, r.top, r.z, calm || this.profile.id === 'turbo' ? 34 : 80, 8, r.color, 1.5, 2.4);
      this.rockets.splice(i, 1);
    }
    this.stepBottles(dt);
    this.stepEmbers(dt);
    this.flames.update(dt, time);
    this.sparks.update(dt);
    this.puffs.update(dt);
  }

  splash(x: number, y: number, z: number): void {
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 1.6;
      this.sparks.add(x, y, z, Math.cos(a) * r, 5 + Math.random() * 5, Math.sin(a) * r, 0x9fd4dc, 1.1, 10);
    }
  }

  reset(): void {
    this.sparks.clear();
    this.puffs.clear();
    this.rockets.length = 0;
    for (const f of this.flyers) this.group.remove(f.mesh);
    this.flyers.length = 0;
    this.flames.clear();
    this.jet = null;
    for (const f of ACTIVE_MAP.fires) this.flames.pile(f.x, f.y, f.z, 0.85, Infinity, this.profile.id === 'turbo');
  }

  dispose(): void {
    this.sparks.dispose();
    this.puffs.dispose();
    this.flames.dispose();
    this.bottleGeo.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of [this.wood, this.brass, this.steel, this.red, this.label, this.cylinders, this.doorWood, this.doorBrass, this.char, this.ember, this.soot, this.candles, this.mistMat, ...this.fireGlow]) m.dispose();
    this.group.removeFromParent();
  }
}
