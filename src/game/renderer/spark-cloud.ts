/** One pool of glowing points: rockets, bursts, glass, spray. */
import * as THREE from '../three';

const MAX = 900;

let disc: THREE.CanvasTexture | null = null;
export function glowDisc(): THREE.CanvasTexture {
  if (disc) return disc;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return (disc = new THREE.CanvasTexture(c));
}

export class SparkCloud {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private base = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private span = new Float32Array(MAX);
  private pull = new Float32Array(MAX);
  private next = 0;
  private alive = 0;
  private c = new THREE.Color();

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.24, map: glowDisc(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 5;
  }

  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, seconds: number, gravity: number): void {
    const i = this.next;
    this.next = (i + 1) % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.c.setHex(color);
    this.base.set([this.c.r, this.c.g, this.c.b], i * 3);
    this.life[i] = this.span[i] = seconds;
    this.pull[i] = gravity;
    this.alive = Math.max(this.alive, seconds);
    this.points.visible = true;
  }

  burst(x: number, y: number, z: number, count: number, speed: number, color: number, seconds: number, gravity = 3): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - u * u);
      const v = speed * (0.55 + Math.random() * 0.45);
      this.add(x, y, z, Math.cos(a) * r * v, u * v, Math.sin(a) * r * v, color, seconds * (0.6 + Math.random() * 0.4), gravity);
    }
  }

  update(dt: number): void {
    if (this.alive <= 0) return;
    this.alive -= dt;
    for (let i = 0; i < MAX; i++) {
      const j = i * 3;
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.span[i]);
      this.vel[j + 1] -= this.pull[i] * dt;
      const drag = Math.exp(-0.9 * dt);
      for (let a = 0; a < 3; a++) {
        this.vel[j + a] *= drag;
        this.pos[j + a] += this.vel[j + a] * dt;
        this.col[j + a] = this.base[j + a] * k * 1.6;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
    if (this.alive <= 0) this.points.visible = false;
  }

  clear(): void {
    this.life.fill(0);
    this.col.fill(0);
    this.alive = 0;
    this.points.visible = false;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
