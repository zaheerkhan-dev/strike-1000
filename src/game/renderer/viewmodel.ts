/**
 * First-person weapon viewmodels — procedural boxes, rendered in a second
 * pass (own scene + camera) so they never clip into the arena walls.
 */
import * as THREE from '../three';
import { WEAPONS } from '../weapons/weapon-specs';
import type { WeaponId } from '../types';
import type { TextureSet } from './textures';
import { loadAk47Model, type Ak47Model } from './ak47-model';

interface Build {
  group: THREE.Group;
  tip: THREE.Vector3;
  base: THREE.Vector3;
}

export interface VmState {
  speed: number;
  grounded: boolean;
  crouching: boolean;
  swayX: number;
  swayY: number;
  scoped: boolean;
  reloading: boolean;
}

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.01, 6);

  private builds = new Map<WeaponId, Build>();
  private current: Build | null = null;
  private weaponId: WeaponId = 1;
  private flash: THREE.Mesh;
  private flashLife = 0;
  private bobT = 0;
  private recoilZ = 0;
  private recoilPitch = 0;
  private recoilYaw = 0;
  private reloadT = 0;
  private reloadDur = 0;
  private drawT = 1;
  private drawDur = 0.5;
  private swayAccX = 0;
  private swayAccY = 0;
  private swayX = 0;
  private swayY = 0;
  private silencerMesh: THREE.Mesh | null = null;
  private ak47: Ak47Model | null = null;

  private mats = {
    // NOTE: keep metalness well under ~0.5. There is no environment map in the
    // viewmodel scene, so high-metalness surfaces have nothing to reflect and
    // render as flat black silhouettes.
    metal: new THREE.MeshStandardMaterial({ color: 0x4a4642, roughness: 0.4, metalness: 0.4 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2e2e34, roughness: 0.74, metalness: 0.14 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x7c4f2b, roughness: 0.68, metalness: 0.04 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xb6bcc4, roughness: 0.28, metalness: 0.5 }),
    olive: new THREE.MeshStandardMaterial({ color: 0x535d3a, roughness: 0.7, metalness: 0.18 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x22343e,
      roughness: 0.12,
      metalness: 0.45,
      emissive: new THREE.Color(0x0e2632),
    }),
  };

  private geometries: THREE.BufferGeometry[] = [];

  constructor(textures: TextureSet) {
    this.camera.position.set(0, 0, 0);
    const key = new THREE.DirectionalLight(0xffe0b8, 2.6);
    key.position.set(0.5, 1, 0.6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xc2c9d2, 0.85);
    rim.position.set(-0.8, 0.2, -0.5);
    this.scene.add(rim);
    // gunmetal needs a real base lift or the viewmodel silhouettes out
    this.scene.add(new THREE.AmbientLight(0x9a8a70, 2.3));
    const bounce = new THREE.DirectionalLight(0xffc890, 0.7);
    bounce.position.set(0, -0.7, 0.3);
    this.scene.add(bounce);

    const flashMat = new THREE.MeshBasicMaterial({
      map: textures.muzzle,
      color: 0xffd9a0,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flashGeo = new THREE.PlaneGeometry(0.26, 0.26);
    this.geometries.push(flashGeo);
    this.flash = new THREE.Mesh(flashGeo, flashMat);
    this.flash.visible = false;
    this.scene.add(this.flash);

    this.builds.set(1, this.buildAK());
    this.builds.set(2, this.buildM4());
    this.builds.set(3, this.buildMP5());
    this.builds.set(4, this.buildDeagle());
    this.builds.set(5, this.buildAWP());
    this.builds.forEach((b) => {
      b.group.visible = false;
      this.scene.add(b.group);
    });
    this.setWeapon(1, false);
    this.installAk47();
  }

  private part(
    w: number,
    h: number,
    d: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
  ): THREE.Mesh {
    const g = new THREE.BoxGeometry(w, h, d);
    this.geometries.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    return mesh;
  }

  private cyl(
    r1: number,
    r2: number,
    len: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    seg = 10,
  ): THREE.Mesh {
    const g = new THREE.CylinderGeometry(r1, r2, len, seg);
    g.rotateX(Math.PI / 2);
    this.geometries.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    return mesh;
  }

  /* ------------------------------------------------------------ models */
  private buildAK(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.2, -0.16, -0.56);
    g.add(this.part(0.072, 0.1, 0.42, this.mats.metal, 0, 0, -0.1));
    g.add(this.cyl(0.017, 0.017, 0.44, this.mats.steel, 0, 0.024, -0.5));
    g.add(this.part(0.062, 0.078, 0.26, this.mats.wood, 0, 0.004, -0.33));
    g.add(this.part(0.03, 0.03, 0.3, this.mats.metal, 0, 0.062, -0.34));
    const stock = this.part(0.056, 0.092, 0.3, this.mats.wood, 0, -0.012, 0.24);
    stock.rotation.x = -0.06;
    g.add(stock);
    const mag = this.part(0.046, 0.21, 0.095, this.mats.metal, 0, -0.14, -0.05);
    mag.rotation.x = 0.3;
    g.add(mag);
    const grip = this.part(0.044, 0.13, 0.07, this.mats.dark, 0, -0.11, 0.09);
    grip.rotation.x = -0.2;
    g.add(grip);
    g.add(this.part(0.02, 0.028, 0.03, this.mats.dark, 0, 0.078, -0.02));
    g.add(this.part(0.012, 0.012, 0.02, this.mats.steel, 0, 0.1, -0.02));
    g.position.copy(base);
    return { group: g, tip: new THREE.Vector3(0, 0.024, -0.74), base };
  }

  private buildM4(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.2, -0.16, -0.56);
    g.add(this.part(0.07, 0.1, 0.44, this.mats.dark, 0, 0, -0.1));
    g.add(this.cyl(0.015, 0.015, 0.36, this.mats.metal, 0, 0.014, -0.46));
    g.add(this.part(0.06, 0.076, 0.26, this.mats.dark, 0, 0.002, -0.32));
    g.add(this.part(0.05, 0.028, 0.3, this.mats.metal, 0, 0.068, -0.2));
    const stock = this.part(0.056, 0.088, 0.28, this.mats.dark, 0, -0.004, 0.24);
    g.add(stock);
    const mag = this.part(0.044, 0.2, 0.085, this.mats.metal, 0, -0.135, -0.04);
    mag.rotation.x = 0.16;
    g.add(mag);
    const grip = this.part(0.042, 0.13, 0.068, this.mats.dark, 0, -0.108, 0.09);
    grip.rotation.x = -0.22;
    g.add(grip);
    g.add(this.part(0.03, 0.036, 0.05, this.mats.metal, 0, 0.086, -0.06));
    // suppressor (toggled)
    const sil = this.cyl(0.031, 0.031, 0.22, this.mats.metal, 0, 0.014, -0.72);
    sil.visible = false;
    g.add(sil);
    this.silencerMesh = sil;
    g.position.copy(base);
    return { group: g, tip: new THREE.Vector3(0, 0.014, -0.84), base };
  }

  private buildMP5(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.185, -0.15, -0.5);
    g.add(this.part(0.068, 0.092, 0.34, this.mats.dark, 0, 0, -0.06));
    g.add(this.cyl(0.026, 0.026, 0.2, this.mats.metal, 0, 0.008, -0.28));
    g.add(this.part(0.036, 0.036, 0.16, this.mats.dark, 0, 0.052, -0.14));
    const mag = this.part(0.04, 0.22, 0.07, this.mats.metal, 0, -0.13, -0.02);
    mag.rotation.x = -0.16;
    g.add(mag);
    const grip = this.part(0.04, 0.12, 0.065, this.mats.dark, 0, -0.1, 0.09);
    grip.rotation.x = -0.24;
    g.add(grip);
    g.add(this.part(0.042, 0.042, 0.22, this.mats.metal, 0, 0.022, 0.2));
    g.add(this.part(0.036, 0.05, 0.03, this.mats.dark, 0, 0.026, 0.32));
    g.position.copy(base);
    return { group: g, tip: new THREE.Vector3(0, 0.008, -0.4), base };
  }

  private buildDeagle(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.16, -0.135, -0.42);
    g.add(this.part(0.055, 0.072, 0.3, this.mats.steel, 0, 0.024, -0.1));
    g.add(this.cyl(0.021, 0.021, 0.12, this.mats.steel, 0, 0.024, -0.3));
    g.add(this.part(0.05, 0.05, 0.16, this.mats.metal, 0, -0.022, -0.06));
    const grip = this.part(0.05, 0.17, 0.078, this.mats.dark, 0, -0.1, 0.06);
    grip.rotation.x = -0.28;
    g.add(grip);
    g.add(this.part(0.012, 0.014, 0.02, this.mats.dark, 0, 0.064, -0.24));
    g.add(this.part(0.036, 0.03, 0.04, this.mats.dark, 0, 0.052, 0.02));
    g.position.copy(base);
    return { group: g, tip: new THREE.Vector3(0, 0.024, -0.37), base };
  }

  private buildAWP(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.21, -0.165, -0.64);
    g.add(this.part(0.062, 0.088, 0.5, this.mats.olive, 0, 0, -0.08));
    g.add(this.cyl(0.014, 0.014, 0.52, this.mats.metal, 0, 0.026, -0.6));
    const stock = this.part(0.052, 0.11, 0.3, this.mats.olive, 0, -0.014, 0.3);
    g.add(stock);
    // scope
    const scope = this.cyl(0.034, 0.034, 0.32, this.mats.dark, 0, 0.1, -0.14, 12);
    g.add(scope);
    g.add(this.cyl(0.042, 0.036, 0.06, this.mats.dark, 0, 0.1, -0.31, 12));
    g.add(this.cyl(0.036, 0.042, 0.06, this.mats.dark, 0, 0.1, 0.03, 12));
    g.add(this.part(0.02, 0.05, 0.03, this.mats.metal, 0, 0.062, -0.24));
    g.add(this.part(0.02, 0.05, 0.03, this.mats.metal, 0, 0.062, -0.02));
    // bolt
    g.add(this.part(0.06, 0.018, 0.018, this.mats.steel, 0.045, 0.026, 0.04));
    g.add(this.part(0.018, 0.018, 0.018, this.mats.steel, 0.075, 0.026, 0.04));
    // mag
    const mag = this.part(0.042, 0.12, 0.08, this.mats.dark, 0, -0.1, -0.02);
    g.add(mag);
    g.position.copy(base);
    return { group: g, tip: new THREE.Vector3(0, 0.026, -0.9), base };
  }

  /**
   * Swap the procedural AK for the authored glTF asset once it decodes.
   *
   * The procedural build stays put until the load resolves, and stays in place
   * for good if it rejects — a missing asset degrades to the hand-built rifle
   * rather than an empty hand. The asset is fitted to the procedural rifle's own
   * bounds so this reads as a model swap, not a re-tune of the whole viewmodel.
   */
  private installAk47(): void {
    const procedural = this.builds.get(1);
    if (!procedural) return;

    /* Local bounds of the procedural AK, measured with the group transform
     * neutralised so the result is group-local rather than world. */
    const savedPos = procedural.group.position.clone();
    procedural.group.position.set(0, 0, 0);
    procedural.group.updateMatrixWorld(true);
    const target = new THREE.Box3().setFromObject(procedural.group);
    procedural.group.position.copy(savedPos);
    procedural.group.updateMatrixWorld(true);

    loadAk47Model(target)
      .then((model) => {
        this.ak47 = model;
        const build: Build = {
          group: model.group,
          tip: model.tip,
          base: procedural.base.clone(),
        };
        model.group.position.copy(build.base);
        this.scene.add(model.group);
        this.builds.set(1, build);

        /* Retire the procedural rifle; its geometries stay tracked for dispose. */
        this.scene.remove(procedural.group);
        procedural.group.visible = false;

        if (this.weaponId === 1) {
          this.current = build;
        } else {
          model.group.visible = false;
        }
      })
      .catch((err: unknown) => {
        console.warn('[viewmodel] AK-47 asset unavailable, keeping procedural build', err);
      });
  }

  /* ----------------------------------------------------------- controls */
  setWeapon(id: WeaponId, silenced: boolean): void {
    this.weaponId = id;
    this.builds.forEach((b, k) => {
      b.group.visible = k === id;
    });
    this.current = this.builds.get(id) ?? null;
    if (this.silencerMesh) this.silencerMesh.visible = silenced;
    this.drawT = 0;
    this.drawDur = WEAPONS[id].drawTime;
    this.reloadT = 0;
    this.recoilZ = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
  }

  setSilenced(silenced: boolean): void {
    if (this.silencerMesh) this.silencerMesh.visible = silenced;
  }

  trigger(): void {
    const spec = WEAPONS[this.weaponId];
    const kick = spec.id === 5 ? 1.5 : spec.id === 4 ? 1.1 : spec.id === 3 ? 0.5 : 0.7;
    this.recoilZ += 0.055 * kick;
    this.recoilPitch += 0.11 * kick;
    this.recoilYaw += (Math.random() - 0.5) * 0.03 * kick;
    this.flashLife = 0.045;
    this.flash.visible = true;
    const s = 0.75 + Math.random() * 0.5;
    this.flash.scale.set(s, s, s);
  }

  startReload(duration: number): void {
    this.reloadT = 0.0001;
    this.reloadDur = duration;
  }

  cancelReload(): void {
    this.reloadT = 0;
  }

  addSway(dx: number, dy: number): void {
    this.swayAccX += dx * 0.00035;
    this.swayAccY += dy * 0.00035;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, s: VmState): void {
    if (!this.current) return;
    const b = this.current;
    const spec = WEAPONS[this.weaponId];

    /* draw */
    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt / Math.max(0.05, this.drawDur));
    const drawEase = 1 - Math.pow(1 - this.drawT, 3);
    const drawDrop = (1 - drawEase) * 0.42;

    /* reload */
    let reloadDrop = 0;
    let reloadRot = 0;
    if (this.reloadT > 0) {
      this.reloadT += dt;
      const p = Math.min(1, this.reloadT / this.reloadDur);
      const arc = Math.sin(p * Math.PI);
      reloadDrop = arc * 0.2;
      reloadRot = arc * 0.85;
      if (p >= 1) this.reloadT = 0;
    }

    /* bob */
    const moveAmt = Math.min(1, s.speed / 4.2);
    this.bobT += dt * (5.2 + s.speed * 1.35);
    const bobX = Math.sin(this.bobT) * 0.014 * moveAmt;
    const bobY = Math.abs(Math.cos(this.bobT)) * 0.012 * moveAmt;

    /* sway */
    this.swayX += (s.swayX - this.swayX) * (1 - Math.exp(-9 * dt));
    this.swayY += (s.swayY - this.swayY) * (1 - Math.exp(-9 * dt));
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);

    /* recoil spring */
    const k = 1 - Math.exp(-14 * dt);
    this.recoilZ += (0 - this.recoilZ) * k;
    this.recoilPitch += (0 - this.recoilPitch) * k;
    this.recoilYaw += (0 - this.recoilYaw) * k;

    const crouchDrop = s.crouching ? 0.012 : 0;
    b.group.position.set(
      b.base.x + bobX + this.swayX + this.swayAccX,
      b.base.y + bobY + this.swayY + this.swayAccY - drawDrop - reloadDrop - crouchDrop,
      b.base.z + this.recoilZ,
    );
    b.group.rotation.set(
      this.recoilPitch - reloadRot,
      this.recoilYaw + this.swayX * 0.6,
      reloadRot * 0.45,
    );

    /* muzzle flash follows the barrel tip */
    if (this.flashLife > 0) {
      this.flashLife -= dt;
      this.flash.position.set(
        b.tip.x + b.group.position.x,
        b.tip.y + b.group.position.y,
        b.tip.z + b.group.position.z,
      );
      this.flash.rotation.z = Math.random() * Math.PI;
      if (this.flashLife <= 0) this.flash.visible = false;
    }

    b.group.visible = !s.scoped && this.drawT > 0.02;
    if (spec.id === 5 && s.scoped) b.group.visible = false;
  }

  dispose(): void {
    if (this.ak47) {
      /* The loaded asset owns its geometries, which are not in `this.geometries`. */
      this.ak47.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
      });
      this.ak47.materials.forEach((m) => m.dispose());
      this.scene.remove(this.ak47.group);
      this.ak47 = null;
    }
    this.geometries.forEach((g) => g.dispose());
    Object.values(this.mats).forEach((m) => m.dispose());
    (this.flash.material as THREE.Material).dispose();
  }
}
