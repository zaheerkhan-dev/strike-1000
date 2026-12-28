/**
 * The sky over the estate: late sun and slow clouds before the bomb, smoke-red
 * dusk and stars after it. The same colours feed the light volume and the
 * reflections, so walls, water and guns all agree with what is overhead.
 */
import * as THREE from '../three';

/** Late afternoon, out over the sea to the south-west. */
export const SUN_DIR = new THREE.Vector3(-0.52, 0.5, 0.69).normalize();
export const SUN_COLOR = new THREE.Color(1, 0.8, 0.56);
export const FIRE_COLOR = new THREE.Color(1, 0.42, 0.14);

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const step = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type RGB = [number, number, number];
const DAY: [RGB, RGB, RGB] = [[0.95, 0.76, 0.56], [0.42, 0.58, 0.76], [0.13, 0.29, 0.56]];
const DUSK: [RGB, RGB, RGB] = [[0.5, 0.13, 0.045], [0.13, 0.035, 0.05], [0.012, 0.012, 0.035]];

/** The night version: deep blue before the bomb, a darker dusk after it. */
const NIGHT: [RGB, RGB, RGB] = [[0.05, 0.075, 0.15], [0.018, 0.032, 0.088], [0.005, 0.01, 0.036]];
const NIGHT_FIRE: [RGB, RGB, RGB] = [[0.3, 0.075, 0.03], [0.07, 0.02, 0.035], [0.006, 0.006, 0.022]];
export const MOON_COLOR = new THREE.Color(0.5, 0.66, 1);

/** Clear-sky radiance, without clouds or the sun itself. */
export function skyRadiance(burning: boolean, x: number, y: number, z: number, out: number[], night = false): void {
  const [low, middle, high] = night ? (burning ? NIGHT_FIRE : NIGHT) : burning ? DUSK : DAY;
  const h = Math.max(0, y);
  const a = step(0, burning ? 0.22 : 0.3, h);
  const b = step(0.2, 0.95, h);
  const sun = burning || night ? 0 : Math.pow(Math.max(0, x * SUN_DIR.x + y * SUN_DIR.y + z * SUN_DIR.z), 5) * 0.55;
  // Below the horizon lies the sea, or ground beyond the walls.
  const dark = y < 0 ? 0.42 : 1;
  for (let c = 0; c < 3; c++) {
    out[c] = (mix(mix(low[c], middle[c], a), high[c], b) + sun * [1, 0.72, 0.42][c]) * dark;
  }
}

const VERT = /* glsl */ `
varying vec3 vD;
void main(){
  vD = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
varying vec3 vD;
uniform sampler2D uNoise;
uniform float uBurn;
uniform float uNight;
uniform float uTime;
uniform vec3 uSun;
uniform vec3 uLow[2];
uniform vec3 uMid[2];
uniform vec3 uHigh[2];
float hash(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
void main(){
  vec3 d = normalize(vD);
  float h = max(d.y, 0.);
  vec3 low = mix(uLow[0], uLow[1], uBurn), mid = mix(uMid[0], uMid[1], uBurn), high = mix(uHigh[0], uHigh[1], uBurn);
  vec3 c = mix(mix(low, mid, smoothstep(0., mix(.3, .22, uBurn), h)), high, smoothstep(.2, .95, h));
  float s = max(dot(d, uSun), 0.);
  c += vec3(1., .72, .42) * pow(s, 5.) * .55 * (1. - uBurn) * (1. - uNight);
  c += vec3(1., .8, .55) * (pow(s, 90.) * 1.2 + smoothstep(.9994, .9997, s) * 60.) * (1. - uBurn) * (1. - uNight);
  // At night a small white moon hangs where the sun was.
  c += vec3(.7, .8, 1.) * (pow(s, 300.) * .25 + smoothstep(.99965, .9998, s) * 3.) * (1. - uBurn) * uNight;
  if (max(uBurn, uNight) > .5 && d.y > .04) {
    vec2 g = d.xz / (.35 + d.y) * 70.;
    vec2 id = floor(g);
    float r = hash(id);
    float star = step(.93, r) * smoothstep(.32, .0, length(fract(g) - .5 - (vec2(hash(id + 3.), hash(id + 7.)) - .5) * .5));
    c += vec3(1., .88, .75) * star * (r - .9) * 16. * smoothstep(.1, .4, d.y);
  }
  if (d.y > .015) {
    // Two sheets of cloud, thinned near the horizon. The frozen second holds them still.
    vec2 q = d.xz / (d.y + .16);
    vec2 drift = vec2(uTime * .0011, uTime * .0006);
    float n = texture2D(uNoise, q * .055 + drift).r * .6 + texture2D(uNoise, q * .17 + drift * 2.).g * .28 + texture2D(uNoise, q * .6).b * .12;
    float cover = smoothstep(.5, .74, n) * smoothstep(.015, .16, d.y);
    float edge = texture2D(uNoise, (q + uSun.xz * .35) * .055 + drift).r;
    vec3 lit = mix(vec3(1.25, 1., .78), vec3(.6, .62, .72), smoothstep(.45, .8, edge));
    lit = mix(lit + vec3(1., .6, .3) * pow(s, 8.), mix(vec3(.55, .13, .04), vec3(.05, .025, .04), smoothstep(0., .45, d.y)), uBurn);
    lit = mix(lit, mix(vec3(.03, .04, .075), lit * .45, uBurn), uNight);
    c = mix(c, lit, cover * mix(.72, .8, uBurn) * mix(1., .65, uNight));
  }
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Sky {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
  /** Reflections for metal, water and glass. Built on first use, one per mood. */
  environment: (burning: boolean) => THREE.Texture;
  dispose: () => void;
}

export function buildSky(renderer: THREE.WebGLRenderer, noise: THREE.Texture, time: THREE.IUniform, night = false): Sky {
  const v = (c: RGB): THREE.Vector3 => new THREE.Vector3(...c);
  const uniforms: Record<string, THREE.IUniform> = {
    uNoise: { value: noise },
    uTime: time,
    uBurn: { value: 0 },
    uNight: { value: night ? 1 : 0 },
    uSun: { value: SUN_DIR },
    uLow: { value: [v((night ? NIGHT : DAY)[0]), v((night ? NIGHT_FIRE : DUSK)[0])] },
    uMid: { value: [v((night ? NIGHT : DAY)[1]), v((night ? NIGHT_FIRE : DUSK)[1])] },
    uHigh: { value: [v((night ? NIGHT : DAY)[2]), v((night ? NIGHT_FIRE : DUSK)[2])] },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, depthFunc: THREE.LessEqualDepth });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), material);
  mesh.frustumCulled = false;
  // Last of the solid things, so hidden sky costs nothing.
  mesh.renderOrder = 5;

  const envs: (THREE.WebGLRenderTarget | undefined)[] = [];
  const environment = (burning: boolean): THREE.Texture => {
    const i = burning ? 1 : 0;
    let rt = envs[i];
    if (!rt) {
      const scene = new THREE.Scene();
      const geo = new THREE.SphereGeometry(50, 48, 32);
      const p = geo.attributes.position;
      const col = new Float32Array(p.count * 3);
      const out = [0, 0, 0];
      for (let k = 0; k < p.count; k++) {
        const [x, y, z] = [p.getX(k) / 50, p.getY(k) / 50, p.getZ(k) / 50];
        skyRadiance(burning, x, y, z, out, night);
        const ground = y < 0 ? 1.1 : 1;
        col.set([out[0] * ground, out[1] * ground, out[2] * ground], k * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
      scene.add(new THREE.Mesh(geo, mat));
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(1, 16, 12),
        new THREE.MeshBasicMaterial({ color: (burning ? FIRE_COLOR : night ? MOON_COLOR : SUN_COLOR).clone().multiplyScalar(burning ? 7 : night ? 5 : 26) }),
      );
      if (burning) {
        ball.position.set(0, 26, -26);
        ball.scale.setScalar(12);
      } else {
        ball.position.copy(SUN_DIR).multiplyScalar(40);
        ball.scale.setScalar(3);
      }
      scene.add(ball);
      const pmrem = new THREE.PMREMGenerator(renderer);
      rt = envs[i] = pmrem.fromScene(scene, 0.02);
      pmrem.dispose();
      geo.dispose();
      mat.dispose();
      ball.geometry.dispose();
      (ball.material as THREE.Material).dispose();
    }
    return rt.texture;
  };
  return {
    mesh,
    uniforms,
    environment,
    dispose: () => {
      mesh.geometry.dispose();
      material.dispose();
      for (const rt of envs) rt?.dispose();
    },
  };
}
