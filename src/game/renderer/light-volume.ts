/**
 * Soft light for the outdoor map, worked out from its solids.
 *
 * The map is cut into half-metre cells. For a few dozen directions we sweep the
 * grid once and carry light across it: open cells pass on what they receive,
 * walls answer with the sun they reflect, and past the edge there is only sky.
 * The sum in each cell says how much light arrives from where, which gives dark
 * corners, bright doorways and warm light bouncing off the paving, for the cost
 * of three texture reads per pixel. No files: it always matches the layout.
 *
 * The result is kept twice: a fine grid read by the map's own surfaces, and a
 * coarse one in three's light-probe format that lights everything else.
 */
import * as THREE from '../three';
import type { AABB } from '../types';

export interface VolumeLight {
  /** Radiance of the sky in a direction, linear RGB. */
  sky: (x: number, y: number, z: number, out: number[]) => void;
  /** Direction to a far light, or the position of a near one. */
  from: THREE.Vector3;
  near: boolean;
  /** Its irradiance at a surface facing it; a near light falls off with distance. */
  color: [number, number, number];
}

export interface VolumeBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
}

export interface LightVolume {
  texture: THREE.Data3DTexture;
  min: THREE.Vector3;
  size: THREE.Vector3;
  /** Cells along each axis. */
  res: THREE.Vector3;
  /** Lights every ordinary material in the scene. */
  probes: THREE.Object3D;
  dispose: () => void;
}

/** Cells start just under the floor, so storeys and slabs land on cell borders. */
const FLOOR = -0.4;
const DIRECTIONS = 38;
/** Solid cells touching air keep this share of its light, which darkens corners. */
const CORNER = 0.62;

function* sweep(
  solids: AABB[],
  albedo: (b: AABB) => THREE.Color,
  light: VolumeLight,
  area: VolumeBounds,
  cell: number,
): Generator<undefined, LightVolume> {
  const nx = Math.ceil((area.maxX - area.minX) / cell);
  const nz = Math.ceil((area.maxZ - area.minZ) / cell);
  const ny = Math.ceil((area.maxY - FLOOR) / cell);
  const N = nx * ny * nz;
  const at = (x: number, y: number, z: number): number => (z * ny + y) * nx + x;
  const stride = [1, nx, nx * ny];
  const dims = [nx, ny, nz];

  /* ------------------------------------------------------------- solids */
  const solid = new Uint8Array(N);
  const alb = new Float32Array(N * 3);
  const mark = (b: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }, c: THREE.Color): void => {
    const span = (lo: number, hi: number, base: number, n: number): [number, number] => {
      const need = Math.min(cell, hi - lo) * 0.4;
      return [
        Math.max(0, Math.floor((lo - base + need) / cell)),
        Math.min(n - 1, Math.ceil((hi - base - need) / cell) - 1),
      ];
    };
    const [x0, x1] = span(b.minX, b.maxX, area.minX, nx);
    const [y0, y1] = span(b.minY, b.maxY, FLOOR, ny);
    const [z0, z1] = span(b.minZ, b.maxZ, area.minZ, nz);
    for (let z = z0; z <= z1; z++) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = at(x, y, z);
          solid[i] = 1;
          alb[i * 3] = c.r;
          alb[i * 3 + 1] = c.g;
          alb[i * 3 + 2] = c.b;
        }
      }
    }
  };
  mark({ ...area, minY: FLOOR, maxY: 0.02 }, new THREE.Color(0.52, 0.44, 0.31));
  for (const b of solids) if (b.mat !== 'glass' && !b.unseen) mark(b, albedo(b));
  yield;

  /* --------------------------------------------- where the big light reaches */
  const lit = new Float32Array(N * 3);
  const dir = [0, 0, 0];
  const aim = (x: number, y: number, z: number): number => {
    const px = area.minX + (x + 0.5) * cell;
    const py = FLOOR + (y + 0.5) * cell;
    const pz = area.minZ + (z + 0.5) * cell;
    dir[0] = light.near ? light.from.x - px : light.from.x;
    dir[1] = light.near ? light.from.y - py : light.from.y;
    dir[2] = light.near ? light.from.z - pz : light.from.z;
    const d = Math.hypot(dir[0], dir[1], dir[2]);
    dir[0] /= d;
    dir[1] /= d;
    dir[2] /= d;
    return light.near ? d : Infinity;
  };
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const i = at(x, y, z);
        if (solid[i]) continue;
        const far = aim(x, y, z) / cell;
        let open = 1;
        for (let t = 1; t < far; t++) {
          const ax = Math.floor(x + 0.5 + dir[0] * t);
          const ay = Math.floor(y + 0.5 + dir[1] * t);
          const az = Math.floor(z + 0.5 + dir[2] * t);
          if (ay >= ny || ax < 0 || az < 0 || ax >= nx || az >= nz) break;
          if (ay < 0 || solid[at(ax, ay, az)]) {
            open = 0;
            break;
          }
        }
        // Kept as a direction-weighted amount, to be dotted with the face it hits.
        const power = light.near ? open / (far * cell) : open;
        lit[i * 3] = dir[0] * power;
        lit[i * 3 + 1] = dir[1] * power;
        lit[i * 3 + 2] = dir[2] * power;
      }
    }
    if (z % 8 === 7) yield;
  }

  /* ----------------------------------------------------------- the sweeps */
  /** Light from the passes so far: each one lets it bounce once more, deeper indoors. */
  let ambient = new Float32Array(N * 3);
  let next = new Float32Array(N * 3);
  const sh = [0, 1, 2, 3].map(() => new Float32Array(N * 3));
  const [cr, cg, cb] = light.color;
  const sky = [0, 0, 0];
  let cells = 0;
  const passes: [number, boolean][] = [[14, true], [14, true], [DIRECTIONS, false]];
  for (const [count, first] of passes) {
    const weight = (4 * Math.PI) / count;
    for (let k = 0; k < count; k++) {
      const wy = 1 - (2 * k + 1) / count;
      const r = Math.sqrt(1 - wy * wy);
      const phi = k * 2.399963 + 0.4;
      const w = [Math.cos(phi) * r, wy, Math.sin(phi) * r];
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
      light.sky(w[0], w[1], w[2], sky);
      const nm = dims[m];
      const nu = dims[u];
      const nv = dims[v];
      let prev = new Float32Array(nu * nv * 3);
      let cur = new Float32Array(nu * nv * 3);
      const y1 = 0.488603;
      for (let s = 0; s < nm; s++) {
        const c = fwd > 0 ? nm - 1 - s : s;
        const edge = s === 0;
        for (let b = 0; b < nv; b++) {
          for (let a = 0; a < nu; a++) {
            const i = c * stride[m] + a * stride[u] + b * stride[v];
            const o = (b * nu + a) * 3;
            if (solid[i]) {
              cur[o] = cur[o + 1] = cur[o + 2] = 0;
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
                R += sky[0] * f;
                G += sky[1] * f;
                B += sky[2] * f;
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
              const back = [stride[0] * (w[0] > 0 ? 1 : -1), stride[1] * (w[1] > 0 ? 1 : -1), stride[2] * (w[2] > 0 ? 1 : -1)];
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
            cur[o] = R;
            cur[o + 1] = G;
            cur[o + 2] = B;
            const n = i * 3;
            if (first) {
              next[n] += R / count;
              next[n + 1] += G / count;
              next[n + 2] += B / count;
            } else {
              const base = 0.282095 * weight;
              const cy = y1 * w[1] * weight;
              const cz = y1 * w[2] * weight;
              const cx = y1 * w[0] * weight;
              const [s0, s1, s2, s3] = sh;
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
        // Small slices: this also runs in the middle of a match.
        if ((cells += nu * nv) > 90000) {
          cells = 0;
          yield;
        }
      }
      yield;
    }
    if (first) {
      [ambient, next] = [next, ambient];
      next.fill(0);
    }
  }

  /* Give wall cells their neighbours' light, so reads beside a wall blend cleanly. */
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const i = at(x, y, z);
        if (!solid[i]) continue;
        let n = 0;
        const sum = new Float32Array(12);
        for (let c = 0; c < 27; c++) {
          const ax = x + (c % 3) - 1;
          const ay = y + (Math.floor(c / 3) % 3) - 1;
          const az = z + Math.floor(c / 9) - 1;
          if (ax < 0 || ay < 0 || az < 0 || ax >= nx || ay >= ny || az >= nz) continue;
          const j = at(ax, ay, az);
          if (solid[j]) continue;
          const f = 1 / (Math.abs(ax - x) + Math.abs(ay - y) + Math.abs(az - z));
          n += f;
          for (let q = 0; q < 12; q++) sum[q] += sh[q >> 2][j * 3 + (q & 3)] * (((q & 3) < 3) ? f : 0);
        }
        if (n === 0) continue;
        for (let q = 0; q < 12; q++) if ((q & 3) < 3) sh[q >> 2][i * 3 + (q & 3)] = (sum[q] / n) * CORNER;
      }
    }
    if (z % 8 === 7) yield;
  }

  /* ------------------------------------------------------------- textures */
  const half = THREE.DataUtils.toHalfFloat;
  const pack = function* (blocks: number, step: number): Generator<undefined, THREE.Data3DTexture> {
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
          for (let q = 0; q < 12; q++) {
            data[((((q >> 2) * (d + 2) + z) * h + y) * w + x) * 4 + (q & 3)] = half(v[q] / Math.max(1, n));
          }
        }
      }
      if (z % 8 === 7) yield;
    }
    const t = new THREE.Data3DTexture(data, w, h, (d + 2) * blocks);
    t.format = THREE.RGBAFormat;
    t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const texture = yield* pack(3, 1);
  yield;
  // The coarse copy, in the layout three expects (its last four blocks stay zero).
  const step = cell < 0.75 ? 2 : 1;
  const coarse = yield* pack(7, step);
  const res = new THREE.Vector3(Math.floor(nx / step), Math.floor(ny / step), Math.floor(nz / step));
  const min = new THREE.Vector3(area.minX, FLOOR, area.minZ);
  const probes = Object.assign(new THREE.HemisphereLight(0xffffff, 0xffffff, 1), {
    isLightProbeGrid: true,
    texture: coarse,
    resolution: res,
    boundingBox: new THREE.Box3(min, min.clone().addScaledVector(res, cell * step)),
    priority: 0,
  });
  return {
    texture,
    min,
    size: new THREE.Vector3(nx, ny, nz).multiplyScalar(cell),
    res: new THREE.Vector3(nx, ny, nz),
    probes,
    dispose: () => {
      texture.dispose();
      coarse.dispose();
    },
  };
}

export const lightVolumeSteps = sweep;

/** Reads the fine grid. Expects the uniforms from `volumeUniforms`. */
export const VOLUME_GLSL = /* glsl */ `
uniform highp sampler3D uVol;
uniform vec3 uVolMin;
uniform vec3 uVolSize;
uniform vec3 uVolRes;
uniform vec3 uFill;
vec3 volumeLight(vec3 p, vec3 n){
  vec3 cell = uVolSize / uVolRes;
  vec3 q = clamp((p + n * cell * .62 - uVolMin) / uVolSize, .5 / uVolRes, 1. - .5 / uVolRes);
  float d = 3. * (uVolRes.z + 2.);
  float z = q.z * uVolRes.z + 1.;
  vec4 a = textureLod(uVol, vec3(q.xy, z / d), 0.);
  vec4 b = textureLod(uVol, vec3(q.xy, (z + uVolRes.z + 2.) / d), 0.);
  vec4 c = textureLod(uVol, vec3(q.xy, (z + 2. * (uVolRes.z + 2.)) / d), 0.);
  vec3 e = a.xyz * .886227 + 1.023328 * (vec3(a.w, b.xy) * n.y + vec3(b.zw, c.x) * n.z + c.yzw * n.x);
  // Eyes adjust: no room is ever too dark to see somebody in.
  return max(e, a.xyz * .12) + uFill;
}`;

export const volumeUniforms = (): Record<string, THREE.IUniform> => ({
  uVol: { value: null },
  uVolMin: { value: new THREE.Vector3() },
  uVolSize: { value: new THREE.Vector3(1, 1, 1) },
  uVolRes: { value: new THREE.Vector3(1, 1, 1) },
  uFill: { value: new THREE.Vector3(0.27, 0.245, 0.22) },
});

export function bindVolume(u: Record<string, THREE.IUniform>, v: LightVolume): void {
  u.uVol.value = v.texture;
  u.uVolMin.value.copy(v.min);
  u.uVolSize.value.copy(v.size);
  u.uVolRes.value.copy(v.res);
}
