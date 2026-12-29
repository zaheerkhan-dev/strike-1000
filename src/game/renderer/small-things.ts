/**
 * Leaves out what is too small to see from here.
 *
 * The party is laid out in about a thousand separate little things: cards, corks,
 * cups, butterflies. Each costs a draw however far away it is, and a phone manages
 * a few hundred of those in a frame. From across the garden they are a pixel or two.
 *
 * Works by layer and not by `visible`, which belongs to whoever made the thing.
 */
import * as THREE from '../three';
import { resting } from './still-things';

/** Frames to get round to everything once. */
const ROUND = 6;
/** Frames between looks for things that were added since. */
const RENEW = 240;
/** Shown again a little sooner than hidden, so nothing flickers on the line. */
const SLACK = 0.85;

interface Thing {
  o: THREE.Mesh | THREE.Sprite;
  centre: THREE.Vector3;
  radius: number;
  hidden: boolean;
  /** Many of one kind, strewn about: where they lie. */
  box?: THREE.Box3;
}

export class SmallThings {
  private list: Thing[] = [];
  private known = new Map<THREE.Object3D, Thing>();
  private tick = 0;
  private at = new THREE.Vector3();

  /** `pixels` is how wide something has to look, in points of the screen, to be drawn. */
  constructor(private readonly root: THREE.Object3D, public pixels: number) {}

  private collect(): void {
    const next = new Map<THREE.Object3D, Thing>();
    this.list = [];
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const sprite = (o as THREE.Sprite).isSprite;
      if (!sprite && (!mesh.isMesh || (o as THREE.SkinnedMesh).isSkinnedMesh)) return;
      const many = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null;
      // Those that fly or roll about are somewhere else every frame.
      if (many && many.instanceMatrix.usage !== THREE.StaticDrawUsage) return;
      // Shadows are drawn once and kept, so what throws one stays. So does what is moved by hand every frame.
      if (o.castShadow || !o.frustumCulled) return;
      let t = this.known.get(o);
      if (!t) {
        const g = mesh.geometry;
        if (!sprite && !g.boundingSphere) g.computeBoundingSphere();
        const s = sprite ? null : g.boundingSphere;
        t = { o: mesh, centre: s ? s.center.clone() : new THREE.Vector3(), radius: s ? s.radius : 0.7, hidden: false };
        if (many) this.measure(t, many);
      }
      next.set(o, t);
      this.list.push(t);
    });
    this.known = next;
  }

  /** Where the strewn ones lie, and how big the biggest is. */
  private measure(t: Thing, many: THREE.InstancedMesh): void {
    const box = new THREE.Box3();
    const m = new THREE.Matrix4();
    let biggest = 0;
    for (let i = 0; i < many.count; i++) {
      many.getMatrixAt(i, m);
      box.expandByPoint(this.at.setFromMatrixPosition(m));
      biggest = Math.max(biggest, m.getMaxScaleOnAxis());
    }
    t.radius *= biggest;
    t.box = box;
  }

  /** `height` is that of the picture, in points; `fov` its height in degrees. */
  update(eye: THREE.Vector3, fov: number, height: number): void {
    if (this.pixels <= 0 && this.list.length === 0) return;
    if (this.tick++ % RENEW === 0) this.collect();
    /** Points across, for something a metre wide a metre away. */
    const scale = height / 2 / Math.tan((fov * Math.PI) / 360);
    for (let i = this.tick % ROUND; i < this.list.length; i += ROUND) {
      const t = this.list[i];
      if (resting.has(t.o)) {
        t.hidden = false;
        continue;
      }
      const m = t.o.matrixWorld;
      // Their groups stand straight and unscaled, so a shift is all there is to undo.
      const away = t.box
        ? t.box.distanceToPoint(this.at.setFromMatrixPosition(m).negate().add(eye))
        : this.at.copy(t.centre).applyMatrix4(m).distanceTo(eye);
      const wide = (2 * t.radius * m.getMaxScaleOnAxis() * scale) / Math.max(0.1, away);
      const hide = wide < (t.hidden ? this.pixels : this.pixels * SLACK);
      if (hide === t.hidden) continue;
      t.hidden = hide;
      if (hide) t.o.layers.disable(0);
      else t.o.layers.enable(0);
    }
  }
}
