import * as THREE from '../three';
import type { Team } from '../types';
import { BotModel } from './bot-models';
import { RECHARGE, type Temporal } from '../systems/temporal';

/** A raised selector on the cellar machine, above its fixed pressure controls. */
export class TemporalConsole {
  readonly group = new THREE.Group();
  readonly hand = new THREE.Vector3();
  private dial = new THREE.Group();
  private lever = new THREE.Group();
  private lamp = new THREE.MeshBasicMaterial({ color: 0x69d7bc });
  private needle = new THREE.Group();
  private echoes = new Map<number, BotModel>();
  private film = new THREE.MeshBasicMaterial({ color: 0xa9cee0, transparent: true, depthWrite: false });
  private pull = 0;
  private face = dialPlate();
  private clock = 0;

  constructor(private scene: THREE.Scene) {
    const brass = new THREE.MeshStandardMaterial({ color: 0xcfa568, metalness: 0.5, roughness: 0.36 });
    const enamel = new THREE.MeshStandardMaterial({ color: 0x172525, roughness: 0.4 });
    const box = (
      parent: THREE.Group,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
    ) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const g = this.group;
    g.position.set(0, 1.06, -10.33);
    g.rotation.x = -0.38;
    box(g, brass, 0, 0, -0.09, 0.81, 0.35, 0.22);
    box(g, enamel, 0, 0, 0.025, 0.785, 0.325, 0.02);
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.78, 0.32),
      new THREE.MeshBasicMaterial({ map: this.face }),
    );
    plate.position.z = 0.036;
    g.add(plate);
    const face = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.068, 32), brass);
    face.rotation.x = Math.PI / 2;
    this.dial.position.set(-0.2, -0.015, 0.07);
    this.dial.add(face);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.075, 0.013, 32), enamel);
    grip.rotation.x = Math.PI / 2;
    grip.position.z = 0.038;
    this.dial.add(grip);
    box(this.dial, brass, 0, 0.038, 0.046, 0.009, 0.061, 0.006);
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.61;
      box(
        g,
        brass,
        -0.2 + 0.127 * Math.sin(a),
        -0.015 + 0.127 * Math.cos(a),
        0.04,
        0.01,
        0.029,
        0.012,
      ).rotation.z = -a;
    }
    this.needle.position.set(0.055, -0.05, 0.05);
    box(this.needle, brass, 0, 0.055, 0, 0.009, 0.11, 0.01);
    box(g, this.lamp, 0.055, -0.095, 0.043, 0.09, 0.018, 0.015);
    this.lever.position.set(0.268, -0.04, 0.05);
    box(this.lever, brass, 0, 0.078, 0, 0.018, 0.156, 0.018);
    box(this.lever, brass, 0, 0.156, 0, 0.132, 0.039, 0.042);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.106, 14), enamel);
    handle.rotation.z = Math.PI / 2;
    handle.position.y = 0.156;
    this.lever.add(handle);
    g.add(this.dial, this.needle, this.lever);
    scene.add(g);
    this.update(null, false, 0);
  }

  update(t: Temporal | null, powered: boolean, dt: number, waking = false) {
    this.clock += dt;
    const energy = powered && t ? 1 - Math.min(1, t.cooldown / RECHARGE) : 0;
    this.lamp.color.setHex(!powered ? 0x473730 : energy < 1 ? 0xd69355 : 0x73e2ca);
    if (waking) this.lamp.color.setScalar(0.15 + 0.08 * Math.sin(7 * this.clock));
    this.needle.rotation.z = 0.8 - 1.6 * energy - (waking ? 0.16 + 0.11 * Math.sin(this.clock * 17) : 0);
    this.dial.rotation.z += ((2 - (t?.index ?? 2)) * 0.61 - this.dial.rotation.z) * (1 - Math.exp(-19 * dt));
    this.pull += ((t?.cooldown ? 1 : 0) - this.pull) * (1 - Math.exp(-12 * dt));
    this.lever.rotation.x = 0.3 + 1.8 * this.pull * (1 - energy);
    this.hand.set(0, 0, 0.04);
    this.dial.localToWorld(this.hand);
    if (this.pull > 0) this.hand.lerp(this.lever.localToWorld(point.set(0, 0.156, 0)), Math.min(1, this.pull * 2));
    for (const model of this.echoes.values()) model.group.visible = false;
    return this.dial.rotation.z;
  }

  echo(t: Temporal, id: number, team: Team, dt: number, dim: boolean) {
    if (!t.friendly(id, team)) return;
    const p = t.past(id, 2);
    if (!p) return;
    let model = this.echoes.get(id);
    if (!model) {
      model = new BotModel(team, p.weapon, 0, true);
      model.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = this.film;
      });
      this.scene.add(model.group);
      this.echoes.set(id, model);
    }
    this.film.opacity = (dim ? 0.095 : 0.3) * Math.min(1, t.remaining * 3, (12 - t.remaining) * 3);
    model.apply({ ...p, move: Math.min(1, p.speed / 3.2), firing: 0, dead: false, deathT: 0, dt });
  }

  dispose() {
    this.echoes.forEach((m) => m.dispose());
    this.film.dispose();
    this.face.dispose();
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    this.group.removeFromParent();
  }
}
const point = new THREE.Vector3();

function dialPlate() {
  const canvas = document.createElement('canvas');
  canvas.width = 780;
  canvas.height = 320;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#192827';
  c.fillRect(0, 0, 780, 320);
  c.strokeStyle = '#ab8850';
  c.lineWidth = 2;
  c.strokeRect(8, 8, 764, 304);
  c.fillStyle = '#e1c594';
  c.textAlign = 'center';
  c.font = 'bold 19px Georgia';
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.61;
    c.fillText(['I', 'II', 'III', 'IV', 'V'][i + 2], 190 + 157 * Math.sin(a), 182 - 157 * Math.cos(a));
  }
  c.fillText('CHARGE', 445, 52);
  c.fillText('ENGAGE', 658, 285);
  c.fillText('8  :  1  7', 190, 291);
  c.save();
  c.translate(445, 210);
  for (let i = -10; i <= 10; i++) {
    c.save();
    c.rotate(i * 0.08);
    c.fillRect(-1, -130, 3, i % 5 ? 9 : 18);
    c.restore();
  }
  c.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
