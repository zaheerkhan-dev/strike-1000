/**
 * How the mansion's reacting things look: doors that swing, the chandelier,
 * glass, frozen fire, mist, rockets, gas bottles and the zip line.
 */
import * as THREE from '../three';
import { ACTIVE_MAP } from '../map/active-map';
import { isSunk } from '../map/map-def';
import { CHANDELIER, LIFT, ZIP } from '../map/map-long-second';
import type { AABB } from '../types';
import { LAMP_Y, VALVES, type Door, type Reactive } from '../systems/reactive';
import { bottleCluster } from './bottle-model';
import { doorLeaf } from './door-model';
import type { PerfProfile } from './perf-config';
import { glowDisc, SparkCloud } from './spark-cloud';

/** Boxes the block builder must leave to this file. */
export const MOVING = /^(door|chandelier|Gas bottles|secret bookcase)$/;

const ROCKET_COLORS = [0xff5a3c, 0xffd23c, 0x5cd6ff, 0xb98cff, 0x7cff9a, 0xff8ad0];
const ROCKET_RISE = 0.7;
const MIST_PUFFS = 150;

interface Rocket {
  x: number; y: number; z: number; top: number; t: number; color: number;
}

export class ReactiveVisuals {
  readonly group = new THREE.Group();
  private sparks = new SparkCloud();
  private doors: { door: Door; hinge: THREE.Group }[] = [];
  private stageGroup = new THREE.Group();
  private lamp = new THREE.Group();
  private chain: THREE.Mesh;
  private candles = new THREE.MeshBasicMaterial({ color: 0xffd58a, fog: false });
  private bottles: THREE.Object3D[] = [];
  private mist: THREE.Points;
  private mistMat: THREE.PointsMaterial;
  private alarm: THREE.Sprite;
  private trolley: THREE.Mesh;
  private rockets: Rocket[] = [];
  private fireGlow: THREE.SpriteMaterial[] = [];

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
  private flame = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  private soot = new THREE.MeshBasicMaterial({ color: 0x0b0706, transparent: true, opacity: 0.75, depthWrite: false });

  constructor(private things: Reactive, private profile: PerfProfile, private reducedFx: () => boolean) {
    this.group.name = 'reactive';
    this.group.add(this.sparks.points, this.stageGroup, this.lamp);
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

    this.alarm = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowDisc(), color: 0xffa028, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.alarm.scale.setScalar(2.6);
    this.alarm.visible = false;
    this.group.add(this.mist, this.alarm);

    this.trolley = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.07), this.red);
    if (!ACTIVE_MAP.small) this.buildZip();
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
    this.setStage();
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

  /** Flames stopped in mid-flicker: the shape is fixed, only the glow breathes. */
  private addFire(x: number, y: number, z: number): void {
    const pos: number[] = [];
    const col: number[] = [];
    const tongues = this.profile.id === 'turbo' ? 9 : 17;
    for (let i = 0; i < tongues; i++) {
      const a = i * 2.4;
      const r = 0.78 * Math.sqrt((i + 0.4) / tongues);
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const tall = (1.15 - r * 0.75) * (0.75 + ((i * 37) % 10) / 20);
      const wide = 0.17 + (1 - r) * 0.1;
      const lean = Math.sin(i * 1.7) * 0.22;
      for (const turn of [a, a + Math.PI / 2]) {
        const ux = Math.cos(turn) * wide;
        const uz = Math.sin(turn) * wide;
        // A tongue: wide low down, bent, ending in a point.
        const rows: [number, number, number][] = [[0, 0.7, 0], [0.32, 1, 0.25], [0.68, 0.55, 0.7], [1, 0, 1.5]];
        for (let k = 0; k < 3; k++) {
          const [h0, w0, l0] = rows[k];
          const [h1, w1, l1] = rows[k + 1];
          const v = (h: number, w: number, l: number, s: number): number[] => [cx + ux * w * s + lean * l * 0.5, h * tall, cz + uz * w * s + lean * l * 0.3];
          const c = (h: number): number[] => [1, 0.3 - h * 0.24, 0.02 * (1 - h)].map((q) => q * (0.42 - h * 0.16));
          pos.push(...v(h0, w0, l0, -1), ...v(h0, w0, l0, 1), ...v(h1, w1, l1, 1), ...v(h0, w0, l0, -1), ...v(h1, w1, l1, 1), ...v(h1, w1, l1, -1));
          col.push(...c(h0), ...c(h0), ...c(h1), ...c(h0), ...c(h1), ...c(h1));
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    const fire = new THREE.Mesh(geo, this.flame);
    fire.position.set(x, y + 0.02, z);
    fire.renderOrder = 4;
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
    this.stageGroup.add(burnt, fire, glow);
  }

  update(dt: number, time: number): void {
    const t = this.things;
    for (const { door, hinge } of this.doors) {
      const ease = door.open * door.open * (3 - 2 * door.open);
      const turn = ease * 1.62 * door.swing * (door.alongX ? -1 : 1);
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
    for (const b of t.bottles) {
      if (b.fuse > 0 && !b.gone) this.sparks.add(b.x, LIFT + 1.2, b.z, (Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3, 0xcfd8dc, 0.4, 1);
    }

    this.mist.visible = t.mist > 0.01;
    this.mistMat.opacity = t.mist * 0.34;
    this.mist.position.x = Math.sin(time * 0.35) * 0.5;

    const a = t.alarm;
    this.alarm.visible = a !== null && Math.floor(a.t / 0.3) % 2 === 0;
    if (a) this.alarm.position.set(a.x, a.y - 0.6, a.z);

    const k = Math.max(0, t.zip);
    this.trolley.position.set(ZIP.from.x + (ZIP.to.x - ZIP.from.x) * k, ZIP.from.y + (ZIP.to.y - ZIP.from.y) * k + 0.06, ZIP.from.z + (ZIP.to.z - ZIP.from.z) * k);

    const calm = this.reducedFx();
    for (const m of this.fireGlow) m.opacity = calm ? 0.35 : 0.36 + Math.sin(time * 1.3) * 0.05;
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
    this.sparks.update(dt);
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
    this.rockets.length = 0;
  }

  dispose(): void {
    this.sparks.dispose();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of [this.wood, this.brass, this.steel, this.red, this.label, this.cylinders, this.doorWood, this.doorBrass, this.char, this.ember, this.flame, this.soot, this.candles, this.mistMat, this.alarm.material, ...this.fireGlow]) m.dispose();
    this.group.removeFromParent();
  }
}
