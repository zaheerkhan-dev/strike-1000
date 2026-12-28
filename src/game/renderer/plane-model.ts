/**
 * The four-engined bomber, nose towards -z, as one vertex-coloured mesh. The
 * flying plane and the one that hangs frozen afterwards are both this.
 */
import * as THREE from '../three';

const BODY = 0x5d6660;
const DARK = 0x31373a;
const METAL = 0x7d868a;
const TAIL = 0xa03a2c;
const GLASS = 0x8fb4c4;
const WHITE = 0xe8e4d6;
const BLUE = 0x24436e;
const YELLOW = 0xe0a020;

type Part = [THREE.BufferGeometry, number];

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** A tube lying along the flight line. */
const tube = (front: number, back: number, len: number, x: number, y: number, z: number, seg = 14, open = false): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(back, front, len, seg, 1, open).rotateX(Math.PI / 2).translate(x, y, z);

/** A roundel: three discs, each a hair proud of the last, facing +y. */
function roundel(r: number): Part[] {
  return [
    [new THREE.CircleGeometry(r, 24).rotateX(-Math.PI / 2), BLUE],
    [new THREE.CircleGeometry(r * 0.66, 24).rotateX(-Math.PI / 2).translate(0, 0.012, 0), WHITE],
    [new THREE.CircleGeometry(r * 0.33, 24).rotateX(-Math.PI / 2).translate(0, 0.024, 0), TAIL],
  ];
}

/**
 * `spinning` draws the propellers as a turning circle with blades in it;
 * otherwise they are three still blades. `glassNose` false leaves the nose off.
 */
export function planeParts(spinning: boolean, glassNose: boolean): Part[] {
  const parts: Part[] = [
    [tube(1.9, 1.9, 14, 0, 0, -5), BODY],
    [tube(1.9, 1.5, 10, 0, 0, 7), BODY],
    [new THREE.ConeGeometry(1.5, 7, 14).rotateX(Math.PI / 2).translate(0, 0.2, 15.4), BODY],
    /* Wings and tailplane, with raked tips and the lines of the ailerons. */
    [box(40, 0.5, 4.6, 0, 0.3, -2.5), BODY],
    [box(2.4, 0.36, 3.4, -21.1, 0.3, -2.8), BODY],
    [box(2.4, 0.36, 3.4, 21.1, 0.3, -2.8), BODY],
    [box(15, 0.35, 2.8, 0, 0.7, 16.5), BODY],
    [box(40, 0.06, 0.12, 0, 0.56, -1.2), DARK],
    [box(15, 0.06, 0.1, 0, 0.89, 17.1), DARK],
    /* Fin, rudder line and the yellow band that marks it. */
    [box(0.4, 5.4, 3.6, 0, 3, 16.6), TAIL],
    [box(0.44, 0.7, 3.64, 0, 4.4, 16.6), YELLOW],
    [box(0.46, 5.2, 0.1, 0, 3, 17.6), DARK],
    [box(0.3, 0.9, 2.4, 0, 1.5, 13.8), TAIL],
    /* Bomb bay: open doors and the black inside. */
    [box(1.6, 0.2, 9, 0, -1.75, -1), 0x0d0f10],
    [box(0.12, 1.3, 9, -1.15, -2.3, -1), DARK],
    [box(0.12, 1.3, 9, 1.15, -2.3, -1), DARK],
    /* Cockpit glazing with its frames. */
    [new THREE.SphereGeometry(1.25, 14, 8).scale(1, 0.75, 1.7).translate(0, 1.3, -8), GLASS],
    [box(0.12, 0.1, 4.1, 0, 2.25, -8), DARK],
    /* Gun turrets on the back, the belly and in the tail. */
    [new THREE.SphereGeometry(0.75, 12, 8).translate(0, 1.85, 2.5), GLASS],
    [new THREE.SphereGeometry(0.7, 12, 8).translate(0, -1.8, 6.5), GLASS],
    [new THREE.SphereGeometry(0.55, 12, 8).translate(0, 0.25, 19), GLASS],
    /* Aerial and its wire to the fin. */
    [box(0.08, 1.1, 0.14, 0, 2.3, -3), DARK],
    [new THREE.CylinderGeometry(0.015, 0.015, 19.9, 4).rotateX(Math.PI / 2 - 0.147).translate(0, 4.3, 6.8), DARK],
    /* Wing lamps: red to port, green to starboard. */
    [new THREE.SphereGeometry(0.22, 8, 6).translate(-22.3, 0.32, -3), 0xff3a2a],
    [new THREE.SphereGeometry(0.22, 8, 6).translate(22.3, 0.32, -3), 0x35e05a],
  ];
  for (const x of [-0.34, 0.34]) {
    parts.push([tube(0.07, 0.07, 1.1, x, 0.3, 19.7, 6), DARK]);
    parts.push([tube(0.07, 0.07, 1.2, x, 2.3, 1.7, 6), DARK]);
  }
  /* Rows of small windows and a red band behind them. */
  for (let i = 0; i < 7; i++) {
    for (const s of [-1, 1]) parts.push([box(0.08, 0.42, 0.6, s * 1.87, 0.45, -5.5 + i * 1.5), DARK]);
  }
  parts.push([tube(1.72, 1.68, 1.1, 0, 0, 6, 14, true), TAIL]);
  for (const x of [-14, -7.4, 7.4, 14]) {
    parts.push(
      [tube(0.85, 0.7, 4.6, x, -0.1, -4.6, 12), DARK],
      [tube(0.95, 0.95, 0.5, x, -0.1, -6.65, 16, true), METAL],
      [new THREE.ConeGeometry(0.34, 0.9, 10).rotateX(-Math.PI / 2).translate(x, -0.1, -7.35), YELLOW],
      [tube(0.14, 0.14, 1.6, x + 0.75, -0.5, -3.4, 6), 0x2a2018],
    );
    for (let i = 0; i < 3; i++) {
      const blade = box(0.3, 2.1, 0.05, 0, 1.1, 0).rotateZ((i / 3) * Math.PI * 2 + x).translate(x, -0.1, -7.05);
      parts.push([blade, DARK]);
    }
    if (spinning) parts.push([new THREE.TorusGeometry(2.2, 0.05, 4, 28).translate(x, -0.1, -7.05), METAL]);
  }
  /* Roundels on the wings, top and bottom, and on both sides of the body. */
  for (const s of [-1, 1]) {
    for (const [g, c] of roundel(1.5)) parts.push([g.translate(s * 17, 0.57, -2.4), c]);
    for (const [g, c] of roundel(1.5)) parts.push([g.rotateX(Math.PI).translate(s * 17, 0.03, -2.4), c]);
    for (const [g, c] of roundel(0.85)) parts.push([g.rotateZ((-s * Math.PI) / 2).translate(s * 1.8, -0.1, 7), c]);
  }
  if (glassNose) parts.push([new THREE.SphereGeometry(1.9, 14, 10).scale(1, 1, 1.5).translate(0, 0, -12), 0x9fb4bd]);
  return parts;
}
