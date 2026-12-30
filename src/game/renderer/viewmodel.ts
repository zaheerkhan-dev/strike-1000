/**
 * STRIKE 1000 — First-person viewmodel: weapon and grenade motion, lighting, muzzle flash.
 *
 * Weapons are posed in camera space from `WEAPON_3D_CONFIGS` (hip, ADS, sprint, recoil,
 * reload); `FirstPersonArmsRig` then wraps the player's own arms around whatever is held.
 */
import * as THREE from '../three';
import { clockModel } from './clock-model';
import { KNIFE, WEAPON_ORDER, WEAPONS } from '../weapons/weapon-specs';
import type { KnifeMove } from '../weapons/knife';
import { KNIFE_HOLD_POS, KnifeMotion } from './knife-timeline';
import { VM_FOV_HIP, WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import type { CharacterLoadout, GrenadeKind, SkinId, WeaponId } from '../types';
import { DEFAULT_CT_LOADOUT } from './character-catalog';
import type { TextureSet } from './textures';
import {
  loadWeaponViewModel,
  type WeaponViewModelRig,
} from './weapon-models';
import {
  cloneGrenadeGlb,
  createFallbackGrenade,
  disposeFallbackGrenade,
  loadGrenadeTemplate,
  type GrenadeParts,
} from './grenade-models';
import { SKINS } from './skins';
import { BodyActs } from './body-acts';
import { FirstPersonArmsRig } from './fp-arms';
import { FirstPersonLeg } from './fp-leg';
import { ViewModelRecoilSolver } from './viewmodel-recoil';
import { ShotgunAction } from '../weapons/shotgun';

interface Build {
  readonly rig: WeaponViewModelRig;
  readonly group: THREE.Group;
  /** Active muzzle tip (suppressed or not), group space. */
  readonly tip: THREE.Vector3;
  readonly base: THREE.Vector3;
  /** Rear end of the weapon that the wall-clearance tilt pivots around, group space. */
  readonly pivot: THREE.Vector3;
}

const WEAPON_IDS: readonly WeaponId[] = WEAPON_ORDER;

export interface VmState {
  handling?: number;
  speed: number;
  grounded: boolean;
  crouching: boolean;
  swayX: number;
  swayY: number;
  scoped: boolean;
  reloading: boolean;
  /** Metres from the camera to the nearest wall ahead (large when clear). */
  wallDist: number;
  /** The camera in the world and where it looks, for hands that reach into it. */
  view: THREE.PerspectiveCamera;
  pitch: number;
}

/** Approximate front of the held grenade, weapon space (for wall clearance). */
const GRENADE_TIP = new THREE.Vector3(0, 0, -0.14);

/* Wall clearance constants */
const WALL_TUCK_MAX = 0.26;
const WALL_LEAD = 0.9;
const WALL_NEAR = 0.5;
const WALL_MARGIN = 0.06;

const ZERO_VEC = new THREE.Vector3(0, 0, 0);

function smoothstep(a: number, e: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (e - a)));
  return t * t * (3 - 2 * t);
}

export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(VM_FOV_HIP, 1, 0.01, 6);

  private builds = new Map<WeaponId, Build>();
  private current: Build | null = null;
  private weaponId: WeaponId = 1;
  private skinId: SkinId = 'factory';
  private flash: THREE.Group;
  private flashMat: THREE.MeshBasicMaterial;
  private flashLife = 0;
  private flashFresh = false;

  /* Dynamic live world brazier torchlight in viewmodel camera space */
  private torchLight: THREE.PointLight;

  /* Organic motion & animation state */
  private bobT = 0;
  private breathT = 0;
  private sprintBlend = 0;
  private crouchBlend = 0;
  private fireRecentT = 0;
  private readonly recoil = new ViewModelRecoilSolver();
  /** The shotgun's pump and tube. The engine drives it, this shows it. */
  readonly shotgun = new ShotgunAction();
  private reloadT = 0;
  private reloadDur = 0;
  private drawT = 1;
  private drawDur = 0.5;
  private swayAccX = 0;
  private swayAccY = 0;
  private swayX = 0;
  private swayY = 0;
  private adsBlend = 0;
  private currentVmFov = VM_FOV_HIP;
  private landDip = 0;
  private wallTuck = 0;

  /* Zero-allocation per-frame scratch vectors/quaternions */
  private vmPos = new THREE.Vector3();
  private vmRecoilPivot = new THREE.Vector3();
  private vmAnchor = new THREE.Vector3();
  private vmTmp = new THREE.Vector3();
  private vmEuler = new THREE.Euler();
  private vmQuat = new THREE.Quaternion();
  private vmAdsOff = new THREE.Vector3();

  private vmRest = new THREE.Vector3();

  private silencedState = false;
  private opticPrefs: Partial<Record<WeaponId, boolean>> = { 1: false, 2: true };
  private fpArms: FirstPersonArmsRig | null = null;
  private activeLoadout: CharacterLoadout;
  readonly ready: Promise<void>;
  private disposed = false;

  /* First-person detachable Blender grenade viewmodel */
  private grenadeMode: GrenadeKind | null = null;
  private grenadeRoot = new THREE.Group();
  private grenadeRigs = new Map<GrenadeKind, GrenadeParts>();
  private grenadePrimeMode: 'over' | 'under' = 'over';
  private grenadePrimeT = 0;
  private grenadeThrowT = 0;
  private grenadeThrowing = false;
  private grenadeHiddenAfterThrow = false;
  private grenadeBase = new THREE.Vector3(0.095, -0.128, -0.35);

  private geometries: THREE.BufferGeometry[] = [];

  constructor(textures: TextureSet, loadout: CharacterLoadout = DEFAULT_CT_LOADOUT) {
    this.activeLoadout = loadout;
    this.camera.position.set(0, 0, 0);

    /* Physical 4-source viewmodel lighting rig (replaces flat AmbientLight(2.3) washout!):
       Preserves real fabric folds on sleeves, molded armor ridges on gloves, AK wood grain,
       and steel bevel contrast while dynamically reacting to nearby arena wall braziers! */
    const hemi = new THREE.HemisphereLight(0xa6bdd6, 0x38261a, 0.92);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffe5c2, 2.35);
    key.position.set(0.55, 1.05, 0.62);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xb8d0ea, 1.25);
    rim.position.set(-0.85, 0.35, -0.55);
    this.scene.add(rim);

    const bounce = new THREE.DirectionalLight(0xffbe82, 0.45);
    bounce.position.set(0.1, -0.75, 0.35);
    this.scene.add(bounce);

    /* Dynamic live firelight mirroring the nearest burning arena brazier in camera space */
    this.torchLight = new THREE.PointLight(0xff9b42, 0, 4.8, 1.6);
    this.torchLight.position.set(0.6, 0.4, -0.6);
    this.scene.add(this.torchLight);

    const flashMat = new THREE.MeshBasicMaterial({
      map: textures.muzzle,
      color: 0xffd9a0,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const flashGeo = new THREE.PlaneGeometry(0.28, 0.28);
    this.geometries.push(flashGeo);
    const flashGroup = new THREE.Group();
    const fFront = new THREE.Mesh(flashGeo, flashMat);
    const fSideA = new THREE.Mesh(flashGeo, flashMat);
    fSideA.rotation.y = Math.PI / 2;
    fSideA.position.z = -0.05;
    fSideA.scale.set(0.95, 0.62, 1);
    const fSideB = new THREE.Mesh(flashGeo, flashMat);
    fSideB.rotation.x = Math.PI / 2;
    fSideB.position.z = -0.05;
    fSideB.scale.set(0.62, 0.95, 1);
    flashGroup.add(fFront, fSideA, fSideB);
    flashGroup.renderOrder = 4;
    flashGroup.visible = false;
    this.flashMat = flashMat;
    this.flash = flashGroup;
    this.scene.add(this.flash);

    this.grenadeRoot.visible = false;
    this.scene.add(this.grenadeRoot);

    this.setWeapon(1, false);
    const arms = FirstPersonArmsRig.create(this.activeLoadout)
      .then((rig) => {
        if (this.disposed) {
          rig.dispose();
          return;
        }
        this.fpArms = rig;
        rig.reach = this.acts;
        void rig.applyLoadout(this.activeLoadout);
        this.attachArms();
      })
      .catch((err: unknown) => {
        console.warn('[viewmodel] First-person arms failed to initialize:', err);
      });
    this.scene.add(this.leg.root);
    const leg = this.leg.load().catch((err: unknown) => {
      console.warn('[viewmodel] The kicking leg failed to load:', err);
    });
    this.ready = Promise.all([arms, leg, ...WEAPON_IDS.map((id) => this.installWeapon(id))]).then(() => undefined);
  }

  /** Live hot-swap sleeves/gloves/bare-hands whenever player wardrobe loadout changes! */
  setLoadout(loadout: CharacterLoadout): void {
    this.activeLoadout = loadout;
    if (this.fpArms) {
      void this.fpArms.applyLoadout(loadout);
    }
  }

  /**
   * Transform the nearest burning arena wall brazier into camera-local viewmodel
   * coordinates (zero per-frame allocations!) so gloves, sleeves & steel react to live fire!
   */
  updateEnvironmentLighting(
    camX: number,
    camY: number,
    camZ: number,
    camYaw: number,
    torchX: number,
    torchY: number,
    torchZ: number,
    torchIntensity: number,
    timeSec: number,
  ): void {
    if (torchIntensity <= 0.01) {
      this.torchLight.intensity = 0;
      return;
    }
    const dx = torchX - camX;
    const dy = torchY - camY;
    const dz = torchZ - camZ;
    // Rotate world delta by inverse camera yaw into camera-local space
    const c = Math.cos(camYaw);
    const s = Math.sin(camYaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const dist = Math.hypot(lx, dy, lz) || 1;
    // Place normalized direction at 1.35 m inside the viewmodel lighting rig so falloff stays smooth
    const scale = 1.35 / dist;
    this.torchLight.position.set(lx * scale, dy * scale, lz * scale);
    const flicker = 0.92 + 0.08 * Math.sin(timeSec * 11.4) + 0.04 * Math.sin(timeSec * 19.7);
    this.torchLight.intensity = Math.min(2.6, torchIntensity * 2.4 * flicker);
  }

  private parkGrenadeRigs(): void {
    this.grenadeRigs.forEach((rig) => {
      if (rig.root.parent !== this.grenadeRoot) {
        this.grenadeRoot.add(rig.root);
      }
      rig.root.visible = false;
    });
  }

  /** Hands on handles and ledges, and the kicking leg. */
  readonly acts = new BodyActs();
  private readonly leg = new FirstPersonLeg();

  private clock: THREE.Group | null = null;
  private clockHand: THREE.Object3D | null = null;

  /** Arms share the parent space of whatever is held. */
  private attachArms(): void {
    if (!this.fpArms) return;
    const parent = this.grenadeMode ? this.grenadeRoot : this.scene;
    if (this.fpArms.root.parent !== parent) parent.add(this.fpArms.root);
    this.fpArms.root.visible = this.grenadeMode !== null || this.current !== null;
  }

  private installWeapon(id: WeaponId): Promise<void> {
    return loadWeaponViewModel(id)
      .then((rig) => {
        if (this.disposed) {
          rig.dispose();
          return;
        }
        const wantOptic = this.opticPrefs[id];
        if (wantOptic !== undefined) rig.setOpticVisible(wantOptic);
        const base = new THREE.Vector3(...WEAPON_3D_CONFIGS[id].hipBasePos);
        rig.group.position.copy(base);
        rig.group.visible = false;
        this.scene.add(rig.group);
        const build: Build = {
          rig,
          group: rig.group,
          tip: rig.setSilenced(id === 2 && this.silencedState).clone(),
          base,
          pivot: new THREE.Vector3(0, 0, rig.rearZ),
        };
        this.builds.set(id, build);
        if (this.weaponId === id) {
          rig.applySkin(this.skinId);
          if (this.grenadeMode === null) {
            this.current = build;
            this.attachArms();
          }
        }
      })
      .catch((err: unknown) => {
        console.warn(`[viewmodel] Weapon ${id} failed to load`, err);
      });
  }

  /* -------------------------------------------------------------- skins */

  setSkin(id: SkinId): void {
    this.skinId = SKINS[id] ? id : 'factory';
    this.applySkin();
  }

  private applySkin(): void {
    this.builds.get(this.weaponId)?.rig.applySkin(this.skinId);
  }

  setWeaponOptics(akOptic: boolean, m4Optic: boolean): void {
    this.opticPrefs[1] = akOptic;
    this.opticPrefs[2] = m4Optic;
    this.builds.get(1)?.rig.setOpticVisible(akOptic);
    this.builds.get(2)?.rig.setOpticVisible(m4Optic);
  }

  /* ----------------------------------------------------------- controls */

  setEnvironment(env: THREE.Texture | null): void {
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.85;
  }

  private ensureGrenadeRig(kind: GrenadeKind): GrenadeParts {
    const existing = this.grenadeRigs.get(kind);
    if (existing) {
      if (!existing.isGlb) {
        const glb = cloneGrenadeGlb(kind);
        if (glb) {
          this.swapGrenadeRig(kind, existing, glb);
          return glb;
        }
      }
      return existing;
    }

    const parts = cloneGrenadeGlb(kind) ?? createFallbackGrenade(kind);
    parts.root.visible = false;
    this.grenadeRoot.add(parts.root);
    this.grenadeRigs.set(kind, parts);

    if (!parts.isGlb) {
      void loadGrenadeTemplate(kind).then(() => {
        if (this.disposed) return;
        const cur = this.grenadeRigs.get(kind);
        if (!cur || cur.isGlb) return;
        const glb = cloneGrenadeGlb(kind);
        if (glb) this.swapGrenadeRig(kind, cur, glb);
      });
    }
    return parts;
  }

  private swapGrenadeRig(kind: GrenadeKind, oldRig: GrenadeParts, newRig: GrenadeParts): void {
    const wasVis = oldRig.root.visible;
    oldRig.root.removeFromParent();
    disposeFallbackGrenade(oldRig);
    newRig.root.visible = wasVis;
    this.grenadeRoot.add(newRig.root);
    this.grenadeRigs.set(kind, newRig);
  }

  setGrenade(kind: GrenadeKind): void {
    if (this.clock) this.clock.visible = false;
    this.grenadeMode = kind;
    this.resetActiveMagazine();
    this.adsBlend = 0;
    this.vmAdsOff.set(0, 0, 0);
    this.swayAccX = 0;
    this.swayAccY = 0;
    this.builds.forEach((b) => {
      b.group.visible = false;
    });
    const rig = this.ensureGrenadeRig(kind);
    this.parkGrenadeRigs();
    rig.root.visible = true;
    rig.pullPinRing.position.copy(rig.pinRestPos);
    rig.pullPinRing.rotation.set(0, 0, 0);
    rig.pullPinRing.visible = true;
    rig.safetySpoon.position.copy(rig.spoonRestPos);
    rig.safetySpoon.rotation.set(0, 0, 0);
    rig.safetySpoon.visible = true;

    this.attachArms();

    this.grenadeRoot.visible = true;
    this.grenadePrimeT = 0;
    this.grenadeThrowT = 0;
    this.grenadeThrowing = false;
    this.grenadeHiddenAfterThrow = false;
    this.drawT = 0;
    this.drawDur = 0.28;
    this.reloadT = 0;
    this.flashLife = 0;
    this.flash.visible = false;
  }

  /** The Stopwatch: the pistol with a clock bolted on top. Any other draw puts it away. */
  setStopwatch(): void {
    this.setWeapon(4, false);
    const build = this.builds.get(4);
    if (!build) return;
    if (!this.clock) [this.clock, this.clockHand] = clockModel(0.19);
    this.clock.position.set(0, build.tip.y + 0.045, build.pivot.z * 0.35 + build.tip.z * 0.2);
    build.group.add(this.clock);
    this.clock.visible = true;
  }

  spinClock(turn: number): void {
    if (this.clockHand) this.clockHand.rotation.z = -turn;
  }

  setGrenadeAction(
    mode: 'over' | 'under',
    primeProgress: number,
    throwing: boolean,
    throwProgress: number,
  ): void {
    this.grenadePrimeMode = mode;
    const p = Math.max(0, Math.min(1, primeProgress));
    this.grenadePrimeT = p;
    this.grenadeThrowing = throwing;
    this.grenadeThrowT = Math.max(0, Math.min(1, throwProgress));
  }

  private resetActiveMagazine(): void {
    this.builds.forEach(({ rig }) => {
      if (!rig.magazine) return;
      rig.magazine.position.copy(rig.magazineRestPos);
      rig.magazine.rotation.copy(rig.magazineRestRot);
      rig.magazine.visible = true;
    });
  }

  setWeapon(id: WeaponId, silenced: boolean): void {
    if (this.clock) this.clock.visible = false;
    this.grenadeMode = null;
    this.grenadeRoot.visible = false;
    this.resetActiveMagazine();
    this.weaponId = id;
    this.builds.forEach((b, k) => {
      b.group.visible = k === id;
    });
    this.current = this.builds.get(id) ?? null;
    this.attachArms();
    this.applySkin();
    this.setSilenced(silenced);
    this.drawT = 0;
    this.drawDur = WEAPONS[id].drawTime;
    this.reloadT = 0;
    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.swayAccX = 0;
    this.swayAccY = 0;
    this.vmAdsOff.set(0, 0, 0);
    this.flashLife = 0;
    this.flashFresh = false;
    this.flash.visible = false;
    this.recoil.reset();
    if (id === KNIFE) this.knife.draw();
  }

  setSilenced(silenced: boolean): void {
    this.silencedState = silenced;
    const m4 = this.builds.get(2);
    if (m4) m4.tip.copy(m4.rig.setSilenced(silenced));
  }

  private readonly knife = new KnifeMotion();

  swingKnife(move: KnifeMove): void {
    if (this.weaponId === KNIFE && !this.grenadeMode) this.knife.swing(move);
  }

  /** The blade met somebody, or something it cannot cut. */
  knifeStruck(what: 'flesh' | 'hard'): void {
    this.knife.struck(what);
  }

  trigger(ads = false, suppressed = false): void {
    if (this.grenadeMode || !this.current || this.weaponId === KNIFE) return;
    const prof = WEAPON_3D_CONFIGS[this.weaponId].recoil;
    const adsMix = ads ? Math.max(0.7, this.adsBlend) : this.adsBlend;
    this.recoil.impulse(prof, adsMix, suppressed);
    this.fireRecentT = 0.24;
    this.fpArms?.triggerFirePulse();

    const fm = this.flashMat;
    if (suppressed) {
      this.flashLife = 0.024;
      fm.opacity = 0.22;
      const s = (adsMix > 0.4 ? 0.18 : 0.24) + Math.random() * 0.08;
      this.flash.scale.set(s, s, s);
    } else if (adsMix > 0.4) {
      this.flashLife = 0.032;
      fm.opacity = 0.62;
      const s = 0.58 + Math.random() * 0.14;
      this.flash.scale.set(s, s, s);
    } else {
      this.flashLife = 0.045;
      fm.opacity = 0.92;
      const s = 0.72 + Math.random() * 0.44;
      this.flash.scale.set(s, s, s);
    }
    // Eight pellets leave behind a ball of fire.
    if (this.weaponId === 6) {
      this.flash.scale.multiplyScalar(1.55);
      this.flashLife += 0.02;
    }
    this.flashFresh = true;
    this.flash.visible = true;
  }

  private syncViewmodelFov(dt: number, targetFov: number): void {
    const rate = dt > 0 ? 1 - Math.exp(-18 * dt) : 0;
    this.currentVmFov += (targetFov - this.currentVmFov) * rate;
    if (Math.abs(this.currentVmFov - this.camera.fov) > 0.02) {
      this.camera.fov = this.currentVmFov;
      this.camera.updateProjectionMatrix();
    }
  }

  startReload(duration: number): void {
    this.reloadT = 0.0001;
    this.reloadDur = duration;
  }

  cancelReload(): void {
    this.reloadT = 0;
    this.shotgun.reset();
    this.resetActiveMagazine();
  }

  addSway(dx: number, dy: number): void {
    this.swayAccX = Math.max(-0.045, Math.min(0.045, this.swayAccX + dx * 0.00035));
    this.swayAccY = Math.max(-0.045, Math.min(0.045, this.swayAccY + dy * 0.00035));
  }

  addLandingDip(strength: number): void {
    this.landDip = Math.min(0.055, this.landDip + strength * 0.0075);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  private solveWallTuck(dt: number, wallDist: number, baseZ: number, tip: THREE.Vector3): void {
    const reach = Math.max(0.2, -(baseZ + tip.z));
    const lead = Math.min(WALL_LEAD, reach * 0.5);
    const start = reach + lead;
    const full = Math.min(start - 0.05, Math.max(0.35, WALL_NEAR));
    const room = wallDist - WALL_MARGIN;

    let wantTuck = 0;
    if (room < start) {
      const t = Math.max(0, Math.min(1, (start - room) / Math.max(0.05, start - full)));
      wantTuck = WALL_TUCK_MAX * t * t * (3 - 2 * t);
    }

    this.wallTuck += (wantTuck - this.wallTuck) * (1 - Math.exp(-12 * dt));
  }

  update(dt: number, s: VmState): void {
    this.acts.update(dt, s.view, this.camera);
    this.leg.update(this.acts.kick, this.acts.kickHit, s.pitch);
    if (this.grenadeMode) {
      this.updateGrenadeView(dt, s);
      return;
    }
    if (!this.current) return;
    if (this.weaponId === KNIFE) {
      this.updateKnifeView(dt, s, this.current);
      return;
    }
    const b = this.current;
    const spec = WEAPONS[this.weaponId];
    const cfg = WEAPON_3D_CONFIGS[this.weaponId];

    if (this.fireRecentT > 0) this.fireRecentT = Math.max(0, this.fireRecentT - dt);

    /* draw with natural wrist roll settle */
    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt * (s.handling ?? 1) / Math.max(0.05, this.drawDur));
    const drawEase = 1 - Math.pow(1 - this.drawT, 3);
    const drawRem = 1 - drawEase;
    const drawDrop = drawRem * 0.38;
    const drawRoll = drawRem * cfg.equipRoll;
    const drawPitch = -drawRem * 0.24;

    /* reload choreography */
    const rig = b.rig;
    let reloadX = 0;
    let reloadDrop = 0;
    let reloadPitch = 0;
    let reloadRoll = 0;
    let seatKickY = 0;
    let activeReloadP = 0;
    const pump = this.weaponId === 6 ? this.shotgun : null;
    const isReloading = this.reloadT > 0 || (pump !== null && pump.raise > 0);

    if (this.reloadT > 0) {
      this.reloadT += dt * (s.handling ?? 1);
      const p = Math.min(1, this.reloadT / Math.max(0.1, this.reloadDur));
      activeReloadP = p;

      const env = smoothstep(0.0, 0.14, p) * smoothstep(1.0, 0.86, p);
      reloadX = -env * (cfg.isPistol ? 0.042 : 0.044);
      reloadDrop = -env * (cfg.isPistol ? 0.072 : 0.056);
      reloadPitch = env * (cfg.isPistol ? 0.26 : 0.24);
      reloadRoll = -env * (cfg.isPistol ? 0.42 : 0.46);

      // Tactile upward lock impulse when fresh magazine seats into magwell
      if (p >= 0.61 && p < 0.72) {
        const sp = (p - 0.61) / 0.11;
        seatKickY = Math.sin(sp * Math.PI) * 0.014;
        reloadPitch += Math.sin(sp * Math.PI) * 0.038;
      }

      if (p >= 1) {
        this.reloadT = 0;
        this.resetActiveMagazine();
      }
    }

    if (pump) {
      // Rolled over so the port faces you, with a nudge for every shell and every pump.
      const nudge = Math.sin(smoothstep(0.55, 0.85, pump.shell) * Math.PI) * pump.raise;
      reloadX = -0.05 * pump.raise;
      reloadDrop = -0.012 * pump.raise - nudge * 0.007;
      reloadPitch = 0.2 * pump.raise + nudge * 0.03 + pump.slide * 0.055;
      reloadRoll = -0.78 * pump.raise - pump.slide * 0.07;
    }

    /* ADS blend & narrowed sight FOV */
    const wantAds = s.scoped && spec.id !== 5 && this.reloadT === 0 && !(pump && pump.raise > 0) && this.drawT > 0.75;
    this.adsBlend += ((wantAds ? 1 : 0) - this.adsBlend) * (1 - Math.exp(-16 * dt));
    const adsTransDamp = 1 - 0.9 * this.adsBlend;
    const adsRotDamp = 1 - 0.78 * this.adsBlend;

    const adsVmFov = rig.opticVisible ? cfg.adsFov.optic : cfg.adsFov.iron;
    this.syncViewmodelFov(dt, VM_FOV_HIP + (adsVmFov - VM_FOV_HIP) * this.adsBlend);

    if (rig.opticReticle) {
      const sm = rig.opticReticle.material as THREE.SpriteMaterial;
      sm.opacity = 0.55 + 0.45 * this.adsBlend;
    }

    /* Smooth tactical sprint-tuck & ergonomic crouch cant */
    const wantSprint =
      s.grounded &&
      !s.crouching &&
      s.speed > 4.6 &&
      !wantAds &&
      this.adsBlend < 0.1 &&
      !isReloading &&
      this.fireRecentT <= 0 &&
      this.drawT > 0.85;
    this.sprintBlend += ((wantSprint ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-9 * dt));
    const wantCrouch = s.crouching && !wantAds ? 1 : 0;
    this.crouchBlend += (wantCrouch - this.crouchBlend) * (1 - Math.exp(-12 * dt));

    /* Organic Lissajous figure-8 walk sway + gentle alive breathing */
    const moveAmt = Math.min(1, s.speed / 4.2) * adsTransDamp;
    this.bobT += dt * (4.8 + s.speed * 1.28);
    this.breathT += dt * 1.65;
    const breathX = Math.cos(this.breathT * 0.5) * 0.0014 * (1 - 0.65 * this.adsBlend);
    const breathY = Math.sin(this.breathT) * (0.0022 * (1 - 0.72 * this.adsBlend));
    const bobX = Math.sin(this.bobT) * 0.013 * moveAmt + breathX;
    const bobY = (Math.sin(this.bobT * 2) * 0.5 + 0.5) * 0.011 * moveAmt + breathY;

    /* sway + landing dip recovery */
    this.swayX += (s.swayX - this.swayX) * (1 - Math.exp(-9 * dt));
    this.swayY += (s.swayY - this.swayY) * (1 - Math.exp(-9 * dt));
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);
    this.landDip *= Math.exp(-11 * dt);

    /* 2nd-order Hooke's Law spring-damper recoil */
    this.recoil.step(dt, cfg.recoil, this.adsBlend);

    const crouchDrop = this.crouchBlend * 0.012 * (1 - this.adsBlend);
    const dipAmt = this.landDip * (1 - 0.72 * this.adsBlend);
    const activeSight = rig.opticVisible ? rig.opticSightLocal : rig.ironSightLocal;
    const relief = rig.opticVisible ? cfg.adsEyeRelief.optic : cfg.adsEyeRelief.iron;
    const targetAdsX = -(b.base.x + activeSight.x) * this.adsBlend;
    const targetAdsY = -(b.base.y + activeSight.y) * this.adsBlend;
    const targetAdsZ = -(relief + activeSight.z + b.base.z) * this.adsBlend;
    const adsOffEase = dt > 0 ? 1 - Math.exp(-26 * dt) : 0;
    this.vmAdsOff.x += (targetAdsX - this.vmAdsOff.x) * adsOffEase;
    this.vmAdsOff.y += (targetAdsY - this.vmAdsOff.y) * adsOffEase;
    this.vmAdsOff.z += (targetAdsZ - this.vmAdsOff.z) * adsOffEase;
    const adsX = this.vmAdsOff.x;
    const adsY = this.vmAdsOff.y;
    const adsZ = this.vmAdsOff.z;

    this.solveWallTuck(dt, s.wallDist, b.base.z + adsZ, b.tip);

    const sp = cfg.sprintPose;
    const sb = this.sprintBlend;
    this.vmPos.set(
      b.base.x + adsX + reloadX + bobX + sp.pos[0] * sb + (this.swayX + this.swayAccX) * adsTransDamp,
      b.base.y + adsY + bobY + sp.pos[1] * sb + (this.swayY + this.swayAccY) * adsTransDamp - drawDrop - reloadDrop + seatKickY - crouchDrop - dipAmt,
      b.base.z + adsZ + sp.pos[2] * sb + this.recoil.z,
    );
    const invAds = 1 - this.adsBlend;
    const swayRoll = Math.max(-0.025, Math.min(0.025, -(this.swayX + this.swayAccX) * 1.4)) * this.adsBlend;
    const crouchRoll = this.crouchBlend * cfg.crouchCantRoll * invAds;
    const hr = cfg.hipBaseRot;
    const rx = hr[0] * invAds + this.recoil.pitch + reloadPitch + drawPitch + sp.rot[0] * sb - dipAmt * 0.45;
    const ry = hr[1] * invAds + this.recoil.yaw + sp.rot[1] * sb + (this.swayX + this.swayAccX) * 0.55 * adsRotDamp;
    const rz = hr[2] * invAds + reloadRoll + drawRoll + crouchRoll + sp.rot[2] * sb + this.recoil.roll + swayRoll;

    /* Sight-anchored recoil pivot in ADS */
    this.vmEuler.set(rx, ry, rz);
    this.vmQuat.setFromEuler(this.vmEuler);
    if (this.adsBlend > 0.001) {
      this.vmRecoilPivot.lerpVectors(ZERO_VEC, activeSight, this.adsBlend);
      this.vmTmp.copy(this.vmRecoilPivot).applyQuaternion(this.vmQuat);
      this.vmPos.add(this.vmRecoilPivot).sub(this.vmTmp);
    }

    const wallPitch = this.wallTuck * invAds * invAds;
    this.vmPos.z += Math.min(0.045, this.wallTuck * 0.08) * this.adsBlend;
    this.vmAnchor.copy(b.pivot).applyQuaternion(this.vmQuat).add(this.vmPos);

    this.vmEuler.set(rx + wallPitch, ry, rz - wallPitch * 0.12);
    this.vmQuat.setFromEuler(this.vmEuler);
    b.group.rotation.copy(this.vmEuler);
    this.vmTmp.copy(b.pivot).applyQuaternion(this.vmQuat);
    b.group.position.copy(this.vmAnchor).sub(this.vmTmp);

    b.group.visible = !(spec.id === 5 && s.scoped) && this.drawT > 0.02;
    // Out of the way of busy hands. The shoulders stay where they are.
    const stow = this.acts.stow;
    b.group.position.y -= stow * 0.5;
    b.group.position.x += stow * 0.08;
    b.group.rotation.x += stow * 0.5;
    if (this.fpArms) {
      this.fpArms.root.visible = b.group.visible;
      this.vmRest.set(b.base.x + adsX + stow * 0.08, b.base.y + adsY - stow * 0.5, b.base.z + adsZ);
      const reloadU = pump ? (pump.raise > 0 ? 0 : -1) : isReloading && activeReloadP < 1 ? activeReloadP : -1;
      this.fpArms.applyWeaponPose(rig, this.vmRest, reloadU, dt, pump);
    }

    /* Muzzle flash follows rotated & recoiling barrel tip */
    if (this.flashLife > 0 || this.flashFresh) {
      b.group.updateMatrixWorld(true);
      this.vmTmp.copy(b.tip);
      if (this.adsBlend > 0.35) this.vmTmp.z -= 0.05;
      this.flash.position.copy(this.vmTmp).applyMatrix4(b.group.matrixWorld);
      if (dt > 0) {
        this.flash.rotation.z = Math.random() * Math.PI;
        if (this.flashFresh) {
          this.flashFresh = false;
        } else {
          this.flashLife -= dt;
          if (this.flashLife <= 0) this.flash.visible = false;
        }
      }
    }
  }

  /** The knife: its own timeline, with the walk, the look and the walls laid over it. */
  private updateKnifeView(dt: number, s: VmState, b: Build): void {
    const { sprintPose, crouchCantRoll } = WEAPON_3D_CONFIGS[KNIFE];
    this.adsBlend = 0;
    this.drawT = 1;
    this.syncViewmodelFov(dt, VM_FOV_HIP);
    this.knife.update(dt, s.speed < 0.6 && s.grounded && s.wallDist > 0.9 && this.acts.stow < 0.01);

    const free = 1 - this.knife.effort;
    const sprint = s.grounded && !s.crouching && s.speed > 4.6 ? 1 : 0;
    this.sprintBlend += (sprint - this.sprintBlend) * (1 - Math.exp(-9 * dt));
    this.crouchBlend += ((s.crouching ? 1 : 0) - this.crouchBlend) * (1 - Math.exp(-12 * dt));
    this.bobT += dt * (4.8 + s.speed * 1.28);
    this.breathT += dt * 1.65;
    const move = Math.min(1, s.speed / 4.2) * (0.35 + 0.65 * free);
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);
    this.landDip *= Math.exp(-11 * dt);
    this.solveWallTuck(dt, s.wallDist, b.base.z, b.tip);

    const sb = this.sprintBlend * free;
    const stow = this.acts.stow;
    b.group.position.copy(this.knife.pos);
    b.group.quaternion.copy(this.knife.quat);
    this.knife.shiver(dt, b.group.position, b.group.quaternion);
    b.group.position.x += Math.sin(this.bobT) * 0.017 * move + Math.cos(this.breathT * 0.5) * 0.002 * free + this.swayAccX + sprintPose.pos[0] * sb + stow * 0.08;
    b.group.position.y += (Math.sin(this.bobT * 2) * 0.5 + 0.5) * 0.013 * move + Math.sin(this.breathT) * 0.003 * free + this.swayAccY
      + sprintPose.pos[1] * sb - this.crouchBlend * 0.012 - this.landDip - stow * 0.5;
    b.group.position.z += sprintPose.pos[2] * sb + this.wallTuck * 0.3 * free;
    // Turned about the hand from the outside, so a sway leans the whole fist.
    this.vmEuler.set(
      sprintPose.rot[0] * sb + this.wallTuck * free - this.landDip * 0.45 + Math.sin(this.breathT * 0.8) * 0.008 * free + stow * 0.5,
      sprintPose.rot[1] * sb + this.swayAccX * 0.9,
      sprintPose.rot[2] * sb + this.crouchBlend * crouchCantRoll * free - this.swayAccX * 1.6 + Math.sin(this.bobT) * 0.018 * move,
    );
    b.group.quaternion.premultiply(this.vmQuat.setFromEuler(this.vmEuler));
    b.group.visible = true;
    if (!this.fpArms) return;
    this.fpArms.root.visible = true;
    this.fpArms.applyKnifePose(b.rig, this.vmRest.set(...KNIFE_HOLD_POS), 0.05 * this.knife.effort - stow * 0.2);
  }

  /** Bob, sway and draw for a held grenade; the arms rig poses the grenade and both hands. */
  private updateGrenadeView(dt: number, s: VmState): void {
    const kind = this.grenadeMode;
    if (!kind) return;
    this.adsBlend = 0;
    this.syncViewmodelFov(dt, VM_FOV_HIP);
    const rig = this.ensureGrenadeRig(kind);
    this.solveWallTuck(dt, s.wallDist, this.grenadeBase.z, GRENADE_TIP);

    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt * (s.handling ?? 1) / Math.max(0.05, this.drawDur));
    const drawEase = 1 - Math.pow(1 - this.drawT, 3);
    const drawDrop = (1 - drawEase) * 0.32;

    const moveAmt = Math.min(1, s.speed / 4.2);
    this.bobT += dt * (4.8 + s.speed * 1.28);
    const bobX = Math.sin(this.bobT) * 0.010 * moveAmt;
    const bobY = (Math.sin(this.bobT * 2) * 0.5 + 0.5) * 0.009 * moveAmt;

    this.swayX += (s.swayX - this.swayX) * (1 - Math.exp(-9 * dt));
    this.swayY += (s.swayY - this.swayY) * (1 - Math.exp(-9 * dt));
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);
    this.landDip *= Math.exp(-11 * dt);

    const crouchDrop = s.crouching ? 0.012 : 0;

    if (this.fpArms) {
      this.grenadeRoot.position.set(
        bobX + (this.swayX + this.swayAccX),
        bobY + (this.swayY + this.swayAccY) - drawDrop - crouchDrop - this.landDip,
        0,
      );
      this.grenadeRoot.rotation.set(
        -this.landDip * 0.4 + this.wallTuck * 0.45,
        (this.swayX + this.swayAccX) * 0.45,
        -this.wallTuck * 0.08,
      );

      this.fpArms.applyGrenadePose(
        kind,
        rig,
        this.grenadePrimeMode,
        this.grenadePrimeT,
        this.grenadeThrowing,
        this.grenadeThrowT,
      );
      if (this.grenadeThrowing && this.grenadeThrowT >= 0.28) {
        this.grenadeHiddenAfterThrow = true;
      } else if (!this.grenadeThrowing && this.grenadeHiddenAfterThrow) {
        rig.root.visible = false;
      }
    } else {
      // Minimal clean fallback while character GLB streams on very first frame
      this.grenadeRoot.position.set(
        this.grenadeBase.x + bobX,
        this.grenadeBase.y + bobY - drawDrop - crouchDrop - this.landDip,
        this.grenadeBase.z,
      );
      this.grenadeRoot.rotation.set(0, 0, 0);
      rig.root.visible = !this.grenadeHiddenAfterThrow;
    }

    this.builds.forEach((b) => {
      if (b.group.visible) b.group.visible = false;
    });
    this.grenadeRoot.visible = this.drawT > 0.02;
  }

  dispose(): void {
    this.disposed = true;
    this.leg.dispose();
    this.parkGrenadeRigs();
    this.fpArms?.dispose();
    this.fpArms = null;
    this.grenadeRigs.forEach((rig) => disposeFallbackGrenade(rig));
    this.grenadeRigs.clear();
    this.grenadeRoot.clear();
    this.builds.forEach(({ rig }) => {
      this.scene.remove(rig.group);
      rig.dispose();
    });
    this.builds.clear();
    this.current = null;
    this.geometries.forEach((g) => g.dispose());
    this.flashMat.dispose();
  }
}
