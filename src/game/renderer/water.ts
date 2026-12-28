/**
 * Pool and sea. One shader: small ripples, a bright path under the sun, the sky
 * in its reflections, and more of the floor showing the steeper you look down.
 * The light dancing on the pool floor is drawn by the floor itself.
 */
import * as THREE from '../three';
import { VOLUME_GLSL } from './light-volume';
import type { Surfaces } from './surfaces';

export interface Water {
  pool: THREE.MeshStandardMaterial;
  sea: THREE.MeshStandardMaterial;
  setMood: (burning: boolean) => void;
  dispose: () => void;
}

export function buildWater(surfaces: Surfaces): Water {
  const make = (open: boolean): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({ roughness: open ? 0.16 : 0.05, metalness: 0, transparent: !open, depthWrite: open, side: open ? THREE.FrontSide : THREE.DoubleSide });
    const own = { uRipple: { value: open ? 0.05 : 0.55 }, uSteep: { value: open ? 0.5 : 0.16 } };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, surfaces.uniforms, own);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vP;')
        .replace('#include <fog_vertex>', '#include <fog_vertex>\nvP = (modelMatrix * vec4(transformed, 1.)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vP;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uRipple;
uniform float uSteep;
uniform float uSkyLevel;
float swell(vec2 p){
  return texture2D(uNoise, p * .11 + vec2(.013, .021) * uTime).r * .6
       + texture2D(uNoise, p * .27 - vec2(.031, .012) * uTime).g * .3
       + texture2D(uNoise, p * .71 + vec2(-.04, .055) * uTime).b * .1;
}
${VOLUME_GLSL}`)
        .replace('#include <normal_fragment_begin>', `
vec2 wp = vP.xz * uRipple * 2.;
float wh = swell(wp);
float far = 1. / (1. + length(vViewPosition) * ${open ? '.006' : '.02'});
vec3 wn = normalize(vec3((wh - swell(wp + vec2(.06, 0.))) * uSteep * 30. * far, 1., (wh - swell(wp + vec2(0., .06))) * uSteep * 30. * far));
vec3 normal = normalize((viewMatrix * vec4(wn, 0.)).xyz);
vec3 nonPerturbedNormal = normal;
float look = clamp(dot(normalize(vViewPosition), normal), 0., 1.);
float mirror = .02 + .98 * pow(1. - look, 5.);
${open ? '' : 'diffuseColor.a = mix(.16, .94, mirror);'}`)
        .replace('#include <lights_fragment_maps>', `
vec3 sLight = ${open ? 'vec3(uSkyLevel)' : 'volumeLight(vP, wn)'};
#if defined( RE_IndirectDiffuse )
  irradiance = sLight;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(dot(sLight, vec3(.3, .5, .2)) / uSkyLevel, 0., 1.)${open ? '' : ' / max(.3, diffuseColor.a)'};
#endif`);
    };
    mat.customProgramCacheKey = () => (open ? 'estate-sea' : 'estate-pool');
    return mat;
  };
  const pool = make(false);
  const sea = make(true);
  return {
    pool,
    sea,
    setMood: (burning) => {
      pool.color.setHex(burning ? 0x1c5a63 : 0x2fa7b4);
      sea.color.setHex(burning ? 0x120b10 : 0x10495c);
    },
    dispose: () => {
      pool.dispose();
      sea.dispose();
    },
  };
}
