/**
 * Live fire anywhere on the map: the brazier flames of Sandstone Vault, any
 * size, any place, for as long as they are wanted.
 *
 * One draw for all the flames and one for their smoke. `heat` is 0 to 1.35;
 * a flame with an end dies down over its last second and a half.
 */
import * as THREE from '../three';
import { buildVolumetricFireGeometry, FIRE_FRAG, FIRE_VERT, SMOKE_FRAG, SMOKE_VERT } from './brazier-system';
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

export class FlameField {
  readonly group = new THREE.Group();
  readonly flames: Flame[] = [];
  private fire = buildVolumetricFireGeometry();
  private haze = new THREE.InstancedBufferGeometry();
  private fireMat: THREE.ShaderMaterial;
  private hazeMat: THREE.ShaderMaterial;

  constructor() {
    const uniforms = (): Record<string, THREE.IUniform> => ({ uTime: { value: 0 }, uNoiseLut: { value: getSharedNoiseLut() } });
    this.fireMat = new THREE.ShaderMaterial({
      uniforms: uniforms(), vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.hazeMat = new THREE.ShaderMaterial({ uniforms: uniforms(), vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const card = new THREE.PlaneGeometry(1, 1);
    this.haze.index = card.index;
    this.haze.setAttribute('position', card.attributes.position);
    this.haze.setAttribute('uv', card.attributes.uv);
    const slot = (geo: THREE.InstancedBufferGeometry, name: string, size: number): void => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
    };
    for (const geo of [this.fire, this.haze]) {
      slot(geo, 'iOffset', 3);
      slot(geo, 'iPhase', 1);
      geo.instanceCount = 0;
    }
    slot(this.fire, 'iScale', 1);
    slot(this.fire, 'iIntensity', 1);
    slot(this.haze, 'iScale', 2);
    slot(this.haze, 'iAlpha', 1);
    const draw = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number): void => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
    };
    draw(this.haze, this.hazeMat, 3);
    draw(this.fire, this.fireMat, 4);
  }

  /** `scale` 1 is a brazier, about half a metre of flame. */
  add(x: number, y: number, z: number, scale: number, left = Infinity, smoke = true, heat = 1): Flame {
    const f: Flame = { x, y, z, scale, heat, left, smoke, phase: Math.random() * 40, age: left === Infinity ? 1 : 0 };
    if (this.flames.length >= MAX) this.flames.splice(this.flames.findIndex((q) => q.left < Infinity), 1);
    if (this.flames.length < MAX) this.flames.push(f);
    return f;
  }

  /** A bonfire: tall in the middle, low round the edge. */
  pile(x: number, y: number, z: number, radius: number, left = Infinity, lean = false): void {
    const n = lean ? 5 : 9;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      const r = radius * Math.sqrt(i / n) * 0.9;
      const tall = (2.7 - (i / n) * 1.3) * (radius / 0.85) * (0.88 + Math.random() * 0.24);
      this.add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, tall, left === Infinity ? left : left * (1 - (i / n) * 0.35), i % 3 === 0);
    }
  }

  clear(): void {
    this.flames.length = 0;
  }

  update(dt: number, time: number): void {
    this.fireMat.uniforms.uTime.value = this.hazeMat.uniforms.uTime.value = time;
    const f = this.fire.attributes;
    const h = this.haze.attributes;
    let smokes = 0;
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const q = this.flames[i];
      q.left -= dt;
      q.age += dt;
      if (q.left <= 0) this.flames.splice(i, 1);
    }
    this.flames.forEach((q, i) => {
      const live = Math.min(1, q.left / 1.5) * Math.min(1, q.age / 0.18);
      f.iOffset.setXYZ(i, q.x, q.y, q.z);
      f.iScale.setX(i, q.scale);
      f.iPhase.setX(i, q.phase);
      f.iIntensity.setX(i, q.heat * live);
      if (!q.smoke) return;
      h.iOffset.setXYZ(smokes, q.x, q.y + q.scale * 0.34, q.z);
      h.iScale.setXY(smokes, q.scale * 0.62, q.scale * 1.5);
      h.iPhase.setX(smokes, q.phase);
      h.iAlpha.setX(smokes, 0.5 * live);
      smokes++;
    });
    this.fire.instanceCount = this.flames.length;
    this.haze.instanceCount = smokes;
    this.group.visible = this.flames.length > 0;
    for (const a of [f.iOffset, f.iScale, f.iPhase, f.iIntensity, h.iOffset, h.iScale, h.iPhase, h.iAlpha]) a.needsUpdate = true;
  }

  dispose(): void {
    this.fire.dispose();
    this.haze.dispose();
    this.fireMat.dispose();
    this.hazeMat.dispose();
    this.group.removeFromParent();
  }
}
