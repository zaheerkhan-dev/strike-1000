/**
 * Soft clouds for anything that kicks one up: tyre smoke, exhaust, dust off a
 * kicked door, a burning engine, the bomb's fallout, spray off falling water.
 * All of them are one draw of camera-facing cards shaped by moving noise.
 */
import * as THREE from '../three';
import { getSharedNoiseLut } from './noise-lut';

export interface Puff {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  /** Metres across at birth and at the end. */
  size: number; grow: number;
  seconds: number;
  color: number;
  alpha?: number;
  /** Metres per second² downwards; smoke rises with a negative one. */
  fall?: number;
  /** How quickly the air stops it. */
  drag?: number;
  /** Glows by its own colour instead of being lit from above: hot smoke. */
  glow?: number;
}

const VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iLook;
attribute vec4 iTint;
varying vec2 vUv;
varying vec4 vLook;
varying vec4 vTint;
varying float vNear;
void main() {
  vUv = uv;
  vLook = iLook;
  vTint = iTint;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float a = iLook.z * 6.2832 + iLook.w * 0.35;
  vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy;
  // A cloud you walk into thins out instead of filling the screen.
  vNear = smoothstep(0.25, 1.6, -mv.z);
  mv.xy += q * iLook.x;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uNoiseLut;
varying vec2 vUv;
varying vec4 vLook;
varying vec4 vTint;
varying float vNear;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  vec2 at = vUv * 0.42 + vec2(vLook.z * 3.7, vLook.z * 7.1 - vLook.w * 0.045);
  vec2 bend = texture2D(uNoiseLut, at * 0.7 + vLook.w * 0.01).ba - 0.5;
  vec4 n = texture2D(uNoiseLut, at + bend * 0.22);
  float body = n.r * 0.72 + n.g * 0.28;
  float d = smoothstep(1.0, 0.2, length(p) + (body - 0.5) * 1.15);
  float a = d * d * vLook.y * vNear;
  if (a < 0.004) discard;
  float top = clamp(0.5 + p.y * 0.32 + (body - 0.5) * 1.1, 0.0, 1.0);
  vec3 c = vTint.rgb * mix(mix(0.5, 1.12, top), 0.5 + 2.2 * d * body, vTint.a);
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Puffs {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.ShaderMaterial;
  private pos: THREE.InstancedBufferAttribute;
  private look: THREE.InstancedBufferAttribute;
  private tint: THREE.InstancedBufferAttribute;
  private live: (Required<Puff> & { t: number; seed: number; r: number; g: number; b: number })[] = [];
  private c = new THREE.Color();

  constructor(private max = 160) {
    const card = new THREE.PlaneGeometry(1, 1);
    this.geo.index = card.index;
    this.geo.setAttribute('position', card.attributes.position);
    this.geo.setAttribute('uv', card.attributes.uv);
    const slot = (name: string, size: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, a);
      return a;
    };
    this.pos = slot('iPos', 3);
    this.look = slot('iLook', 4);
    this.tint = slot('iTint', 4);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ uniforms: { uNoiseLut: { value: getSharedNoiseLut() } }, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  add(p: Puff): void {
    if (this.live.length >= this.max) this.live.shift();
    this.c.setHex(p.color);
    this.live.push({
      vx: 0, vy: 0, vz: 0, alpha: 0.5, fall: -0.4, drag: 1.4, glow: 0, ...p,
      t: 0, seed: Math.random(), r: this.c.r, g: this.c.g, b: this.c.b,
    });
  }

  /** `n` puffs thrown out from a point. */
  burst(n: number, spread: number, speed: number, p: Puff): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      const k = 0.75 + Math.random() * 0.5;
      this.add({
        ...p,
        x: p.x + Math.cos(a) * spread * Math.random(), y: p.y + Math.random() * spread * 0.5, z: p.z + Math.sin(a) * spread * Math.random(),
        vx: (p.vx ?? 0) + Math.cos(a) * v, vy: (p.vy ?? 0) + Math.random() * v * 0.5, vz: (p.vz ?? 0) + Math.sin(a) * v,
        size: p.size * k, grow: p.grow * k, seconds: p.seconds * k,
      });
    }
  }

  update(dt: number): void {
    let n = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const q = this.live[i];
      q.t += dt;
      if (q.t >= q.seconds) {
        this.live.splice(i, 1);
        continue;
      }
      const keep = Math.exp(-q.drag * dt);
      q.vx *= keep;
      q.vz *= keep;
      q.vy = q.vy * keep - q.fall * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.z += q.vz * dt;
    }
    for (const q of this.live) {
      const k = q.t / q.seconds;
      this.pos.setXYZ(n, q.x, q.y, q.z);
      this.look.setXYZW(n, q.size + (q.grow - q.size) * Math.sqrt(k), q.alpha * Math.min(1, k * 9) * (1 - k) ** 1.4, q.seed, q.t);
      this.tint.setXYZW(n, q.r, q.g, q.b, q.glow * (1 - k));
      n++;
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) this.pos.needsUpdate = this.look.needsUpdate = this.tint.needsUpdate = true;
  }

  clear(): void {
    this.live.length = 0;
    this.geo.instanceCount = 0;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.mesh.removeFromParent();
  }
}
