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
 * The sums are done by `light-jobs.ts`, away from the game.
 *
 * The result is kept twice: a fine grid read by the map's own surfaces, and a
 * coarse one in three's light-probe format that lights everything else.
 */
import * as THREE from '../three';
import type { AABB } from '../types';
import type { lightJobs } from './light-jobs';
import type { Remote } from './off-thread';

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

/** Works out the soft light for these solids. The bigger the cell, the sooner it is done. */
export async function makeVolume(
  jobs: Remote<ReturnType<typeof lightJobs>>,
  solids: AABB[],
  albedo: (b: AABB) => THREE.Color,
  light: VolumeLight,
  area: VolumeBounds,
  cell: number,
): Promise<LightVolume> {
  const stood = solids.filter((b) => b.mat !== 'glass' && !b.unseen);
  const boxes = new Float32Array(stood.length * 9);
  stood.forEach((b, i) => {
    const c = albedo(b);
    boxes.set([b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ, c.r, c.g, c.b], i * 9);
  });
  const passes = [14, 14, DIRECTIONS];
  const sky: number[] = [];
  const rgb = [0, 0, 0];
  for (const count of passes) {
    for (let k = 0; k < count; k++) {
      const y = 1 - (2 * k + 1) / count;
      const r = Math.sqrt(1 - y * y);
      const phi = k * 2.399963 + 0.4;
      const x = Math.cos(phi) * r;
      const z = Math.sin(phi) * r;
      light.sky(x, y, z, rgb);
      sky.push(x, y, z, ...rgb);
    }
  }
  const step = cell < 0.75 ? 2 : 1;
  const { fine, coarse, res: [nx, ny, nz] } = await jobs.light({
    boxes, area: { ...area }, floor: FLOOR, cell, ground: [0.52, 0.44, 0.31], from: light.from.toArray(), near: light.near, color: light.color, passes, sky: Float32Array.from(sky), corner: CORNER, step,
  });
  const grid = (data: Uint16Array, blocks: number, by: number): THREE.Data3DTexture => {
    const t = new THREE.Data3DTexture(data, Math.floor(nx / by), Math.floor(ny / by), (Math.floor(nz / by) + 2) * blocks);
    t.format = THREE.RGBAFormat;
    t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const texture = grid(fine, 3, 1);
  const probe = grid(coarse, 7, step);
  const res = new THREE.Vector3(Math.floor(nx / step), Math.floor(ny / step), Math.floor(nz / step));
  const min = new THREE.Vector3(area.minX, FLOOR, area.minZ);
  const probes = Object.assign(new THREE.HemisphereLight(0xffffff, 0xffffff, 1), {
    isLightProbeGrid: true,
    texture: probe,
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
      probe.dispose();
    },
  };
}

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
