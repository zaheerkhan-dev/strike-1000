/**
 * The player's own right leg, for kicking. It is the same trousers, knee pad
 * and boot the operator wears, cut down to the triangles that hang on one leg.
 */
import * as THREE from '../three';
import { VM_SCALE } from '../weapons/weapon-3d-config';
import { loadSkinnedCharacter, SkinnedBotRig, type SkinnedPoseInput } from './skinned-bot';

const LEG = /Right(UpLeg|Leg|Foot|Toe)/;

/** The same mesh with only the triangles moved by the right leg. */
function legOnly(mesh: THREE.SkinnedMesh): THREE.BufferGeometry | null {
  const src = mesh.geometry;
  const index = src.getIndex();
  const si = src.getAttribute('skinIndex');
  const sw = src.getAttribute('skinWeight');
  if (!index || !si || !sw) return null;
  const mine = mesh.skeleton.bones.map((b) => LEG.test(b.name));
  const on = new Uint8Array(si.count);
  for (let v = 0; v < si.count; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (mine[si.getComponent(v, k)]) w += sw.getComponent(v, k);
    on[v] = w > 0.5 ? 1 : 0;
  }
  const kept: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (on[a] && on[b] && on[c]) kept.push(a, b, c);
  }
  if (kept.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  for (const [k, attr] of Object.entries(src.attributes)) geo.setAttribute(k, attr);
  geo.setIndex(kept);
  return geo;
}

const smooth = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

export class FirstPersonLeg {
  /** In camera space: its origin is the eye. */
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private rig: SkinnedBotRig | null = null;
  private geos: THREE.BufferGeometry[] = [];
  private disposed = false;
  private far = new THREE.Vector3(0, -3, 1);
  private pose: SkinnedPoseInput = {
    yaw: 0, pitch: 0, crouch: 0, move: 0, hipY: 0.9, hipX: 0, hipZ: 0, pelvisYaw: 0, pelvisList: 0,
    spinePitch: 0, spineYaw: 0, spineRoll: 0, torsoPitch: 0, torsoYaw: 0, torsoRoll: 0, headPitch: 0, headYaw: 0, headRoll: 0,
    legLHip: 0, legLKnee: 0, legLAnkle: 0, legLSpread: 0, legRHip: 0, legRKnee: 0, legRAnkle: 0, legRSpread: 0,
    gripRWorld: this.far, gripLWorld: this.far, blinded: 0, farDetail: false,
  };

  constructor() {
    this.root.visible = false;
    this.root.add(this.body);
    this.body.scale.setScalar(VM_SCALE);
  }

  load(): Promise<void> {
    return loadSkinnedCharacter('CT').then((cached) => {
      if (!cached || this.disposed || this.rig) return;
      const rig = new SkinnedBotRig(cached);
      const drop: THREE.Object3D[] = [];
      rig.root.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (!(mesh as THREE.Mesh).isMesh) return;
        const geo = mesh.isSkinnedMesh ? legOnly(mesh) : null;
        if (!geo) {
          drop.push(mesh);
          return;
        }
        this.geos.push(geo);
        mesh.geometry = geo;
        mesh.frustumCulled = false;
        mesh.castShadow = false;
      });
      for (const o of drop) o.visible = false;
      this.rig = rig;
      this.body.add(rig.root);
    });
  }

  /** `t` 0..1 through the kick, the boot landing at `hit`. `pitch`: how far up the player looks. */
  update(t: number, hit: number, pitch: number): void {
    const on = t > 0 && t < 1 && this.rig !== null;
    this.root.visible = on;
    if (!on || !this.rig) return;
    // The knee comes up folded, the heel is driven straight out, faster and faster, until the door stops it.
    const up = smooth(0, hit * 0.72, t);
    const push = Math.max(0, Math.min(1, (t - hit * 0.62) / (hit * 0.38)));
    const after = Math.max(0, t - hit);
    // The knee gives as the door gives, and then the foot goes down in front: a step, not a kick played backwards.
    const give = Math.sin(Math.PI * Math.min(1, after / 0.16)) * (after > 0 ? 1 : 0);
    const down = smooth(0.09, 0.42, after);
    const drive = push * push * push;
    const lift = up * (1 - down);
    const p = this.pose;
    p.legRHip = up * (1.38 + drive * 0.24) * (1 - down * 0.72);
    p.legRKnee = up * (2.05 - drive * 1.87) * (1 - down) + give * 0.3 + down * (0.55 - 0.4 * smooth(0.36, 0.56, after));
    // Toes pulled back, so that the heel and the flat of the sole meet the wood.
    p.legRAnkle = lift * (0.18 + drive * 0.24) - down * 0.12;
    p.legRSpread = -0.07 * lift;
    p.pelvisYaw = drive * 0.4 * (1 - down);
    p.spinePitch = -0.12 * up * (1 - drive) + drive * 0.12;
    this.root.rotation.x = -pitch * 0.85;
    // Closer to the eye than a real hip, or the boot would never be in the picture.
    this.body.position.set(0.02 - drive * 0.06, -1.46 - (1 - up) * 0.4 - down * 0.24, 0.17 - drive * 0.2 - down * 0.08);
    this.root.updateWorldMatrix(true, true);
    this.rig.applyLiving(p);
  }

  dispose(): void {
    this.disposed = true;
    for (const g of this.geos) g.dispose();
    this.rig?.dispose();
    this.root.removeFromParent();
  }
}
