/**
 * The outdoor map's one material: every wall, floor and prop in a single draw.
 *
 * Seventeen painted surfaces sit in a texture array, and each vertex carries
 * the number of the one it wants. Textures are laid on by world position, so
 * they line up across boxes and need no unwrapping. The same shader rounds off
 * box edges, wets the pool side, throws moving light through the water, mows
 * stripes into the lawn, and burns everything once the bomb has gone off.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import { SIREN_MAST } from '../map/spread';
import { getFile } from './files';
import { lightJobs } from './light-jobs';
import { bindVolume, VOLUME_GLSL, volumeUniforms, type LightVolume } from './light-volume';
import type { Remote } from './off-thread';
import type { PerfProfile } from './perf-config';

/** Layer numbers, in the order `scripts/map/bake-surfaces.py` paints them. */
export const SURF = {
  paving: 0, stucco: 1, ashlar: 2, mosaic: 3, lawn: 4, decking: 5, rooftile: 6, rock: 7,
  asphalt: 8, sand: 9, marble: 10, path: 11, paint: 12, fabric: 13, timber: 14, leaves: 15, concrete: 16,
} as const;
/** Added to a layer to turn its texture a quarter: grain running up a post. */
export const TURNED = 32;
/** Added to a layer to make it glow by its own colour: lamps, embers, screens. */
export const GLOWING = 64;
/** Added to paint to make it glass; with `TURNED` as well, bare metal. */
export const SHINY = 128;

/** Metres one repeat covers, and a rough average colour to stand in while loading. */
const LAYERS: [size: number, average: number][] = [
  [2.4, 0xcbb795], [2.6, 0xe6dbc7], [2.2, 0xc3ae8b], [1.2, 0x4fb0bd], [1.5, 0x557f2f], [1.7, 0x8d6c49],
  [1.8, 0xa85d3e], [3.6, 0xa59478], [1.6, 0x4a4c51], [2.8, 0xd4bd8a], [2.4, 0xe8e3da], [2, 0xae9669],
  [1.6, 0xf2f2f2], [0.5, 0xe2e2e2], [1.1, 0xb5a190], [1.1, 0x35521f], [2.4, 0x96928a],
];

/** Tileable soft noise in four independent channels, shared by wind, water and dirt. */
export function noiseTexture(): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  let seed = 9176;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let c = 0; c < 4; c++) {
    const sum = new Float32Array(S * S);
    let amp = 1;
    for (let cells = 4; cells <= 64; cells *= 2) {
      const g = Float32Array.from({ length: cells * cells }, rnd);
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const fx = (x / S) * cells;
          const fy = (y / S) * cells;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          const u = (fx - ix) ** 2 * (3 - 2 * (fx - ix));
          const v = (fy - iy) ** 2 * (3 - 2 * (fy - iy));
          const p = (a: number, b: number): number => g[((iy + b) % cells) * cells + ((ix + a) % cells)];
          sum[y * S + x] += amp * ((p(0, 0) * (1 - u) + p(1, 0) * u) * (1 - v) + (p(0, 1) * (1 - u) + p(1, 1) * u) * v);
        }
      }
      amp *= 0.55;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of sum) {
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    for (let i = 0; i < S * S; i++) data[i * 4 + c] = ((sum[i] - lo) / (hi - lo)) * 255;
  }
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const fine = (profile: PerfProfile): boolean => profile.id === 'ultra' || profile.id === 'high';

const sheet = (name: string): string => `${import.meta.env.BASE_URL}textures/estate/surfaces-${name}.webp`;
/** Half-size sheets, a third of the download: everybody starts with these. */
export const FIRST_SHEETS = [sheet('color-half'), sheet('detail-half')] as const;
/** Full-size ones, for faster machines, if they come before the match begins. */
export const fineSheets = (profile: PerfProfile): string[] => (fine(profile) ? [sheet('color'), sheet('detail')] : []);

/**
 * A texture array that starts as flat colours, a promise of it filled in from its
 * first sheet, and one of the better sheet having been tried.
 */
function layerArray(
  jobs: Remote<ReturnType<typeof lightJobs>>,
  gone: () => boolean,
  /** The match has begun: too late to swap anything this big without a hitch. */
  begun: () => boolean,
  url: string,
  better: string | undefined,
  anisotropy: number,
  srgb: boolean,
  flat: (i: number) => number,
): [THREE.DataArrayTexture, Promise<void>, Promise<void>] {
  const count = LAYERS.length;
  const start = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const c = flat(i);
    start.set([(c >> 16) & 255, (c >> 8) & 255, c & 255, 255], i * 4);
  }
  const t = new THREE.DataArrayTexture(start, 1, 1, count);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  const load = async (from: string, size: number, late: () => boolean): Promise<void> => {
    const file = await getFile(from);
    if (late()) return;
    // A browser that cannot draw over there can still do it here.
    const data = await jobs.layers(file, count, size).catch(() => lightJobs().layers(file, count, size));
    if (late()) return;
    // Its storage was sized for the stand-in, so let go of that first.
    t.dispose();
    t.image = { data, width: size, height: size, depth: count };
    t.needsUpdate = true;
  };
  const warn = (err: unknown): void => console.warn('[surfaces]', err);
  const first = load(url, 512, gone).catch(warn);
  return [t, first, first.then(() => (better ? load(better, 1024, () => gone() || begun()) : undefined)).catch(warn)];
}

export interface Surfaces {
  material: THREE.MeshStandardMaterial;
  noise: THREE.DataTexture;
  /** Resolves once the real pictures are in, and `done` when no more will come. */
  ready: Promise<unknown>;
  done: Promise<unknown>;
  /** The match begins: keep the pictures we have. */
  begin: () => void;
  /** Shared with grass and water, so all three agree on wind, time and fire. */
  uniforms: Record<string, THREE.IUniform>;
  setVolume: (v: LightVolume) => void;
  dispose: () => void;
}

const GLSL_COMMON = /* glsl */ `
varying vec3 vP;
varying vec3 vWN;
varying float vSurf;
varying vec4 vEdge;
uniform mediump sampler2DArray uSurfColor;
uniform mediump sampler2DArray uSurfDetail;
uniform sampler2D uNoise;
uniform float uSize[${LAYERS.length}];
uniform vec4 uPool;
uniform float uWater;
uniform float uBurn;
uniform float uTime;
uniform float uNight;
uniform vec3 uFlare;
/** The siren's red beam: angle and strength. */
uniform vec2 uSweep;
uniform float uEmber;
uniform vec3 uBlast;
uniform float uSkyLevel;
vec3 sN;
float sRough;
vec3 sGlow;
vec3 sLight;
float sMetal;
vec4 sDirt;
float caustic(vec2 p){
  p = mod(p, 6.28318) - 250.;
  vec2 i = p; float c = 1.;
  for (int n = 0; n < 4; n++){
    float t = uTime * .55 * (1. - 3.5 / float(n + 1));
    i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1. / length(vec2(p.x / (sin(i.x + t) * 200.), p.y / (cos(i.y + t) * 200.)));
  }
  c = 1.17 - pow(c / 4., 1.4);
  return min(pow(abs(c), 8.), 1.);
}
`;

const GLSL_SURFACE = /* glsl */ `
{
  vec3 n = normalize(vWN) * faceDirection;
  float code = floor(vSurf + .5);
  sGlow = vec3(0.);
  sMetal = 0.;
  sDirt = vec4(0.);
  bool shiny = code >= 127.5; if (shiny) code -= 128.;
  bool glowing = code >= 63.5; if (glowing) code -= 64.;
  bool turned = code >= 31.5; if (turned) code -= 32.;
  int layer = int(code + .5);
  float dPool = max(max(uPool.x - vP.x, vP.x - uPool.y), max(uPool.z - vP.z, vP.z - uPool.w));
  float garden = ${LIFT.toFixed(1)};
  if (dPool < .03 && layer != 12 && !glowing) {
    if (vP.y < garden - .3) layer = 3;
    else if (vP.y < garden + .01 && abs(n.y) < .5) layer = 10;
  }
  float size = uSize[layer];
  vec3 a = abs(n), T, B;
  vec2 uv;
  vec3 dx = dFdx(vP), dy = dFdy(vP);
  vec2 gx, gy;
  if (a.y >= max(a.x, a.z)) { uv = vP.xz; gx = dx.xz; gy = dy.xz; T = vec3(1., 0., 0.); B = vec3(0., 0., 1.); }
  else if (a.x > a.z) { uv = vec2(vP.z, ${LIFT.toFixed(1)} - vP.y); gx = vec2(dx.z, -dx.y); gy = vec2(dy.z, -dy.y); T = vec3(0., 0., 1.); B = vec3(0., -1., 0.); }
  else { uv = vec2(vP.x, ${LIFT.toFixed(1)} - vP.y); gx = vec2(dx.x, -dx.y); gy = vec2(dy.x, -dy.y); T = vec3(1., 0., 0.); B = vec3(0., -1., 0.); }
  if (turned) { uv = uv.yx; gx = gx.yx; gy = gy.yx; vec3 s = T; T = B; B = s; }
  vec3 at = vec3(uv / size, float(layer));
  vec4 tex = textureGrad(uSurfColor, at, gx / size, gy / size);
  vec3 det = textureGrad(uSurfDetail, at, gx / size, gy / size).xyz;
  vec2 bump = det.xy * 2. - 1.;
  sRough = det.z;
  vec3 col = tex.rgb;

  // Slow drifts of tone, so a big wall never looks like wallpaper.
  vec4 big = texture2D(uNoise, uv * .031 + .17);
  vec4 mid = texture2D(uNoise, uv * .13 + big.xy * .1);
  col *= .82 + big.r * .22 + mid.g * .14;
#ifndef LITE
  // Rain and dust: walls darken towards their foot and streak from the top.
  if (a.y < .5 && layer != 12 && layer != 13 && !shiny) {
    float streak = texture2D(uNoise, vec2(uv.x * .55, uv.y * .02)).b;
    col *= 1. - .16 * smoothstep(.5, .85, streak);
  }
#endif
  // Leaves let light through, so they are brighter than the painted sheet.
  if (layer == 15) col = mix(vec3(.1, .18, .035), col, .5) * 2.3;
  if (layer == 4) {
    // Mowing stripes, one and a half metres wide.
    float s = smoothstep(-.12, .12, sin((vP.x + big.g * .3) * 2.0944));
    col *= mix(vec3(.84, .88, .8), vec3(1.12, 1.1, 1.), s);
    col = mix(col, vec3(.33, .25, .15), smoothstep(.72, .9, mid.r) * .55);
  }

  // Box edges catch the light and lose their paint.
  vec4 e = vEdge;
  float near = min(min(e.x, e.z), min(e.y, e.w));
  float wear = 1. - smoothstep(.0, .03 + mid.b * .035, near);
  vec2 lean = vec2(step(e.z, e.x) * (1. - smoothstep(0., .035, e.z)) - step(e.x, e.z) * (1. - smoothstep(0., .035, e.x)),
                   step(e.w, e.y) * (1. - smoothstep(0., .035, e.w)) - step(e.y, e.w) * (1. - smoothstep(0., .035, e.y)));
  bump += lean * .75;
  col *= 1. + wear * .16;

  float wetRing = 0.;
  if (uWater > 0.) {
    // Splashed stone around the pool, with footprints leading off it.
    wetRing = (1. - smoothstep(.1, 1.1, dPool + mid.r * 1.3 - .2)) * step(garden - .2, vP.y) * step(.5, n.y) * step(-.02, dPool) * (1. - uBurn);
    col *= 1. - .42 * wetRing;
    sRough = mix(sRough, .08, wetRing * .9);
    bump *= 1. - .7 * wetRing;
    if (dPool < .04 && vP.y < uWater) {
      float deep = uWater - vP.y;
#ifdef LITE
      float net = mid.r * .5;
#else
      float net = caustic(vP.xz * 2.3 + vP.y * 1.7);
#endif
      col *= mix(vec3(1.), vec3(.42, .84, .9), clamp(deep * 1.9, 0., 1.));
      col *= .8 + net * (n.y > .3 ? 2.1 : 1.1);
      sRough = .5;
    } else if (dPool < .04 && vP.y < garden) {
#ifdef LITE
      float net = 0.;
#else
      float net = caustic(vec2(vP.x + vP.z, vP.y * 1.4) * 2.);
#endif
      col *= 1. + net * .5 * (1. - uBurn);
    }
  }

  if (uBurn > 0.) {
    // Soot thrown outwards in streaks from the crater, thinning with distance.
    vec2 away = vP.xz - uBlast.xz;
    float r = length(away);
    float ang = atan(away.y, away.x);
    float fan = texture2D(uNoise, vec2(ang * 1.27, r * .012)).r * .6 + texture2D(uNoise, vec2(ang * 5.1, r * .03 + .4)).g * .4;
    float faces = .55 + .45 * clamp(dot(n, normalize(uBlast - vP)), 0., 1.);
    float soot = clamp((1.25 - r * .036 + (fan - .5) * 1.5 + (mid.a - .5) * .5) * faces, 0., .93) * uBurn;
    bool organic = layer == 4 || layer == 5 || layer == 14 || layer == 15 || layer == 13;
    vec3 ash = organic ? vec3(.045, .036, .03) : col * vec3(.2, .165, .14);
    col = mix(col, ash, organic ? smoothstep(.1, .62, soot) : soot);
    sRough = mix(sRough, .92, soot);
    // Whatever can burn still has a glowing edge.
    float ember = 0.;
    if (organic) {
      float f = texture2D(uNoise, uv * .42).b * .7 + tex.g * .22;
      ember = smoothstep(.035, .0, abs(f - .47)) * smoothstep(.25, .6, soot) * smoothstep(.42, .7, big.a);
    } else {
      float f = texture2D(uNoise, uv * .21 + .3).r;
      float split = smoothstep(.013, .0, abs(f - .5)) * smoothstep(.35, .8, soot);
      col *= 1. - .85 * split;
      bump += (split > .05 ? .35 : 0.) * vec2(dFdx(f), dFdy(f)) * 20.;
    }
    sGlow += vec3(3.4, .62, .07) * ember * (.8 + .2 * sin(uTime * 1.7 + big.r * 20.)) * uEmber;
  }

  if (shiny) {
    if (turned) {
      // chrome and steel
      sMetal = .88;
      sRough = .24 + mid.g * .16;
      bump *= .25;
    } else {
      // glass: dark, glossy, with the sky in it
      col = vec3(1.);
      sMetal = .3;
      sRough = .045;
      bump *= .08;
    }
  }
#ifndef LITE
  // Weather on paint and rubber: road dust, rain tracks, chips, rust.
  if ((layer == 12 || layer == 13) && !glowing && (!shiny || turned)) {
    float ground = vP.y > garden - .3 ? garden : garden - 2.6;
    float up = vP.y - ground;
    vec4 grit = texture2D(uNoise, uv * .83 + .31);
    vec4 fine = texture2D(uNoise, uv * 3.7);
    // white cloth indoors stays clean
    float takes = layer == 12 ? 1. : 1. - smoothstep(.15, .5, dot(vColor.rgb, vec3(.33)));
    float dust = smoothstep(.95, .05, up + (grit.r - .5) * .9 + (fine.g - .5) * .3) * step(-.2, up) * takes;
    sDirt = vec4(.16, .115, .07, dust * .62);
    sRough = mix(sRough, .92, dust * .8);
    if (layer == 12 && !shiny) {
      float side = 1. - smoothstep(.3, .7, a.y);
      float run = texture2D(uNoise, vec2(uv.x * 1.9, uv.y * .09)).b;
      col *= 1. - .2 * smoothstep(.52, .82, run) * side;
      col *= .9 + grit.g * .2;
      float chip = smoothstep(.74, .8, texture2D(uNoise, uv * 1.9 + .7).a) * smoothstep(.56, .72, big.g + (fine.r - .5) * .3);
      sDirt = vec4(mix(sDirt.rgb, vec3(.09, .035, .012), chip), max(sDirt.a, chip * .85));
      sRough = mix(sRough, .85, chip);
      sRough = clamp(sRough + (grit.b - .5) * .3, .2, 1.);
      // panels that have been knocked about catch the light unevenly
      bump += (texture2D(uNoise, uv * .9).rg - .5) * .09;
    }
  }
#endif

  diffuseColor.rgb *= col;
  if (glowing) sGlow += diffuseColor.rgb * vColor.rgb * 3.;
  sN = normalize(T * bump.x + B * bump.y + n * sqrt(max(.05, 1. - dot(bump, bump))));
  sLight = volumeLight(vP, normalize(mix(n, sN, .8)));

  if (uSweep.y > 0.) {
    float beam = pow(max(0., cos(atan(vP.z + ${(-SIREN_MAST.z).toFixed(2)}, vP.x + ${(-SIREN_MAST.x).toFixed(2)}) - uSweep.x)), 30.);
    sLight += vec3(.85, .03, .01) * beam * uSweep.y * (.4 + .6 * max(n.y, 0.));
  }

  if (uNight > .5) {
    float quiet = 1. - uBurn;
    // The air this face looks into: indoors is lit warm, so windows glow from outside.
    vec3 air = vP + n * .35;
    float house = step(abs(air.x), 12.45) * step(-21.45, air.z) * step(air.z, -4.6) * step(air.y, 9.8);
    sLight += vec3(.7, .43, .19) * house * quiet;
    sLight += vec3(.03, .36, .44) * exp(-max(dPool, 0.) * .55) * step(vP.y, garden + 2.5) * (1. - house) * quiet;
    if (dPool < .04 && vP.y < uWater) sGlow += diffuseColor.rgb * vec3(.2, 1.3, 1.6) * quiet;
    // Warm pools under the strings of bulbs.
    float line = min(min(abs(air.z - 2.5), abs(air.z - 15.5)), abs(air.z + 4.2));
    sLight += vec3(.5, .29, .11) * exp(-line * line * .14) * step(abs(air.x), 11.5) * step(vP.y, garden + 3.6) * (1. - house) * quiet;
    sLight += uFlare * (1. - house) * (.45 + .55 * max(n.y, 0.));
  }
}
`;

const GLSL_LIGHT = /* glsl */ `
#if defined( RE_IndirectDiffuse )
  irradiance = sLight;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  // Indoors there is no sky to reflect.
  float open = clamp(dot(sLight, vec3(.3, .5, .2)) / uSkyLevel, 0., 1.);
  radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * open;
#endif
`;

/** Leaves stir with the same gusts as the grass, more the higher they hang. */
const GLSL_SWAY = /* glsl */ `
#include <begin_vertex>
if (aSurf > 14.5 && aSurf < 15.5) {
  float gust = textureLod(uNoise, position.xz * .045 + vec2(.05, .16) * uTime * .55, 0.).r;
  float shake = textureLod(uNoise, position.xz * .9 + uTime * .11, 0.).g - .5;
  float loose = uWind * (.5 + max(0., position.y - ${LIFT.toFixed(1)}) * .55);
  transformed += vec3(-.25 * gust + shake * .5, shake * .3, -.7 * gust) * loose * .07;
}`;

export function buildSurfaces(jobs: Remote<ReturnType<typeof lightJobs>>, profile: PerfProfile, maxAnisotropy: number, pool: THREE.Vector4, blast: { x: number; z: number }): Surfaces {
  let disposed = false;
  const gone = (): boolean => disposed;
  let begun = false;
  const late = (): boolean => begun;
  const anisotropy = Math.min(maxAnisotropy, profile.lite ? 1 : profile.id === 'turbo' ? 2 : profile.id === 'balanced' ? 4 : 8);
  const [fineColor, fineDetail] = fineSheets(profile);
  const [color, colorIn, colorDone] = layerArray(jobs, gone, late, FIRST_SHEETS[0], fineColor, anisotropy, true, (i) => LAYERS[i][1]);
  const [detail, detailIn, detailDone] = layerArray(jobs, gone, late, FIRST_SHEETS[1], fineDetail, anisotropy, false, () => 0x8080c0);
  const noise = noiseTexture();
  const uniforms: Record<string, THREE.IUniform> = {
    ...volumeUniforms(),
    uSurfColor: { value: color },
    uSurfDetail: { value: detail },
    uNoise: { value: noise },
    uSize: { value: LAYERS.map((l) => l[0]) },
    uPool: { value: pool },
    uWater: { value: 0 },
    uBurn: { value: 0 },
    uNight: { value: 0 },
    uFlare: { value: new THREE.Vector3() },
    uSweep: { value: new THREE.Vector2() },
    uEmber: { value: 1 },
    uTime: { value: 0 },
    uWind: { value: 0.35 },
    uBlast: { value: new THREE.Vector3(blast.x, LIFT + 15.5, blast.z) },
    uSkyLevel: { value: 2 },
  };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSurf;\nattribute vec4 aEdge;\nvarying vec3 vP;\nvarying vec3 vWN;\nvarying float vSurf;\nvarying vec4 vEdge;\nuniform sampler2D uNoise;\nuniform float uTime;\nuniform float uWind;')
      .replace('#include <begin_vertex>', GLSL_SWAY)
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvP = (modelMatrix * vec4(transformed, 1.)).xyz;\nvWN = mat3(modelMatrix) * objectNormal;\nvSurf = aSurf;\nvEdge = aEdge;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\n${VOLUME_GLSL}`)
      .replace('#include <map_fragment>', `float faceDirection = gl_FrontFacing || abs(vSurf - 15.) < .5 ? 1. : -1.;\n${GLSL_SURFACE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, sDirt.rgb, sDirt.a);')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sMetal;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(sN, 0.)).xyz);\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += sGlow;')
      .replace('#include <lights_fragment_maps>', GLSL_LIGHT);
  };
  if (profile.lite) material.defines = { ...material.defines, LITE: '' };
  material.customProgramCacheKey = () => (profile.lite ? 'estate-surfaces-lite' : 'estate-surfaces');
  return {
    material,
    noise,
    uniforms,
    ready: Promise.all([colorIn, detailIn]),
    done: Promise.all([colorDone, detailDone]),
    begin: () => {
      begun = true;
    },
    setVolume: (v) => bindVolume(uniforms, v),
    dispose: () => {
      disposed = true;
      material.dispose();
      color.dispose();
      detail.dispose();
      noise.dispose();
    },
  };
}
