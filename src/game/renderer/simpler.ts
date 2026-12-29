/**
 * Makes any model cheaper for when it is far away, by itself and beside the game.
 *
 * Nobody has to draw a second version by hand: whatever model comes in, now or
 * later, gets a list of fewer triangles over the same corners. If the tool cannot
 * be had, everything simply stays as detailed as it was.
 */
import * as THREE from '../three';
import { offThread } from './off-thread';

const TOOL = 'https://esm.sh/three@0.188.0/examples/jsm/libs/meshopt_simplifier.module.js';

interface Tool {
  MeshoptSimplifier: {
    ready: Promise<void>;
    simplify(index: Uint32Array, position: Float32Array, stride: number, want: number, error: number, flags: string[]): [Uint32Array, number];
    simplifySloppy(index: Uint32Array, position: Float32Array, stride: number, lock: null, want: number, error: number): [Uint32Array, number];
  };
}

/** Its text is all that reaches the other thread, so it uses nothing from outside. */
const jobs = (tool?: Tool) => {
  return {
    thin: async (index: Uint32Array, position: Float32Array, share: number, error: number, rough: boolean): Promise<Uint32Array> => {
      if (!tool) throw new Error('the simplifier did not load');
      const s = tool.MeshoptSimplifier;
      await s.ready;
      const want = Math.max(12, Math.floor((index.length * share) / 3) * 3);
      let [out] = s.simplify(index, position, 3, want, error, rough ? ['Prune', 'Permissive'] : ['Permissive']);
      // Models made of many small loose parts hardly give way to the careful method.
      if (rough && out.length > want * 1.6) [out] = s.simplifySloppy(index, position, 3, null, want, error * 1.5);
      return new Uint32Array(out);
    },
  };
};

let thread: ReturnType<typeof offThread<ReturnType<typeof jobs>, Tool>> | null = null;
let useless = false;

/**
 * Fewer triangles over the same corners; null when that cannot be done. `error` is
 * a share of the model's size. `rough`: rather lumpy than still heavy.
 */
export async function thinner(position: Float32Array, index: Uint32Array, share: number, error: number, rough = true): Promise<Uint32Array | null> {
  if (useless || index.length < 60) return null;
  thread ??= offThread<ReturnType<typeof jobs>, Tool>(jobs, TOOL);
  try {
    const out = await thread.jobs.thin(index, position, share, error, rough);
    return out.length >= 12 && out.length < index.length * 0.9 ? out : null;
  } catch (err) {
    if (!useless) console.warn('[simpler] models keep their full detail:', err);
    useless = true;
    return null;
  }
}

/** Corner positions as plain numbers, whatever way the model stores them. */
export function plainPositions(geo: THREE.BufferGeometry): Float32Array {
  const p = geo.attributes.position as THREE.BufferAttribute;
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    out[i * 3] = p.getX(i);
    out[i * 3 + 1] = p.getY(i);
    out[i * 3 + 2] = p.getZ(i);
  }
  return out;
}

export function plainIndex(geo: THREE.BufferGeometry): Uint32Array {
  if (geo.index) return Uint32Array.from(geo.index.array);
  const n = geo.attributes.position.count;
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = i;
  return out;
}

const made = new WeakMap<THREE.BufferGeometry, Map<number, Promise<THREE.BufferGeometry | null>>>();

/** The same model with a `share` of its triangles. It uses the first one's corners, so it costs next to no memory. */
export function simpler(geo: THREE.BufferGeometry, share: number, error = 0.03): Promise<THREE.BufferGeometry | null> {
  let mine = made.get(geo);
  if (!mine) made.set(geo, (mine = new Map()));
  let p = mine.get(share);
  if (!p) {
    p = thinner(plainPositions(geo), plainIndex(geo), share, error).then((index) => {
      if (!index) return null;
      const out = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(geo.attributes)) out.setAttribute(name, a);
      out.setIndex(new THREE.BufferAttribute(geo.attributes.position.count > 65535 ? index : new Uint16Array(index), 1));
      out.boundingSphere = geo.boundingSphere?.clone() ?? null;
      out.boundingBox = geo.boundingBox?.clone() ?? null;
      geo.addEventListener('dispose', () => out.dispose());
      return out;
    });
    mine.set(share, p);
  }
  return p;
}
