/**
 * A live grenade nearby: a red mark over it that blinks faster as the fuse runs
 * down, and slides along the edge of the picture when the thing is behind you.
 */
import * as THREE from '../three';

export interface LiveFrag {
  active: boolean;
  kind: string;
  x: number;
  y: number;
  z: number;
  fuse: number;
}

const SHOWN = 4;
/** Metres at which the mark comes up; the blast reaches nine. */
const NEAR = 12;

function badge(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d');
  if (g) {
    g.translate(48, 48);
    g.fillStyle = 'rgba(20,6,4,0.72)';
    g.strokeStyle = '#ff5a3c';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(0, 0, 41, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffe3d8';
    g.beginPath();
    g.ellipse(0, 9, 17, 20, 0, 0, Math.PI * 2);
    g.fill();
    g.fillRect(-7, -22, 14, 12);
    g.lineWidth = 5;
    g.strokeStyle = '#ffe3d8';
    g.beginPath();
    g.moveTo(5, -20);
    g.lineTo(19, -15);
    g.lineTo(23, 3);
    g.stroke();
    g.beginPath();
    g.arc(-13, -21, 6, 0, Math.PI * 2);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class GrenadeWarning {
  readonly group = new THREE.Group();
  private map = badge();
  private marks: THREE.Sprite[] = [];
  private p = new THREE.Vector3();
  private beat = 0;

  constructor() {
    this.group.name = 'grenade warning';
    for (let i = 0; i < SHOWN; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.map, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
      const s = new THREE.Sprite(mat);
      s.renderOrder = 30;
      s.visible = false;
      s.frustumCulled = false;
      this.marks.push(s);
      this.group.add(s);
    }
  }

  update(dt: number, frags: readonly LiveFrag[], camera: THREE.PerspectiveCamera, on: boolean): void {
    this.beat += dt;
    let n = 0;
    const eye = camera.position;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    if (on) {
      for (const f of frags) {
        if (n >= SHOWN || !f.active || f.kind !== 'he') continue;
        const far = Math.hypot(f.x - eye.x, f.y - eye.y, f.z - eye.z);
        if (far > NEAR) continue;
        const p = this.p.set(f.x, f.y + 0.38, f.z).applyMatrix4(camera.matrixWorldInverse);
        // Everything is drawn one metre in front of the eye, so that it is always the same size.
        const depth = Math.max(0.05, Math.abs(p.z));
        let x = p.x / depth;
        let y = p.y / depth;
        const w = tan * camera.aspect * 0.86;
        const h = tan * 0.72;
        if (p.z > -0.05) y = -h;
        const over = Math.max(Math.abs(x) / w, Math.abs(y) / h, 1);
        x /= over;
        y /= over;
        const s = this.marks[n++];
        const blink = Math.max(0.12, f.fuse * 0.16);
        const hot = (this.beat % blink) / blink < 0.5;
        const close = 1 - far / NEAR;
        s.material.opacity = Math.min(1, 0.45 + close) * (hot ? 1 : 0.5);
        s.position.set(x, y, -1).applyMatrix4(camera.matrixWorld);
        s.scale.setScalar(tan * (0.085 + close * 0.05) * (hot ? 1.1 : 1));
        s.visible = true;
      }
    }
    for (let i = n; i < SHOWN; i++) this.marks[i].visible = false;
  }

  dispose(): void {
    for (const s of this.marks) s.material.dispose();
    this.map.dispose();
    this.group.removeFromParent();
  }
}
