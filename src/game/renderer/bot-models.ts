/**
 * Articulated low-poly CT / T combatants.
 * 4 meshes per bot + one contact shadow disc. Materials are shared per team.
 */
import * as THREE from '../three';
import { TEAM_CT_COLOR, TEAM_T_COLOR } from '../constants';
import type { Team } from '../types';
import { boxGeo } from './scene-builder';

const matCache = new Map<string, THREE.MeshStandardMaterial>();

function mat(key: string, color: number, rough: number, metal: number): THREE.MeshStandardMaterial {
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    matCache.set(key, m);
  }
  return m;
}

const shadowMat = new THREE.MeshBasicMaterial({
  color: 0x000000,
  transparent: true,
  opacity: 0.34,
  depthWrite: false,
});

const shadowGeo = new THREE.CircleGeometry(0.36, 12);

export interface BotPose {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number; // 0..1
  move: number; // 0..1 stride amplitude
  phase: number; // stride phase
  dead: boolean;
  deathT: number;
  firing: number; // 0..1 muzzle flash timer
}

export class BotModel {
  readonly group = new THREE.Group();
  private root = new THREE.Group();
  private hips = new THREE.Group();
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private torso: THREE.Mesh;
  private head: THREE.Mesh;
  private armL: THREE.Mesh;
  private armR: THREE.Mesh;
  private gun: THREE.Mesh;
  private flash: THREE.Mesh;
  private shadow: THREE.Mesh;
  private legGeo: THREE.BufferGeometry;

  constructor(team: Team) {
    const cloth = team === 'CT' ? TEAM_CT_COLOR : TEAM_T_COLOR;
    const vestColor = team === 'CT' ? 0x1d2f44 : 0x3d3722;
    const skin = 0xb08868;

    const clothMat = mat(`cloth-${team}`, cloth, 0.86, 0.04);
    const vestMat = mat(`vest-${team}`, vestColor, 0.7, 0.12);
    const skinMat = mat('skin', skin, 0.8, 0.0);
    const gunMat = mat('botgun', 0x22201e, 0.55, 0.6);

    this.shadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.015;
    this.group.add(this.shadow);

    this.group.add(this.root);

    /* legs — pivot at hip, geometry offset downward */
    this.legGeo = boxGeo(0.19, 0.86, 0.22, 1);
    this.legGeo.translate(0, -0.43, 0);
    this.legL = new THREE.Mesh(this.legGeo, clothMat);
    this.legR = new THREE.Mesh(this.legGeo, clothMat);
    this.legL.position.set(-0.13, 0, 0);
    this.legR.position.set(0.13, 0, 0);
    this.hips.add(this.legL, this.legR);
    this.hips.position.y = 0.86;
    this.root.add(this.hips);

    /* torso */
    const torsoGeo = boxGeo(0.52, 0.6, 0.32, 1);
    this.torso = new THREE.Mesh(torsoGeo, vestMat);
    this.torso.position.y = 0.32;
    this.hips.add(this.torso);

    /* head + helmet */
    const headGeo = boxGeo(0.23, 0.24, 0.23, 1);
    this.head = new THREE.Mesh(headGeo, skinMat);
    this.head.position.y = 0.74;
    this.hips.add(this.head);

    const helmetGeo = boxGeo(0.27, 0.13, 0.27, 1);
    const helmet = new THREE.Mesh(helmetGeo, clothMat);
    helmet.position.y = 0.12;
    this.head.add(helmet);

    /* arms holding the weapon forward */
    const armGeo = boxGeo(0.13, 0.13, 0.42, 1);
    this.armL = new THREE.Mesh(armGeo, clothMat);
    this.armL.position.set(-0.2, 0.42, -0.24);
    this.armL.rotation.y = 0.18;
    this.armR = new THREE.Mesh(armGeo, clothMat);
    this.armR.position.set(0.2, 0.42, -0.24);
    this.armR.rotation.y = -0.18;
    this.hips.add(this.armL, this.armR);

    /* weapon */
    const gunGeo = boxGeo(0.09, 0.13, 0.66, 1);
    this.gun = new THREE.Mesh(gunGeo, gunMat);
    this.gun.position.set(0.06, 0.44, -0.5);
    this.hips.add(this.gun);

    /* muzzle flash billboard */
    const flashGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flash = new THREE.Mesh(flashGeo, flashMat);
    this.flash.position.set(0.06, 0.44, -0.86);
    this.flash.visible = false;
    this.hips.add(this.flash);
  }

  /** Update pose from simulation state. */
  apply(p: BotPose): void {
    this.group.position.set(p.x, 0, p.z);
    this.root.rotation.y = p.yaw;

    const crouchLift = 0.86 - p.crouch * 0.4;
    this.hips.position.y = crouchLift;
    const legScale = crouchLift / 0.86;
    this.legL.scale.y = legScale;
    this.legR.scale.y = legScale;

    // stride
    const swing = Math.sin(p.phase) * 0.62 * p.move;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;

    // torso aim pitch (clamped so the model never folds over)
    const pitch = Math.max(-0.85, Math.min(0.85, p.pitch));
    this.hips.rotation.x = pitch * 0.32;
    this.head.rotation.x = pitch * 0.5;
    this.gun.rotation.x = pitch * 0.42;

    // weapon bob
    this.gun.position.y = 0.44 + Math.sin(p.phase * 2) * 0.012 * p.move;

    this.flash.visible = p.firing > 0;
    if (p.firing > 0) {
      const s = 0.7 + p.firing * 0.8;
      this.flash.scale.set(s, s, s);
      (this.flash.material as THREE.MeshBasicMaterial).opacity = 0.55 + p.firing * 0.4;
    }

    if (p.dead) {
      const t = Math.min(1, p.deathT / 0.6);
      const eased = 1 - Math.pow(1 - t, 3);
      this.root.rotation.x = -eased * (Math.PI / 2) * 0.94;
      this.root.position.y = -eased * 0.12;
      this.hips.rotation.x = 0;
      this.legL.rotation.x = 0;
      this.legR.rotation.x = 0;
      this.shadow.visible = false;
      this.group.visible = p.deathT < 6;
    } else {
      this.root.rotation.x = 0;
      this.root.position.y = 0;
      this.shadow.visible = true;
      this.group.visible = true;
    }
  }

  reset(): void {
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.hips.rotation.set(0, 0, 0);
    this.flash.visible = false;
    this.group.visible = true;
    this.shadow.visible = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && m.geometry !== this.legGeo && m.geometry !== shadowGeo) {
        m.geometry.dispose();
      }
    });
    this.legGeo.dispose();
  }
}

export function disposeBotMaterials(): void {
  matCache.forEach((m) => m.dispose());
  matCache.clear();
}
