/** Ground burnt black: many soft patches in one draw, there for a good while and then slowly gone. */
import * as THREE from '../three';

const MAX = 340;
const LASTS = 45;
const FADE = 14;
/** Seconds for a patch to char through. */
const CHAR = 2.5;

const VERT = /* glsl */ `
attribute vec4 iAt;
attribute vec2 iLook;
varying vec2 vUv;
varying vec2 vLook;
void main() {
  vUv = position.xz * 2.0;
  vLook = iLook;
  gl_Position = projectionMatrix * viewMatrix * vec4(iAt.xyz + vec3(position.x, 0.0, position.z) * iAt.w, 1.0);
}`;

const FRAG = /* glsl */ `
varying vec2 vUv;
varying vec2 vLook;
void main() {
  float turn = atan(vUv.y, vUv.x);
  float edge = 0.82 + 0.1 * sin(turn * 3.0 + vLook.y) + 0.07 * sin(turn * 7.0 - vLook.y * 2.0);
  float a = smoothstep(edge, 0.1, length(vUv)) * vLook.x;
  if (a < 0.004) discard;
  gl_FragColor = vec4(0.012, 0.01, 0.009, a);
}`;

export class ScorchMarks {
  readonly mesh: THREE.Mesh;
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.ShaderMaterial;
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private look = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  private marks: { x: number; y: number; z: number; size: number; seed: number; age: number }[] = [];

  constructor() {
    const card = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.geo.index = card.index;
    this.geo.setAttribute('position', card.attributes.position);
    this.at.setUsage(THREE.DynamicDrawUsage);
    this.look.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iAt', this.at);
    this.geo.setAttribute('iLook', this.look);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }

  add(x: number, y: number, z: number, size: number): void {
    if (this.marks.length >= MAX) this.marks.shift();
    this.marks.push({ x, y, z, size: size * (0.85 + Math.random() * 0.3), seed: Math.random() * 6.3, age: 0 });
  }

  update(dt: number): void {
    if (this.marks.length === 0) return;
    let n = 0;
    for (let i = this.marks.length - 1; i >= 0; i--) if ((this.marks[i].age += dt) > LASTS) this.marks.splice(i, 1);
    for (const m of this.marks) {
      this.at.setXYZW(n, m.x, m.y + 0.014, m.z, m.size);
      this.look.setXY(n, 0.42 * Math.min(1, m.age / CHAR) * Math.min(1, (LASTS - m.age) / FADE), m.seed);
      n++;
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    this.at.needsUpdate = this.look.needsUpdate = true;
  }

  clear(): void {
    this.marks.length = 0;
    this.geo.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.mesh.removeFromParent();
  }
}
