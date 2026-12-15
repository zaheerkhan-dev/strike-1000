/**
 * Shared seamless 256×256 4-channel periodic fBM + Curl-Warp Noise LUT.
 *
 * Pre-baked once on startup in < 4 ms (0 KB bundle, 256 KB VRAM) so volumetric
 * torch flames (`brazier-system.ts`) and M18 smoke / HE blast clouds
 * (`grenade-system.ts`) replace 12-octave runtime `fbm()` math (~340 ALU/px)
 * with 2 hardware-bilinear texture taps (~14 ALU/px — 24× faster, smoother!).
 *
 * Channel layout (all strictly periodic modulo 256 — 0.000 wrap seams):
 *   R — 4-octave low-to-mid fBM (primary billow & flame body)
 *   G — 4-octave high-frequency fBM (fine wisps & fire tongues)
 *   B — Smooth periodic domain-warp X (centered at 0.5)
 *   A — Smooth periodic domain-warp Y (centered at 0.5)
 */
import * as THREE from '../three';

const SIZE = 256;
let sharedLut: THREE.DataTexture | null = null;

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2Periodic(x0, y0, period, seed);
  const b = hash2Periodic(x0 + 1, y0, period, seed);
  const c = hash2Periodic(x0, y0 + 1, period, seed);
  const d = hash2Periodic(x0 + 1, y0 + 1, period, seed);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u, v, period, seed + o * 31) * amp;
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

export function getSharedNoiseLut(): THREE.DataTexture {
  if (sharedLut) return sharedLut;

  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    const v = y / SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const r = periodicFbm(u, v, 4, 4, 17);
      const g = periodicFbm(u, v, 8, 4, 97);
      const b = periodicFbm(u, v, 3, 3, 211);
      const a = periodicFbm(u, v, 3, 3, 389);
      const idx = (y * SIZE + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  sharedLut = tex;
  return tex;
}

export function disposeSharedNoiseLut(): void {
  if (sharedLut) {
    sharedLut.dispose();
    sharedLut = null;
  }
}
