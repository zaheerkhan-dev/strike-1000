/**
 * The small things that make the house feel lived in, and then wrong once they
 * stop: the laid table, the pigeons, the butterflies, the portraits, and what
 * hangs in the air afterwards. None of it is cover and none of it blocks.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import type { Host } from '../systems/host';
import type { PerfProfile } from './perf-config';
import { trimLife } from './life-trim';
import { glowDisc } from './spark-cloud';

/** Plan heights, from the garden. */
const UP = 3.6;
const ROOF = 7.4;

type Draw = (c: CanvasRenderingContext2D) => void;

function painted(w: number, h: number, draw: Draw): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

const std = (color: number, roughness = 0.7, metalness = 0): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** A repeatable scatter, so the frozen things hang the same way every match. */
function scatter(seed: number): () => number {
  let n = seed;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
}

interface Ball { mesh: THREE.Mesh; x: number; z: number; vx: number; vz: number }
interface Bird { g: THREE.Group; wings: THREE.Mesh[]; home: THREE.Vector3; v: THREE.Vector3; t: number }
/** A bottle or a lump of rubble that moves when somebody walks into it. */
interface Loose { mesh: THREE.Mesh; home: THREE.Vector3; turn: THREE.Euler; v: THREE.Vector3; t: number }
interface Fog { mesh: THREE.Mesh; c: CanvasRenderingContext2D; tex: THREE.CanvasTexture; axis: 'x' | 'z'; at: number; lo: number; hi: number }

/** Where the billiard balls may roll. */
const TABLE = { x0: 8.75, x1: 10.45, z0: -17.35, z1: -16.25, y: UP + 0.94 };
const GLOBE = { x: 6.6, y: 1.12, z: -10.6, r: 0.24 };
const MIC = { x: 6.4, z: -17.1 };
const SPLINTERS = { x: 0, y: 5.6, z: -10.6, rx: 4.8, ry: 2.4, rz: 4.4 };

export class Life {
  readonly group = new THREE.Group();
  private party = new THREE.Group();
  private after = new THREE.Group();
  private wood = std(0x6a3d20, 0.55);
  private dark = std(0x1b1612, 0.6);
  private white = std(0xece6d8, 0.6);
  private steel = std(0xb9bec6, 0.3, 0.9);
  private brass = std(0xc99a3f, 0.3, 0.85);
  private red = std(0xa8202a, 0.6);
  private green = std(0x2f6a34, 0.8);
  private jelly: THREE.Mesh | null = null;
  private helmet = new THREE.Group();
  private globe: THREE.Mesh | null = null;
  private globeSpin = 0;
  private balls: Ball[] = [];
  private birds: Bird[] = [];
  private butterflies: { g: THREE.Group; wings: THREE.Mesh[]; x: number; y: number; z: number; p: number }[] = [];
  private steam: { s: THREE.Sprite; x: number; y: number; z: number; p: number; rise: number }[] = [];
  private fogs: Fog[] = [];
  private cards: THREE.Mesh[] = [];
  private cardCount = -1;
  private drip: THREE.Mesh | null = null;
  private stream: THREE.Mesh | null = null;
  private echoAt = 0;
  private echoFrom = { dist: 0, pan: 0 };
  private chimeIn = 0;
  private last = new THREE.Vector3();
  private lean: boolean;
  /** What grows and lies about outside, before and after. */
  private grounds = new THREE.Group();
  private bottles: Loose[] = [];
  private rubble: Loose[] = [];
  private napkins: { mesh: THREE.Mesh; x: number; z: number; p: number }[] = [];

  constructor(private host: Host, profile: PerfProfile, private names: () => string[]) {
    this.group.name = 'life';
    this.group.add(this.party, this.after, this.grounds);
    this.lean = profile.id === 'turbo';
    this.buildHall();
    this.buildBallroom();
    this.buildDining();
    this.buildKitchen();
    this.buildLibrary();
    this.buildGardenRooms();
    this.buildGallery();
    this.buildStudy();
    this.buildRoof();
    this.buildAfter();
    this.buildTower();
    this.buildGrounds();
    this.buildAdrift();
    this.buildLoose();
    trimLife({
      mesh: this.mesh.bind(this), box: this.box.bind(this), rod: this.rod.bind(this),
      party: this.party, grounds: this.grounds, helmet: this.helmet, jelly: this.jelly, birds: this.birds,
      wood: this.wood, dark: this.dark, white: this.white, steel: this.steel, brass: this.brass, red: this.red, green: this.green,
    });
  }

  /* ---------------------------------------------------------------- makers */

  private mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, LIFT + y, z);
    parent.add(mesh);
    return mesh;
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material): THREE.Mesh {
    return this.mesh(parent, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  }

  private rod(parent: THREE.Object3D, r: number, h: number, x: number, y: number, z: number, m: THREE.Material, top = r): THREE.Mesh {
    return this.mesh(parent, new THREE.CylinderGeometry(top, r, h, 10), m, x, y, z);
  }

  /** A small table to stand something on. */
  private table(x: number, z: number, y: number, w: number, d: number, top: number): void {
    this.box(this.party, w, 0.05, d, x, y + top, z, this.wood);
    this.rod(this.party, 0.04, top, x, y + top / 2, z, this.wood);
    this.rod(this.party, w * 0.3, 0.03, x, y + 0.015, z, this.wood);
  }

  private card(w: number, h: number, draw: Draw, px = 256, py = 256): THREE.Mesh {
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: painted(px, py, draw), roughness: 0.8, transparent: true }));
  }

  private vapour(x: number, y: number, z: number, color: number, size: number, rise: number, n: number): void {
    const m = new THREE.SpriteMaterial({ map: glowDisc(), color, transparent: true, opacity: 0.22, depthWrite: false });
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(m);
      s.scale.setScalar(size);
      this.party.add(s);
      this.steam.push({ s, x, y: LIFT + y, z, p: i / n, rise });
    }
  }

  /* ----------------------------------------------------------------- rooms */

  private buildHall(): void {
    const p = this.party;
    // Coats piled on a chair by the door.
    this.box(p, 0.5, 0.06, 0.5, -4.1, 0.46, -5.6, this.wood);
    this.box(p, 0.5, 0.6, 0.06, -4.1, 0.78, -5.37, this.wood);
    for (const x of [-4.3, -3.9]) for (const z of [-5.8, -5.4]) this.rod(p, 0.025, 0.44, x, 0.22, z, this.wood);
    [0x2b3550, 0x6b2430, 0x8a7a5a, 0x1d1d22].forEach((c, i) => {
      const coat = this.box(p, 0.56 - i * 0.04, 0.09, 0.46, -4.1 + (i % 2) * 0.06, 0.53 + i * 0.075, -5.62, std(c, 0.95));
      coat.rotation.y = (i - 1.5) * 0.22;
    });
    // One lost shoe on the stairs.
    const shoe = this.box(p, 0.09, 0.06, 0.24, 3.4, 1.24, -12.25, this.red);
    shoe.rotation.y = 0.7;
    this.box(p, 0.035, 0.11, 0.04, 3.33, 1.2, -12.17, this.red);
  }

  private buildBallroom(): void {
    const p = this.party;
    const scuffs = this.card(5, 4, (c) => {
      const r = scatter(11);
      c.lineCap = 'round';
      for (let i = 0; i < 60; i++) {
        c.strokeStyle = `rgba(30,22,16,${0.12 + r() * 0.22})`;
        c.lineWidth = 2 + r() * 4;
        c.beginPath();
        c.arc(30 + r() * 450, 30 + r() * 350, 12 + r() * 36, r() * 6, r() * 6 + 1.6);
        c.stroke();
      }
    }, 512, 400);
    scuffs.rotation.x = -Math.PI / 2;
    scuffs.position.set(8.4, LIFT + 0.008, -15.6);
    p.add(scuffs);
    // The mic somebody left switched on.
    this.rod(p, 0.18, 0.03, MIC.x, 0.015, MIC.z, this.dark);
    this.rod(p, 0.015, 1.4, MIC.x, 0.72, MIC.z, this.steel);
    this.mesh(p, new THREE.SphereGeometry(0.06, 12, 10), this.steel, MIC.x, 1.47, MIC.z);
    this.mesh(p, new THREE.SphereGeometry(0.014, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff3b30 }), MIC.x, 1.4, MIC.z + 0.05);
  }

  private buildDining(): void {
    const p = this.party;
    const y = 0.8;
    // Name cards down both sides, written once the guests are in.
    for (let i = 0; i < 12; i++) {
      const c = this.card(0.16, 0.08, () => undefined, 4, 4);
      c.position.set(-12.1 + (i % 6) * 0.42, LIFT + y + 0.045, i < 6 ? -11.62 : -12.48);
      c.rotation.set(i < 6 ? -0.25 : 0.25, i < 6 ? 0 : Math.PI, 0);
      c.visible = false;
      this.cards.push(c);
      p.add(c);
    }
    // A cake with a bite out of it.
    const icing = std(0xf6d9de, 0.6);
    this.mesh(p, new THREE.CylinderGeometry(0.22, 0.22, 0.14, 24, 1, false, 0.9, Math.PI * 2 - 0.9), icing, -11.5, y + 0.09, -12.05);
    this.mesh(p, new THREE.CylinderGeometry(0.13, 0.13, 0.1, 24, 1, false, 0.9, Math.PI * 2 - 0.9), this.white, -11.5, y + 0.21, -12.05);
    this.rod(p, 0.3, 0.015, -11.5, y + 0.012, -12.05, this.white);
    // And a jelly that will not sit still.
    this.rod(p, 0.19, 0.012, -10.45, y + 0.01, -12.05, this.white);
    this.jelly = this.mesh(p, new THREE.SphereGeometry(0.15, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3fd66a, roughness: 0.15, transparent: true, opacity: 0.8 }), -10.45, y + 0.015, -12.05);
  }

  private writeCards(): void {
    const names = this.names();
    if (names.length === this.cardCount) return;
    this.cardCount = names.length;
    const all = ['YOU', ...names];
    this.cards.forEach((card, i) => {
      card.visible = i < all.length;
      if (!card.visible) return;
      const m = card.material as THREE.MeshStandardMaterial;
      m.map?.dispose();
      m.map = painted(256, 128, (c) => {
        c.fillStyle = '#f4ecd8';
        c.fillRect(0, 0, 256, 128);
        c.fillStyle = '#2a211a';
        c.textAlign = 'center';
        c.font = 'italic 46px Georgia, serif';
        c.fillText(all[i].slice(0, 10), 128, 80);
      });
      m.needsUpdate = true;
    });
  }

  private buildKitchen(): void {
    const p = this.party;
    // A pan about to burn.
    this.rod(p, 0.17, 0.05, -7.35, 1.03, -18.2, this.dark);
    this.box(p, 0.3, 0.025, 0.04, -7.05, 1.05, -18.2, this.dark);
    this.rod(p, 0.13, 0.008, -7.35, 1.057, -18.2, new THREE.MeshStandardMaterial({ color: 0x3a1c0c, emissive: 0x7a2a05, roughness: 0.9 }));
    this.vapour(-7.35, 1.08, -18.2, 0x8d8780, 0.34, 1.1, 7);
    // The fridge, covered in a child's drawings of a plane.
    this.box(p, 0.32, 1.95, 0.85, -12.32, 0.975, -16.2, this.white);
    this.box(p, 0.03, 0.5, 0.03, -12.14, 1.25, -15.86, this.steel);
    for (let i = 0; i < 4; i++) {
      const d = this.card(0.27, 0.22, (c) => {
        const r = scatter(31 + i);
        c.fillStyle = '#fbf8ee';
        c.fillRect(0, 0, 256, 208);
        c.lineWidth = 7;
        c.lineCap = 'round';
        c.strokeStyle = '#3566c9';
        const x = 60 + r() * 60;
        const y = 60 + r() * 60;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x + 130, y - 10);
        c.moveTo(x + 55, y - 4);
        c.lineTo(x + 20, y - 46);
        c.moveTo(x + 62, y - 6);
        c.lineTo(x + 34, y + 44);
        c.moveTo(x + 4, y);
        c.lineTo(x - 18, y - 30);
        c.stroke();
        c.fillStyle = '#f4b21c';
        c.beginPath();
        c.arc(216, 36, 18, 0, 7);
        c.fill();
        c.fillStyle = i === 2 ? '#c8261c' : '#3c8c3a';
        c.fillRect(0, 186, 256, 22);
      }, 256, 208);
      d.position.set(-12.155, LIFT + 1.55 - Math.floor(i / 2) * 0.32, -16.42 + (i % 2) * 0.33);
      d.rotation.set(0, Math.PI / 2, (i - 1.5) * 0.06);
      p.add(d);
    }
    // The tap, left running.
    this.box(p, 0.7, 0.9, 0.42, -9.3, 0.45, -21.28, this.white);
    this.rod(p, 0.022, 0.26, -9.3, 1.03, -21.4, this.steel);
    this.box(p, 0.04, 0.03, 0.2, -9.3, 1.16, -21.32, this.steel);
    const water = new THREE.MeshStandardMaterial({ color: 0xbfe6f2, roughness: 0.05, transparent: true, opacity: 0.6 });
    this.stream = this.rod(p, 0.011, 0.24, -9.3, 1.02, -21.23, water);
    // A second later the same water, bent in mid-air.
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-9.3, LIFT + 1.14, -21.23), new THREE.Vector3(-9.3, LIFT + 1.05, -21.18),
      new THREE.Vector3(-9.22, LIFT + 0.98, -21.0), new THREE.Vector3(-9.05, LIFT + 1.06, -20.78), new THREE.Vector3(-8.9, LIFT + 1.2, -20.62),
    ]);
    this.after.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 30, 0.016, 8), water));
    for (let i = 0; i < 6; i++) this.mesh(this.after, new THREE.SphereGeometry(0.02 - i * 0.002, 8, 6), water, -8.84 + i * 0.07, 1.25 + i * 0.05 - i * i * 0.008, -20.56 + i * 0.07);
  }

  private buildLibrary(): void {
    const p = this.party;
    // A rolling ladder against the shelves.
    for (const z of [-11.55, -11.05]) {
      const rail = this.box(p, 0.05, 2.45, 0.05, 8.6, 1.18, z, this.wood);
      rail.rotation.z = -0.2;
      this.rod(p, 0.05, 0.03, 8.38, 0.05, z, this.brass).rotation.x = Math.PI / 2;
    }
    for (let i = 0; i < 7; i++) this.box(p, 0.09, 0.025, 0.5, 8.39 + i * 0.066, 0.3 + i * 0.3, -11.3, this.wood);
    // Chess, one move from the end.
    this.table(7, -7, 0, 0.66, 0.66, 0.7);
    const board = this.card(0.56, 0.56, (c) => {
      for (let x = 0; x < 8; x++) {
        for (let z = 0; z < 8; z++) {
          c.fillStyle = (x + z) % 2 ? '#5a3a22' : '#e8d5ac';
          c.fillRect(x * 32, z * 32, 32, 32);
        }
      }
    });
    board.rotation.x = -Math.PI / 2;
    board.position.set(7, LIFT + 0.728, -7);
    p.add(board);
    const piece = (file: number, rank: number, tall: number, m: THREE.Material): void => {
      const x = 7 - 0.245 + file * 0.07;
      const z = -7 - 0.245 + rank * 0.07;
      this.rod(p, 0.022, tall, x, 0.73 + tall / 2, z, m, 0.008);
      this.mesh(p, new THREE.SphereGeometry(0.016, 8, 6), m, x, 0.73 + tall + 0.008, z);
    };
    // A back-rank mate waiting: the white rook has only to go to the end.
    for (const [f, r, t] of [[6, 0, 0.09], [5, 1, 0.04], [6, 1, 0.04], [7, 1, 0.04], [2, 3, 0.055]]) piece(f, r, t, this.dark);
    for (const [f, r, t] of [[3, 6, 0.06], [6, 7, 0.09], [5, 6, 0.04], [6, 5, 0.04], [7, 6, 0.04]]) piece(f, r, t, this.white);
    // The globe.
    this.table(GLOBE.x, GLOBE.z, 0, 0.42, 0.42, 0.78);
    const earth = new THREE.MeshStandardMaterial({
      roughness: 0.55,
      map: painted(512, 256, (c) => {
        const r = scatter(5);
        c.fillStyle = '#2d6a92';
        c.fillRect(0, 0, 512, 256);
        c.fillStyle = '#b79c5e';
        for (let i = 0; i < 46; i++) {
          c.beginPath();
          c.ellipse(r() * 512, 40 + r() * 176, 8 + r() * 34, 6 + r() * 24, r() * 3, 0, 7);
          c.fill();
        }
      }),
    });
    this.globe = this.mesh(p, new THREE.SphereGeometry(GLOBE.r, 24, 16), earth, GLOBE.x, GLOBE.y, GLOBE.z);
    this.mesh(p, new THREE.TorusGeometry(GLOBE.r + 0.02, 0.012, 8, 30, Math.PI), this.brass, GLOBE.x, GLOBE.y, GLOBE.z).rotation.z = -Math.PI / 2;
  }

  private buildGardenRooms(): void {
    const p = this.party;
    const leaf = new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.8, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      // Ferns in pots along the glass.
      for (const [x, z] of [[14.9, -12.1], [14.9, -8.6], [13.4, -12.1]]) {
        this.rod(p, 0.13, 0.26, s * x, 0.13, z, std(0xb0603a, 0.9), 0.18);
        for (let i = 0; i < 11; i++) {
          const a = (i / 11) * Math.PI * 2;
          const frond = this.box(p, 0.07, 0.008, 0.42, s * x + Math.sin(a) * 0.17, 0.44 + (i % 3) * 0.04, z + Math.cos(a) * 0.17, leaf);
          frond.rotation.set(0.45, a, 0, 'YXZ');
        }
      }
      // Butterflies.
      for (let i = 0; i < (this.lean ? 2 : 5); i++) {
        const g = new THREE.Group();
        const color = std([0xf2a51e, 0x4aa8e8, 0xf4f0e2, 0xe0568a, 0xf6d23c][i], 0.7);
        color.side = THREE.DoubleSide;
        const wings = [-1, 1].map((w) => {
          const geo = new THREE.CircleGeometry(0.05, 8).rotateX(-Math.PI / 2).translate(w * 0.045, 0, 0);
          const wing = new THREE.Mesh(geo, color);
          g.add(wing);
          return wing;
        });
        p.add(g);
        this.butterflies.push({ g, wings, x: s * 14.2, y: LIFT + 1.2 + (i % 3) * 0.3, z: -10.3 + ((i % 2) - 0.5) * 1.4, p: i * 1.7 + s });
      }
      // Fogged glass, to shoot patterns into.
      this.fog('x', s * 15.2, -12.4, -11.05);
      this.fog('x', s * 15.2, -8.95, -8.15);
    }
    // A watering can that will not stop dripping.
    this.rod(p, 0.13, 0.26, 13.6, 1.05, -8.5, this.green);
    this.box(p, 0.04, 0.04, 0.3, 13.6, 1.12, -8.74, this.green).rotation.x = -0.35;
    this.table(13.6, -8.5, 0, 0.36, 0.36, 0.9);
    this.drip = this.mesh(p, new THREE.SphereGeometry(0.014, 8, 6), std(0xbfe6f2, 0.05), 13.6, 1.1, -8.92);
  }

  private fog(axis: 'x' | 'z', at: number, lo: number, hi: number): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 320;
    const c = canvas.getContext('2d')!;
    const tex = new THREE.CanvasTexture(canvas);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(hi - lo, 1.7),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, color: 0xdfe8ea }),
    );
    mesh.position.set(axis === 'x' ? at : (lo + hi) / 2, LIFT + 1.35, axis === 'x' ? (lo + hi) / 2 : at);
    if (axis === 'x') mesh.rotation.y = Math.PI / 2;
    this.party.add(mesh);
    const f = { mesh, c, tex, axis, at, lo, hi };
    this.fogs.push(f);
    this.mist(f);
  }

  private mist(f: Fog): void {
    f.c.globalCompositeOperation = 'source-over';
    f.c.clearRect(0, 0, 256, 320);
    f.c.fillStyle = 'rgba(255,255,255,0.55)';
    f.c.fillRect(0, 0, 256, 320);
    f.tex.needsUpdate = true;
  }

  /** Family portraits, the owner the same age in every one; and a helmet that watches. */
  private buildGallery(): void {
    const p = this.party;
    ['#6e2431', '#24436e', '#2f5a3a', '#5a3a6e'].forEach((coat, i) => {
      const x = [-11, -3.2, 3.2, 11][i];
      const face = this.card(0.72, 0.92, (c) => {
        c.fillStyle = '#3b2f24';
        c.fillRect(0, 0, 256, 328);
        c.fillStyle = coat;
        c.beginPath();
        c.moveTo(30, 328);
        c.quadraticCurveTo(128, 140, 226, 328);
        c.fill();
        c.fillStyle = '#e0a98a';
        c.beginPath();
        c.ellipse(128, 136, 52, 66, 0, 0, 7);
        c.fill();
        // The same moustache, the same party hat, a hundred years apart.
        c.fillStyle = '#f2c230';
        c.beginPath();
        c.moveTo(94, 84);
        c.lineTo(128, 14);
        c.lineTo(162, 84);
        c.fill();
        c.fillStyle = '#4a2e1c';
        c.fillRect(100, 164, 56, 10);
        c.fillStyle = '#14100e';
        for (const ex of [108, 148]) c.fillRect(ex - 5, 124, 10, 8);
        c.fillStyle = '#e8d9b4';
        c.font = '22px Georgia, serif';
        c.textAlign = 'center';
        c.fillText(['1726', '1826', '1926', 'Today'][i], 128, 316);
      }, 256, 328);
      face.position.set(x, LIFT + UP + 1.75, -21.47);
      p.add(face);
      this.box(p, 0.84, 1.04, 0.04, x, UP + 1.75, -21.5, this.brass);
    });
    const h = this.helmet;
    h.position.set(4.25, LIFT + UP + 1.8, -21.15);
    h.add(new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 10), this.steel));
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.028, 0.03), this.dark);
    slit.position.set(0, 0.015, 0.128);
    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.24, 8), this.red);
    plume.position.set(0, 0.17, -0.06);
    plume.rotation.x = -0.6;
    h.add(slit, plume);
    p.add(h);
  }

  private buildStudy(): void {
    const p = this.party;
    // A cup of tea, still warm.
    this.rod(p, 0.075, 0.008, 8.2, UP + 1.02, -10.9, this.white);
    this.rod(p, 0.038, 0.07, 8.2, UP + 1.06, -10.9, this.white, 0.048);
    this.vapour(8.2, UP + 1.11, -10.9, 0xf4f2ee, 0.1, 0.35, 4);
    // A cue left leaning.
    const cue = this.rod(p, 0.018, 1.5, 11.1, UP + 0.74, -16.4, this.wood, 0.008);
    cue.rotation.z = -0.22;
    // Balls that really roll.
    const colours = [0xf4f0e6, 0xf2c230, 0x1f4fb4, 0xc8261c, 0x5a2a86, 0xe8731c, 0x14100e];
    colours.forEach((color, i) => {
      const x = TABLE.x0 + 0.2 + (i % 4) * 0.4;
      const z = TABLE.z0 + 0.25 + Math.floor(i / 4) * 0.55;
      const mesh = this.mesh(p, new THREE.SphereGeometry(0.042, 12, 10), std(color, 0.2), x, TABLE.y, z);
      this.balls.push({ mesh, x, z, vx: 0, vz: 0 });
    });
    // Curtains at the side windows: hanging at the party, then stuck blown out.
    const cloth = new THREE.MeshStandardMaterial({ color: 0xb23a44, roughness: 0.95, side: THREE.DoubleSide });
    for (const s of [-1, 1]) {
      for (const z of [-11.05, -8.95]) this.box(p, 0.05, 1.9, 0.3, s * 12.44, UP + 1.55, z, cloth);
      const geo = new THREE.PlaneGeometry(1.9, 1.5, 14, 6);
      const at = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < at.count; i++) {
        const u = (at.getX(i) + 0.95) / 1.9;
        at.setXYZ(i, u * 1.7, at.getY(i) * (1 - u * 0.25) + u * u * 0.5, Math.sin(u * 9 + at.getY(i) * 2) * 0.16 * u);
      }
      geo.computeVertexNormals();
      const flag = this.mesh(this.after, geo, cloth, s * 13.05, UP + 1.6, -10);
      flag.rotation.y = s > 0 ? 0 : Math.PI;
    }
  }

  private buildRoof(): void {
    const p = this.party;
    const grey = std(0x8b909a, 0.85);
    const neck = std(0x4a6a66, 0.5, 0.3);
    const spots = [[-7.4, -4.3, 1], [-6.5, -4.3, 1], [-5.6, -4.3, 1], [5.9, -4.3, 1], [7.1, -4.3, 1], [-7.6, -12, 0], [7.4, -13, 0], [6.6, -8, 0]];
    for (const [x, z, high] of spots) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8).scale(0.85, 0.85, 1.45), grey);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 6), neck);
      head.position.set(0, 0.1, 0.13);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.06, 6).rotateX(Math.PI / 2), this.brass);
      beak.position.set(0, 0.095, 0.2);
      const wings = [-1, 1].map((s) => {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.13).translate(s * 0.11, 0, 0), grey);
        wing.position.set(s * 0.06, 0.03, -0.02);
        wing.rotation.z = -s * 1.35;
        g.add(wing);
        return wing;
      });
      g.add(body, head, beak);
      const home = new THREE.Vector3(x, LIFT + ROOF + (high ? 1.1 : 0.1), z);
      g.position.copy(home);
      g.rotation.y = x * 2.3;
      p.add(g);
      this.birds.push({ g, wings, home, v: new THREE.Vector3(), t: -1 });
    }
    // Two forgotten deckchairs.
    const canvas = std(0x2f8c94, 0.9);
    for (const s of [-1, 1]) {
      this.box(p, 0.55, 0.04, 0.6, s * 8.6, ROOF + 0.3, -7, canvas).rotation.x = 0.12;
      this.box(p, 0.55, 0.7, 0.04, s * 8.6, ROOF + 0.55, -7.42, canvas).rotation.x = -0.45;
      for (const x of [-0.27, 0.27]) for (const z of [-7.25, -6.78]) this.rod(p, 0.02, 0.34, s * 8.6 + x, ROOF + 0.16, z, this.wood);
    }
  }

  private buildAfter(): void {
    const a = this.after;
    const r = scatter(77);
    const at = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    /** Many copies of one shape, hung at random in a box. */
    const hung = (geo: THREE.BufferGeometry, m: THREE.Material, n: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, size = 0.5): void => {
      const count = this.lean ? Math.ceil(n / 3) : n;
      const mesh = new THREE.InstancedMesh(geo, m, count);
      for (let i = 0; i < count; i++) {
        e.set(r() * 6, r() * 6, r() * 6);
        v.set(x0 + r() * (x1 - x0), LIFT + y0 + r() * (y1 - y0), z0 + r() * (z1 - z0));
        const k = 1 - size / 2 + r() * size;
        mesh.setMatrixAt(i, at.compose(v, q.setFromEuler(e), one.set(k, k, k)));
      }
      a.add(mesh);
    };
    const shard = new THREE.BufferGeometry();
    shard.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0.09, 0, -0.05, -0.04, 0, 0.06, -0.03, 0.01]), 3));
    shard.computeVertexNormals();
    const glass = new THREE.MeshStandardMaterial({ color: 0xd8f0ff, roughness: 0.05, metalness: 0.9, side: THREE.DoubleSide, emissive: 0x2a3a44 });
    // The dome, in thousands of pieces that never came down.
    hung(shard, glass, 1500, -4.8, 4.8, 3.4, 8, -15, -6.2);
    // The mirrored wall of the ballroom.
    hung(shard.clone().scale(3, 3, 3), glass, 70, 5.6, 11.5, 0.9, 3.1, -20.5, -13.8, 0.8);
    // Only frames and a cloud of splinters where the garden rooms were.
    hung(shard, glass, 130, -15.4, -13, 0.4, 3, -12.6, -8);
    hung(shard, glass, 130, 13, 15.4, 0.4, 3, -12.6, -8);
    // The dinner: plates and peas.
    hung(new THREE.CylinderGeometry(0.13, 0.1, 0.018, 16), this.white, 34, -12.4, -9, 1, 2.6, -13.2, -10.8, 0.3);
    hung(new THREE.SphereGeometry(0.018, 6, 5), std(0x58a832, 0.5), 160, -12.2, -9.4, 0.9, 2.4, -12.8, -11.2);
    // Hundreds of open books, stopped like birds.
    const book = new THREE.PlaneGeometry(0.34, 0.24, 2, 1).rotateX(-Math.PI / 2);
    const pages = book.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pages.count; i++) pages.setY(i, Math.abs(pages.getX(i)) * 0.6);
    book.computeVertexNormals();
    const paper = new THREE.MeshStandardMaterial({ color: 0xefe6cc, roughness: 0.9, side: THREE.DoubleSide });
    hung(book, paper, 220, 5.4, 12, 1.9, 5.4, -12.4, -5, 0.4);
  }

  /** The clock on the tower, stopped at 8:17, and again on the half that fell. */
  private buildTower(): void {
    const dial = (): THREE.Mesh =>
      this.card(1.9, 1.9, (c) => {
        c.fillStyle = '#f1e9d2';
        c.beginPath();
        c.arc(128, 128, 126, 0, 7);
        c.fill();
        c.strokeStyle = '#8a6a2a';
        c.lineWidth = 9;
        c.stroke();
        c.strokeStyle = '#2a211a';
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          c.lineWidth = 6;
          c.beginPath();
          c.moveTo(128 + Math.sin(a) * 98, 128 - Math.cos(a) * 98);
          c.lineTo(128 + Math.sin(a) * 116, 128 - Math.cos(a) * 116);
          c.stroke();
        }
        const hand = (turn: number, len: number, w: number): void => {
          c.lineWidth = w;
          c.beginPath();
          c.moveTo(128, 128);
          c.lineTo(128 + Math.sin(turn * Math.PI * 2) * len, 128 - Math.cos(turn * Math.PI * 2) * len);
          c.stroke();
        };
        hand((8 + 17 / 60) / 12, 62, 12);
        hand(17 / 60, 98, 7);
      });
    const up = dial();
    up.position.set(0, LIFT + 14.6, -17.57);
    this.party.add(up);
    const down = dial();
    down.position.set(0, LIFT + 9, -24.57);
    down.rotation.z = 0.12;
    this.after.add(down);
  }

  /* ----------------------------------------------------------------- outside */

  /** The small things by area: flower beds and croquet, road litter, shells on the beach. */
  private buildGrounds(): void {
    const r = scatter(411);
    const at = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const size = new THREE.Vector3();
    /** Many of one small thing strewn over a patch of ground at height `y`. */
    const strew = (parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, n: number, x0: number, x1: number, z0: number, z1: number, y: number, tilt = 0): void => {
      const count = this.lean ? Math.ceil(n / 4) : n;
      const mesh = new THREE.InstancedMesh(geo, m, count);
      for (let i = 0; i < count; i++) {
        e.set((r() - 0.5) * tilt, r() * 6.3, (r() - 0.5) * tilt);
        v.set(x0 + r() * (x1 - x0), LIFT + y, z0 + r() * (z1 - z0));
        const k = 0.7 + r() * 0.6;
        mesh.setMatrixAt(i, at.compose(v, q.setFromEuler(e), size.set(k, k, k)));
      }
      parent.add(mesh);
    };
    const g = this.grounds;
    const bloom = new THREE.SphereGeometry(0.045, 6, 4);
    const tuft = new THREE.ConeGeometry(0.11, 0.16, 6);
    const pebble = new THREE.DodecahedronGeometry(0.04);
    const fallen = new THREE.CircleGeometry(0.035, 5).rotateX(-Math.PI / 2);
    for (const s of [-1, 1]) {
      // Flower beds under the north garden wall, with lamps along them.
      const x0 = s > 0 ? 13.6 : -19;
      strew(g, tuft, this.green, 60, x0, x0 + 5.4, -25.7, -25, 0.08);
      for (const c of [0xe8455a, 0xf6c63a, 0xf2ede2]) strew(g, bloom, std(c, 0.6), 22, x0, x0 + 5.4, -25.7, -25, 0.17);
      for (let i = 0; i < 4; i++) {
        this.rod(g, 0.02, 0.4, x0 + 0.6 + i * 1.4, 0.2, -24.8, this.dark);
        this.mesh(g, new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd58a, fog: false }), x0 + 0.6 + i * 1.4, 0.43, -24.8);
      }
      strew(g, pebble, std(0xb7ac98, 0.9), 70, s * 14, s * 24, -21, -16, 0.02, 3);
      strew(g, fallen, std(0x8a7a2e, 0.9), 90, s * 14, s * 26, -1, 8, 0.012, 0.5);
    }
    // A croquet game nobody finished.
    for (let i = 0; i < 5; i++) {
      const x = 20 + (i % 3) * 1.3;
      const z = -6.6 + i * 1.1;
      this.mesh(g, new THREE.TorusGeometry(0.11, 0.009, 6, 14, Math.PI), this.white, x, 0.01, z).rotation.y = i;
      this.mesh(g, new THREE.SphereGeometry(0.05, 10, 8), std([0xc8261c, 0x1f4fb4, 0xf2c230, 0x2f6a34, 0x14100e][i], 0.3), x + 0.45, 0.05, z + 0.2);
    }
    this.rod(g, 0.016, 0.85, 20.4, 0.04, -5.2, this.wood).rotation.z = Math.PI / 2;
    this.box(g, 0.2, 0.08, 0.08, 20.85, 0.05, -5.2, this.wood);
    // The coast road: broken glass, gravel, tyre marks and dropped fireworks.
    const glassy = new THREE.MeshStandardMaterial({ color: 0xd8f0ff, roughness: 0.05, metalness: 0.9 });
    strew(g, new THREE.TetrahedronGeometry(0.035), glassy, 180, -26, 26, -36, -27.5, 0.012, 0.4);
    strew(g, pebble, std(0x6d665c, 0.95), 260, -27, 27, -37.4, -26.8, 0.015, 3);
    const rubber = new THREE.MeshBasicMaterial({ color: 0x0b0a0a, transparent: true, opacity: 0.55, depthWrite: false });
    for (const [x, z, a] of [[-12, -31, 0.14], [3, -30, -0.09], [17, -32, 0.2]]) {
      for (const off of [-0.35, 0.35]) {
        const mark = this.mesh(g, new THREE.PlaneGeometry(7, 0.16).rotateX(-Math.PI / 2), rubber, x, 0.011, z + off);
        mark.rotation.y = a;
      }
    }
    const tube = new THREE.CylinderGeometry(0.045, 0.045, 0.34, 8).rotateZ(Math.PI / 2);
    strew(g, tube, this.red, 16, 3, 9, -29.5, -27, 0.045, 0.3);
    strew(g, tube.clone(), std(0x1f4fb4, 0.5), 10, 3, 9.6, -29.8, -27, 0.045, 0.3);
    // The beach: shells, seaweed, stones and a coil of rope.
    strew(g, new THREE.SphereGeometry(0.035, 7, 4).scale(1, 0.4, 1.2), std(0xf0dccb, 0.5), 140, -26, 26, 24, 30, -2.59);
    strew(g, new THREE.PlaneGeometry(0.4, 0.07).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x35521f, roughness: 0.6, side: THREE.DoubleSide }), 90, -26, 26, 27, 30.5, -2.585, 0.2);
    strew(g, pebble.clone(), std(0x8d8478, 0.9), 200, -26, 26, 22.5, 30.5, -2.58, 3);
    for (let i = 0; i < 3; i++) this.mesh(g, new THREE.TorusGeometry(0.28 - i * 0.04, 0.035, 8, 24).rotateX(Math.PI / 2), std(0xc8b27c, 0.95), -5, -2.56 + i * 0.05, 27.3);
    // The terrace: glasses set down and forgotten, and napkins the breeze plays with.
    const flute = new THREE.CylinderGeometry(0.035, 0.012, 0.16, 8);
    const crystal = new THREE.MeshStandardMaterial({ color: 0xf6e7b0, roughness: 0.05, transparent: true, opacity: 0.6 });
    strew(this.party, flute, crystal, 26, -12, 12, -3.4, 0.4, 0.08);
    for (let i = 0; i < (this.lean ? 6 : 20); i++) {
      const x = -11 + r() * 22;
      const z = -2.5 + r() * 5.5;
      const mesh = this.mesh(this.party, new THREE.PlaneGeometry(0.17, 0.17).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf4efe2, side: THREE.DoubleSide }), x, 0.014, z);
      this.napkins.push({ mesh, x, z, p: r() * 6 });
    }
    // The siren on its mast, out by the road.
    this.rod(g, 0.22, 13, -20, 6.5, -37.2, this.steel, 0.12);
    for (const a of [0, 1, 2, 3]) {
      const horn = this.mesh(g, new THREE.ConeGeometry(0.42, 0.9, 12, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5), this.red, -20, 12.8, -37.2);
      horn.rotation.y = (a * Math.PI) / 2;
    }
  }

  /** What hangs in the air after the blast, wherever you look. */
  private buildAdrift(): void {
    const a = this.after;
    const r = scatter(1204);
    const hang = (geo: THREE.BufferGeometry, m: THREE.Material, n: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void => {
      const count = this.lean ? Math.ceil(n / 3) : n;
      const mesh = new THREE.InstancedMesh(geo, m, count);
      const at = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const v = new THREE.Vector3();
      const one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < count; i++) {
        e.set(r() * 6, r() * 6, r() * 6);
        v.set(x0 + r() * (x1 - x0), LIFT + y0 + r() * (y1 - y0), z0 + r() * (z1 - z0));
        mesh.setMatrixAt(i, at.compose(v, q.setFromEuler(e), one));
      }
      a.add(mesh);
    };
    const ember = new THREE.MeshBasicMaterial({ color: 0xff8a2a, fog: false });
    const ash = std(0x3a332e, 0.95);
    ash.side = THREE.DoubleSide;
    // Over the house: ash, embers, bent cutlery and roof tiles.
    hang(new THREE.PlaneGeometry(0.05, 0.04), ash, 500, -15, 15, 1.9, 9, -24, -2);
    hang(new THREE.SphereGeometry(0.014, 5, 4), ember, 180, -14, 14, 1.9, 10, -22, -3);
    hang(new THREE.TorusGeometry(0.07, 0.008, 5, 10, 4.2), this.steel, 40, -12, 12, 2, 4.5, -14, -2);
    hang(new THREE.BoxGeometry(0.3, 0.035, 0.22), std(0x9a4a34, 0.8), 60, -16, 16, 5.5, 10, -26, -4);
    // Sparks and gravel lifted off the road, and spray that never fell on the beach.
    hang(new THREE.SphereGeometry(0.016, 5, 4), ember, 160, -24, 24, 0.3, 3, -36, -27);
    hang(new THREE.DodecahedronGeometry(0.035), std(0x6d665c, 0.95), 130, -24, 24, 0.2, 1.4, -36, -27);
    const spray = new THREE.MeshStandardMaterial({ color: 0xcdf2ff, roughness: 0.05, metalness: 0.4, transparent: true, opacity: 0.75, emissive: 0x1a4a52 });
    hang(new THREE.SphereGeometry(0.025, 6, 5), spray, 420, -20, 20, -1.6, 2.2, 29, 32);
    // The piano, the dinner table and the chandelier, stuck above the floating path.
    const black = std(0x0e0d0f, 0.15, 0.2);
    const piano = new THREE.Group();
    this.box(piano, 1.5, 0.36, 1.9, 0, -LIFT, 0, black);
    this.box(piano, 1.5, 0.05, 1.9, 0.5, 0.55 - LIFT, 0, black).rotation.z = 0.75;
    this.box(piano, 1.3, 0.05, 0.22, 0, 0.1 - LIFT, 1.05, this.white);
    for (const [x, z] of [[-0.6, 0.8], [0.6, 0.8], [0, -0.8]]) this.rod(piano, 0.05, 0.7, x, -0.52 - LIFT, z, black);
    piano.position.set(6.2, LIFT + 6.8, -8.5);
    piano.rotation.set(0.35, 0.7, -0.45);
    const dinner = new THREE.Group();
    this.box(dinner, 2.6, 0.07, 1.1, 0, -LIFT, 0, this.white);
    for (const x of [-1.1, 1.1]) for (const z of [-0.4, 0.4]) this.rod(dinner, 0.05, 0.75, x, -0.4 - LIFT, z, this.wood);
    for (let i = 0; i < 6; i++) {
      const x = -1 + (i % 3);
      const z = i < 3 ? -0.95 : 0.95;
      this.box(dinner, 0.4, 0.05, 0.4, x, -0.3 - LIFT + Math.sin(i * 2) * 0.3, z, this.wood);
      this.box(dinner, 0.4, 0.5, 0.05, x, -0.05 - LIFT + Math.sin(i * 2) * 0.3, z * 1.2, this.wood);
    }
    dinner.position.set(-6.4, LIFT + 6.2, -10.2);
    dinner.rotation.set(-0.3, -0.4, 0.3);
    const lamp = new THREE.Group();
    const crystal = new THREE.MeshStandardMaterial({ color: 0xfff2cf, roughness: 0.1, metalness: 0.6, emissive: 0x6a4a18 });
    for (const [radius, y, n] of [[0.9, 0, 14], [0.55, 0.45, 9]]) {
      this.mesh(lamp, new THREE.TorusGeometry(radius, 0.035, 8, 30).rotateX(Math.PI / 2), this.brass, 0, y - LIFT, 0);
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        this.mesh(lamp, new THREE.OctahedronGeometry(0.07), crystal, Math.cos(t) * radius, y - 0.18 - LIFT, Math.sin(t) * radius);
      }
    }
    lamp.position.set(1.4, LIFT + 8.6, -11.4);
    lamp.rotation.set(0.4, 0, 0.55);
    a.add(piano, dinner, lamp);
  }

  private loose(list: Loose[], parent: THREE.Object3D, mesh: THREE.Mesh, x: number, y: number, z: number): void {
    mesh.position.set(x, LIFT + y, z);
    parent.add(mesh);
    list.push({ mesh, home: mesh.position.clone(), turn: mesh.rotation.clone(), v: new THREE.Vector3(), t: -1 });
  }

  /** Bottles that tip over at the party; rubble that jumps, then stops, after it. */
  private buildLoose(): void {
    const r = scatter(63);
    const bottle = new THREE.LatheGeometry(
      [[0, -0.17], [0.05, -0.17], [0.055, -0.16], [0.055, 0.03], [0.045, 0.065], [0.02, 0.1], [0.018, 0.155], [0.023, 0.158], [0.023, 0.17], [0, 0.17]]
        .map(([x, y]) => new THREE.Vector2(x, y)),
      12,
    );
    const glass = new THREE.MeshStandardMaterial({ color: 0x1f5c34, roughness: 0.1, metalness: 0.3 });
    const label = new THREE.CylinderGeometry(0.0562, 0.0562, 0.075, 12, 1, true).translate(0, -0.06, 0);
    const paper = std(0xefe6cc, 0.8);
    for (const [x, z] of [[-8.6, -1.4], [-6.2, 2.4], [-3.4, -2.6], [-1.1, 3.1], [1.6, -1.9], [3.8, 2.7], [6.4, -2.2], [9.2, 1.4], [-10.8, 3.2], [10.6, -0.8], [-3.2, 16.6], [3.4, 16.8]]) {
      const full = new THREE.Mesh(bottle, glass);
      full.add(new THREE.Mesh(label, paper));
      this.loose(this.bottles, this.party, full, x, 0.17, z);
    }
    const lump = new THREE.DodecahedronGeometry(0.11);
    const stone = std(0x8d7f6c, 0.95);
    for (let i = 0; i < 24; i++) {
      const s = i % 2 ? 1 : -1;
      this.loose(this.rubble, this.after, new THREE.Mesh(lump, stone), s * (2 + r() * 14), 0.09, -3 + r() * 7);
    }
  }

  private stepLoose(dt: number, list: Loose[], frozen: boolean): void {
    const h = this.host;
    let kicked: { x: number; z: number } | null = null;
    for (const l of list) {
      const m = l.mesh.position;
      if (l.t < 0) {
        const near = (p: { x: number; y: number; z: number }): boolean => Math.abs(p.y - LIFT) < 0.5 && Math.hypot(p.x - m.x, p.z - m.z) < 0.42;
        const who = h.alive && near(h.body.pos) ? h.body.pos : h.bots.find((b) => b.alive && near(b.pos))?.pos;
        if (!who) continue;
        const d = Math.hypot(m.x - who.x, m.z - who.z) || 1;
        l.v.set(((m.x - who.x) / d) * 1.6, frozen ? 2.4 : 0, ((m.z - who.z) / d) * 1.6);
        l.t = 0;
        kicked = who;
        const s = h.near(m.x, m.z);
        h.sound.clack(s.dist, s.pan);
        continue;
      }
      l.t += dt;
      if (frozen) {
        // It moves for a moment, then time catches it again.
        if (l.t > 0.6) continue;
        l.v.y -= 6 * dt;
        m.addScaledVector(l.v, dt);
        l.mesh.rotation.x += dt * 7;
      } else {
        if (l.t > 1.6) continue;
        m.addScaledVector(l.v, dt);
        l.v.multiplyScalar(Math.exp(-2.4 * dt));
        // Over it goes, and rolls.
        l.mesh.rotation.order = 'YXZ';
        l.mesh.rotation.y = Math.atan2(l.v.x, l.v.z);
        l.mesh.rotation.x = Math.min(Math.PI / 2, l.mesh.rotation.x + dt * 9);
        m.y = l.home.y - 0.115 * Math.sin(Math.min(Math.PI / 2, l.mesh.rotation.x));
      }
    }
    if (kicked) h.alert(kicked.x, kicked.z, 0.35, LIFT);
  }

  private standUp(list: Loose[]): void {
    for (const l of list) {
      l.t = -1;
      l.mesh.position.copy(l.home);
      l.mesh.rotation.copy(l.turn);
    }
  }

  /* ------------------------------------------------------------------ play */

  onShot(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, end: number): void {
    const h = this.host;
    if (!this.party.visible) return;
    if (Math.hypot(ox - MIC.x, oz - MIC.z) < 9 && Math.abs(oy - LIFT - 1.5) < 2 && this.echoAt <= 0) {
      this.echoAt = 0.28;
      this.echoFrom = h.near(MIC.x, MIC.z);
    }
    /** How close the bullet passes to a point, or far away if it never gets there. */
    const miss = (x: number, y: number, z: number): number => {
      const t = (x - ox) * dx + (y - oy) * dy + (z - oz) * dz;
      if (t < 0 || t > end + 0.3) return Infinity;
      return Math.hypot(ox + dx * t - x, oy + dy * t - y, oz + dz * t - z);
    };
    if (miss(GLOBE.x, LIFT + GLOBE.y, GLOBE.z) < GLOBE.r + 0.04) {
      this.globeSpin = 18;
      const s = h.near(GLOBE.x, GLOBE.z);
      h.sound.clack(s.dist, s.pan);
    }
    for (const b of this.balls) {
      if (miss(b.x, LIFT + TABLE.y, b.z) > 0.16) continue;
      b.vx += dx * 2.4 + (Math.random() - 0.5);
      b.vz += dz * 2.4 + (Math.random() - 0.5);
      const s = h.near(b.x, b.z);
      h.sound.clack(s.dist, s.pan);
    }
    for (const f of this.fogs) {
      const d = f.axis === 'x' ? dx : dz;
      const t = (f.at - (f.axis === 'x' ? ox : oz)) / (d || 1e-9);
      if (t < 0 || t > end + 0.4) continue;
      const along = f.axis === 'x' ? oz + dz * t : ox + dx * t;
      const y = oy + dy * t - LIFT;
      if (along < f.lo || along > f.hi || y < 0.5 || y > 2.2) continue;
      const u = f.axis === 'x' ? (f.hi - along) / (f.hi - f.lo) : (along - f.lo) / (f.hi - f.lo);
      f.c.globalCompositeOperation = 'destination-out';
      f.c.beginPath();
      f.c.arc(u * 256, ((2.2 - y) / 1.7) * 320, 20, 0, 7);
      f.c.fillStyle = '#000';
      f.c.fill();
      f.tex.needsUpdate = true;
    }
  }

  /** `wind`: 0 in the frozen second, about a third at the party, more under the siren. */
  update(dt: number, time: number, stage: number, wind: number): void {
    const h = this.host;
    this.party.visible = stage === 0;
    this.after.visible = stage > 0;
    const p = h.body.pos;
    const moved = Math.hypot(p.x - this.last.x, p.z - this.last.z) / Math.max(dt, 0.001);
    this.last.set(p.x, p.y, p.z);

    // Walking through the glass in the air makes it chime.
    this.chimeIn -= dt;
    if (stage > 0 && h.alive && moved > 0.8 && this.chimeIn <= 0) {
      const inside = Math.abs(p.x - SPLINTERS.x) < SPLINTERS.rx && Math.abs(p.z - SPLINTERS.z) < SPLINTERS.rz && Math.abs(p.y + 1 - LIFT - SPLINTERS.y) < SPLINTERS.ry;
      if (inside) {
        this.chimeIn = 0.3 + Math.random() * 0.25;
        h.sound.chime(0, 0);
        h.alert(p.x, p.z, 0.45, p.y);
      }
    }
    this.stepLoose(dt, stage > 0 ? this.rubble : this.bottles, stage > 0);
    if (stage > 0) return;

    for (const n of this.napkins) {
      // The breeze lifts a corner; the siren wind carries them off inland.
      n.z -= Math.max(0, wind - 0.45) * dt * (1.5 + (n.p % 1));
      if (n.z < -3.6) n.z = 3.4;
      const lift = Math.max(0, Math.sin(time * 3 + n.p * 4)) * wind;
      n.mesh.position.set(n.x + Math.sin(time + n.p) * 0.1 * wind, LIFT + 0.014 + lift * 0.09, n.z);
      n.mesh.rotation.set(lift * 0.9, n.p + lift, lift * 0.6);
    }
    this.writeCards();
    if (this.echoAt > 0 && (this.echoAt -= dt) <= 0) h.sound.micEcho(this.echoFrom.dist, this.echoFrom.pan);
    if (this.jelly) {
      const w = Math.sin(time * 9) * 0.05 * (1 + Math.sin(time * 0.7));
      this.jelly.scale.set(1 + w, 1 - w * 1.6, 1 + w);
    }
    if (this.globe) {
      this.globe.rotation.y += this.globeSpin * dt;
      this.globeSpin *= Math.exp(-0.7 * dt);
    }
    // The helmet turns to whoever is looking at it, slowly.
    const want = Math.atan2(p.x - this.helmet.position.x, p.z - this.helmet.position.z);
    this.helmet.rotation.y += Math.max(-dt * 0.5, Math.min(dt * 0.5, want - this.helmet.rotation.y));

    for (const b of this.balls) {
      if (h.alive && Math.abs(p.y - LIFT - UP) < 0.6 && Math.hypot(p.x - b.x, p.z - b.z) < 0.4) {
        b.vx += (b.x - p.x) * dt * 8;
        b.vz += (b.z - p.z) * dt * 8;
      }
      const speed = Math.hypot(b.vx, b.vz);
      if (speed < 0.01) continue;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      if (b.x < TABLE.x0 || b.x > TABLE.x1) b.vx *= -0.85;
      if (b.z < TABLE.z0 || b.z > TABLE.z1) b.vz *= -0.85;
      b.x = Math.max(TABLE.x0, Math.min(TABLE.x1, b.x));
      b.z = Math.max(TABLE.z0, Math.min(TABLE.z1, b.z));
      const slow = Math.exp(-0.9 * dt);
      b.vx *= slow;
      b.vz *= slow;
      b.mesh.position.set(b.x, LIFT + TABLE.y, b.z);
    }

    this.stepBirds(dt, time);
    for (const f of this.butterflies) {
      const t = time + f.p;
      f.g.position.set(f.x + Math.sin(t * 0.9) * 0.7, f.y + Math.sin(t * 2.3) * 0.18, f.z + Math.cos(t * 0.7) * 0.8);
      f.g.rotation.y = t * 0.8;
      const flap = Math.sin(t * 22) * 1.1;
      f.wings[0].rotation.z = -flap;
      f.wings[1].rotation.z = flap;
    }
    for (const s of this.steam) {
      const k = (time * 0.45 + s.p) % 1;
      s.s.position.set(s.x + Math.sin(time * 1.7 + s.p * 6) * 0.05 * k, s.y + k * s.rise, s.z);
    }
    if (this.drip) this.drip.position.y = LIFT + 1.1 - ((time * 1.3) % 1) ** 2 * 1.08;
    if (this.stream) this.stream.scale.x = this.stream.scale.z = 1 + Math.sin(time * 31) * 0.18;
  }

  /** Someone up on the roof sends the pigeons up, and everyone hears where. */
  private stepBirds(dt: number, time: number): void {
    const h = this.host;
    let flew = false;
    for (const b of this.birds) {
      if (b.t < 0) {
        const near = (x: number, y: number, z: number): boolean => Math.abs(y - LIFT - ROOF) < 1.6 && Math.hypot(x - b.home.x, z - b.home.z) < 4.5;
        const who = h.alive && near(h.body.pos.x, h.body.pos.y, h.body.pos.z) ? h.body.pos : h.bots.find((q) => q.alive && near(q.pos.x, q.pos.y, q.pos.z))?.pos;
        if (!who) continue;
        b.t = 0;
        const away = Math.atan2(b.home.x - who.x, b.home.z - who.z) + (Math.random() - 0.5);
        b.v.set(Math.sin(away) * 3.4, 2.6 + Math.random() * 1.4, Math.cos(away) * 3.4);
        b.g.rotation.y = away;
        if (!flew) {
          flew = true;
          const s = h.near(b.home.x, b.home.z);
          h.sound.flutter(s.dist, s.pan);
          h.alert(who.x, who.z, 0.9, who.y);
        }
        continue;
      }
      b.t += dt;
      if (b.t < 5) {
        b.g.position.addScaledVector(b.v, dt);
        const flap = Math.sin(time * 26 + b.home.x) * 0.9;
        b.wings[0].rotation.z = flap;
        b.wings[1].rotation.z = -flap;
      } else {
        b.g.visible = false;
        // Back on the ledge once it has been quiet for a while.
        if (b.t > 30) {
          b.t = -1;
          b.g.visible = true;
          b.g.position.copy(b.home);
          b.wings[0].rotation.z = 1.35;
          b.wings[1].rotation.z = -1.35;
        }
      }
    }
  }

  reset(): void {
    this.standUp(this.bottles);
    this.standUp(this.rubble);
    for (const f of this.fogs) this.mist(f);
    for (const b of this.birds) {
      b.t = -1;
      b.g.visible = true;
      b.g.position.copy(b.home);
      b.wings[0].rotation.z = 1.35;
      b.wings[1].rotation.z = -1.35;
    }
    this.cardCount = -1;
    this.echoAt = 0;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material as THREE.MeshBasicMaterial | undefined;
      m?.map?.dispose();
      m?.dispose();
    });
  }
}
