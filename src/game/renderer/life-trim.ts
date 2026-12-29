/**
 * The finer parts of the things `life.ts` sets out: handles, rims, candles,
 * pigeon feet. Nothing here moves on its own or blocks anyone.
 */
import * as THREE from '../three';
import { SIREN_MAST } from '../map/spread';

/** Plan heights, as in `life.ts`. */
const UP = 3.6;
const ROOF = 7.4;

export interface LifeKit {
  mesh: (parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => THREE.Mesh;
  box: (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => THREE.Mesh;
  rod: (parent: THREE.Object3D, r: number, h: number, x: number, y: number, z: number, m: THREE.Material, top?: number) => THREE.Mesh;
  party: THREE.Group;
  grounds: THREE.Group;
  helmet: THREE.Group;
  jelly: THREE.Mesh | null;
  birds: { g: THREE.Group }[];
  wood: THREE.Material;
  dark: THREE.Material;
  white: THREE.Material;
  steel: THREE.Material;
  brass: THREE.Material;
  red: THREE.Material;
  green: THREE.Material;
}

const std = (color: number, roughness = 0.7, metalness = 0): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

const ring = (R: number, r: number, arc = Math.PI * 2): THREE.BufferGeometry => new THREE.TorusGeometry(R, r, 6, 24, arc);
const hoop = (R: number, r: number, arc = Math.PI * 2): THREE.BufferGeometry => ring(R, r, arc).rotateX(Math.PI / 2);
const ball = (r: number): THREE.BufferGeometry => new THREE.SphereGeometry(r, 10, 8);

function indoors(k: LifeKit): void {
  const p = k.party;

  // Hall: buttons on the top coat, an umbrella propped beside the chair.
  for (let i = 0; i < 3; i++) k.mesh(p, ball(0.016), k.brass, -4.2 + i * 0.09, 0.81, -5.55);
  const brolly = new THREE.Group();
  const canopy = std(0x1f2b46, 0.8);
  k.rod(brolly, 0.055, 0.55, 0, 0.42, 0, canopy, 0.012);
  k.rod(brolly, 0.009, 0.95, 0, 0.45, 0, k.wood);
  k.mesh(brolly, ring(0.045, 0.011, Math.PI), k.wood, 0.045, 0.93, 0);
  brolly.position.set(-3.72, 0, -5.4);
  brolly.rotation.z = 0.12;
  p.add(brolly);

  // Ballroom: the microphone's clip, cable and base ring.
  k.box(p, 0.05, 0.05, 0.05, 6.4, 1.41, -17.1, k.dark);
  k.mesh(p, hoop(0.19, 0.012), k.brass, 6.4, 0.03, -17.1);
  for (let i = 0; i < 3; i++) k.mesh(p, hoop(0.16 + i * 0.025, 0.008), k.dark, 6.85, 0.012 + i * 0.008, -16.9);
  k.box(p, 0.3, 0.012, 0.014, 6.6, 0.012, -16.98, k.dark).rotation.y = -0.45;

  // Dining: candles and cherries on the cake, a cherry that rides the jelly.
  const wax = std(0xf2c230, 0.6);
  const flame = new THREE.MeshBasicMaterial({ color: 0xffd58a, fog: false });
  for (let i = 0; i < 5; i++) {
    const a = 2.2 + i * 1.0;
    const x = -11.5 + Math.sin(a) * 0.08;
    const z = -12.05 + Math.cos(a) * 0.08;
    k.rod(p, 0.007, 0.07, x, 1.095, z, wax);
    k.mesh(p, new THREE.ConeGeometry(0.009, 0.026, 6), flame, x, 1.145, z);
  }
  for (let i = 0; i < 9; i++) {
    const a = 1.3 + i * 0.55;
    k.mesh(p, ball(0.022), k.red, -11.5 + Math.sin(a) * 0.175, 0.975, -12.05 + Math.cos(a) * 0.175);
  }
  if (k.jelly) {
    const cherry = new THREE.Mesh(ball(0.028), k.red);
    cherry.position.y = 0.168;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.05, 5), k.green);
    stalk.position.set(0.008, 0.21, 0);
    stalk.rotation.z = -0.35;
    k.jelly.add(cherry, stalk);
  }

  // Kitchen: pan rim, fridge door line and magnets, the tap's two knobs.
  k.mesh(p, hoop(0.17, 0.012), k.steel, -7.35, 1.055, -18.2);
  k.box(p, 0.006, 0.02, 0.85, -12.158, 0.7, -16.2, k.dark);
  k.box(p, 0.03, 0.3, 0.03, -12.14, 0.45, -15.86, k.steel);
  [0xc8261c, 0x1f4fb4, 0xf2c230, 0x2f6a34].forEach((c, i) => {
    k.box(p, 0.012, 0.035, 0.035, -12.152, 1.66 - Math.floor(i / 2) * 0.32, -16.42 + (i % 2) * 0.33, std(c, 0.4));
  });
  for (const x of [-9.42, -9.18]) {
    k.rod(p, 0.02, 0.07, x, 0.95, -21.38, k.steel);
    k.box(p, 0.07, 0.012, 0.012, x, 0.99, -21.38, k.brass);
  }
  k.box(p, 0.5, 0.012, 0.28, -9.3, 0.905, -21.21, k.steel);

  // Library: ladder hooks and rail, a chess clock and the pieces already taken.
  k.box(p, 0.03, 0.03, 1.9, 8.86, 2.34, -11.3, k.brass);
  for (const z of [-11.55, -11.05]) k.mesh(p, ring(0.05, 0.012, Math.PI), k.brass, 8.86, 2.34, z);
  k.box(p, 0.16, 0.07, 0.07, 7, 0.76, -6.64, k.wood);
  for (const x of [6.955, 7.045]) {
    k.mesh(p, new THREE.CircleGeometry(0.025, 16), k.white, x, 0.765, -6.603);
    k.rod(p, 0.008, 0.02, x, 0.803, -6.64, k.brass);
  }
  for (let i = 0; i < 6; i++) {
    const x = i < 3 ? 6.68 : 7.33;
    const z = -7.14 + (i % 3) * 0.07;
    k.rod(p, 0.02, 0.05, x, 0.755, z, i < 3 ? k.white : k.dark, 0.008);
  }
  k.mesh(p, hoop(0.17, 0.012), k.brass, 6.6, 0.8, -10.6);

  // Garden rooms: pot rims, and a rose and a handle for the watering can.
  const clay = std(0x8f4a2c, 0.9);
  for (const s of [-1, 1]) {
    for (const [x, z] of [[14.9, -12.1], [14.9, -8.6], [13.4, -12.1]]) {
      k.mesh(p, hoop(0.18, 0.02), clay, s * x, 0.26, z);
      k.mesh(p, new THREE.CircleGeometry(0.165, 16).rotateX(-Math.PI / 2), k.dark, s * x, 0.262, z);
    }
  }
  k.rod(p, 0.05, 0.035, 13.6, 1.175, -8.9, k.brass).rotation.x = 1.2;
  k.mesh(p, ring(0.1, 0.012, Math.PI), k.green, 13.6, 1.18, -8.5).rotation.y = Math.PI / 2;

  // Gallery: gilt rosettes and a name plate on every portrait.
  for (const x of [-11, -3.2, 3.2, 11]) {
    for (const dx of [-0.42, 0.42]) for (const dy of [-0.52, 0.52]) k.mesh(p, ball(0.045), k.brass, x + dx, UP + 1.75 + dy, -21.47);
    k.box(p, 0.26, 0.07, 0.02, x, UP + 1.15, -21.47, k.brass);
  }
  // The helmet's breathing holes, rim and collar.
  const h = k.helmet;
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): void => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    h.add(mesh);
  };
  add(hoop(0.137, 0.008), k.brass, 0, -0.035, 0);
  add(hoop(0.11, 0.022), k.steel, 0, -0.115, 0);
  for (let i = -2; i <= 2; i++) add(new THREE.BoxGeometry(0.008, 0.045, 0.01), k.dark, i * 0.022, -0.065, 0.118 - Math.abs(i) * 0.006);

  // Study: a handle and spoon for the tea, chalk for the cue, curtain rods.
  k.mesh(p, ring(0.022, 0.006, Math.PI), k.white, 8.248, UP + 1.06, -10.9).rotation.z = -Math.PI / 2;
  k.box(p, 0.012, 0.004, 0.09, 8.29, UP + 1.026, -10.87, k.steel).rotation.y = 0.5;
  k.box(p, 0.04, 0.035, 0.04, 10.95, UP + 0.02, -16.25, std(0x2f8c94, 0.9));
  for (const s of [-1, 1]) {
    k.rod(p, 0.022, 2.6, s * 12.44, UP + 2.53, -10, k.brass).rotation.x = Math.PI / 2;
    for (const z of [-11.32, -8.68]) k.mesh(p, ball(0.045), k.brass, s * 12.44, UP + 2.53, z);
    for (const z of [-11.05, -8.95]) k.box(p, 0.07, 0.06, 0.32, s * 12.44, UP + 1.25, z, k.brass);
  }
}

function outdoors(k: LifeKit): void {
  const p = k.party;
  const g = k.grounds;

  // Pigeons: tail, eyes, feet and two dark wing bars.
  const slate = std(0x555a63, 0.85);
  const eye = new THREE.MeshBasicMaterial({ color: 0xff8a2a });
  const foot = std(0xd0665a, 0.7);
  const tail = new THREE.BoxGeometry(0.09, 0.012, 0.13);
  const dot = new THREE.SphereGeometry(0.009, 6, 5);
  const leg = new THREE.CylinderGeometry(0.007, 0.007, 0.06, 5);
  const toe = new THREE.BoxGeometry(0.035, 0.006, 0.055);
  for (const b of k.birds) {
    const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      b.g.add(mesh);
      return mesh;
    };
    part(tail, slate, 0, 0.012, -0.17).rotation.x = 0.28;
    for (const s of [-1, 1]) {
      part(dot, eye, s * 0.044, 0.115, 0.15);
      part(leg, foot, s * 0.035, -0.095, 0.01);
      part(toe, foot, s * 0.035, -0.122, 0.025);
    }
  }

  // Deckchairs: stripes on the canvas, a towel and a drink left beside them.
  for (const s of [-1, 1]) {
    for (const x of [-0.17, 0, 0.17]) {
      k.box(p, 0.07, 0.042, 0.605, s * 8.6 + x, ROOF + 0.303, -7, k.white).rotation.x = 0.12;
      k.box(p, 0.07, 0.705, 0.042, s * 8.6 + x, ROOF + 0.553, -7.42, k.white).rotation.x = -0.45;
    }
    k.rod(p, 0.035, 0.12, s * 8.1, ROOF + 0.06, -6.75, std(0xf6e7b0, 0.1), 0.045);
    k.rod(p, 0.004, 0.14, s * 8.11, ROOF + 0.13, -6.75, k.red).rotation.z = -0.25;
  }

  // Croquet: a second mallet and the finishing peg.
  k.rod(g, 0.016, 0.85, 23.4, 0.04, -2.4, k.wood).rotation.x = Math.PI / 2;
  k.box(g, 0.08, 0.08, 0.2, 23.4, 0.05, -1.95, k.wood);
  k.rod(g, 0.022, 0.45, 23.6, 0.22, -0.9, k.white);
  for (const [i, m] of [k.red, k.green, k.brass].entries()) k.rod(g, 0.026, 0.035, 23.6, 0.34 + i * 0.04, -0.9, m);

  // The siren mast: base plate, climbing rungs and stay wires.
  k.box(g, 1.1, 0.12, 1.1, SIREN_MAST.x, 0.06, SIREN_MAST.z, k.dark);
  for (let y = 0.8; y < 12; y += 0.45) k.box(g, 0.56, 0.035, 0.035, SIREN_MAST.x, y, SIREN_MAST.z, k.steel);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, -1]]) {
    const wire = k.rod(g, 0.012, 9.8, SIREN_MAST.x + dx * 1.3, 4.5, SIREN_MAST.z + dz * 1.3, k.dark);
    wire.rotation.set(-dz * 0.27, 0, dx * 0.27);
  }

  // The tower clock's gilt bezel and stone hood.
  k.mesh(p, ring(0.96, 0.07), k.brass, 0, 14.6, -17.55);
  k.mesh(p, ring(1.09, 0.06, Math.PI), k.white, 0, 14.6, -17.56);
  k.box(p, 2.4, 0.12, 0.22, 0, 13.5, -17.5, k.white);
}

export function trimLife(k: LifeKit): void {
  indoors(k);
  outdoors(k);
}
