/**
 * The fire bomb in the hand, on the floor and in the air: a glass bottle of
 * fuel with a rag in its neck, and the lighter that sets it going. Built the
 * same size and standing the same way as the smoke canister, so the same
 * solved grip fits it.
 *
 * The lighter is named like a pull ring because that is what it stands in for:
 * the free hand works it, then drops it.
 */
import * as THREE from '../three';
import { merged } from './bomb-visuals';
import { getSharedNoiseLut } from './noise-lut';

/** Lowest point below the origin, and the whole height, in metres. */
export const BOTTLE_BOTTOM = 0.0565;
export const BOTTLE_HEIGHT = 0.185;
const RADIUS = 0.032;
const LIP = 0.103;
const RAG = 0xcdc1a8;
const CHAR = 0x1f1813;

/** Seconds, for every bottle flame at once; written each frame. */
export const bottleClock = { value: 0 };

/** One flame that always burns upwards, however the bottle tumbles. */
const FLAME_VERT = /* glsl */ `
varying vec2 vUv;
varying float vOwn;
void main() {
  vUv = position.xy;
  vec3 at = modelMatrix[3].xyz;
  float size = length(modelMatrix[0].xyz);
  vOwn = size * 7.0;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 p = at + right * position.x * size + vec3(0.0, 1.0, 0.0) * (position.y - 0.12) * size * 1.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uNoiseLut;
varying vec2 vUv;
varying float vOwn;
void main() {
  float y = vUv.y;
  vec2 q = vec2(vUv.x, y - 0.16);
  vec2 bend = texture2D(uNoiseLut, vec2(vOwn, y * 0.3 - uTime * 0.55)).ba - 0.5;
  q.x += bend.x * 0.6 * y;
  float n = texture2D(uNoiseLut, vec2(q.x * 0.6 + vOwn, y * 0.4 - uTime * 0.9)).r;
  float reach = length(q * vec2(2.7 + y * 2.4, 0.95)) - smoothstep(0.2, 0.8, n) * max(0.0, y) * 0.9;
  float body = clamp(1.0 - 12.0 * pow(max(0.0, reach - 0.05), 1.3), 0.0, 1.0);
  body *= smoothstep(0.0, 0.08, y) * smoothstep(1.0, 0.8, y) * smoothstep(0.5, 0.4, abs(vUv.x));
  if (body < 0.01) discard;
  float hot = clamp(body * (1.25 - y * 0.9), 0.0, 1.0);
  vec3 c = vec3(1.5 * hot, 1.1 * hot * hot + 0.1 * hot, 0.7 * pow(hot, 5.0));
  c += vec3(0.02, 0.08, 0.3) * smoothstep(0.2, 0.04, y) * body;
  gl_FragColor = vec4(c * body, body * 0.5);
}`;

function flame(name: string, size: number, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.scale.setScalar(size);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** A strip of cloth out of the neck and over the shoulder, creased and torn at the end. */
function ragTail(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.03, 1, 4, 9);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const across = p.getX(i);
    const k = 0.5 - p.getY(i);
    // Up out of the mouth, over the lip, and down the side.
    const a = Math.min(1, k * 2.2) * Math.PI;
    const down = Math.max(0, k - 0.4545) * 0.075;
    const x = -0.004 - (1 - Math.cos(a)) * 0.0095;
    const y = LIP + 0.004 + Math.sin(a) * 0.012 - down;
    const crease = Math.sin(across * 420 + k * 5) * 0.0022;
    const torn = k > 0.95 ? Math.sin(across * 900) * 0.004 : 0;
    p.setXYZ(i, x + crease, y + torn, across * (0.55 + k * 0.6));
  }
  g.computeVertexNormals();
  return g;
}

/** The stuffed end: a crumpled ball filling the mouth. */
function ragPlug(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.0125, 12, 9);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 1 + 0.17 * Math.sin(x * 700 + y * 500) * Math.cos(z * 640);
    p.setXYZ(i, x * k, y * k * 0.9, z * k);
  }
  g.computeVertexNormals();
  return g.translate(0, LIP + 0.003, 0);
}

export function buildFireBottle(): THREE.Group {
  const root = new THREE.Group();
  const turn = (points: number[][]): THREE.LatheGeometry => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 28);
  const B = -BOTTLE_BOTTOM;

  const glass = new THREE.Mesh(
    turn([[0, B + 0.004], [RADIUS - 0.007, B + 0.002], [RADIUS - 0.002, B], [RADIUS, B + 0.005], [RADIUS, 0.03], [RADIUS * 0.94, 0.043], [RADIUS * 0.72, 0.056], [0.0145, 0.067], [0.0125, 0.077], [0.012, 0.094], [0.0145, 0.096], [0.0148, LIP - 0.001], [0.012, LIP], [0.0098, LIP - 0.002]]),
    new THREE.MeshStandardMaterial({ color: 0x4f7a45, transparent: true, opacity: 0.5, roughness: 0.06, metalness: 0.1, envMapIntensity: 1.7, side: THREE.DoubleSide, depthWrite: false }),
  );
  glass.name = 'BodyFuze';
  glass.renderOrder = 2;
  const inner = RADIUS - 0.0025;
  const fuel = new THREE.Mesh(
    turn([[0, B + 0.006], [inner - 0.004, B + 0.006], [inner, B + 0.01], [inner, 0.026], [inner - 0.002, 0.0285], [0, 0.0285]]),
    new THREE.MeshStandardMaterial({ color: 0xa65a12, roughness: 0.18, metalness: 0, emissive: 0x3a1a02, emissiveIntensity: 0.5 }),
  );
  const cloth = new THREE.Mesh(
    merged([
      [ragPlug(), RAG],
      [ragTail(), RAG],
      // The soaked end, hanging down inside.
      [new THREE.CylinderGeometry(0.006, 0.004, 0.055, 7).translate(0.001, 0.07, 0), 0x9c8b67],
      [new THREE.SphereGeometry(0.0075, 8, 6).translate(-0.009, LIP + 0.013, 0), CHAR],
    ]),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }),
  );
  const paper = new THREE.Mesh(
    merged([
      [new THREE.CylinderGeometry(RADIUS + 0.0006, RADIUS + 0.0006, 0.034, 28, 1, true).translate(0, -0.014, 0), 0xd3c296],
      [new THREE.CylinderGeometry(RADIUS + 0.0009, RADIUS + 0.0009, 0.004, 28, 1, true).translate(0, -0.001, 0), 0x8e2a1c],
      [new THREE.CylinderGeometry(RADIUS + 0.0009, RADIUS + 0.0009, 0.004, 28, 1, true).translate(0, -0.027, 0), 0x8e2a1c],
    ]),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
  );

  const card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const fire = new THREE.ShaderMaterial({
    uniforms: { uTime: bottleClock, uNoiseLut: { value: getSharedNoiseLut() } },
    vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const burning = flame('RagFlame', 0.075, card, fire);
  burning.position.set(-0.01, LIP + 0.008, 0);
  burning.visible = false;

  const lighter = new THREE.Group();
  lighter.name = 'PullPinRing';
  lighter.position.set(-0.036, 0.07, 0);
  const casing = new THREE.Mesh(
    merged([
      [new THREE.BoxGeometry(0.011, 0.03, 0.021).translate(0, -0.006, 0), 0xb9bdc2],
      [new THREE.BoxGeometry(0.0085, 0.009, 0.013).translate(0, 0.0135, 0.002), 0x7d8288],
      [new THREE.CylinderGeometry(0.0032, 0.0032, 0.006, 10).rotateZ(Math.PI / 2).translate(0, 0.0165, -0.006), 0x55585c],
    ]),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.8, envMapIntensity: 1.15 }),
  );
  const pilot = flame('LighterFlame', 0.02, card, fire);
  pilot.position.set(0, 0.018, 0.002);
  lighter.add(casing, pilot);
  // Only out while a hand is using it.
  lighter.visible = false;

  root.add(fuel, cloth, paper, glass, burning, lighter);
  return root;
}

/** Set the rag burning, or put it out. */
export function lightRag(root: THREE.Object3D, on: boolean): void {
  const f = root.getObjectByName('RagFlame');
  if (f) f.visible = on;
}
