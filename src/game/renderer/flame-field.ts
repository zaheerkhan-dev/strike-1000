/**
 * Live fire anywhere on the map, any size, for as long as it is wanted.
 *
 * Every flame is one row of numbers. Five draws are made from those rows: light
 * pooled on the floor, a warm glow in the air, the flames themselves, sparks
 * carried up, and smoke. `heat` is 0 to 1.35; a flame with an end dies down
 * over its last second and a half.
 */
import * as THREE from '../three';
import { getSharedNoiseLut } from './noise-lut';

const MAX = 96;

export interface Flame {
  x: number;
  y: number;
  z: number;
  scale: number;
  heat: number;
  /** Seconds left; Infinity burns on. */
  left: number;
  smoke: boolean;
  phase: number;
  age: number;
}

/** `iLook`: scale, heat, phase, and how much smoke. `aCard`: which of an instance's cards a corner belongs to. */
const HEAD = /* glsl */ `
attribute vec3 iAt;
attribute vec4 iLook;
attribute float aCard;
uniform float uTime;
varying vec2 vUv;
varying vec4 vMix;
float hash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
`;

/** The light a fire throws on whatever it stands on. */
const POOL_VERT = /* glsl */ `${HEAD}
void main() {
  vUv = position.xy * 2.;
  float flicker = .86 + .1 * sin(uTime * 9.1 + iLook.z * 3.) + .06 * sin(uTime * 23.7 + iLook.z);
  vMix = vec4(iLook.y * flicker, 0., 0., 0.);
  vec3 p = iAt + vec3(position.x, 0., position.y) * iLook.x * 3.4;
  p.y += .035;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

/** The air round it, lit up. */
const GLOW_VERT = /* glsl */ `${HEAD}
void main() {
  vUv = position.xy * 2.;
  float flicker = .88 + .08 * sin(uTime * 7.3 + iLook.z * 5.) + .05 * sin(uTime * 19.1 + iLook.z * 2.);
  vMix = vec4(iLook.y * flicker, 1., 0., 0.);
  vec4 mv = viewMatrix * vec4(iAt + vec3(0., iLook.x * .32, 0.), 1.);
  mv.xy += position.xy * iLook.x * 2.1;
  gl_Position = projectionMatrix * mv;
}`;

const GLOW_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vMix;
void main() {
  float r = clamp(1. - length(vUv), 0., 1.);
  float a = mix(r * r * .5, r * r * r * .34, vMix.y) * vMix.x;
  if (a < .004) discard;
  gl_FragColor = vec4(vec3(1., .43, .12) * a, 0.);
}`;

/** Flames: three cards a fire, each its own tongues, always facing whoever is looking. */
const FIRE_VERT = /* glsl */ `${HEAD}
void main() {
  float own = iLook.z + aCard * 17.13;
  vUv = vec2(position.x, position.y + .5);
  float grown = iLook.x * (.45 + .55 * min(iLook.y, 1.));
  float size = grown * (aCard < .5 ? 1. : .62 + .22 * hash(own));
  vMix = vec4(iLook.y, own, aCard, 1.);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 above = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 toward = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  // Stands upright, and leans back a little when seen from above.
  vec3 up = normalize(vec3(0., 1., 0.) + above * .5);
  float side = aCard < .5 ? 0. : (hash(own + 3.) - .5) * .5;
  vec3 p = iAt + right * (position.x * size * .92 + side * grown) + up * (vUv.y - .1) * size * 1.12;
  p += toward * (aCard - 1.) * grown * .1;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;

const FIRE_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uNoiseLut;
varying vec2 vUv;
varying vec4 vMix;
void main() {
  float t = uTime * (.92 + .16 * fract(vMix.y * 1.7));
  float y = vUv.y;
  vec2 q = vec2(vUv.x, y - .16);
  // The whole flame leans and snakes, more the higher it gets.
  vec2 bend = texture2D(uNoiseLut, vec2(vMix.y * .173, y * .34 - t * .42)).ba - .5;
  q.x += bend.x * .62 * max(0., y - .05);
  // Tongues: big slow shapes torn by small quick ones, both streaming upwards.
  vec2 at = vec2(q.x * .62 + vMix.y * .317, y * .4 - t * .72);
  vec2 warp = texture2D(uNoiseLut, at * .8).ba - .5;
  float n = texture2D(uNoiseLut, at + warp * .16).r * .66 + texture2D(uNoiseLut, vec2(q.x * 1.5 - vMix.y, y * .95 - t * 1.35) + warp * .2).g * .34;
  n = smoothstep(.2, .82, n);
  float reach = length(q * vec2(2.35 + q.y * 2.1, .92)) - n * max(0., q.y + .16) * 1.12;
  float body = 1. - 13. * pow(max(0., reach - .035), 1.25);
  body *= smoothstep(0., .07, y) * smoothstep(.5, .4, abs(vUv.x));
  if (body < .01) discard;
  float hot = clamp(n * body * 1.42 * (1.34 - pow(y * 1.12, 2.6)), 0., 1.) * min(1.1, .45 + .6 * vMix.x);
  // Deep red where it is thin, orange, yellow, nearly white at the root.
  vec3 c = vec3(1.55 * hot, 1.42 * hot * hot * hot + .1 * hot, .95 * pow(hot, 6.) + .02 * hot);
  float a = clamp(body * (1. - pow(y, 3.)), 0., 1.) * min(1., vMix.x * 1.4);
  // A trace of blue where the fuel burns cleanest.
  c += vec3(.02, .08, .3) * smoothstep(.16, .03, y) * body * .55;
  gl_FragColor = vec4(c * a, a * smoothstep(.02, .5, hot) * .62);
}`;

/** Sparks: born in the flame, carried up on the heat, tumbling out sideways as they cool. */
const SPARK_VERT = /* glsl */ `${HEAD}
void main() {
  float own = aCard * 7.31 + iLook.z * 3.7;
  float pace = .34 + .34 * hash(own);
  float run = uTime * pace + hash(own + 1.);
  float life = fract(run);
  float turn = floor(run) + own;
  float angle = hash(turn) * 6.283;
  float out_ = iLook.x * (.06 + .5 * life * life * hash(turn + 2.));
  vec3 p = iAt + vec3(cos(angle), 0., sin(angle)) * out_;
  p.y += iLook.x * (.2 + life * (1.5 + 1.5 * hash(turn + 4.)));
  p.x += sin(uTime * 5. + own) * .05 * iLook.x * life;
  p.z += cos(uTime * 4.1 + own * 2.) * .05 * iLook.x * life;
  vUv = position.xy * 2.;
  vMix = vec4(iLook.y * (1. - life) * smoothstep(0., .08, life), life, 0., 0.);
  vec4 mv = viewMatrix * vec4(p, 1.);
  mv.xy += position.xy * mix(.016, .034, hash(turn + 5.)) * (1.3 - life * .8) * min(1.6, .6 + iLook.x * .5);
  gl_Position = projectionMatrix * mv;
}`;

const SPARK_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vMix;
void main() {
  float r = clamp(1. - length(vUv), 0., 1.) * vMix.x * 1.8;
  if (r < .02) discard;
  gl_FragColor = vec4(mix(vec3(1., .82, .42), vec3(1., .3, .05), vMix.y) * r, 0.);
}`;

/** Smoke: rolls off the tips, lit from below at first, then spreads and thins on the wind. */
const SMOKE_VERT = /* glsl */ `${HEAD}
uniform vec2 uWind;
void main() {
  float own = aCard * 5.17 + iLook.z;
  float life = fract(uTime * .19 + aCard / 5. + iLook.z * .37);
  float s = iLook.x;
  vec3 p = iAt;
  p.y += s * (.55 + life * 3.3);
  p.xz += uWind * s * life * life * 1.9 + vec2(sin(own * 3. + life * 4.), cos(own * 2. + life * 3.4)) * .16 * s * life;
  float size = s * (.4 + life * 1.75);
  float a = own + uTime * .16 * (hash(own) < .5 ? -1. : 1.);
  vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy;
  vUv = position.xy + .5;
  vec4 mv = viewMatrix * vec4(p, 1.);
  float near = smoothstep(.3, 1.8, -mv.z);
  vMix = vec4(iLook.w * smoothstep(0., .16, life) * pow(1. - life, 1.3) * near, life, own, iLook.y);
  mv.xy += q * size;
  gl_Position = projectionMatrix * mv;
}`;

const SMOKE_FRAG = /* glsl */ `
uniform sampler2D uNoiseLut;
varying vec2 vUv;
varying vec4 vMix;
void main() {
  vec2 p = vUv * 2. - 1.;
  vec2 at = vUv * .4 + vec2(vMix.z * .371, vMix.z * .713 - vMix.y * .16);
  vec2 bend = texture2D(uNoiseLut, at * .7).ba - .5;
  vec4 n = texture2D(uNoiseLut, at + bend * .24);
  float body = n.r * .7 + n.g * .3;
  float d = smoothstep(1., .15, length(p) + (body - .5) * 1.25);
  float a = d * d * vMix.x * .5;
  if (a < .005) discard;
  vec3 c = mix(vec3(.1, .092, .088), vec3(.34, .32, .31), clamp(vMix.y * .8 + p.y * .2 + (body - .5) * .9, 0., 1.));
  c += vec3(.75, .26, .05) * pow(1. - vMix.y, 5.) * body * vMix.w * .8;
  gl_FragColor = vec4(c * a, a);
}`;

/** `cards` squares in one geometry, numbered, drawn once per flame. */
function cards(count: number): THREE.InstancedBufferGeometry {
  const pos: number[] = [];
  const own: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < count; i++) {
    pos.push(-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0);
    own.push(i, i, i, i);
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCard', new THREE.Float32BufferAttribute(own, 1));
  g.setIndex(idx);
  g.instanceCount = 0;
  return g;
}

export class FlameField {
  readonly group = new THREE.Group();
  readonly flames: Flame[] = [];
  private uniforms = { uTime: { value: 0 }, uNoiseLut: { value: getSharedNoiseLut() }, uWind: { value: new THREE.Vector2(-0.25, -0.7) } };
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private look = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private smokeAt = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private smokeLook = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private hot: THREE.InstancedBufferGeometry[] = [];
  private smoke: THREE.InstancedBufferGeometry;

  constructor() {
    for (const a of [this.at, this.look, this.smokeAt, this.smokeLook]) a.setUsage(THREE.DynamicDrawUsage);
    const draw = (count: number, vertexShader: string, fragmentShader: string, order: number, smoke = false): THREE.InstancedBufferGeometry => {
      const geo = cards(count);
      geo.setAttribute('iAt', smoke ? this.smokeAt : this.at);
      geo.setAttribute('iLook', smoke ? this.smokeLook : this.look);
      // Colour is added, alpha covers: light and solid flame in one kind of blending.
      const mat = new THREE.ShaderMaterial({
        uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
      return geo;
    };
    this.hot.push(draw(1, POOL_VERT, GLOW_FRAG, 2));
    this.smoke = draw(5, SMOKE_VERT, SMOKE_FRAG, 3, true);
    this.hot.push(draw(3, FIRE_VERT, FIRE_FRAG, 4), draw(1, GLOW_VERT, GLOW_FRAG, 5), draw(8, SPARK_VERT, SPARK_FRAG, 5));
  }

  /** `scale` 1 is a brazier, about half a metre of flame. */
  add(x: number, y: number, z: number, scale: number, left = Infinity, smoke = true, heat = 1): Flame {
    const f: Flame = { x, y, z, scale, heat, left, smoke, phase: Math.random() * 40, age: left === Infinity ? 1 : 0 };
    if (this.flames.length >= MAX) {
      const old = this.flames.findIndex((q) => q.left < Infinity);
      if (old >= 0) this.flames.splice(old, 1);
    }
    if (this.flames.length < MAX) this.flames.push(f);
    return f;
  }

  /** A bonfire: tall in the middle, low round the edge. */
  pile(x: number, y: number, z: number, radius: number, left = Infinity, lean = false): void {
    const n = lean ? 4 : 7;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4 + Math.random() * 0.5;
      const r = radius * Math.sqrt(i / n) * 0.85;
      const tall = (2.6 - (i / n) * 1.5) * (radius / 0.85) * (0.85 + Math.random() * 0.3);
      this.add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, tall, left === Infinity ? left : left * (1 - (i / n) * 0.35), i % 3 === 0);
    }
  }

  clear(): void {
    this.flames.length = 0;
  }

  update(dt: number, time: number): void {
    this.uniforms.uTime.value = time;
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const q = this.flames[i];
      q.left -= dt;
      q.age += dt;
      if (q.left <= 0) this.flames.splice(i, 1);
    }
    let smokes = 0;
    this.flames.forEach((q, i) => {
      const live = Math.min(1, q.left / 1.5) * Math.min(1, q.age / 0.25);
      this.at.setXYZ(i, q.x, q.y, q.z);
      this.look.setXYZW(i, q.scale, q.heat * live, q.phase, 0);
      if (!q.smoke) return;
      this.smokeAt.setXYZ(smokes, q.x, q.y, q.z);
      this.smokeLook.setXYZW(smokes, q.scale, q.heat * live, q.phase, live);
      smokes++;
    });
    for (const g of this.hot) g.instanceCount = this.flames.length;
    this.smoke.instanceCount = smokes;
    this.group.visible = this.flames.length > 0;
    if (this.group.visible) for (const a of [this.at, this.look, this.smokeAt, this.smokeLook]) a.needsUpdate = true;
  }

  dispose(): void {
    for (const m of this.group.children as THREE.Mesh[]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.group.removeFromParent();
  }
}
