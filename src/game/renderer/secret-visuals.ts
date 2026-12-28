/**
 * The things the seven clues are: clocks, a guest list, a photo, a toy plane,
 * a logbook, the bookcase that swings, and the plane that hangs frozen.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import { FROZEN_PLANE, RED_BOOK, type Secrets } from '../systems/secrets';
import type { BombEvent } from '../systems/bomb-event';
import { planeParts } from './plane-model';

const TAIL = 'N-817';

function paper(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d')!;
  draw(c);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map, color: 0xb9b4aa });
}

function lines(c: CanvasRenderingContext2D, text: string[], x: number, y: number, size: number, gap: number, color = '#2a211a'): void {
  c.fillStyle = color;
  c.font = `${size}px Georgia, serif`;
  c.textAlign = 'center';
  text.forEach((t, i) => c.fillText(t, x, y + i * gap));
}

/**
 * The frozen bomber: lit from above in its own colours, since nothing else
 * lights it up there.
 */
function planeGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const [indexed, hex] of planeParts(false, false)) {
    const g = indexed.index ? indexed.toNonIndexed() : indexed;
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    c.setHex(hex);
    for (let i = 0; i < p.count; i++) {
      const lit = 1.05 + n.getY(i) * 0.45;
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      col.push(c.r * lit, c.g * lit, c.b * lit);
    }
    if (g !== indexed) g.dispose();
    indexed.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export class SecretVisuals {
  readonly group = new THREE.Group();
  private wood = new THREE.MeshStandardMaterial({ color: 0x5a331c, roughness: 0.6 });
  private brass = new THREE.MeshStandardMaterial({ color: 0xc99a3f, metalness: 0.85, roughness: 0.3 });
  private dark = new THREE.MeshStandardMaterial({ color: 0x17130f, roughness: 0.5 });
  private white = new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.7 });
  private red = new THREE.MeshStandardMaterial({ color: 0xc31f16, roughness: 0.45, emissive: 0x5a0500 });
  private hands: { hour: THREE.Object3D; minute: THREE.Object3D }[] = [];
  private hinge = new THREE.Group();
  private furniture = new THREE.Group();
  /** The cellar outlives the house. */
  private cellar = new THREE.Group();
  private plane = new THREE.Group();
  private shownTime = -1;
  private guestPage: THREE.Mesh | null = null;
  private guestCount = -1;

  constructor(private secrets: Secrets, private names: () => string[]) {
    this.group.name = 'secrets';
    this.group.add(this.furniture, this.cellar, this.hinge, this.plane);
    this.buildClocks();
    this.buildBookcase();
    this.buildRoom();
    this.buildCellar();
    this.buildPlane();
    this.setTime(8 * 60 + 17);
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private buildClocks(): void {
    const face = paper(256, 256, (c) => {
      c.fillStyle = '#efe7d2';
      c.fillRect(0, 0, 256, 256);
      lines(c, ['XII'], 128, 46, 30, 0);
      lines(c, ['III'], 224, 138, 30, 0);
      lines(c, ['VI'], 128, 232, 30, 0);
      lines(c, ['IX'], 32, 138, 30, 0);
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        const r = i % 5 === 0 ? 108 : 116;
        c.strokeStyle = '#2a211a';
        c.lineWidth = i % 5 === 0 ? 4 : 1.5;
        c.beginPath();
        c.moveTo(128 + Math.sin(a) * r, 128 - Math.cos(a) * r);
        c.lineTo(128 + Math.sin(a) * 122, 128 - Math.cos(a) * 122);
        c.stroke();
      }
    });
    for (const k of this.secrets.clocks) {
      const g = new THREE.Group();
      g.position.set(k.x, k.y, k.z);
      g.rotation.y = Math.atan2(k.nx, k.nz);
      const dial = new THREE.Mesh(new THREE.CircleGeometry(0.27, 32), face);
      dial.position.z = 0.01;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 10, 36), this.brass);
      const hand = (w: number, l: number): THREE.Object3D => {
        const pivot = new THREE.Group();
        pivot.position.z = 0.03;
        this.box(pivot, w, l, 0.008, 0, l * 0.42, 0, this.dark);
        g.add(pivot);
        return pivot;
      };
      this.hands.push({ hour: hand(0.028, 0.15), minute: hand(0.018, 0.22) });
      g.add(dial, rim);
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.03, 8).rotateX(Math.PI / 2), this.wood);
      wall.position.z = -0.012;
      g.add(wall);
      for (const s of [-1, 1]) {
        this.box(g, 0.05, 0.14, 0.03, s * 0.07, -0.43, -0.01, this.wood);
        this.box(g, 0.04, 0.04, 0.035, s * 0.3, 0.3, 0, this.brass);
      }
      this.box(g, 0.008, 0.25, 0.006, 0, 0.055, 0.042, this.red);
      this.box(g, 0.2, 0.06, 0.04, 0, -0.38, -0.01, this.brass);
      const boss = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), this.brass);
      boss.position.z = 0.045;
      g.add(boss);
      this.furniture.add(g);
    }
  }

  private setTime(minutes: number): void {
    if (minutes === this.shownTime) return;
    this.shownTime = minutes;
    for (const h of this.hands) {
      h.hour.rotation.z = -((minutes % 720) / 720) * Math.PI * 2;
      h.minute.rotation.z = -((minutes % 60) / 60) * Math.PI * 2;
    }
  }

  private buildBookcase(): void {
    const g = this.hinge;
    // Hinged on the west side of the doorway, so it swings back into the room.
    g.position.set(10.8, LIFT, -19.33);
    this.box(g, 1.2, 2.4, 0.03, 0.6, 1.2, -0.05, this.wood);
    for (const x of [0.03, 1.17]) this.box(g, 0.06, 2.4, 0.09, x, 1.2, 0, this.wood);
    const colours = [0x23406b, 0x2f5236, 0x8a6a2a, 0x4a2c4f, 0x52361f, 0xc9bd9b].map((c) => new THREE.Color(c));
    const books = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.7 }), 110);
    const at = new THREE.Matrix4();
    let count = 0;
    let n = 3;
    const rnd = (): number => (n = (n * 16807) % 2147483647) / 2147483647;
    const redX = RED_BOOK.x - 10.8;
    for (let shelf = 0; shelf < 5; shelf++) {
      const y = 0.08 + shelf * 0.48;
      this.box(g, 1.14, 0.035, 0.09, 0.6, y, 0, this.wood);
      for (let x = 0.08; x < 1.1; ) {
        const w = 0.04 + rnd() * 0.05;
        const tall = 0.26 + rnd() * 0.12;
        const red = shelf === 2 && Math.abs(x + w / 2 - redX) < 0.08;
        if (!red && count < 110) {
          books.setMatrixAt(count, at.makeScale(w, tall, 0.06).setPosition(x + w / 2, y + 0.018 + tall / 2, 0));
          books.setColorAt(count++, colours[Math.floor(rnd() * colours.length)]);
        }
        x += w + 0.006;
      }
    }
    books.count = count;
    g.add(books);
    this.box(g, 0.1, 0.36, 0.08, redX, RED_BOOK.y - LIFT, 0.025, this.red);
    this.box(g, 1.2, 0.08, 0.1, 0.6, 2.4, 0, this.wood);
  }

  /** The toy on its table, and one empty chair facing a clock. */
  private buildRoom(): void {
    const f = this.furniture;
    const t = this.secrets.toy;
    this.box(f, 0.55, 0.05, 0.4, t.x, t.y - 0.14, t.z, this.wood);
    this.box(f, 0.08, t.y - LIFT - 0.16, 0.08, t.x, LIFT + (t.y - LIFT - 0.16) / 2, t.z, this.wood);
    const toy = new THREE.Group();
    toy.position.set(t.x, t.y - 0.03, t.z);
    toy.rotation.y = Math.PI / 2 - 0.35;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.028, 0.42, 10).rotateX(Math.PI / 2), this.white);
    toy.add(body);
    this.box(toy, 0.5, 0.012, 0.08, 0, 0, -0.04, this.white);
    this.box(toy, 0.18, 0.01, 0.05, 0, 0.01, 0.18, this.white);
    this.box(toy, 0.01, 0.1, 0.07, 0, 0.06, 0.18, this.red);
    for (const x of [-0.13, 0.13]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.08, 10).rotateX(Math.PI / 2), this.dark);
      pod.position.set(x, -0.008, -0.075);
      toy.add(pod);
      this.box(toy, 0.085, 0.01, 0.004, x, -0.008, -0.118, this.brass).rotation.z = x * 6;
      this.box(toy, 0.006, 0.05, 0.006, x * 0.4, -0.05, -0.04, this.brass);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 12).rotateZ(Math.PI / 2), this.dark);
      wheel.position.set(x * 0.4, -0.075, -0.04);
      toy.add(wheel);
      this.box(toy, 0.045, 0.014, 0.081, x * 1.8, 0, -0.04, this.red);
    }
    const tag = paper(256, 96, (c) => {
      c.fillStyle = '#e8e2d4';
      c.fillRect(0, 0, 256, 96);
      lines(c, [TAIL], 128, 70, 66, 0);
    });
    const card = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.075), tag);
    card.position.set(t.x, t.y - 0.075, t.z + 0.201);
    f.add(toy, card);
    // the chair, turned to the clock on the back wall
    const chair = new THREE.Group();
    chair.position.set(12.05, LIFT, -20.45);
    this.box(chair, 0.44, 0.05, 0.42, 0, 0.45, 0, this.wood);
    this.box(chair, 0.44, 0.55, 0.05, 0, 0.74, 0.2, this.wood);
    for (const x of [-0.18, 0.18]) for (const z of [-0.17, 0.17]) this.box(chair, 0.05, 0.45, 0.05, x, 0.22, z, this.wood);
    this.box(chair, 0.38, 0.05, 0.36, 0, 0.5, -0.01, this.red);
    for (const x of [-0.18, 0.18]) {
      this.box(chair, 0.03, 0.03, 0.34, x, 0.13, 0, this.wood);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), this.brass);
      knob.position.set(x, 1.04, 0.2);
      chair.add(knob);
    }
    f.add(chair);

    const g = this.secrets.guests;
    const sheet = new THREE.Group();
    sheet.position.set(g.x, g.y, g.z);
    sheet.rotation.y = Math.atan2(g.nx, g.nz);
    this.box(sheet, 0.56, 0.68, 0.02, 0, 0, 0, this.wood);
    const page = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.62), this.wood);
    this.guestPage = page;
    page.position.z = 0.012;
    sheet.add(page);
    this.box(sheet, 0.66, 0.04, 0.16, 0, -0.42, 0.08, this.wood);
    for (const x of [-0.27, 0.27]) for (const y of [-0.33, 0.33]) this.box(sheet, 0.06, 0.06, 0.03, x, y, 0.005, this.brass);
    this.box(sheet, 0.2, 0.012, 0.012, 0.14, -0.392, 0.1, this.dark).rotation.y = 0.4;
    const ink = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.05, 10), this.dark);
    ink.position.set(-0.2, -0.375, 0.09);
    sheet.add(ink);
    f.add(sheet);

    const p = this.secrets.photo;
    const picture = paper(384, 288, (c) => {
      const sky = c.createLinearGradient(0, 0, 0, 200);
      sky.addColorStop(0, '#5b4a3c');
      sky.addColorStop(1, '#d8c39a');
      c.fillStyle = sky;
      c.fillRect(0, 0, 384, 288);
      c.fillStyle = '#4b3c2e';
      // what is left of the house: broken walls round a hole
      c.beginPath();
      [[20, 230], [20, 110], [55, 130], [70, 80], [105, 150], [130, 140], [150, 215], [235, 215], [255, 120], [285, 140], [300, 60], [330, 70], [325, 115], [364, 100], [364, 230]].forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.fill();
      c.fillStyle = '#2e241c';
      for (const x of [34, 72, 268, 336]) c.fillRect(x, 170, 18, 28);
      c.fillRect(0, 228, 384, 60);
      lines(c, ['summer, 8:17'], 192, 268, 30, 0, '#e8d9b4');
    });
    const frame = new THREE.Group();
    frame.position.set(p.x, p.y, p.z);
    frame.rotation.set(-0.16, 0, 0);
    this.box(frame, 0.42, 0.34, 0.025, 0, 0, 0, this.brass);
    const print = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.27), picture);
    print.position.z = 0.015;
    frame.add(print);
    for (const x of [-0.2, 0.2]) for (const y of [-0.16, 0.16]) this.box(frame, 0.04, 0.04, 0.035, x, y, 0.004, this.dark);
    this.box(frame, 0.05, 0.26, 0.012, 0, -0.06, -0.07, this.brass).rotation.x = 0.45;
    f.add(frame);
  }

  /** Everyone at the party, written up once they have arrived. */
  private writeGuests(): void {
    const names = this.names();
    if (!this.guestPage || names.length === this.guestCount) return;
    this.guestCount = names.length;
    const old = this.guestPage.material as THREE.MeshBasicMaterial;
    if (old !== (this.wood as unknown)) {
      old.map?.dispose();
      old.dispose();
    }
    this.guestPage.material = paper(512, 640, (c) => {
      c.fillStyle = '#f0e6cc';
      c.fillRect(0, 0, 512, 640);
      lines(c, ['GUEST LIST'], 256, 76, 54, 0);
      const all = ['YOU', ...names].slice(0, 16);
      lines(c, all, 256, 150, 32, Math.min(44, 440 / all.length));
      lines(c, ['~ all present ~'], 256, 610, 28, 0, '#7a5b32');
    });
  }

  private buildCellar(): void {
    const l = this.secrets.logbook;
    const f = this.cellar;
    this.box(f, 0.07, l.y + 2.6 - LIFT - 0.08, 0.07, l.x, (l.y - 0.04 + (LIFT - 2.6)) / 2, l.z, this.brass);
    this.box(f, 0.3, 0.04, 0.3, l.x, LIFT - 2.58, l.z, this.brass);
    const pages = paper(512, 320, (c) => {
      c.fillStyle = '#e9ddbb';
      c.fillRect(0, 0, 512, 320);
      c.fillStyle = '#b8a67d';
      c.fillRect(253, 0, 6, 320);
      lines(c, ['Attempt', '1,417.'], 128, 130, 54, 68);
      lines(c, ['Invite', 'more', 'people.'], 384, 96, 50, 64);
    });
    const book = new THREE.Group();
    book.position.set(l.x, l.y, l.z);
    // Tipped towards whoever stands east of it.
    book.rotation.set(0, Math.PI / 2, 0);
    const desk = new THREE.Group();
    desk.rotation.x = -0.75;
    this.box(desk, 0.5, 0.34, 0.04, 0, 0, -0.02, this.wood);
    const open = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.29), pages);
    open.position.z = 0.005;
    desk.add(open);
    this.box(desk, 0.03, 0.12, 0.004, 0.02, -0.19, 0.008, this.red);
    this.box(desk, 0.5, 0.025, 0.05, 0, -0.17, 0.015, this.brass);
    book.add(desk);
    const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 10), this.white);
    wax.position.set(-0.31, 0.02, 0.02);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.045, 8), new THREE.MeshBasicMaterial({ color: 0xffd58a, fog: false }));
    flame.position.set(-0.31, 0.105, 0.02);
    this.box(book, 0.1, 0.02, 0.1, -0.31, -0.05, 0.02, this.brass);
    this.box(book, 0.025, 0.2, 0.006, 0.3, 0.06, 0.01, this.white).rotation.z = -0.5;
    this.box(book, 0.09, 0.02, 0.09, 0.27, -0.05, 0.02, this.dark);
    book.add(wax, flame);
    f.add(book);
  }

  /** The bomber, stopped mid-bank: its tail number and its owner at the glass. */
  private buildPlane(): void {
    const g = this.plane;
    g.position.set(FROZEN_PLANE.x, FROZEN_PLANE.y, FROZEN_PLANE.z);
    g.rotation.set(0.06, -1.75, 0.16);
    const shade = new THREE.MeshBasicMaterial({ color: 0x3b4245, fog: false });
    const hull = new THREE.Mesh(planeGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
    g.add(hull);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(1.9, 14, 10).scale(1, 1, 1.5), new THREE.MeshBasicMaterial({ color: 0x9fb4bd, fog: false, transparent: true, opacity: 0.35, depthWrite: false }));
    nose.position.z = -12;
    g.add(nose);
    const number = paper(256, 96, (c) => {
      c.fillStyle = '#a03a2c';
      c.fillRect(0, 0, 256, 96);
      lines(c, [TAIL], 128, 70, 70, 0, '#f4ead4');
    });
    number.color.set(0xffffff);
    number.fog = false;
    for (const s of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.3), number);
      plate.position.set(s * 0.245, 3.4, 16.6);
      plate.rotation.y = (s * Math.PI) / 2;
      g.add(plate);
    }
    // The owner, in a red dressing gown and a party hat, against the dark of the cockpit.
    const flat = (color: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color, fog: false });
    const cockpit = new THREE.Mesh(new THREE.CircleGeometry(1.45, 20).rotateY(Math.PI), shade);
    cockpit.position.z = -12.02;
    g.add(cockpit);
    const gown = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.5, 10), flat(0x9c1f2b));
    gown.position.set(0, -0.55, -12.8);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 12), flat(0xe0a98a));
    head.position.set(0, 0.45, -12.8);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.85, 12), flat(0xf2c230));
    hat.position.set(0.05, 1.28, -12.8);
    hat.rotation.z = -0.12;
    g.add(gown, head, hat);
    for (const x of [-0.19, 0.19]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), flat(0x14100e));
      eye.position.set(x, 0.55, -13.32);
      g.add(eye);
    }
  }

  update(bomb: BombEvent, stage: number, rewinding: boolean): void {
    // The ballroom walls, the desk and the study go with the house.
    const house = stage === 0;
    if (house) this.writeGuests();
    this.hinge.visible = house;
    this.furniture.visible = house;
    this.hinge.rotation.y = this.secrets.open * 1.7;
    this.plane.visible = stage > 0 && (bomb.phase === 'frozen' || bomb.phase === 'finale');
    // Run backwards, the clocks at last tick on.
    this.setTime(rewinding && house ? 8 * 60 + 18 : 8 * 60 + 17);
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
