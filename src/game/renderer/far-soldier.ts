/**
 * A soldier in one piece, for when he is far off.
 *
 * Up close he is some fifteen parts, each with pictures of its own, and forty
 * thousand triangles. Past a dozen metres nobody can tell that from one mesh of a
 * few thousand with the colours painted straight onto its corners. It hangs on
 * the same bones, so it moves exactly as he does. Made once per outfit.
 */
import * as THREE from '../three';
import { breathe } from '../engine/loading-steps';
import { plainIndex, plainPositions, thinner } from './simpler';

const TEX = 256;
/** Triangles of the whole man. */
const TRIANGLES = 4200;
/** Worn over the rest: held off it a little, or the shirt shows through the coarser vest. In metres. */
const OVER: Record<string, number> = { vest: 0.014, helmet: 0.008, boots: 0.006, gloves: 0.005, mask: 0.004 };

type Sampler = (u: number, v: number, out: THREE.Color) => void;

/** The colour a part has at a place on its picture. */
function sampler(mat: THREE.MeshStandardMaterial): Sampler {
  const plain: Sampler = (_u, _v, out) => void out.copy(mat.color);
  const image = mat.map?.image as CanvasImageSource | undefined;
  if (!image) return plain;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = TEX;
    canvas.height = TEX;
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    c.drawImage(image, 0, 0, TEX, TEX);
    const data = c.getImageData(0, 0, TEX, TEX).data;
    const dye = mat.userData.dye as { color: THREE.Color; gain: number } | undefined;
    const flip = mat.map!.flipY;
    return (u, v, out) => {
      const x = Math.floor((u - Math.floor(u)) * TEX) % TEX;
      const y = Math.floor((v - Math.floor(v)) * TEX) % TEX;
      const i = ((flip ? TEX - 1 - y : y) * TEX + x) * 4;
      out.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
      if (dye) {
        const light = (out.r * 0.3 + out.g * 0.59 + out.b * 0.11) * dye.gain;
        out.copy(dye.color).multiplyScalar(Math.max(0.22, Math.min(1.9, light ** 0.7)));
      } else out.multiply(mat.color);
    };
  } catch {
    return plain;
  }
}

/**
 * The colour around each corner. Taken at the middle of its triangles and averaged:
 * the corners themselves often lie on the very edge of the picture's patches.
 */
function painted(g: THREE.BufferGeometry, paint: Sampler): Float32Array {
  const p = g.attributes.position;
  const { uv } = g.attributes;
  const index = plainIndex(g);
  const ids = new Map<string, number>();
  const id = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 2000)},${Math.round(p.getY(i) * 2000)},${Math.round(p.getZ(i) * 2000)}`;
    let n = ids.get(key);
    if (n === undefined) ids.set(key, (n = ids.size));
    id[i] = n;
  }
  const sum = new Float32Array(ids.size * 4);
  const c = new THREE.Color();
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, d] = [index[i], index[i + 1], index[i + 2]];
    if (uv) paint((uv.getX(a) + uv.getX(b) + uv.getX(d)) / 3, (uv.getY(a) + uv.getY(b) + uv.getY(d)) / 3, c);
    else paint(0, 0, c);
    for (const v of [a, b, d]) {
      const k = id[v] * 4;
      sum[k] += c.r;
      sum[k + 1] += c.g;
      sum[k + 2] += c.b;
      sum[k + 3]++;
    }
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = sum[id[i] * 4 + j] / Math.max(1, sum[id[i] * 4 + 3]);
  return out;
}

async function build(parts: THREE.SkinnedMesh[], skeleton: THREE.Skeleton): Promise<THREE.BufferGeometry | null> {
  const total = parts.reduce((n, p) => n + (p.geometry.index?.count ?? p.geometry.attributes.position.count) / 3, 0);
  const share = Math.min(0.6, TRIANGLES / total);
  const lists = await Promise.all(parts.map((p) => thinner(plainPositions(p.geometry), plainIndex(p.geometry), share, 0.02)));
  // Without the simplifier this would be one draw but still every triangle; the parts are no worse.
  if (lists.every((l) => l === null)) return null;

  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const index: number[] = [];
  const v = new THREE.Vector3();
  const turn = new THREE.Matrix3();
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k];
    const g = part.geometry;
    const list = lists[k] ?? plainIndex(g);
    const material = (Array.isArray(part.material) ? part.material[0] : part.material) as THREE.MeshStandardMaterial;
    const paint = painted(g, sampler(material));
    const over = OVER[part.userData.slot as string] ?? 0;
    const bone = part.skeleton.bones.map((b) => Math.max(0, skeleton.bones.indexOf(b)));
    const { position: p, normal: n, skinIndex, skinWeight } = g.attributes;
    turn.getNormalMatrix(part.bindMatrix);
    // Tucked into boots and collars the way he wears it.
    const morphs = (g.morphAttributes.position ?? []).map((a, i) => [a, part.morphTargetInfluences?.[i] ?? 0] as const).filter(([, w]) => w > 0);
    const place = new Map<number, number>();
    for (let i = 0; i < list.length; i++) {
      const from = list[i];
      let to = place.get(from);
      if (to === undefined) {
        to = position.length / 3;
        place.set(from, to);
        v.fromBufferAttribute(p, from);
        for (const [a, w] of morphs) {
          v.x += a.getX(from) * w;
          v.y += a.getY(from) * w;
          v.z += a.getZ(from) * w;
        }
        v.applyMatrix4(part.bindMatrix);
        const at = position.push(v.x, v.y, v.z) - 3;
        v.fromBufferAttribute(n, from).applyMatrix3(turn).normalize();
        position[at] += v.x * over;
        position[at + 1] += v.y * over;
        position[at + 2] += v.z * over;
        normal.push(v.x, v.y, v.z);
        color.push(paint[from * 3], paint[from * 3 + 1], paint[from * 3 + 2]);
        for (let j = 0; j < 4; j++) {
          joints.push(bone[skinIndex.getComponent(from, j)] ?? 0);
          weights.push(skinWeight.getComponent(from, j));
        }
      }
      index.push(to);
    }
    await breathe();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(joints, 4));
  out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  out.setIndex(index);
  return out;
}

const made = new WeakMap<object, Promise<THREE.BufferGeometry | null>>();

/** `outfit` stands for the clothes: everyone in the same ones shares the result. */
export function farSoldier(outfit: object, parts: () => THREE.SkinnedMesh[], skeleton: THREE.Skeleton): Promise<THREE.BufferGeometry | null> {
  let p = made.get(outfit);
  if (!p) {
    p = build(parts(), skeleton).catch((err) => {
      console.warn('[far-soldier]', err);
      return null;
    });
    made.set(outfit, p);
  }
  return p;
}
