/**
 * Trees grown in code: a trunk that forks and bends, twigs at the ends, and
 * leaves one by one, thinner outside than in. Each is turned into plain
 * triangles, so a whole orchard is still part of the one draw of the map.
 */
import * as THREE from '../three';
import { SURF, TURNED } from './surfaces';

export type Part = [geo: THREE.BufferGeometry, surf: number, color: number];
type Rng = () => number;

const BARK = SURF.timber + TURNED;
const UP = new THREE.Vector3(0, 1, 0);

/** A tapering tube along a bent path. `rough` makes the bark lumpy, `flare` widens the foot. */
function limb(path: THREE.Vector3[], from: number, to: number, sides: number, rough = 0, flare = 0, rings = path.length * 2, scar = 0): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path);
  const { normals, binormals } = curve.computeFrenetFrames(rings, false);
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    curve.getPointAt(t, p);
    const r = (from + (to - from) * t + flare * Math.exp(-t * 11)) * (1 + (i % 2 ? scar : 0));
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      n.copy(normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(binormals[i], Math.sin(a));
      const k = r * (1 + rough * (Math.sin(a * 3 + t * 5) + 0.6 * Math.sin(a * 5 - t * 9)));
      pos.push(p.x + n.x * k, p.y + n.y * k, p.z + n.z * k);
      nor.push(n.x, n.y, n.z);
      if (i < rings && j < sides) {
        const q = i * (sides + 1) + j;
        idx.push(q, q + 1, q + sides + 1, q + 1, q + sides + 2, q + sides + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Collects single leaves: a stalk end, a point, and two corners folded along the middle. */
class Leaves {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  private side = new THREE.Vector3();
  private face = new THREE.Vector3();
  private c = new THREE.Color();

  /** `soft`: which way the light should think this leaf faces, so a crown shades as one round thing. */
  add(at: THREE.Vector3, along: THREE.Vector3, length: number, width: number, soft: THREE.Vector3, hex: number, light: number, roll = 0): void {
    this.side.crossVectors(along, UP);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize().applyAxisAngle(along, roll);
    this.face.crossVectors(this.side, along).normalize();
    const k = this.pos.length / 3;
    const mid = length * 0.42;
    const lift = width * 0.28;
    const point = (f: number, s: number, up: number): void => {
      this.pos.push(at.x + along.x * f + this.side.x * s + this.face.x * up, at.y + along.y * f + this.side.y * s + this.face.y * up, at.z + along.z * f + this.side.z * s + this.face.z * up);
    };
    point(0, 0, 0);
    point(mid, width / 2, lift);
    point(length, 0, -lift * 0.4);
    point(mid, -width / 2, lift);
    this.c.setHex(hex).multiplyScalar(light);
    for (const s of [0, 0.35, 0, -0.35]) {
      const x = soft.x + this.face.x * 0.3 + this.side.x * s;
      const y = soft.y + this.face.y * 0.3 + this.side.y * s;
      const z = soft.z + this.face.z * 0.3 + this.side.z * s;
      const d = Math.hypot(x, y, z) || 1;
      this.nor.push(x / d, y / d, z / d);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

const wander = (r: Rng, k: number): THREE.Vector3 => new THREE.Vector3((r() - 0.5) * k, (r() - 0.5) * k, (r() - 0.5) * k);

/** An old olive: thick twisted trunk, three arms, a wide airy crown of narrow silver-green leaves. */
export function olive(r: Rng, lean: boolean): Part[] {
  const out: Part[] = [];
  const bark = [0x8f7a62, 0x9a866c, 0x857058][Math.floor(r() * 3)];
  const fork = new THREE.Vector3((r() - 0.5) * 0.24, 1.75 + r() * 0.25, (r() - 0.5) * 0.24);
  out.push([limb([new THREE.Vector3(0, -0.05, 0), new THREE.Vector3((r() - 0.5) * 0.16, 0.6, (r() - 0.5) * 0.16), new THREE.Vector3((r() - 0.5) * 0.24, 1.2, (r() - 0.5) * 0.24), fork], 0.2, 0.15, 9, 0.09, 0.14, 9), BARK, bark]);

  const tips: { at: THREE.Vector3; size: number }[] = [];
  const arms = 3 + (r() < 0.5 ? 1 : 0);
  const turn = r() * 7;
  for (let i = 0; i < arms; i++) {
    const a = turn + (i / arms) * Math.PI * 2 + (r() - 0.5) * 0.5;
    const reach = 0.75 + r() * 0.4;
    const rise = 1 + r() * 0.5;
    const elbow = fork.clone().add(new THREE.Vector3(Math.cos(a) * reach * 0.5, rise * 0.42, Math.sin(a) * reach * 0.5)).add(wander(r, 0.2));
    const end = fork.clone().add(new THREE.Vector3(Math.cos(a) * reach, rise, Math.sin(a) * reach));
    out.push([limb([fork.clone().setY(fork.y - 0.12), elbow, end], 0.105, 0.05, 6, 0.06), BARK, bark]);
    const twigs = lean ? 2 : 3;
    for (let j = 0; j < twigs; j++) {
      const b = a + (j - (twigs - 1) / 2) * 1.05 + (r() - 0.5) * 0.5;
      const start = j === 1 ? end : elbow.clone().lerp(end, 0.6 + r() * 0.4);
      const tip = start.clone().add(new THREE.Vector3(Math.cos(b) * (0.45 + r() * 0.4), 0.25 + r() * 0.55, Math.sin(b) * (0.45 + r() * 0.4)));
      out.push([limb([start, start.clone().lerp(tip, 0.5).add(wander(r, 0.16)), tip], 0.045, 0.014, 4), BARK, bark]);
      tips.push({ at: tip, size: 0.6 + r() * 0.3 });
    }
  }
  tips.push({ at: fork.clone().add(new THREE.Vector3(0, 1.65, 0)), size: 0.72 });

  const heart = fork.clone().add(new THREE.Vector3(0, 0.95, 0));
  // Deep shade inside the crown, so it never looks hollow between the leaves.
  for (const t of tips) {
    const g = new THREE.IcosahedronGeometry(t.size * 0.55, 0).scale(1, 0.7, 1).rotateY(r() * 7);
    out.push([g.translate(t.at.x, t.at.y, t.at.z), SURF.leaves, 0x55683a]);
  }
  const leaves = new Leaves();
  const greens = [0xb4c88c, 0x9db877, 0xcbd8a4, 0x88a566, 0xa9bd8e];
  const dir = new THREE.Vector3();
  const at = new THREE.Vector3();
  const soft = new THREE.Vector3();
  const count = lean ? 420 : 980;
  for (let i = 0; i < count; i++) {
    const t = tips[i % tips.length];
    dir.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
    const deep = Math.sqrt(r());
    at.copy(dir).multiplyScalar(t.size * (0.42 + 0.68 * deep));
    at.y *= 0.74;
    at.add(t.at);
    soft.copy(at).sub(heart).normalize();
    soft.y += 0.25;
    // Out from the twig, a little up when young, hanging when long.
    dir.add(wander(r, 1.3));
    dir.y = dir.y * 0.7 + 0.12 - r() * 0.45;
    dir.normalize();
    const long = (lean ? 0.34 : 0.24) + r() * 0.16;
    leaves.add(at, dir, long, long * (0.3 + r() * 0.12), soft, greens[Math.floor(r() * 5)], 0.62 + 0.42 * deep + (at.y > heart.y ? 0.08 : -0.08), (r() - 0.5) * 2.4);
  }
  out.push([leaves.build(), SURF.leaves, 0xffffff]);
  return out;
}

/** A date palm `h` metres tall: ringed trunk, arching fronds of single blades, dry ones hanging under them. */
export function palm(r: Rng, h: number, lean: boolean): Part[] {
  const out: Part[] = [];
  const top = new THREE.Vector3((r() - 0.5) * 0.3, h, (r() - 0.5) * 0.3);
  out.push([limb([new THREE.Vector3(0, -0.05, 0), new THREE.Vector3(top.x * 0.1, h * 0.35, top.z * 0.1), new THREE.Vector3(top.x * 0.5, h * 0.72, top.z * 0.5), top], 0.17, 0.13, 9, 0.02, 0.09, lean ? 18 : 44, 0.12), BARK, 0xa58a6a]);
  out.push([new THREE.SphereGeometry(0.2, 9, 7).scale(1, 1.25, 1).translate(top.x, top.y - 0.05, top.z), BARK, 0x8a7048]);
  const green = new Leaves();
  const ribs: Part[] = [];
  const fronds = lean ? 13 : 21;
  const dry = lean ? 3 : 6;
  const p = new THREE.Vector3();
  const along = new THREE.Vector3();
  const out2 = new THREE.Vector3();
  const blade = new THREE.Vector3();
  const soft = new THREE.Vector3();
  for (let i = 0; i < fronds + dry; i++) {
    const dead = i >= fronds;
    const a = i * 2.399 + r() * 0.25;
    // Young fronds stand up in the middle, old ones reach out and bow.
    const age = dead ? 1 : i / fronds;
    const lift = dead ? -0.75 - r() * 0.3 : 1.25 - age * 1.25;
    const long = (dead ? 1.3 : 2.15) + r() * 0.5;
    const bow = dead ? 0.35 : 0.85 + age * 0.5;
    out2.set(Math.cos(a), 0, Math.sin(a));
    const where = (t: number, to: THREE.Vector3): THREE.Vector3 => {
      const flat = Math.cos(lift) * long * t * (1 - 0.12 * t);
      return to.set(top.x + out2.x * (0.08 + flat), top.y + 0.08 + Math.sin(lift) * long * t - bow * t * t, top.z + out2.z * (0.08 + flat));
    };
    ribs.push([limb([where(0, new THREE.Vector3()), where(0.35, new THREE.Vector3()), where(0.7, new THREE.Vector3()), where(1, new THREE.Vector3())], 0.024, 0.005, 3, 0, 0, 6), SURF.leaves, dead ? 0x9c7c4c : 0x9fae62]);
    const pairs = lean ? 13 : 24;
    for (let j = 1; j <= pairs; j++) {
      const t = 0.1 + (j / pairs) * 0.9;
      where(t, p);
      where(Math.min(1.02, t + 0.03), along).sub(p).normalize();
      const reach = 0.52 * Math.sin(Math.min(1, t * 1.12) * Math.PI * 0.86 + 0.25) + 0.08;
      for (const s of [-1, 1]) {
        // Blades sweep forward in a V and droop at the end of a long frond.
        blade.set(-out2.z * s, 0.34 - t * 0.62 - (dead ? 0.7 : 0), out2.x * s).addScaledVector(along, 0.75).normalize();
        soft.set(out2.x * 0.45, 0.9, out2.z * 0.45);
        green.add(p, blade, reach * (0.86 + r() * 0.24), lean ? 0.075 : 0.05, soft, dead ? 0xb08a52 : [0xa9c06a, 0x92b05a, 0xbccb7e][(i + j) % 3], dead ? 0.7 : 0.72 + 0.3 * (1 - age), s * 0.5);
      }
    }
  }
  out.push(...ribs, [green.build(), SURF.leaves, 0xffffff]);
  // Two bunches of dates.
  for (let i = 0; i < 2; i++) {
    const a = r() * 7;
    for (let j = 0; j < (lean ? 5 : 12); j++) {
      out.push([new THREE.IcosahedronGeometry(0.045, 0).translate(top.x + Math.cos(a) * 0.32 + (r() - 0.5) * 0.18, top.y - 0.3 - r() * 0.36, top.z + Math.sin(a) * 0.32 + (r() - 0.5) * 0.18), SURF.paint, 0xb5651d]);
    }
  }
  return out;
}
