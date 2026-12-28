/**
 * The sums behind `light-volume.ts`, on a thread of their own.
 *
 * `lightJobs` is sent across as text (see `off-thread.ts`), so everything it
 * needs is written inside it.
 */

export interface LightOrder {
  /** Each box: its lowest corner, its highest corner, its average colour. */
  boxes: Float32Array;
  area: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
  /** Bottom of the lowest cells, and the size of a cell. */
  floor: number;
  cell: number;
  /** Colour of the bare ground. */
  ground: [number, number, number];
  /** Direction to a far light, or the position of a near one. */
  from: [number, number, number];
  near: boolean;
  /** Its irradiance at a surface facing it; a near light falls off with distance. */
  color: [number, number, number];
  /** How many directions each pass looks in; the last is the one that counts. */
  passes: number[];
  /** For every pass and direction: which way, and how bright the sky is there. */
  sky: Float32Array;
  /** Solid cells touching air keep this share of its light, which darkens corners. */
  corner: number;
  /** Cells of the coarse grid are this many fine ones across. */
  step: number;
}

export interface LightResult {
  fine: Uint16Array;
  coarse: Uint16Array;
  /** Cells along each axis. */
  res: [number, number, number];
}

export const lightJobs = () => {
  /** Halves, for the graphics card. None of the numbers here is negative-zero, huge or strange. */
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  const half = (value: number): number => {
    f32[0] = value;
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    const e = ((x >>> 23) & 255) - 112;
    if (e <= 0) return sign;
    return e > 30 ? sign | 0x7bff : sign | (e << 10) | ((x >>> 13) & 0x3ff);
  };

  function* sweep(o: LightOrder): Generator<undefined, LightResult> {
    const { area, cell, floor } = o;
    const nx = Math.ceil((area.maxX - area.minX) / cell);
    const nz = Math.ceil((area.maxZ - area.minZ) / cell);
    const ny = Math.ceil((area.maxY - floor) / cell);
    const N = nx * ny * nz;
    const at = (x: number, y: number, z: number): number => (z * ny + y) * nx + x;
    const stride = [1, nx, nx * ny];
    const dims = [nx, ny, nz];

    /* ----------------------------------------------------------- solids */
    const solid = new Uint8Array(N);
    const alb = new Float32Array(N * 3);
    const span = (lo: number, hi: number, base: number, n: number): [number, number] => {
      const need = Math.min(cell, hi - lo) * 0.4;
      return [Math.max(0, Math.floor((lo - base + need) / cell)), Math.min(n - 1, Math.ceil((hi - base - need) / cell) - 1)];
    };
    const mark = (b: ArrayLike<number>): void => {
      const [x0, x1] = span(b[0], b[3], area.minX, nx);
      const [y0, y1] = span(b[1], b[4], floor, ny);
      const [z0, z1] = span(b[2], b[5], area.minZ, nz);
      for (let z = z0; z <= z1; z++) {
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const i = at(x, y, z);
            solid[i] = 1;
            alb[i * 3] = b[6];
            alb[i * 3 + 1] = b[7];
            alb[i * 3 + 2] = b[8];
          }
        }
      }
    };
    mark([area.minX, floor, area.minZ, area.maxX, 0.02, area.maxZ, ...o.ground]);
    for (let i = 0; i < o.boxes.length; i += 9) mark(o.boxes.subarray(i, i + 9));
    yield;

    /* ------------------------------------------- where the big light reaches */
    const lit = new Float32Array(N * 3);
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const i = at(x, y, z);
          if (solid[i]) continue;
          let dx = o.from[0];
          let dy = o.from[1];
          let dz = o.from[2];
          if (o.near) {
            dx -= area.minX + (x + 0.5) * cell;
            dy -= floor + (y + 0.5) * cell;
            dz -= area.minZ + (z + 0.5) * cell;
          }
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          dx /= d;
          dy /= d;
          dz /= d;
          const far = o.near ? d / cell : Infinity;
          let open = 1;
          for (let t = 1; t < far; t++) {
            const ax = Math.floor(x + 0.5 + dx * t);
            const ay = Math.floor(y + 0.5 + dy * t);
            const az = Math.floor(z + 0.5 + dz * t);
            if (ay >= ny || ax < 0 || az < 0 || ax >= nx || az >= nz) break;
            if (ay < 0 || solid[at(ax, ay, az)]) {
              open = 0;
              break;
            }
          }
          // Kept as a direction-weighted amount, to be dotted with the face it hits.
          const power = o.near ? open / d : open;
          lit[i * 3] = dx * power;
          lit[i * 3 + 1] = dy * power;
          lit[i * 3 + 2] = dz * power;
        }
      }
      if (z % 8 === 7) yield;
    }

    /* --------------------------------------------------------- the sweeps */
    /** Light from the passes so far: each one lets it bounce once more, deeper indoors. */
    let ambient = new Float32Array(N * 3);
    let next = new Float32Array(N * 3);
    const s0 = new Float32Array(N * 3);
    const s1 = new Float32Array(N * 3);
    const s2 = new Float32Array(N * 3);
    const s3 = new Float32Array(N * 3);
    const [cr, cg, cb] = o.color;
    let cells = 0;
    let look = 0;
    for (let pass = 0; pass < o.passes.length; pass++) {
      const count = o.passes[pass];
      const first = pass < o.passes.length - 1;
      const weight = (4 * Math.PI) / count;
      for (let k = 0; k < count; k++, look++) {
        const w = [o.sky[look * 6], o.sky[look * 6 + 1], o.sky[look * 6 + 2]];
        const skyR = o.sky[look * 6 + 3];
        const skyG = o.sky[look * 6 + 4];
        const skyB = o.sky[look * 6 + 5];
        const m = Math.abs(w[0]) > Math.abs(w[1]) ? (Math.abs(w[0]) > Math.abs(w[2]) ? 0 : 2) : Math.abs(w[1]) > Math.abs(w[2]) ? 1 : 2;
        const u = (m + 1) % 3;
        const v = (m + 2) % 3;
        const fwd = w[m] > 0 ? 1 : -1;
        const du = w[u] / Math.abs(w[m]);
        const dv = w[v] / Math.abs(w[m]);
        const su = du > 0 ? 1 : -1;
        const sv = dv > 0 ? 1 : -1;
        const fu = Math.abs(du);
        const fv = Math.abs(dv);
        const share = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
        const back = [stride[0] * (w[0] > 0 ? 1 : -1), stride[1] * (w[1] > 0 ? 1 : -1), stride[2] * (w[2] > 0 ? 1 : -1)];
        const nm = dims[m];
        const nu = dims[u];
        const nv = dims[v];
        let prev = new Float32Array(nu * nv * 3);
        let cur = new Float32Array(nu * nv * 3);
        const base = 0.282095 * weight;
        const cy = 0.488603 * w[1] * weight;
        const cz = 0.488603 * w[2] * weight;
        const cx = 0.488603 * w[0] * weight;
        for (let s = 0; s < nm; s++) {
          const c = fwd > 0 ? nm - 1 - s : s;
          const edge = s === 0;
          for (let b = 0; b < nv; b++) {
            for (let a = 0; a < nu; a++) {
              const i = c * stride[m] + a * stride[u] + b * stride[v];
              const q0 = (b * nu + a) * 3;
              if (solid[i]) {
                cur[q0] = cur[q0 + 1] = cur[q0 + 2] = 0;
                continue;
              }
              let R = 0;
              let G = 0;
              let B = 0;
              for (let q = 0; q < 4; q++) {
                const f = share[q];
                if (f === 0) continue;
                const a2 = q & 1 ? a + su : a;
                const b2 = q & 2 ? b + sv : b;
                if (edge || a2 < 0 || b2 < 0 || a2 >= nu || b2 >= nv) {
                  R += skyR * f;
                  G += skyG * f;
                  B += skyB * f;
                  continue;
                }
                const j = (c + fwd) * stride[m] + a2 * stride[u] + b2 * stride[v];
                if (!solid[j]) {
                  const p = (b2 * nu + a2) * 3;
                  R += prev[p] * f;
                  G += prev[p + 1] * f;
                  B += prev[p + 2] * f;
                  continue;
                }
                // Which side of that cell do we see? Prefer the ones open to air.
                let e = 0;
                let tot = 1e-4;
                for (let n = 0; n < 3; n++) {
                  const beside = j - back[n];
                  if (beside < 0 || beside >= N || solid[beside]) continue;
                  const g = w[n] * w[n];
                  tot += g;
                  e += g * Math.max(0, lit[i * 3 + n] * (w[n] > 0 ? -1 : 1));
                }
                e /= tot;
                const n = i * 3;
                const z = j * 3;
                R += f * alb[z] * (e * cr * 0.3183 + ambient[n]);
                G += f * alb[z + 1] * (e * cg * 0.3183 + ambient[n + 1]);
                B += f * alb[z + 2] * (e * cb * 0.3183 + ambient[n + 2]);
              }
              cur[q0] = R;
              cur[q0 + 1] = G;
              cur[q0 + 2] = B;
              const n = i * 3;
              if (first) {
                next[n] += R / count;
                next[n + 1] += G / count;
                next[n + 2] += B / count;
              } else {
                s0[n] += R * base;
                s0[n + 1] += G * base;
                s0[n + 2] += B * base;
                s1[n] += R * cy;
                s1[n + 1] += G * cy;
                s1[n + 2] += B * cy;
                s2[n] += R * cz;
                s2[n + 1] += G * cz;
                s2[n + 2] += B * cz;
                s3[n] += R * cx;
                s3[n + 1] += G * cx;
                s3[n + 2] += B * cx;
              }
            }
          }
          [prev, cur] = [cur, prev];
          if ((cells += nu * nv) > 90000) {
            cells = 0;
            yield;
          }
        }
      }
      if (first) {
        [ambient, next] = [next, ambient];
        next.fill(0);
      }
    }

    /* Give wall cells their neighbours' light, so reads beside a wall blend cleanly. */
    const sh = [s0, s1, s2, s3];
    const sum = new Float32Array(12);
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const i = at(x, y, z);
          if (!solid[i]) continue;
          let n = 0;
          sum.fill(0);
          for (let c = 0; c < 27; c++) {
            const ax = x + (c % 3) - 1;
            const ay = y + (Math.floor(c / 3) % 3) - 1;
            const az = z + Math.floor(c / 9) - 1;
            if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
            const j = at(ax, ay, az);
            if (solid[j]) continue;
            const f = 1 / (Math.abs(ax - x) + Math.abs(ay - y) + Math.abs(az - z));
            n += f;
            for (let q = 0; q < 12; q++) sum[q] += sh[Math.floor(q / 3)][j * 3 + (q % 3)] * f;
          }
          if (n === 0) continue;
          for (let q = 0; q < 12; q++) sh[Math.floor(q / 3)][i * 3 + (q % 3)] = (sum[q] / n) * o.corner;
        }
      }
      if (z % 8 === 7) yield;
    }

    /* ----------------------------------------------------------- textures */
    const pack = function* (blocks: number, step: number): Generator<undefined, Uint16Array> {
      const w = Math.floor(nx / step);
      const h = Math.floor(ny / step);
      const d = Math.floor(nz / step);
      const data = new Uint16Array(w * h * (d + 2) * blocks * 4);
      const v = new Float32Array(12);
      for (let z = 0; z < d + 2; z++) {
        const cz = Math.max(0, Math.min(d - 1, z - 1));
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            v.fill(0);
            let n = 0;
            for (let s = 0; s < step ** 3; s++) {
              const i = at(x * step + (s & 1), y * step + ((s >> 1) & 1), cz * step + ((s >> 2) & 1));
              if (step > 1 && solid[i]) continue;
              n++;
              for (let q = 0; q < 4; q++) for (let c = 0; c < 3; c++) v[q * 3 + c] += sh[q][i * 3 + c];
            }
            for (let q = 0; q < 12; q++) data[((((q >> 2) * (d + 2) + z) * h + y) * w + x) * 4 + (q & 3)] = half(v[q] / Math.max(1, n));
          }
        }
        if (z % 8 === 7) yield;
      }
      return data;
    };
    const fine = yield* pack(3, 1);
    // The coarse copy, in the layout three expects (its last four blocks stay zero).
    const coarse = yield* pack(7, o.step);
    return { fine, coarse, res: [nx, ny, nz] };
  }

  return {
    light: async (o: LightOrder): Promise<LightResult> => {
      const steps = sweep(o);
      // Without a thread of its own, let the page breathe between slices.
      const shared = typeof document !== 'undefined';
      let from = performance.now();
      for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
        if (!shared || performance.now() - from < 6) continue;
        await new Promise((go) => setTimeout(go, 4));
        from = performance.now();
      }
    },

    /** Cut a sheet of square pictures, two across, into layers of `size`. */
    layers: async (file: ArrayBuffer, count: number, size: number): Promise<Uint8Array> => {
      const sheet = await createImageBitmap(new Blob([file]), { colorSpaceConversion: 'none' });
      const own = sheet.width / 2;
      const data = new Uint8Array(size * size * 4 * count);
      const canvas = (typeof OffscreenCanvas === 'undefined' ? Object.assign(document.createElement('canvas'), { width: size, height: size }) : new OffscreenCanvas(size, size)) as OffscreenCanvas;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('no canvas');
      ctx.imageSmoothingQuality = 'high';
      for (let i = 0; i < count; i++) {
        ctx.drawImage(sheet, (i % 2) * own, (i >> 1) * own, own, own, 0, 0, size, size);
        data.set(ctx.getImageData(0, 0, size, size).data, i * size * size * 4);
      }
      sheet.close();
      return data;
    },
  };
};
