/**
 * The pool, thrown into the air and stopped there: a crown of water with torn
 * fingers and beads flying off them, ropes still hanging down to the basin.
 * Clear and glassy where it is thin, white where it broke up, and it catches
 * the light of the fire.
 */
import * as THREE from '../three';
import { LIFT } from '../map/map-long-second';
import { getSharedNoiseLut } from './noise-lut';

/** Middle of the pool, and its half sizes at the height where the sheet begins. */
const POOL = { z: 9, rx: 8.2, rz: 5 };
const FOOT = LIFT + 2.5;

interface Finger {
  a: number;
  tall: number;
  wide: number;
}

export interface Splash {
  north: THREE.Group;
  south: THREE.Group;
  /** `fire`: how bright the bomb is; `loose`: 0 frozen, 1 moving freely. */
  set: (time: number, fire: number, loose: number) => void;
  dispose: () => void;
}

export function buildSplash(r: () => number, fine: boolean, blast: THREE.Vector3): Splash {
  const uniforms = { uTime: { value: 0 }, uFire: { value: 0 }, uLoose: { value: 0 }, uNoiseLut: { value: getSharedNoiseLut() }, uBlast: { value: blast } };
  const water = new THREE.MeshStandardMaterial({ color: 0x2b98a8, roughness: 0.05, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.5 });
  water.forceSinglePass = true;
  water.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aSheet;\nuniform float uTime;\nuniform float uLoose;\nvarying vec3 vSheet;\nvarying vec3 vAir;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vSheet = aSheet;
transformed += normal * sin(position.x * 2.1 + position.y * 3.7 + position.z * 1.7 + uTime * (.5 + uLoose * 5.)) * (.02 + .05 * uLoose);
vec4 air = vec4(transformed, 1.);
#ifdef USE_INSTANCING
air = instanceMatrix * air;
#endif
vAir = (modelMatrix * air).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uNoiseLut;\nuniform float uTime;\nuniform float uFire;\nuniform vec3 uBlast;\nvarying vec3 vSheet;\nvarying vec3 vAir;')
      .replace('#include <map_fragment>', `
// Water is stretched along the way it flew, so its marks run up and down.
vec2 flow = vec2((vAir.x + vAir.z) * .21, vAir.y * .085 - uTime * .004);
vec4 big = texture2D(uNoiseLut, flow);
vec4 small = texture2D(uNoiseLut, flow * vec2(3.3, 2.1) + big.ba * .2);
float grain = big.r * .55 + small.g * .45;
if (grain < vSheet.y * .62 || small.r < vSheet.z * .66) discard;
float lace = smoothstep(.5, .74, vSheet.x + (small.g - .5) * .9 + max(vSheet.y, vSheet.z) * .22);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .94, .96), lace);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .55, lace);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(normal + (viewMatrix * vec4(big.b - .5, (small.g - .5) * .5, big.a - .5, 0.)).xyz * 1.15 + (viewMatrix * vec4(small.b - .5, 0., small.a - .5, 0.)).xyz * .7);
float rim = pow(1. - abs(dot(normal, normalize(vViewPosition))), 2.6);
diffuseColor.a = mix(mix(.24, .9, rim), .88, lace);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // The fire seen in the water, and shining through its edges.
  vec3 toFire = normalize((viewMatrix * vec4(uBlast - vAir, 0.)).xyz);
  vec3 seen = reflect(-normalize(vViewPosition), normal);
  float glint = pow(max(0., dot(seen, toFire)), 26.) * 2.6 + pow(max(0., dot(-normalize(vViewPosition), -toFire)), 4.) * .16;
  totalEmissiveRadiance += vec3(1., .46, .14) * (glint + rim * .22 + lace * .12) * uFire;
}`);
  };
  water.customProgramCacheKey = () => 'estate-splash';

  const side = (from: number, to: number): THREE.Group => {
    const fingers: Finger[] = [];
    for (let a = from; a < to; a += 0.07 + r() * 0.13) fingers.push({ a, tall: 0.25 + r() ** 2 * 1.9, wide: 0.018 + r() * 0.035 });
    /** How much of a finger there is at this angle, and how far it reaches. */
    const finger = (a: number): number => {
      let k = 0;
      for (const f of fingers) k = Math.max(k, f.tall * Math.exp(-(((a - f.a) / f.wide) ** 2)));
      return k;
    };
    const pos: number[] = [];
    const sheet: number[] = [];
    const idx: number[] = [];
    const across = fine ? 260 : 130;
    const up = fine ? 26 : 14;
    for (let i = 0; i <= across; i++) {
      const u = i / across;
      const a = from + (to - from) * u;
      const reach = finger(a);
      // The blast came from the north, so the south side is thrown highest; both ends run out into nothing.
      const ends = Math.min(1, Math.min(u, 1 - u) * 9);
      const body = (1.7 + 1.3 * Math.max(0, Math.sin(a)) + Math.sin(a * 5) * 0.35 + Math.sin(a * 11 + 1) * 0.2) * (0.35 + 0.65 * ends);
      const tall = body + reach * ends;
      for (let j = 0; j <= up; j++) {
        const v = j / up;
        const high = v * tall;
        // Leans out as it rises, and the tips begin to bow over.
        const lean = Math.sin(v * 1.9) * 1.1 + v * v * (0.8 + reach * 0.5);
        const bow = Math.max(0, v - 0.72) ** 2 * (1.6 + reach);
        const wave = Math.sin(a * 17 + v * 5) * 0.13 + Math.sin(a * 41 - v * 9) * 0.05;
        pos.push(Math.cos(a) * (POOL.rx + lean + wave), FOOT + high - bow, POOL.z + Math.sin(a) * (POOL.rz + lean + wave));
        const over = Math.max(0, (high - body * 0.72) / (tall * 0.5));
        const solid = Math.min(1, reach * 1.4);
        sheet.push(
          Math.min(1, 0.16 + over * 0.55 + (1 - v) ** 6 * 0.3),
          Math.max(0, 1 - v / 0.24) * 0.95 + (1 - ends) * 0.7,
          Math.min(1, over * (1.15 - solid)),
        );
        if (i < across && j < up) {
          const k = i * (up + 1) + j;
          idx.push(k, k + up + 1, k + 1, k + 1, k + up + 1, k + up + 2);
        }
      }
    }
    // Ropes of water between the basin and the sheet. Thin: nobody can hide behind one.
    const ropes = fine ? 30 : 14;
    const rows = 9;
    const sides = 6;
    for (let n = 0; n < ropes; n++) {
      const a = from + (to - from) * ((n + 0.2 + r() * 0.6) / ropes);
      const thick = 0.018 + r() * 0.04;
      const foot = LIFT - 0.5;
      const top = FOOT + 0.35;
      const [sway, twist] = [r() * 7, r() * 7];
      const base = pos.length / 3;
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        // Pinched into beads the way a falling stream is, and wide where it leaves the sheet.
        const w = thick * (0.65 + 0.5 * Math.sin(v * 21 + sway)) + v ** 5 * 0.12;
        const x = Math.cos(a) * (POOL.rx - 0.75 + v * 0.85) + Math.sin(v * 5 + sway) * 0.07;
        const z = POOL.z + Math.sin(a) * (POOL.rz - 0.75 + v * 0.85) + Math.cos(v * 4 + twist) * 0.07;
        for (let q = 0; q < sides; q++) {
          const b = (q / sides) * Math.PI * 2;
          pos.push(x + Math.cos(b) * w, foot + (top - foot) * v, z + Math.sin(b) * w);
          sheet.push(0.12 + v ** 4 * 0.2, 0, 0);
          if (j === rows) continue;
          const k = base + j * sides + q;
          const l = base + j * sides + ((q + 1) % sides);
          idx.push(k, k + sides, l, l, k + sides, l + sides);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aSheet', new THREE.Float32BufferAttribute(sheet, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const group = new THREE.Group();
    const crown = new THREE.Mesh(geo, water);
    crown.renderOrder = 2;
    group.add(crown);

    // Beads: strings of them off the fingertips, and a fine scatter further out.
    const count = fine ? 420 : 150;
    const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, fine ? 9 : 6, fine ? 7 : 5), water, count);
    const at = new THREE.Matrix4();
    const spin = new THREE.Quaternion();
    const away = new THREE.Vector3();
    const up3 = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const string = i % 3 !== 0;
      const f = fingers[Math.floor(r() * fingers.length)];
      const a = string ? f.a + (r() - 0.5) * 0.03 : from + r() * (to - from);
      const out = string ? 2 + f.tall * 0.5 + r() * 0.9 : 0.9 + r() * 3.4;
      const y = string ? FOOT + 1.9 + f.tall * (0.8 + r() * 0.5) + 1.3 * Math.max(0, Math.sin(a)) : FOOT + 0.1 + r() * 5;
      const size = string ? 0.6 + r() * 1.3 : 0.25 + r() * r() * 1.5;
      // Still stretched along the way they were going.
      away.set(Math.cos(a) * 0.8, string ? 0.8 : r() - 0.3, Math.sin(a) * 0.8).normalize();
      spin.setFromUnitVectors(up3, away);
      beads.setMatrixAt(i, at.compose(new THREE.Vector3(Math.cos(a) * (POOL.rx + out), y, POOL.z + Math.sin(a) * (POOL.rz + out)), spin, new THREE.Vector3(size, size * (1 + r() * (string ? 1.6 : 0.4)), size)));
    }
    beads.renderOrder = 2;
    beads.frustumCulled = false;
    group.add(beads);
    return group;
  };

  const north = side(Math.PI * 1.06, Math.PI * 1.94);
  const south = side(Math.PI * 0.04, Math.PI * 0.96);
  return {
    north,
    south,
    set: (time, fire, loose) => {
      uniforms.uTime.value = time;
      uniforms.uFire.value = fire;
      uniforms.uLoose.value = loose;
    },
    dispose: () => {
      for (const g of [north, south]) {
        for (const m of g.children as THREE.Mesh[]) {
          m.geometry.dispose();
          if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
        }
      }
      water.dispose();
    },
  };
}
