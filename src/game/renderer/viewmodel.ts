/**
 * STRIKE 1000 — AAA First-Person ViewModel Renderer (Loadout-Driven Arms, Dynamic
 * Arena Lighting, Unified 3D Weapon Contract & Baked Grenade Clips).
 *
 * Clean, future-proof architecture:
 *   - All weapon transforms, recoil profiles, ADS FOVs, sprint-tuck cants, crouch
 *     rolls & equip wrist-rolls live in `WEAPON_3D_CONFIGS` (`weapon-3d-config.ts`).
 *   - Analytical Hooke's Law 4-axis recoil lives in `ViewModelRecoilSolver`.
 *   - Real Blender arms/hands (`FirstPersonArmsRig`) mirror the player's live
 *     `CharacterLoadout` (CT/T sleeves, gloves, OR ARAP bare forearms & bare hands!).
 *   - Physical Hemisphere + Key + Rim + live World-Brazier PointLight keeps dark
 *     armor ridges, sleeve fabric folds, wood grain, and steel grounded in the arena.
 */
import * as THREE from '../three';
import { WEAPONS } from '../weapons/weapon-specs';
import { VM_FOV_HIP, WEAPON_3D_CONFIGS } from '../weapons/weapon-3d-config';
import type { CharacterLoadout, GrenadeKind, SkinId, WeaponId } from '../types';
import { DEFAULT_CT_LOADOUT } from './character-catalog';
import type { TextureSet } from './textures';
import {
  hasAuthoredWeapon,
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
import { SKINS, type ProcSlot } from './skins';
import { FirstPersonArmsRig } from './fp-arms';
import { ViewModelRecoilSolver } from './viewmodel-recoil';

interface Build {
  group: THREE.Group;
  tip: THREE.Vector3;
  base: THREE.Vector3;
  /** Weapon-only silhouette, measured before any arms are parented in. */
  bounds: THREE.Box3;
  /** Rear anchor (stock end) the wall-clearance tilt pivots around. Group-local. */
  pivot: THREE.Vector3;
  /** Optional authored LOD0 weapon rig backing this slot (AK-47, M4A1, future AWM/MP5/Deagle). */
  rig?: WeaponViewModelRig;
}

export interface VmState {
  speed: number;
  grounded: boolean;
  crouching: boolean;
  swayX: number;
  swayY: number;
  scoped: boolean;
  reloading: boolean;
  /** Metres from the camera to the nearest wall ahead (large when clear). */
  wallDist: number;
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

  private silencerMesh: THREE.Mesh | null = null;
  private m4ProcUnsuppressedTip = new THREE.Vector3(0, 0.014, -0.65);
  private m4ProcSuppressedTip = new THREE.Vector3(0, 0.014, -0.84);
  private silencedState = false;
  private opticPrefs: Partial<Record<WeaponId, boolean>> = { 1: false, 2: true };
  private authoredRigs = new Map<WeaponId, WeaponViewModelRig>();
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
  private grenadeCockAtRelease = 0;
  private grenadeThrowT = 0;
  private grenadeThrowing = false;
  private grenadeHiddenAfterThrow = false;
  private grenadeBase = new THREE.Vector3(0.095, -0.128, -0.35);

  private mats = {
    metal: new THREE.MeshStandardMaterial({ color: 0x524e4a, roughness: 0.38, metalness: 0.62 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2e2e34, roughness: 0.72, metalness: 0.18 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x7c4f2b, roughness: 0.68, metalness: 0.04 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xbec4cc, roughness: 0.26, metalness: 0.76 }),
    olive: new THREE.MeshStandardMaterial({ color: 0x535d3a, roughness: 0.7, metalness: 0.18 }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x22343e,
      roughness: 0.12,
      metalness: 0.45,
      emissive: new THREE.Color(0x0e2632),
    }),
  };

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
    const pAk = this.installAuthoredWeapon(1);
    const pM4 = this.installAuthoredWeapon(2);
    const pArms = FirstPersonArmsRig.create(this.activeLoadout)
      .then((arms) => {
        if (this.disposed) {
          arms.dispose();
          return;
        }
        this.fpArms = arms;
        if (this.grenadeMode) {
          this.grenadeRoot.add(arms.root);
        } else if (this.current) {
          this.attachHands(this.current);
          arms.applyWeaponPose(this.weaponId, this.current.rig, false, 0, 0);
        }
      })
      .catch((err: unknown) => {
        console.warn('[viewmodel] Loadout-driven 1st-person arms failed to initialize:', err);
      });
    this.ready = Promise.all([pAk, pM4, pArms]).then(() => undefined);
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

  private attachHands(build: Build): void {
    if (!this.fpArms) return;
    this.parkGrenadeRigs();
    if (this.fpArms.root.parent !== build.group) {
      build.group.add(this.fpArms.root);
    }
    this.fpArms.root.position.set(0, 0, 0);
    this.fpArms.root.rotation.set(0, 0, 0);
    this.fpArms.root.visible = true;
  }

  /* ----------------------------------------------------------- geometry */

  private localBounds(group: THREE.Group): THREE.Box3 {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const saved = group.position.clone();
    group.position.set(0, 0, 0);
    group.updateMatrixWorld(true);
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      if (obj.userData?.vmHand) return;
      const geo = mesh.geometry;
      if (!geo) return;
      if (!geo.boundingBox) geo.computeBoundingBox();
      if (!geo.boundingBox) return;
      tmp.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
      box.union(tmp);
    });
    group.position.copy(saved);
    group.updateMatrixWorld(true);
    return box;
  }

  private finish(g: THREE.Group, tip: THREE.Vector3, id: WeaponId): Build {
    const [bx, by, bz] = WEAPON_3D_CONFIGS[id].hipBasePos;
    const base = new THREE.Vector3(bx, by, bz);
    g.position.copy(base);
    const box = this.localBounds(g);
    return {
      group: g,
      tip,
      base,
      bounds: box.clone(),
      pivot: new THREE.Vector3(0, 0, box.max.z),
    };
  }

  /* ------------------------------------------------------------ models */

  private buildAK(): Build {
    const g = new THREE.Group();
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
    return this.finish(g, new THREE.Vector3(0, 0.024, -0.74), 1);
  }

  private buildM4(): Build {
    const g = new THREE.Group();
    g.add(this.part(0.07, 0.1, 0.44, this.mats.dark, 0, 0, -0.1));
    g.add(this.cyl(0.015, 0.015, 0.36, this.mats.metal, 0, 0.014, -0.46));
    g.add(this.part(0.06, 0.076, 0.26, this.mats.dark, 0, 0.002, -0.32));
    g.add(this.part(0.05, 0.028, 0.3, this.mats.metal, 0, 0.068, -0.2));
    g.add(this.part(0.056, 0.088, 0.28, this.mats.dark, 0, -0.004, 0.24));
    const mag = this.part(0.044, 0.2, 0.085, this.mats.metal, 0, -0.135, -0.04);
    mag.rotation.x = 0.16;
    g.add(mag);
    const grip = this.part(0.042, 0.13, 0.068, this.mats.dark, 0, -0.108, 0.09);
    grip.rotation.x = -0.22;
    g.add(grip);
    g.add(this.part(0.03, 0.036, 0.05, this.mats.metal, 0, 0.086, -0.06));
    const sil = this.cyl(0.031, 0.031, 0.22, this.mats.metal, 0, 0.014, -0.72);
    sil.visible = false;
    g.add(sil);
    this.silencerMesh = sil;
    return this.finish(g, this.m4ProcUnsuppressedTip.clone(), 2);
  }

  /**
   * 1:1 WeaponSocket-calibrated MP5A5 SMG (slim 40 mm tropical handguard matches `L_FP_AkGrip`
   * at `FP_Idle_SMG` to <0.5 mm, contoured pistol grip & trigger guard match `R_TriggerGrip`!).
   */
  private buildMP5(): Build {
    const g = new THREE.Group();
    // Stamped steel upper receiver & fluted cocking tube
    g.add(this.part(0.038, 0.048, 0.22, this.mats.metal, 0, 0.052, -0.045));
    g.add(this.cyl(0.013, 0.013, 0.23, this.mats.metal, 0, 0.072, -0.205, 12));
    // Lower polymer trigger group housing
    g.add(this.part(0.034, 0.028, 0.145, this.mats.dark, 0, 0.016, -0.032));
    // Contoured pistol grip seated 1:1 in RightHand R_TriggerGrip pocket + trigger guard
    const grip = this.part(0.03, 0.094, 0.044, this.mats.dark, 0, -0.042, 0.006);
    grip.rotation.x = -0.25;
    g.add(grip);
    g.add(this.part(0.016, 0.005, 0.052, this.mats.dark, 0, -0.017, -0.042));
    g.add(this.part(0.008, 0.02, 0.006, this.mats.steel, 0, -0.003, -0.045));
    // Iconic MP5 slim 40 mm tropical handguard (exact 0.4 mm fit for L_FP_AkGrip in FP_Idle_SMG!)
    g.add(this.part(0.04, 0.045, 0.168, this.mats.dark, 0, 0.044, -0.232));
    g.add(this.cyl(0.02, 0.019, 0.166, this.mats.dark, 0, 0.036, -0.232, 12));
    // Barrel & 3-lug muzzle flash hider
    g.add(this.cyl(0.01, 0.01, 0.1, this.mats.steel, 0, 0.052, -0.352, 10));
    g.add(this.cyl(0.013, 0.013, 0.026, this.mats.metal, 0, 0.052, -0.392, 10));
    // Iconic curved 9mm magazine ahead of trigger guard
    const magTop = this.part(0.024, 0.09, 0.036, this.mats.metal, 0, -0.042, -0.106);
    magTop.rotation.x = 0.12;
    g.add(magTop);
    const magBot = this.part(0.024, 0.095, 0.036, this.mats.metal, 0, -0.125, -0.124);
    magBot.rotation.x = 0.28;
    g.add(magBot);
    // Rear diopter drum sight + hooded front sight post
    g.add(this.cyl(0.011, 0.011, 0.016, this.mats.dark, 0, 0.084, 0.012, 10));
    g.add(this.part(0.008, 0.024, 0.016, this.mats.metal, 0, 0.088, -0.312));
    g.add(this.part(0.018, 0.006, 0.016, this.mats.metal, 0, 0.098, -0.312));
    // Collapsible A3 dual-rail steel buttstock + buttpad
    g.add(this.part(0.038, 0.046, 0.03, this.mats.dark, 0, 0.05, 0.072));
    g.add(this.cyl(0.005, 0.005, 0.19, this.mats.steel, -0.016, 0.052, 0.17, 8));
    g.add(this.cyl(0.005, 0.005, 0.19, this.mats.steel, 0.016, 0.052, 0.17, 8));
    g.add(this.part(0.036, 0.088, 0.028, this.mats.dark, 0, 0.032, 0.27));
    return this.finish(g, new THREE.Vector3(0, 0.052, -0.405), 3);
  }

  /**
   * 1:1 WeaponSocket-calibrated Desert Eagle .50 AE (exact frame/dustcover at x=±16.5 mm matches
   * `L_FP_PistolGrip` flat-forward thumb & wrapped 4 fingers over `R_TriggerGrip` to <0.5 mm!).
   */
  private buildDeagle(): Build {
    const g = new THREE.Group();
    // Heavy steel lower frame & full-length dustcover (left thumb rests 0.0mm flush on x=-0.0165!)
    g.add(this.part(0.033, 0.028, 0.2, this.mats.metal, 0, 0.018, -0.072));
    // Iconic Desert Eagle heavy triangular-bevel barrel + upper slide
    g.add(this.part(0.032, 0.028, 0.224, this.mats.steel, 0, 0.044, -0.084));
    g.add(this.part(0.02, 0.009, 0.214, this.mats.metal, 0, 0.06, -0.084));
    g.add(this.cyl(0.009, 0.009, 0.04, this.mats.dark, 0, 0.046, -0.192, 10));
    // Beavertail & hammer
    g.add(this.part(0.024, 0.014, 0.028, this.mats.metal, 0, 0.018, 0.032));
    g.add(this.part(0.009, 0.018, 0.016, this.mats.dark, 0, 0.04, 0.034));
    // Contoured rubber grip seated 1:1 inside R_TriggerGrip & L_FP_PistolGrip wrap
    const grip = this.part(0.031, 0.092, 0.048, this.mats.dark, 0, -0.042, 0.004);
    grip.rotation.x = -0.24;
    g.add(grip);
    // Magazine baseplate
    const base = this.part(0.033, 0.01, 0.052, this.mats.metal, 0, -0.09, 0.016);
    base.rotation.x = -0.24;
    g.add(base);
    // Combat trigger guard & trigger aligned directly to RightHand index finger
    g.add(this.part(0.016, 0.005, 0.054, this.mats.metal, 0, -0.016, -0.044));
    g.add(this.part(0.016, 0.024, 0.007, this.mats.metal, 0, -0.004, -0.071));
    g.add(this.part(0.007, 0.02, 0.006, this.mats.dark, 0, -0.002, -0.046));
    // Front blade sight + rear combat notch sight
    g.add(this.part(0.006, 0.012, 0.018, this.mats.dark, 0, 0.068, -0.18));
    g.add(this.part(0.024, 0.011, 0.016, this.mats.dark, 0, 0.068, 0.016));
    return this.finish(g, new THREE.Vector3(0, 0.046, -0.21), 4);
  }

  /**
   * 1:1 WeaponSocket-calibrated AWP sniper rifle (62 mm OD-green chassis forend matches
   * `L_FP_HandguardGrip` v2 to <0.5 mm; thumbhole grip & trigger guard match `R_TriggerGrip`!).
   */
  private buildAWP(): Build {
    const g = new THREE.Group();
    // OD-green Accuracy International chassis forend (exact 62 mm width for L_FP_HandguardGrip v2!)
    g.add(this.part(0.062, 0.055, 0.36, this.mats.olive, 0, 0.062, -0.22));
    g.add(this.part(0.048, 0.038, 0.14, this.mats.olive, 0, 0.028, -0.06));
    // Steel action receiver & free-float fluted barrel + dual-port muzzle brake
    g.add(this.part(0.042, 0.04, 0.24, this.mats.metal, 0, 0.096, -0.07));
    g.add(this.cyl(0.013, 0.011, 0.44, this.mats.metal, 0, 0.092, -0.58, 12));
    g.add(this.part(0.028, 0.026, 0.058, this.mats.dark, 0, 0.092, -0.81));
    // Thumbhole grip seated 1:1 inside R_TriggerGrip + trigger guard + OD buttstock + cheek riser
    const grip = this.part(0.031, 0.092, 0.046, this.mats.olive, 0, -0.042, 0.005);
    grip.rotation.x = -0.24;
    g.add(grip);
    g.add(this.part(0.018, 0.005, 0.052, this.mats.dark, 0, -0.016, -0.042));
    g.add(this.part(0.044, 0.072, 0.25, this.mats.olive, 0, 0.036, 0.165));
    g.add(this.part(0.042, 0.026, 0.13, this.mats.dark, 0, 0.078, 0.17));
    g.add(this.part(0.042, 0.088, 0.024, this.mats.dark, 0, 0.03, 0.295));
    // Box magazine
    g.add(this.part(0.032, 0.09, 0.074, this.mats.dark, 0, -0.004, -0.115));
    // Bolt handle & knob
    g.add(this.part(0.052, 0.014, 0.014, this.mats.steel, 0.036, 0.092, 0.015));
    g.add(this.cyl(0.01, 0.01, 0.018, this.mats.steel, 0.062, 0.092, 0.015, 10));
    // Tactical sniper optic, rings, bells & turrets
    g.add(this.part(0.022, 0.042, 0.026, this.mats.metal, 0, 0.134, -0.19));
    g.add(this.part(0.022, 0.042, 0.026, this.mats.metal, 0, 0.134, -0.03));
    g.add(this.cyl(0.019, 0.019, 0.26, this.mats.dark, 0, 0.158, -0.11, 14));
    g.add(this.cyl(0.028, 0.021, 0.072, this.mats.dark, 0, 0.158, -0.265, 14));
    g.add(this.cyl(0.021, 0.025, 0.062, this.mats.dark, 0, 0.158, 0.042, 14));
    g.add(this.cyl(0.012, 0.012, 0.02, this.mats.metal, 0, 0.18, -0.11, 10));
    return this.finish(g, new THREE.Vector3(0, 0.092, -0.845), 5);
  }

  /** Swap a procedural placeholder for its authored `LOD0` PBR rig once decoded. */
  private installAuthoredWeapon(id: WeaponId): Promise<void> {
    if (!hasAuthoredWeapon(id)) return Promise.resolve();
    const procedural = this.builds.get(id);
    if (!procedural) return Promise.resolve();

    const target = procedural.bounds.clone();
    return loadWeaponViewModel(id, target)
      .then((rig) => {
        if (this.disposed) {
          rig.dispose();
          return;
        }
        this.authoredRigs.set(id, rig);
        const wantOptic = this.opticPrefs[id];
        if (wantOptic !== undefined) rig.setOpticVisible(wantOptic);
        const activeTip = id === 2 ? rig.setSilenced(this.silencedState).clone() : rig.unsuppressedTip.clone();

        rig.group.position.copy(procedural.base);
        const build: Build = {
          group: rig.group,
          tip: activeTip,
          base: procedural.base.clone(),
          bounds: target,
          pivot: new THREE.Vector3(0, 0, target.max.z),
          rig,
        };
        this.scene.add(rig.group);
        this.builds.set(id, build);

        this.scene.remove(procedural.group);
        procedural.group.visible = false;

        if (this.weaponId === id && this.grenadeMode === null) {
          this.current = build;
          this.attachHands(build);
          this.fpArms?.applyWeaponPose(
            id,
            rig,
            this.reloadT > 0,
            this.reloadDur > 0 ? this.reloadT / this.reloadDur : 0,
            0,
          );
          rig.applySkin(this.skinId);
        } else {
          rig.group.visible = false;
        }
      })
      .catch((err: unknown) => {
        console.warn(`[viewmodel] Weapon ${id} authored asset unavailable, keeping placeholder`, err);
      });
  }

  /* -------------------------------------------------------------- skins */

  setSkin(id: SkinId): void {
    this.skinId = SKINS[id] ? id : 'factory';
    this.applySkin();
  }

  private applySkin(): void {
    const skin = SKINS[this.skinId] ?? SKINS.factory;
    (Object.keys(skin.proc) as ProcSlot[]).forEach((slot) => {
      this.mats[slot].color.setHex(skin.proc[slot]);
    });
    this.authoredRigs.get(this.weaponId)?.applySkin(this.skinId);
  }

  setWeaponOptics(akOptic: boolean, m4Optic: boolean): void {
    this.opticPrefs[1] = akOptic;
    this.opticPrefs[2] = m4Optic;
    this.authoredRigs.get(1)?.setOpticVisible(akOptic);
    this.authoredRigs.get(2)?.setOpticVisible(m4Optic);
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
    this.styleGrenadeRig(parts, kind);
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

  private styleGrenadeRig(parts: GrenadeParts, kind: GrenadeKind): void {
    const sc = kind === 'he' ? 1.04 : kind === 'flash' ? 1.15 : 0.98;
    parts.root.scale.setScalar(sc);
    parts.root.position.set(0, kind === 'he' ? 0.012 : 0.0, 0);
    parts.root.rotation.set(0.1, 0.34, -0.12);
    parts.root.visible = false;
  }

  private swapGrenadeRig(kind: GrenadeKind, oldRig: GrenadeParts, newRig: GrenadeParts): void {
    const wasVis = oldRig.root.visible;
    oldRig.root.removeFromParent();
    disposeFallbackGrenade(oldRig);
    this.styleGrenadeRig(newRig, kind);
    newRig.root.visible = wasVis;
    this.grenadeRoot.add(newRig.root);
    this.grenadeRigs.set(kind, newRig);
  }

  setGrenade(kind: GrenadeKind): void {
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

    if (this.fpArms) {
      if (this.fpArms.root.parent !== this.grenadeRoot) {
        this.grenadeRoot.add(this.fpArms.root);
      }
      this.fpArms.root.position.set(0, 0, 0);
      this.fpArms.root.rotation.set(0, 0, 0);
      this.fpArms.root.visible = true;
    }

    this.grenadeRoot.visible = true;
    this.grenadePrimeT = 0;
    this.grenadeCockAtRelease = 0;
    this.grenadeThrowT = 0;
    this.grenadeThrowing = false;
    this.grenadeHiddenAfterThrow = false;
    this.drawT = 0;
    this.drawDur = 0.28;
    this.reloadT = 0;
    this.flashLife = 0;
    this.flash.visible = false;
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
    if (!throwing) {
      const c = Math.max(0, Math.min(1, (p - 0.64) / 0.36));
      this.grenadeCockAtRelease = c * c * (3 - 2 * c);
    }
    this.grenadeThrowing = throwing;
    this.grenadeThrowT = Math.max(0, Math.min(1, throwProgress));
  }

  private resetActiveMagazine(): void {
    this.authoredRigs.forEach((rig) => {
      if (!rig.magazine) return;
      rig.magazine.position.copy(rig.magazineRestPos);
      rig.magazine.rotation.copy(rig.magazineRestRot);
      rig.magazine.visible = true;
    });
  }

  setWeapon(id: WeaponId, silenced: boolean): void {
    this.grenadeMode = null;
    this.grenadeRoot.visible = false;
    this.resetActiveMagazine();
    this.weaponId = id;
    this.builds.forEach((b, k) => {
      b.group.visible = k === id;
    });
    this.current = this.builds.get(id) ?? null;
    if (this.current) this.attachHands(this.current);
    this.authoredRigs.get(id)?.applySkin(this.skinId);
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
  }

  setSilenced(silenced: boolean): void {
    this.silencedState = silenced;
    if (this.silencerMesh) this.silencerMesh.visible = silenced;
    const m4Rig = this.authoredRigs.get(2);
    const m4Build = this.builds.get(2);
    if (m4Rig && m4Build) {
      m4Build.tip.copy(m4Rig.setSilenced(silenced));
    } else if (m4Build) {
      m4Build.tip.copy(silenced ? this.m4ProcSuppressedTip : this.m4ProcUnsuppressedTip);
    }
  }

  trigger(ads = false, suppressed = false): void {
    if (this.grenadeMode || !this.current) return;
    const prof = WEAPON_3D_CONFIGS[this.weaponId].recoil;
    const adsMix = ads ? Math.max(0.7, this.adsBlend) : this.adsBlend;
    this.recoil.impulse(prof, adsMix, suppressed);
    this.fireRecentT = 0.24;
    this.fpArms?.triggerFirePulse(this.weaponId);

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
    if (this.grenadeMode) {
      this.updateGrenadeView(dt, s);
      return;
    }
    if (!this.current) return;
    const b = this.current;
    const spec = WEAPONS[this.weaponId];
    const cfg = WEAPON_3D_CONFIGS[this.weaponId];

    if (this.fireRecentT > 0) this.fireRecentT = Math.max(0, this.fireRecentT - dt);

    /* draw with natural wrist roll settle */
    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt / Math.max(0.05, this.drawDur));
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
    const isReloading = this.reloadT > 0;

    if (this.reloadT > 0) {
      this.reloadT += dt;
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
    } else if (rig?.magazine && !rig.magazine.visible) {
      this.resetActiveMagazine();
    }

    /* ADS blend & narrowed sight FOV */
    const wantAds = s.scoped && spec.id !== 5 && this.reloadT === 0 && this.drawT > 0.75;
    this.adsBlend += ((wantAds ? 1 : 0) - this.adsBlend) * (1 - Math.exp(-16 * dt));
    const adsTransDamp = 1 - 0.9 * this.adsBlend;
    const adsRotDamp = 1 - 0.78 * this.adsBlend;

    const adsVmFov = rig
      ? rig.opticVisible
        ? cfg.adsFov.optic
        : cfg.adsFov.iron
      : cfg.adsFov.proc;
    this.syncViewmodelFov(dt, VM_FOV_HIP + (adsVmFov - VM_FOV_HIP) * this.adsBlend);

    if (rig?.opticReticle) {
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
    let targetAdsX = -b.base.x * 0.52 * this.adsBlend;
    let targetAdsY = 0.032 * this.adsBlend;
    let targetAdsZ = 0.042 * this.adsBlend;
    let activeSight: THREE.Vector3 | null = null;
    if (rig) {
      activeSight = rig.opticVisible ? rig.opticSightLocal : rig.ironSightLocal;
      targetAdsX = -(b.base.x + activeSight.x) * this.adsBlend;
      targetAdsY = -(b.base.y + activeSight.y) * this.adsBlend;
      const goalZ = rig.opticVisible ? cfg.adsTargetZ.optic : cfg.adsTargetZ.iron;
      targetAdsZ = (goalZ - b.base.z) * this.adsBlend;
    }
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
    if (activeSight && this.adsBlend > 0.001) {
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

    if (this.fpArms) {
      if (this.fpArms.root.parent !== b.group) {
        this.attachHands(b);
      }
      this.fpArms.applyWeaponPose(
        this.weaponId,
        b.rig,
        isReloading && activeReloadP < 1,
        activeReloadP,
        dt,
      );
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

    b.group.visible = !(spec.id === 5 && s.scoped) && this.drawT > 0.02;
  }

  /** Animate held Blender grenade via baked Blender clips (`Grenade_*`) + live pin tracking! */
  private updateGrenadeView(dt: number, s: VmState): void {
    const kind = this.grenadeMode;
    if (!kind) return;
    this.adsBlend = 0;
    this.syncViewmodelFov(dt, VM_FOV_HIP);
    const rig = this.ensureGrenadeRig(kind);
    this.solveWallTuck(dt, s.wallDist, this.grenadeBase.z, GRENADE_TIP);

    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt / Math.max(0.05, this.drawDur));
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
      if (this.fpArms.root.parent !== this.grenadeRoot) {
        this.grenadeRoot.add(this.fpArms.root);
      }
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
        this.grenadeCockAtRelease,
        dt,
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
    this.parkGrenadeRigs();
    this.fpArms?.dispose();
    this.fpArms = null;
    this.grenadeRigs.forEach((rig) => disposeFallbackGrenade(rig));
    this.grenadeRigs.clear();
    this.grenadeRoot.clear();
    this.authoredRigs.forEach((rig) => {
      this.scene.remove(rig.group);
      rig.dispose();
    });
    this.authoredRigs.clear();
    this.geometries.forEach((g) => g.dispose());
    Object.values(this.mats).forEach((m) => m.dispose());
    this.flashMat.dispose();
  }
}
