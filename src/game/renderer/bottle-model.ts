/**
 * The chained cluster of three gas bottles, merged into one vertex-coloured
 * mesh: welded bodies, brass valves in guard rings, hazard diamonds, a chain of
 * real links, and a regulator with its hose. Origin on the floor, at the middle.
 */
import * as THREE from '../three';
import { merged } from './bomb-visuals';

type Part = [THREE.BufferGeometry, number];

const RED = 0xa9251c;
const DARK = 0x6c1712;
const STEEL = 0x8a9096;
const IRON = 0x34373c;
const BRASS = 0xc99a3f;
const BLACK = 0x17181a;
const WHITE = 0xe8e2d2;
const YELLOW = 0xf0c22e;
const WOOD = 0x86603c;
const RADIUS = 0.15;
/** x, z, height: the same spots the collision box was drawn round. */
const SPOTS = [[-0.2, -0.12, 1.25], [0.2, -0.14, 1.25], [0.02, 0.2, 1]] as const;

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const flat = (r: number, tube: number, y: number, arc = Math.PI * 2, segs = 22): THREE.BufferGeometry =>
  new THREE.TorusGeometry(r, tube, 6, segs, arc).rotateX(Math.PI / 2).translate(0, y, 0);
const hose = (points: THREE.Vector3[], r: number): THREE.BufferGeometry =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), points.length * 8, r, 6, false);

function bottle(x: number, z: number, tall: number): Part[] {
  const R = RADIUS;
  const top = tall - 0.095;
  const profile = [[0, 0.04], [R - 0.03, 0.035], [R - 0.004, 0.06], [R, 0.1], [R, top - 0.15], [R * 0.97, top - 0.095], [R * 0.82, top - 0.045], [R * 0.55, top - 0.012], [0.045, top], [0, top]];
  const parts: Part[] = [
    [new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24), RED],
    [new THREE.CylinderGeometry(R - 0.006, R + 0.004, 0.07, 24, 1, true).translate(0, 0.06, 0), DARK],
    [flat(R + 0.001, 0.005, tall * 0.3), DARK],
    [flat(R + 0.001, 0.005, top - 0.16), DARK],
    [new THREE.CylinderGeometry(R + 0.003, R + 0.003, 0.11, 24, 1, true).translate(0, tall * 0.47, 0), WHITE],
    [new THREE.CylinderGeometry(R + 0.0045, R + 0.0045, 0.018, 24, 1, true).translate(0, tall * 0.47 + 0.032, 0), DARK],
    [new THREE.CylinderGeometry(R + 0.0045, R + 0.0045, 0.008, 24, 1, true).translate(0, tall * 0.47 - 0.02, 0), BLACK],
    // Neck, valve, outlet and hand wheel.
    [new THREE.CylinderGeometry(0.042, 0.048, 0.04, 14).translate(0, top + 0.015, 0), STEEL],
    [new THREE.CylinderGeometry(0.028, 0.028, 0.07, 8).translate(0, top + 0.065, 0), BRASS],
    [new THREE.CylinderGeometry(0.017, 0.022, 0.06, 8).rotateZ(Math.PI / 2).translate(0.045, top + 0.06, 0), BRASS],
    [flat(0.042, 0.009, top + 0.12, Math.PI * 2, 16), BLACK],
    [new THREE.BoxGeometry(0.084, 0.008, 0.01).translate(0, top + 0.12, 0), BLACK],
    [new THREE.BoxGeometry(0.01, 0.008, 0.084).translate(0, top + 0.12, 0), BLACK],
    [new THREE.CylinderGeometry(0.008, 0.008, 0.03, 6).translate(0, top + 0.112, 0), STEEL],
    // The open guard ring that takes the knocks.
    [flat(0.098, 0.011, top + 0.13, Math.PI * 1.55).rotateY(0.5), IRON],
  ];
  for (const a of [0.9, 3.0, 5.1]) {
    const cx = Math.cos(a) * 0.098;
    const cz = Math.sin(a) * 0.098;
    parts.push([hose([V(cx * 1.06, top - 0.03, cz * 1.06), V(cx * 1.02, top + 0.06, cz * 1.02), V(cx, top + 0.13, cz)], 0.01), IRON]);
  }
  // Hazard diamond with its flame, facing out of the cluster.
  const out = Math.atan2(x, z);
  const sticker = (w: number, h: number, y: number, lift: number, colour: number, tilt: number): void => {
    parts.push([new THREE.BoxGeometry(w, h, 0.004).rotateZ(tilt).translate(0, y, R + lift).rotateY(out), colour]);
  };
  const dy = tall * 0.68;
  sticker(0.092, 0.092, dy, 0.001, BLACK, Math.PI / 4);
  sticker(0.078, 0.078, dy, 0.003, YELLOW, Math.PI / 4);
  sticker(0.022, 0.034, dy - 0.002, 0.005, DARK, 0);
  sticker(0.022, 0.022, dy + 0.016, 0.005, DARK, Math.PI / 4);
  sticker(0.012, 0.012, dy - 0.004, 0.007, YELLOW, Math.PI / 4);
  return parts.map(([g, c]) => [g.translate(x, 0, z), c]);
}

/** Links round the outside of all three, sagging a little between them. */
function chain(y: number): Part[] {
  const centre = V(0, 0, -0.02);
  const hull = SPOTS.map(([x, z]) => V(x, 0, z).sub(centre).setLength(Math.hypot(x, z + 0.02) + RADIUS + 0.012).add(centre));
  const parts: Part[] = [];
  let n = 0;
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const along = b.clone().sub(a);
    const count = Math.round(along.length() / 0.038);
    const yaw = Math.atan2(-along.z, along.x);
    for (let k = 0; k < count; k++) {
      const t = k / count;
      const link = new THREE.TorusGeometry(0.019, 0.0055, 5, 10).scale(1.35, 1, 1);
      if (n++ % 2) link.rotateX(Math.PI / 2);
      parts.push([link.rotateY(yaw).translate(a.x + along.x * t, y - Math.sin(t * Math.PI) * 0.025, a.z + along.z * t), STEEL]);
    }
  });
  parts.push([new THREE.BoxGeometry(0.05, 0.06, 0.028).translate(hull[2].x, y - 0.04, hull[2].z + 0.012), BRASS]);
  return parts;
}

export function bottleCluster(): THREE.BufferGeometry {
  const parts: Part[] = SPOTS.flatMap(([x, z, tall]) => bottle(x, z, tall));
  parts.push(...chain(0.74));
  // A slatted pallet under them.
  for (const z of [-0.27, -0.09, 0.09, 0.27]) parts.push([new THREE.BoxGeometry(0.76, 0.018, 0.14).translate(0, 0.026, z), WOOD]);
  for (const x of [-0.3, 0, 0.3]) parts.push([new THREE.BoxGeometry(0.09, 0.017, 0.68).translate(x, 0.0085, 0), 0x5c4028]);
  // Regulator with its gauge on the short one, and the hose lying on the floor.
  const [x, z, tall] = SPOTS[2];
  const y = tall - 0.035;
  parts.push(
    [new THREE.CylinderGeometry(0.05, 0.05, 0.045, 14).rotateZ(Math.PI / 2).translate(x + 0.1, y, z), BRASS],
    [new THREE.CylinderGeometry(0.036, 0.036, 0.022, 14).rotateX(Math.PI / 2).translate(x + 0.1, y + 0.06, z), STEEL],
    [new THREE.CylinderGeometry(0.028, 0.028, 0.004, 14).rotateX(Math.PI / 2).translate(x + 0.1, y + 0.06, z + 0.012), WHITE],
    [new THREE.BoxGeometry(0.004, 0.024, 0.002).rotateZ(-0.7).translate(x + 0.108, y + 0.066, z + 0.0145), RED],
    [hose([V(x + 0.11, y - 0.02, z), V(x + 0.23, y - 0.3, z + 0.08), V(x + 0.25, 0.22, z + 0.14), V(x + 0.27, 0.05, z + 0.2), V(x + 0.08, 0.02, z + 0.34), V(x - 0.24, 0.018, z + 0.26), V(x - 0.36, 0.018, z + 0.04), V(x - 0.46, 0.018, z + 0.14)], 0.014), BLACK],
  );
  const g = merged(parts);
  // Rust and dirt creeping up from the floor, and a little mottling everywhere.
  const p = g.attributes.position;
  const c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const [px, py, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
    const mottle = 0.93 + 0.14 * Math.abs(Math.sin(px * 91.7 + py * 37.3 + pz * 63.1));
    const grime = Math.max(0, 1 - py / 0.28) * 0.5;
    c.setXYZ(i, c.getX(i) * mottle * (1 - grime * 0.6), c.getY(i) * mottle * (1 - grime * 0.75), c.getZ(i) * mottle * (1 - grime * 0.85));
  }
  return g;
}
