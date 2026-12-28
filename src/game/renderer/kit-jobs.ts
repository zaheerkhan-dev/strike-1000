/**
 * Unpacks the scenery models and joins them into chunks, on a thread of its own.
 *
 * `kitJobs` is sent across as text (see `off-thread.ts`), so everything it needs
 * is written inside it. The file format is described in `scripts/map/pack-kit.mjs`.
 */

/** One model, where it goes. `tint` is linear red, green, blue. */
export interface Placed {
  name: string;
  x: number;
  y: number;
  z: number;
  /** Quarter turns are exact; anything else is for loose items. */
  yaw: number;
  scale: [number, number, number];
  tint: [number, number, number];
}

/** A mesh built by the game itself, already standing in the world. */
export interface LooseMesh {
  position: Float32Array;
  normal: Float32Array;
  /** Linear RGB. */
  color: Float32Array;
  surf: Float32Array;
  index: Uint32Array;
}

/** Many models as one mesh. The first `near` indices draw it close up, the next `far` from a distance. */
export interface ChunkData {
  position: Float32Array;
  normal: Int8Array;
  color: Uint16Array;
  surf: Uint8Array;
  index: Uint16Array | Uint32Array;
  near: number;
  far: number;
  /** Corners of the box round it. */
  box: [number, number, number, number, number, number];
}

export const kitJobs = () => {
  interface Model {
    pos: Int16Array;
    nor: Int8Array;
    /** sRGB, and whether it takes the tint. */
    col: Uint8Array;
    surf: Uint8Array;
    near: Uint32Array;
    far: Uint32Array;
    unit: number;
    mid: number[];
  }

  const files = new Map<string, Promise<Map<string, Model>>>();
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

  /** Undo the packing: differences, folded, low bytes before high ones. */
  const unpack = <A extends Int16Array | Int8Array | Uint8Array | Uint32Array>(bytes: Uint8Array, at: number, out: A, stride: number, planes: number): number => {
    const n = out.length;
    const each = n / stride;
    for (let c = 0; c < stride; c++) {
      let last = 0;
      for (let i = 0; i < each; i++) {
        const k = at + c * each + i;
        const z = bytes[k] | (planes > 1 ? bytes[k + n] << 8 : 0) | (planes > 2 ? bytes[k + n * 2] << 16 : 0);
        out[i * stride + c] = last + ((z >>> 1) ^ -(z & 1));
        last = out[i * stride + c];
      }
    }
    return at + n * planes;
  };

  const read = async (packed: ArrayBuffer): Promise<Map<string, Model>> => {
    const raw = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
    const headLen = new DataView(raw).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, headLen))) as Record<string, number[]>;
    const body = new Uint8Array(raw, 4 + headLen);
    const out = new Map<string, Model>();
    for (const [name, [start, verts, near, far, unit, mx, my, mz]] of Object.entries(head)) {
      const m: Model = {
        pos: new Int16Array(verts * 3), nor: new Int8Array(verts * 3), col: new Uint8Array(verts * 4), surf: new Uint8Array(verts),
        near: new Uint32Array(near), far: new Uint32Array(far), unit: unit / 1000, mid: [mx, my, mz],
      };
      let at = unpack(body, start, m.pos, 3, 2);
      at = unpack(body, at, m.nor, 3, 1);
      at = unpack(body, at, m.col, 4, 1);
      at = unpack(body, at, m.surf, 1, 1);
      at = unpack(body, at, m.near, 1, 3);
      unpack(body, at, m.far, 1, 3);
      out.set(name, m);
    }
    return out;
  };

  return {
    /** Take in one file. Chunks that need it wait for it by themselves. */
    open: async (file: string, packed: ArrayBuffer): Promise<void> => {
      const job = read(packed);
      files.set(file, job);
      await job;
    },

    /** Join models from these files, and loose meshes, into one. */
    chunk: async (from: readonly string[], placed: Placed[], loose: LooseMesh[]): Promise<ChunkData> => {
      const kits = await Promise.all(from.map((f) => files.get(f)));
      if (kits.includes(undefined)) throw new Error('the models were never unpacked');
      const parts: [Placed, Model][] = [];
      for (const p of placed) {
        const m = kits.map((k) => k?.get(p.name)).find((v) => v);
        if (m) parts.push([p, m]);
      }
      const count = (of: (m: Model) => number, own: (l: LooseMesh) => number): number => parts.reduce((n, [, m]) => n + of(m), 0) + loose.reduce((n, l) => n + own(l), 0);
      const verts = count((m) => m.surf.length, (l) => l.surf.length);
      const near = count((m) => m.near.length, (l) => l.index.length);
      const far = count((m) => m.far.length, (l) => l.index.length);
      const position = new Float32Array(verts * 3);
      const normal = new Int8Array(verts * 4);
      const color = new Uint16Array(verts * 3);
      const surf = new Uint8Array(verts);
      const index = verts > 65535 ? new Uint32Array(near + far) : new Uint16Array(near + far);
      const box: ChunkData['box'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let v = 0;
      let a = 0;
      let b = near;
      for (const [p, m] of parts) {
        const c = Math.cos(p.yaw);
        const s = Math.sin(p.yaw);
        const [sx, sy, sz] = p.scale;
        const n = m.surf.length;
        for (let i = 0; i < n; i++) {
          const k = (v + i) * 3;
          const px = (m.pos[i * 3] * m.unit + m.mid[0]) * sx;
          const pz = (m.pos[i * 3 + 2] * m.unit + m.mid[2]) * sz;
          position[k] = p.x + px * c + pz * s;
          position[k + 1] = p.y + (m.pos[i * 3 + 1] * m.unit + m.mid[1]) * sy;
          position[k + 2] = p.z - px * s + pz * c;
          const nx = m.nor[i * 3] / sx;
          const ny = m.nor[i * 3 + 1] / sy;
          const nz = m.nor[i * 3 + 2] / sz;
          const l = 127 / (Math.hypot(nx, ny, nz) || 1);
          const q = (v + i) * 4;
          normal[q] = Math.round((nx * c + nz * s) * l);
          normal[q + 1] = Math.round(ny * l);
          normal[q + 2] = Math.round((-nx * s + nz * c) * l);
          const dyed = m.col[i * 4 + 3];
          for (let t = 0; t < 3; t++) color[k + t] = Math.min(65535, linear[m.col[i * 4 + t]] * (dyed ? p.tint[t] : 1) * 65535);
        }
        surf.set(m.surf, v);
        for (let i = 0; i < m.near.length; i++) index[a++] = m.near[i] + v;
        for (let i = 0; i < m.far.length; i++) index[b++] = m.far[i] + v;
        v += n;
      }
      for (const l of loose) {
        const n = l.surf.length;
        position.set(l.position, v * 3);
        for (let i = 0; i < n; i++) {
          for (let t = 0; t < 3; t++) {
            normal[(v + i) * 4 + t] = Math.round(l.normal[i * 3 + t] * 127);
            color[(v + i) * 3 + t] = Math.max(0, Math.min(65535, l.color[i * 3 + t] * 65535));
          }
          surf[v + i] = l.surf[i];
        }
        for (let i = 0; i < l.index.length; i++) index[a++] = index[b++] = l.index[i] + v;
        v += n;
      }
      for (let i = 0; i < position.length; i++) {
        const t = i % 3;
        if (position[i] < box[t]) box[t] = position[i];
        if (position[i] > box[t + 3]) box[t + 3] = position[i];
      }
      return { position, normal, color, surf, index, near, far, box };
    },
  };
};
