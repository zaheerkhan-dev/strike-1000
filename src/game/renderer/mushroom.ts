/**
 * The bomb's cloud. It bursts as a ball, then the top rolls out into a cap over
 * a rising stem. One surface, spun round a profile that bends from the first
 * shape into the second, lumped like cauliflower by noise that keeps rolling
 * outwards and under. Dark crust, fire in the cracks and under the brim.
 */
import * as THREE from '../three';
import { getSharedNoiseLut } from './noise-lut';

/** Half of the finished cloud, from the top down: distance from the middle, height. One unit is the fireball's radius. */
const CLOUD: [number, number][] = [
  [0, 1.52], [0.36, 1.5], [0.74, 1.38], [1.08, 1.14], [1.31, 0.8], [1.38, 0.44], [1.24, 0.14], [0.98, 0.03], [0.75, 0.09], [0.57, 0.02],
  [0.45, -0.22], [0.37, -0.55], [0.35, -0.9], [0.43, -1.2], [0.62, -1.42],
];

const NOISE = /* glsl */ `
float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// Round heads with sharp creases between them.
float heads(vec3 p) { return abs(noise(p) * 2. - 1.); }
`;

const VERT = /* glsl */ `
attribute vec2 aRound;
attribute vec4 aBall;
attribute vec4 aCloud;
attribute float aAlong;
uniform float uT;
uniform float uShape;
uniform float uSwell;
varying vec3 vN;
varying vec3 vRoll;
varying vec3 vW;
varying float vLump;
varying float vDown;
${NOISE}
void main() {
  vec4 half_ = mix(aBall, aCloud, uShape);
  vec2 face = normalize(half_.zw + 1e-5);
  vec3 n = vec3(aRound.x * face.x, face.y, aRound.y * face.x);
  // Laid along the profile, so moving it rolls the lumps over the brim and under.
  vRoll = vec3(aRound.x * half_.x * 1.5, aAlong * 4.4 - uT * .5, aRound.y * half_.x * 1.5);
  vLump = heads(vRoll * 1.25) * .58 + heads(vRoll * 2.7 + 7.) * .3 + heads(vRoll * 5.6 + 3.) * .12;
  vDown = -half_.y;
  float stem = smoothstep(.0, .5, vDown) * uShape;
  vec3 p = vec3(aRound.x * half_.x, half_.y, aRound.y * half_.x) + n * (vLump - .3) * uSwell * mix(1., .4, stem);
  mat3 turn = mat3(modelMatrix);
  vN = normalize(turn * n);
  vec4 world = modelMatrix * vec4(p, 1.);
  vW = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAG = /* glsl */ `
uniform float uHeat;
uniform float uShape;
uniform vec3 uSun;
varying vec3 vN;
varying vec3 vRoll;
varying vec3 vW;
varying float vLump;
varying float vDown;
${NOISE}
float fine(vec3 p) { return heads(p * 5.6 + 3.) * .5 + heads(p * 11.8) * .32 + noise(p * 25.) * .18; }
void main() {
  float f = fine(vRoll);
  // The stem frays into nothing before it reaches anybody's head.
  float gone = smoothstep(.62, 1.38, vDown) * uShape;
  if (gone > .02 && f * .5 + vLump * .9 < gone) discard;
  vec2 e = vec2(.03, 0.);
  vec3 slope = vec3(fine(vRoll + e.xyy) - f, fine(vRoll + e.yxy) - f, fine(vRoll + e.yyx) - f) / e.x;
  vec3 n = normalize(normalize(vN) - slope * .13);
  vec3 view = normalize(cameraPosition - vW);
  float deep = 1. - smoothstep(.03, .3, vLump * .62 + f * .38);
  float under = smoothstep(.15, -.85, vN.y) * uShape * smoothstep(1., .1, vDown);
  float core = 1. - uShape;
  // How hot: creases first, the underside of the cap, and everything in the first moment.
  float heat = deep * (.72 + under * .5) + under * (.34 + .4 * (1. - f)) + core * (.55 + .4 * max(0., dot(vN, view))) - .22 + uHeat - f * .16;
  heat *= 1. - smoothstep(.5, 1.25, vDown) * uShape;
  vec3 crust = mix(vec3(.075, .055, .05), vec3(.47, .385, .335), smoothstep(.08, .75, vLump * .5 + f * .6));
  vec3 lit = crust * (.3 + 1.25 * max(0., dot(n, uSun)) + .22 * max(0., n.y));
  // The house is burning: warm light from below on everything that faces it.
  lit += crust * vec3(1.5, .52, .14) * max(0., -n.y) * 1.1;
  vec3 fire = mix(vec3(.55, .05, .01), vec3(2.1, .5, .05), smoothstep(.12, .45, heat));
  fire = mix(fire, vec3(3.8, 1.75, .42), smoothstep(.45, .8, heat));
  fire = mix(fire, vec3(6.5, 5., 3.), smoothstep(.85, 1.35, heat));
  gl_FragColor = vec4(mix(lit, fire, smoothstep(.04, .3, heat)), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Rolling dust and torn vapour: the shock front, and the white collar round the cap. */
const VEIL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
void main() {
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const VEIL_FRAG = /* glsl */ `
uniform sampler2D uNoiseLut;
uniform float uT;
uniform float uAlpha;
uniform float uRing;
uniform vec3 uLow;
uniform vec3 uHigh;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec2 at = vec2(vUv.x * (uRing > .5 ? 5. : 7.), vUv.y * .55 - uT * .05);
  vec2 bend = texture2D(uNoiseLut, at * vec2(1., .8)).ba - .5;
  float n = texture2D(uNoiseLut, at + bend * .3).r * .68 + texture2D(uNoiseLut, at * vec2(3., 2.6) + bend).g * .32;
  float facing = abs(dot(normalize(vN), normalize(cameraPosition - vW)));
  float wall = smoothstep(0., .07, vUv.y) * smoothstep(1., .1, vUv.y + (n - .5) * 1.1);
  float a = uAlpha * mix(wall, pow(facing, 1.4), uRing) * smoothstep(.26, .68, n);
  if (a < .004) discard;
  gl_FragColor = vec4(mix(uLow, uHigh, clamp(vUv.y * (1. - uRing) + uRing * .5 + (n - .5), 0., 1.)), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Mushroom {
  /** The cloud, one unit to the fireball's radius. */
  cloud: THREE.Mesh;
  /** The wall of dust going out, and the collar of vapour. */
  front: THREE.Mesh;
  collar: THREE.Mesh;
  /** `shape` 0 a ball, 1 the whole mushroom. `time` rolls it. */
  set: (time: number, shape: number, heat: number, dust: number) => void;
  dispose: () => void;
}

export function buildMushroom(around: number, down: number, sun: THREE.Vector3): Mushroom {
  const curve = new THREE.SplineCurve(CLOUD.map(([r, y]) => new THREE.Vector2(r, y)));
  const cloud = curve.getSpacedPoints(down);
  const ball = cloud.map((_, i) => new THREE.Vector2(Math.sin((i / down) * Math.PI), Math.cos((i / down) * Math.PI)));
  /** Outward direction of a profile at a point: a quarter turn from the way it runs. */
  const outward = (line: THREE.Vector2[], i: number): [number, number] => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(down, i + 1)];
    const d = a.distanceTo(b) || 1;
    return [-(b.y - a.y) / d, (b.x - a.x) / d];
  };
  const pos: number[] = [];
  const round: number[] = [];
  const first: number[] = [];
  const last: number[] = [];
  const along: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= down; i++) {
    const [bx, by] = outward(ball, i);
    const [cx, cy] = outward(cloud, i);
    for (let j = 0; j <= around; j++) {
      const a = (j / around) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      pos.push(c * ball[i].x, ball[i].y, s * ball[i].x);
      round.push(c, s);
      first.push(Math.max(0, ball[i].x), ball[i].y, bx, by);
      last.push(Math.max(0, cloud[i].x), cloud[i].y, cx, cy);
      along.push(i / down);
      if (i < down && j < around) {
        const k = i * (around + 1) + j;
        idx.push(k, k + 1, k + around + 1, k + 1, k + around + 2, k + around + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aRound', new THREE.Float32BufferAttribute(round, 2));
  geo.setAttribute('aBall', new THREE.Float32BufferAttribute(first, 4));
  geo.setAttribute('aCloud', new THREE.Float32BufferAttribute(last, 4));
  geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  geo.setIndex(idx);

  const uT = { value: 0 };
  const uShape = { value: 0 };
  const uHeat = { value: 0 };
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: { uT, uShape, uHeat, uSwell: { value: 0.62 }, uSun: { value: sun.clone().normalize() } }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
  }));

  const veil = (ring: boolean, low: number, high: number): THREE.ShaderMaterial => new THREE.ShaderMaterial({
    uniforms: { uT, uAlpha: { value: 0 }, uRing: { value: ring ? 1 : 0 }, uNoiseLut: { value: getSharedNoiseLut() }, uLow: { value: new THREE.Color(low) }, uHigh: { value: new THREE.Color(high) } },
    vertexShader: VEIL_VERT, fragmentShader: VEIL_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const dust = veil(false, 0xd98a4c, 0x8a7360);
  const vapour = veil(true, 0xe9b48c, 0xfff1e2);
  const front = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 72, 1, true).translate(0, 0.5, 0), dust);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 10, 72).rotateX(Math.PI / 2).scale(1, 0.45, 1), vapour);
  for (const m of [mesh, front, collar]) m.frustumCulled = false;
  front.renderOrder = collar.renderOrder = 2;

  return {
    cloud: mesh,
    front,
    collar,
    set: (time, shape, heat, thick) => {
      uT.value = time;
      uShape.value = shape;
      uHeat.value = heat;
      dust.uniforms.uAlpha.value = thick;
      vapour.uniforms.uAlpha.value = thick * 0.8;
    },
    dispose: () => {
      for (const m of [mesh, front, collar]) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    },
  };
}
