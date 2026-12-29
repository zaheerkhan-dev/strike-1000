/**
 * Grass: real blades around the camera, a painted lawn beyond them.
 *
 * A fixed patch of tufts travels with the player. Each tuft wraps to the
 * nearest repeat of its own spot, so blades never slide, and a mask made from
 * the map says where grass grows. Two draws, whatever the size of the garden.
 *
 * Grass is 10 to 15 cm tall on every setting, so nobody can hide in it and
 * lower settings give nothing away.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import type { MapDef } from '../map/map-def';
import { seeded } from './bomb-visuals';
import type { PerfProfile } from './perf-config';
import { VOLUME_GLSL } from './light-volume';
import type { Surfaces } from './surfaces';

interface Ring {
  /** Metres the patch reaches ahead of the camera. */
  reach: number;
  tufts: number;
  blades: number;
  segments: number;
  width: number;
}

/** For phones that struggle: enough to say that this is a lawn. */
const LITE: Ring[] = [{ reach: 4, tufts: 5, blades: 4, segments: 1, width: 0.02 }];
const RINGS: Record<PerfProfile['id'], Ring[]> = {
  ultra: [{ reach: 9, tufts: 30, blades: 9, segments: 3, width: 0.008 }, { reach: 30, tufts: 9, blades: 5, segments: 1, width: 0.02 }],
  high: [{ reach: 7, tufts: 22, blades: 9, segments: 2, width: 0.009 }, { reach: 18, tufts: 11, blades: 5, segments: 1, width: 0.018 }],
  balanced: [{ reach: 5, tufts: 20, blades: 8, segments: 2, width: 0.01 }, { reach: 10, tufts: 9, blades: 4, segments: 1, width: 0.02 }],
  turbo: [{ reach: 6, tufts: 7, blades: 5, segments: 1, width: 0.018 }],
};
/** Mask pixels per metre. */
const PX = 4;

function tuftGeometry(ring: Ring, seed: number): THREE.InstancedBufferGeometry {
  const r = seeded(seed);
  const pos: number[] = [];
  const blade: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < ring.blades; b++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.15;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const face = r() * Math.PI * 2;
    const tall = 0.62 + r() * 0.38;
    const tone = r();
    const first = pos.length / 3;
    for (let s = 0; s <= ring.segments; s++) {
      const t = s / ring.segments;
      const w = ring.width * (1 - t * t * 0.9);
      const sides = s === ring.segments ? [0] : [-1, 1];
      for (const side of sides) {
        pos.push(x + Math.cos(face) * w * side, t * tall, z + Math.sin(face) * w * side);
        blade.push(-Math.sin(face), Math.cos(face), t, tone);
      }
    }
    for (let s = 0; s < ring.segments; s++) {
      const k = first + s * 2;
      if (s === ring.segments - 1) index.push(k, k + 1, k + 2);
      else index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
  g.setIndex(index);
  const tile = ring.reach * 2;
  const n = Math.round(Math.sqrt(tile * tile * ring.tufts));
  const spot = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    spot[i * 4] = (((i % n) + r()) / n) * tile;
    spot[i * 4 + 1] = ((Math.floor(i / n) + r()) / n) * tile;
    spot[i * 4 + 2] = r();
    spot[i * 4 + 3] = r();
  }
  g.setAttribute('aSpot', new THREE.InstancedBufferAttribute(spot, 4));
  g.instanceCount = n * n;
  return g;
}

/** Red: mown lawn. Green: wild grass by the cliff, along walls and round wrecks. */
function growthMask(def: MapDef, kind: (x: number, z: number) => 'lawn' | 'wild' | 'none'): THREE.DataTexture {
  const b = def.meta.bounds;
  const w = Math.round((b.maxX - b.minX) * PX);
  const h = Math.round((b.maxZ - b.minZ) * PX);
  const lawn = new Float32Array(w * h);
  const wild = new Float32Array(w * h);
  const taken = new Uint8Array(w * h);
  const each = (x0: number, x1: number, z0: number, z1: number, fn: (i: number, x: number, z: number) => void): void => {
    for (let j = Math.max(0, Math.floor((z0 - b.minZ) * PX)); j < Math.min(h, Math.ceil((z1 - b.minZ) * PX)); j++) {
      for (let i = Math.max(0, Math.floor((x0 - b.minX) * PX)); i < Math.min(w, Math.ceil((x1 - b.minX) * PX)); i++) {
        fn(j * w + i, b.minX + (i + 0.5) / PX, b.minZ + (j + 0.5) / PX);
      }
    }
  };
  for (const s of def.solids) {
    if (s.name !== 'ground') continue;
    each(s.minX, s.maxX, s.minZ, s.maxZ, (i, x, z) => {
      const k = kind(x, z);
      if (k === 'lawn') lawn[i] = 1;
      if (k === 'wild') wild[i] = 0.34;
    });
  }
  for (const s of def.solids) {
    if (s.name === 'ground' || s.minY > LIFT + 0.3 || s.maxY < LIFT + 0.05) continue;
    // Nobody mows right up to a wall or under a wreck: it grows ragged there.
    each(s.minX - 0.3, s.maxX + 0.3, s.minZ - 0.3, s.maxZ + 0.3, (i) => {
      if (lawn[i] > 0) wild[i] = 0.9;
      else if (wild[i] > 0) wild[i] = 0.85;
    });
    each(s.minX, s.maxX, s.minZ, s.maxZ, (i) => {
      taken[i] = 1;
    });
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = taken[i] ? 0 : lawn[i] * 255;
    data[i * 4 + 1] = taken[i] ? 0 : wild[i] * 255;
  }
  const t = new THREE.DataTexture(data, w, h);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const VERT_HEAD = /* glsl */ `
attribute vec4 aBlade;
attribute vec4 aSpot;
uniform vec4 uMid;
uniform float uReach;
uniform float uInner;
uniform sampler2D uMask;
uniform vec4 uArea;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uWind;
uniform float uLaid;
uniform float uBurn;
uniform vec3 uBlast;
varying vec3 vCol;
varying vec3 vAmb;
varying float vTip;
varying float vHot;
${VOLUME_GLSL}
`;

const VERT_BODY = /* glsl */ `
vec3 transformed;
{
  vec2 cam = uMid.xy;
  float tile = uReach * 2.;
  vec2 at = aSpot.xy + tile * floor((cam - aSpot.xy) / tile + .5);
  vec4 grow = textureLod(uMask, (at - uArea.xy) / uArea.zw, 0.);
  vec4 big = textureLod(uNoise, at * .031 + .17, 0.);
  vec4 mid = textureLod(uNoise, at * .13 + big.xy * .1, 0.);
  float d = distance(at, cam);
  float keep = step(aSpot.z, max(grow.r, grow.g * (.35 + mid.g)));
  // Bare earth where the ground texture shows it.
  keep *= step(aSpot.w, 1.25 - smoothstep(.68, .86, mid.r) * 1.1);
  float wildness = grow.g > .1 ? 1. : 0.;
  keep *= smoothstep(uReach, uReach * .8, d) * (uInner > 0. ? smoothstep(uInner * .72, uInner * .95, distance(at, uMid.zw)) : 1.);

  float height = mix(.105, .15, wildness) * (.75 + aSpot.w * .45) * position.y;
  vec2 out2 = at - uBlast.xz;
  float r = length(out2);
  float soot = clamp(1.12 - r * .034 + (mid.a - .5) * .9, 0., 1.) * uBurn;
  float gone = smoothstep(.62, .85, soot + (aSpot.z - .5) * .25);
  height *= keep * (1. - gone * .82) * (1. - soot * .35);

  float t2 = aBlade.z * aBlade.z;
  vec2 lean = (vec2(cos(aSpot.w * 40.), sin(aSpot.w * 40.)) * .3 + aBlade.xy * (aBlade.w - .4) * .55) * (.6 + wildness * .7);
  // Gusts roll in from the sea as moving patches.
  float gust = textureLod(uNoise, at * .045 + vec2(.05, .16) * uTime * .55, 0.).r;
  float flutter = sin(uTime * 7. + aSpot.z * 30. + at.x * 2.) * .12;
  lean += vec2(-.28, -1.) * uWind * (gust * gust * 1.5 + flutter * gust);
  // Flattened by the blast, and still lying the way it threw them.
  lean = mix(lean, out2 / max(r, .1) * (1.5 - r * .02), uLaid * (.72 + aSpot.z * .28));
  float bend = length(lean);
  vec2 dir = lean / max(bend, .001);
  float sway = bend * t2 * height;
  transformed = vec3(at.x, ${LIFT.toFixed(2)}, at.y) + vec3(position.x, 0., position.z) * (keep > 0. ? 1. : 0.);
  transformed.xz += dir * sway;
  transformed.y += height * (1. - .32 * min(1.2, bend) * t2) - .004;

  float stripe = smoothstep(-.12, .12, sin((at.x + big.g * .3) * 2.0944)) * (1. - wildness);
  vec3 young = mix(vec3(.105, .215, .028), vec3(.19, .31, .05), aBlade.w);
  vec3 old = mix(vec3(.17, .21, .05), vec3(.42, .36, .13), aBlade.w * aBlade.w);
  vec3 c = mix(young, old, clamp(wildness * .6 * aSpot.z + smoothstep(.55, .8, mid.r) * .45, 0., 1.));
  c *= mix(.86, 1.16, stripe) * (.82 + big.r * .3);
  c = mix(c * .32, c * 1.25, aBlade.z);
  vHot = smoothstep(.45, .6, soot) * smoothstep(.75, .55, soot) * step(.72, aSpot.w) * aBlade.z;
  vCol = mix(c, vec3(.02, .016, .013), smoothstep(.12, .5, soot + aBlade.z * .15 * uBurn));
  vTip = aBlade.z;
  vAmb = volumeLight(transformed, vec3(0., 1., 0.));
}
`;

export interface Grass {
  group: THREE.Group;
  uniforms: Record<string, THREE.IUniform>;
  setMap: (def: MapDef) => void;
  update: (camX: number, camZ: number, fwdX: number, fwdZ: number) => void;
  dispose: () => void;
}

export function buildGrass(profile: PerfProfile, surfaces: Surfaces, kind: (x: number, z: number) => 'lawn' | 'wild' | 'none'): Grass {
  const group = new THREE.Group();
  group.name = 'grass';
  const rings = profile.lite ? LITE : RINGS[profile.id];
  const masks = new Map<boolean, THREE.DataTexture>();
  const shared: Record<string, THREE.IUniform> = {
    uMask: { value: null },
    uArea: { value: new THREE.Vector4() },
    uLaid: { value: 0 },
  };
  const mids: THREE.Vector4[] = [];
  const parts = rings.map((ring, i) => {
    const mid = new THREE.Vector4();
    mids.push(mid);
    const own = { uMid: { value: mid }, uReach: { value: ring.reach }, uInner: { value: i > 0 ? rings[0].reach : 0 } };
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, surfaces.uniforms, shared, own);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
        .replace('#include <begin_vertex>', VERT_BODY);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCol;\nvarying vec3 vAmb;\nvarying float vTip;\nvarying float vHot;')
        .replace('#include <map_fragment>', 'diffuseColor.rgb = vCol;')
        // Lit as one soft surface: blades facing away must not go dark.
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz); vec3 nonPerturbedNormal = normal;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vec3(3., .5, .06) * vHot;')
        .replace('#include <lights_fragment_maps>', 'irradiance = vAmb;\nreflectedLight.directDiffuse *= 1. + vTip * .55;');
    };
    mat.customProgramCacheKey = () => 'estate-grass';
    const mesh = new THREE.Mesh(tuftGeometry(ring, 500 + i), mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  });
  return {
    group,
    uniforms: shared,
    setMap: (def) => {
      const burnt = def.stage > 0;
      let mask = masks.get(burnt);
      if (!mask) masks.set(burnt, (mask = growthMask(def, kind)));
      const b = def.meta.bounds;
      shared.uMask.value = mask;
      (shared.uArea.value as THREE.Vector4).set(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
    },
    update: (camX, camZ, fwdX, fwdZ) => {
      const len = Math.hypot(fwdX, fwdZ) || 1;
      const ahead = (reach: number): number => (reach * 0.62) / len;
      for (let i = 0; i < mids.length; i++) {
        const a = ahead(rings[i].reach);
        const n = ahead(rings[0].reach);
        mids[i].set(camX + fwdX * a, camZ + fwdZ * a, camX + fwdX * n, camZ + fwdZ * n);
      }
    },
    dispose: () => {
      for (const p of parts) {
        p.geometry.dispose();
        (p.material as THREE.Material).dispose();
      }
      for (const m of masks.values()) m.dispose();
    },
  };
}
