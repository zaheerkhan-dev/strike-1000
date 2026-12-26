/**
 * First-person weapon viewmodels — procedural boxes plus gloved hands, rendered
 * in a second pass (own scene + camera) so they never clip into the arena walls.
 *
 * The hands are children of the active weapon's `Build.group`, so every motion
 * the weapon already has — bob, sway, recoil spring, draw drop, reload arc —
 * carries them at no extra cost and with no second animation system.
 *
 * Their anchors are **measured** from each build's local bounds rather than
 * hard-coded. That is not incidental: the glTF AK is fitted to the procedural
 * rifle's bounding box at runtime (`ak47-model.ts`), and only the barrel length
 * is matched — width and height come from the asset's own proportions. A
 * literal offset would therefore drift the moment the asset is swapped.
 */
import * as THREE from '../three';
import { WEAPONS } from '../weapons/weapon-specs';
import type { GrenadeKind, SkinId, WeaponId } from '../types';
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

interface Build {
  group: THREE.Group;
  tip: THREE.Vector3;
  base: THREE.Vector3;
  /** Weapon-only silhouette, measured before any hand is parented in. */
  bounds: THREE.Box3;
  /** Rear anchor (stock end) the wall-clearance tilt pivots around. Group-local. */
  pivot: THREE.Vector3;
  /** Right-hand anchor — the trigger grip. Group-local. */
  grip: THREE.Vector3;
  /** Left-hand anchor — the support grip. Group-local. */
  support: THREE.Vector3;
  /** Magazine well, where the support hand travels during a reload. */
  mag: THREE.Vector3;
  /** Optional authored LOD0 weapon rig backing this slot (AK-47, M4A1, future AWM). */
  rig?: WeaponViewModelRig;
}

/**
 * A gloved hand. `wrist` is a separate pivot inside `group`, so the hand can
 * deviate from the forearm under recoil and during a reload — the previous rig
 * welded a single 8 cm box to the end of the sleeve with no joint at all.
 */
interface Hand {
  group: THREE.Group;
  wrist: THREE.Group;
  /** Forearm pivot. Counter-rotated during the wall lift so the elbow stays down. */
  arm: THREE.Group;
  armBase: THREE.Quaternion;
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

/** Hands are modelled hanging −Y from the glove; this is that axis. */
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
/** Pitch axis — the wall lift rotates the rifle about it. */
const X_AXIS = new THREE.Vector3(1, 0, 0);
/**
 * Forearm direction, weapon space. Down and back toward the camera, so the
 * sleeve leaves the bottom of a 58° frame instead of floating in mid-air.
 */
const FOREARM_BACK = new THREE.Vector3(0.2, -0.6, 0.77).normalize();
/** Approximate front of the held grenade, weapon space (for wall clearance). */
const GRENADE_TIP = new THREE.Vector3(0, 0, -0.14);

/* Wall clearance. A rifle is 1.3 m long, so its muzzle reaches a wall long
   before the camera does: the gun lifts its muzzle around the stock to read as
   "the barrel is up against something". The stock pivot sits ~17 cm from the
   eye, so every degree of tilt swings the muzzle a long way across the frame —
   the cap has to stay small or the rifle sweeps over the whole screen. */
/** Largest muzzle-up tilt used near a wall (rad ≈ 15°). */
const WALL_TUCK_MAX = 0.26;
/** Anticipation band ahead of the muzzle where the lift begins (m). */
const WALL_LEAD = 0.9;
/** The wall distance at which the lift reaches its cap (m). */
const WALL_NEAR = 0.5;
/** Gap kept between the muzzle and the wall (m). */
const WALL_MARGIN = 0.06;

/**
 * Per-weapon procedural viewmodel recoil profile separating hip-fire kick from
 * cheek-welded ADS recoil.
 *
 * Industry FPS practice (CoD / Battlefield / Apex):
 *   - Camera recoil handles real aim climb (what the player pulls down against).
 *   - In ADS, visual model recoil pivots around the active sightline and puts
 *     most of its impulse into axial Z shoulder kickback + tiny micro-roll,
 *     strictly capping pitch so the front barrel never whips across the optic.
 */
interface VmRecoilProfile {
  hipZVel: number;
  hipZMax: number;
  hipPitchVel: number;
  hipPitchMax: number;
  hipYawVel: number;
  hipYawMax: number;
  adsZVel: number;
  adsZMax: number;
  adsPitchVel: number;
  adsPitchMax: number;
  adsYawVel: number;
  adsYawMax: number;
  adsRollVel: number;
  adsRollMax: number;
}

const VM_RECOIL_PROFILES: Record<WeaponId, VmRecoilProfile> = {
  1: {
    /* AK-47: authoritative ~1.6cm axial shoulder punch, tight <=0.72 deg ADS barrel stability */
    hipZVel: 1.65,
    hipZMax: 0.048,
    hipPitchVel: 2.9,
    hipPitchMax: 0.085,
    hipYawVel: 0.72,
    hipYawMax: 0.022,
    adsZVel: 1.06,
    adsZMax: 0.022,
    adsPitchVel: 0.65,
    adsPitchMax: 0.0125,
    adsYawVel: 0.22,
    adsYawMax: 0.0045,
    adsRollVel: 0.69,
    adsRollMax: 0.014,
  },
  2: {
    /* M4A1: crisp ~1.3cm 5.56 inline buffer recoil, rock-steady <=0.54 deg red-dot sight picture */
    hipZVel: 1.38,
    hipZMax: 0.042,
    hipPitchVel: 2.3,
    hipPitchMax: 0.07,
    hipYawVel: 0.56,
    hipYawMax: 0.018,
    adsZVel: 0.86,
    adsZMax: 0.018,
    adsPitchVel: 0.48,
    adsPitchMax: 0.0095,
    adsYawVel: 0.16,
    adsYawMax: 0.0035,
    adsRollVel: 0.52,
    adsRollMax: 0.011,
  },
  3: {
    /* MP5-Navy: light 9mm roller-delayed chatter */
    hipZVel: 0.98,
    hipZMax: 0.032,
    hipPitchVel: 1.6,
    hipPitchMax: 0.05,
    hipYawVel: 0.44,
    hipYawMax: 0.014,
    adsZVel: 0.64,
    adsZMax: 0.013,
    adsPitchVel: 0.36,
    adsPitchMax: 0.007,
    adsYawVel: 0.13,
    adsYawMax: 0.0028,
    adsRollVel: 0.38,
    adsRollMax: 0.0085,
  },
  4: {
    /* Desert Eagle .50: heavy semi-auto recoil, still controlled in ADS */
    hipZVel: 2.25,
    hipZMax: 0.062,
    hipPitchVel: 4.9,
    hipPitchMax: 0.14,
    hipYawVel: 0.82,
    hipYawMax: 0.025,
    adsZVel: 1.32,
    adsZMax: 0.026,
    adsPitchVel: 1.18,
    adsPitchMax: 0.022,
    adsYawVel: 0.26,
    adsYawMax: 0.0055,
    adsRollVel: 0.78,
    adsRollMax: 0.017,
  },
  5: {
    /* AWP: magnum bolt-action impulse (2D scope overlay hides VM while scoped) */
    hipZVel: 2.85,
    hipZMax: 0.078,
    hipPitchVel: 5.8,
    hipPitchMax: 0.16,
    hipYawVel: 0.92,
    hipYawMax: 0.028,
    adsZVel: 1.5,
    adsZMax: 0.03,
    adsPitchVel: 1.35,
    adsPitchMax: 0.025,
    adsYawVel: 0.28,
    adsYawMax: 0.006,
    adsRollVel: 0.85,
    adsRollMax: 0.018,
  },
};

const VM_FOV_HIP = 58;
const VM_FOV_ADS_OPTIC = 44;
const VM_FOV_ADS_IRON = 46;
const VM_FOV_ADS_PROC = 48;
const ZERO_VEC = new THREE.Vector3(0, 0, 0);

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
  private bobT = 0;
  private breathT = 0;
  /* 2nd-order Hooke's Law spring-damper recoil states (displacement + velocity) */
  private recoilZ = 0;
  private recoilZVel = 0;
  private recoilPitch = 0;
  private recoilPitchVel = 0;
  private recoilYaw = 0;
  private recoilYawVel = 0;
  private recoilRoll = 0;
  private recoilRollVel = 0;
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
  /** Wall clearance, solved per frame: muzzle-up tilt about the stock (rad). */
  private wallTuck = 0;
  /* scratch for the sight-pivot & stock-pivot solves (zero allocation per frame) */
  private vmPos = new THREE.Vector3();
  private vmRecoilPivot = new THREE.Vector3();
  private vmAnchor = new THREE.Vector3();
  private vmTmp = new THREE.Vector3();
  private vmEuler = new THREE.Euler();
  private vmQuat = new THREE.Quaternion();
  private vmCounter = new THREE.Quaternion();
  private vmInvQuat = new THREE.Quaternion();
  private vmPinPos = new THREE.Vector3();
  private vmAdsOff = new THREE.Vector3();
  private silencerMesh: THREE.Mesh | null = null;
  private m4ProcUnsuppressedTip = new THREE.Vector3(0, 0.014, -0.65);
  private m4ProcSuppressedTip = new THREE.Vector3(0, 0.014, -0.84);
  private silencedState = false;
  private opticPrefs: Partial<Record<WeaponId, boolean>> = { 1: false, 2: true };
  private authoredRigs = new Map<WeaponId, WeaponViewModelRig>();
  private hands: { left: Hand; right: Hand } | null = null;
  private fpArms: FirstPersonArmsRig | null = null;
  readonly ready: Promise<void>;
  private disposed = false;

  /* First-person detachable Blender grenade viewmodel */
  private grenadeMode: GrenadeKind | null = null;
  private grenadeRoot = new THREE.Group();
  private grenadeRigs = new Map<GrenadeKind, GrenadeParts>();
  private grenadeHands: { left: Hand; right: Hand } | null = null;
  private grenadePrimeMode: 'over' | 'under' = 'over';
  private grenadePrimeT = 0; // 0..1 pin-pull progress
  private grenadeCockAtRelease = 0;
  private grenadeThrowT = 0; // 0..1 release throw swing
  private grenadeThrowing = false;
  private grenadeHiddenAfterThrow = false;
  private grenadeBase = new THREE.Vector3(0.095, -0.128, -0.35);

  private mats = {
    // EnvMap is attached via `setEnvironment(envMap)`, so steel/metal can gleam naturally.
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

  /** Hand materials are separate from `mats` so skins never recolour the body. */
  private handMats = {
    glove: new THREE.MeshStandardMaterial({ color: 0x201d1a, roughness: 0.86, metalness: 0.05 }),
    sleeve: new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.92, metalness: 0.03 }),
    strap: new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.78, metalness: 0.14 }),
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

    this.hands = { right: this.makeHand(1, 'grip'), left: this.makeHand(-1, 'support') };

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
    const pArms = FirstPersonArmsRig.create()
      .then((arms) => {
        if (this.disposed) {
          arms.dispose();
          return;
        }
        this.fpArms = arms;
        this.hideFallbackHands();
        if (this.grenadeMode) {
          this.grenadeRoot.add(arms.root);
        } else if (this.current) {
          this.attachHands(this.current);
          arms.applyWeaponPose(this.weaponId, this.current.rig, false, 0, 0);
        }
      })
      .catch((err: unknown) => {
        console.warn('[viewmodel] Real CT first-person arms unavailable, keeping fallback hands:', err);
      });
    this.ready = Promise.all([pAk, pM4, pArms]).then(() => undefined);
  }

  private hideFallbackHands(): void {
    if (this.hands) {
      this.hands.left.group.visible = false;
      this.hands.right.group.visible = false;
    }
    if (this.grenadeHands) {
      this.grenadeHands.left.group.visible = false;
      this.grenadeHands.right.group.visible = false;
    }
  }

  /** Return all grenade rigs from `fpArms.rightHand` cleanly back into `grenadeRoot`. */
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

  /** Cylinder that keeps its Y axis, for limbs hanging from the glove. */
  private yCyl(rTop: number, rBot: number, len: number, m: THREE.Material, y: number): THREE.Mesh {
    const g = new THREE.CylinderGeometry(rTop, rBot, len, 8);
    this.geometries.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.y = y;
    return mesh;
  }

  /* -------------------------------------------------------------- hands */

  /** Sphere, for wrists and knuckle joints. */
  private ball(r: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
    const g = new THREE.SphereGeometry(r, 8, 6);
    this.geometries.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    return mesh;
  }

  /**
   * Tapered segment between two points, for finger phalanges. `rBase` is the
   * radius at `a` and `rTip` at `b`, so a finger narrows toward its tip.
   */
  private bone(
    a: [number, number, number],
    b: [number, number, number],
    rTip: number,
    rBase: number,
    m: THREE.Material,
  ): THREE.Mesh {
    const va = new THREE.Vector3(a[0], a[1], a[2]);
    const vb = new THREE.Vector3(b[0], b[1], b[2]);
    const dir = vb.clone().sub(va);
    const len = Math.max(1e-4, dir.length());
    const g = new THREE.CylinderGeometry(rTip, rBase, len, 6, 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
    g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
    this.geometries.push(g);
    return new THREE.Mesh(g, m);
  }

  /**
   * One hand, authored forearm-back along −Y with the glove at the origin, then
   * rotated so −Y points at the elbow. `side` mirrors the thumb, so the two hands
   * are chiral rather than identical copies of one mesh.
   *
   * Proportions are human: an 8.0 cm palm, 1.9 cm fingers, and a forearm that
   * tapers from 4.4 cm at the elbow to a 3.0 cm wrist. The previous build was a
   * single 8.0 × 9.2 × 8.2 cm cube plus one thumb box — a fist-sized block with
   * no fingers, no wrist and no taper, which is why it read as a stump.
   *
   * The old forearm also ran 4.2 cm at the wrist down to 3.4 cm at the elbow,
   * i.e. **inverted** — thicker where the hand meets it than at the elbow.
   */
  private makeHand(side: 1 | -1, mode: 'grip' | 'support'): Hand {
    const g = new THREE.Group();
    const sleeve = this.handMats.sleeve;
    const glove = this.handMats.glove;

    /*
     * Forearm — authored along −Y inside its own sub-group, then rotated to leave
     * the frame down and back toward the camera. Keeping it separate is what lets
     * the hand itself stay axis-aligned in **weapon space**, and that is the only
     * way the fingers can wrap the weapon reliably: the previous build rotated
     * the whole hand by the elbow direction, so the fingers pointed up and away
     * from the gun instead of curling around it.
     */
    const arm = new THREE.Group();
    /* Steeply angled shoulder-to-wrist forearm vectors keep sleeves exiting cleanly
       through the bottom of the frame instead of cutting diagonally like rods. */
    const backDir =
      mode === 'support'
        ? new THREE.Vector3(side * 0.22, -0.46, 0.86).normalize()
        : new THREE.Vector3(side * 0.34, -0.50, 0.80).normalize();
    arm.quaternion.setFromUnitVectors(DOWN, backDir);
    const armLen = mode === 'support' ? 0.44 : 0.40;
    arm.add(this.yCyl(0.029, mode === 'support' ? 0.044 : 0.046, armLen, sleeve, -armLen / 2));
    // Flush tactical glove gauntlet cuff + velcro wrist strap cleanly join sleeve into wrist joint
    arm.add(this.yCyl(0.030, 0.032, 0.054, glove, -0.022));
    arm.add(this.yCyl(0.033, 0.033, 0.016, this.handMats.strap, -0.046));
    g.add(arm);

    /* wrist — its own pivot, palm seated closely so rotation never detaches the glove */
    const wrist = new THREE.Group();
    g.add(wrist);
    wrist.add(this.ball(0.029, glove, 0, -0.004, 0.004));

    /* two-segment phalanx with a rounded joint at the bend */
    const seg = (a: [number, number, number], b: [number, number, number], r: number): void => {
      wrist.add(this.bone(a, b, r * 0.88, r, glove));
      wrist.add(this.ball(r * 0.88, glove, b[0], b[1], b[2]));
    };

    if (mode === 'grip') {
      /*
       * Trigger hand. The pistol grip is a near-vertical block, so the fingers
       * stack **along Y** and wrap around its front face in the XZ plane.
       */
      wrist.add(this.part(0.068, 0.084, 0.028, glove, 0, 0.002, 0.02));
      for (let i = 0; i < 4; i++) {
        const y = 0.032 - i * 0.021;
        seg([side * 0.022, y, 0.014], [side * 0.02, y, -0.024], 0.0105);
        seg([side * 0.02, y, -0.024], [0, y, -0.038], 0.0095);
      }
      seg([-side * 0.026, 0.028, 0.02], [-side * 0.04, 0.048, -0.006], 0.013);
      seg([-side * 0.04, 0.048, -0.006], [-side * 0.024, 0.054, -0.03], 0.0115);
    } else {
      /*
       * Support hand. The handguard is a horizontal tube running along Z, so the
       * fingers stack **along Z** and wrap up and over it in the XY plane.
       */
      wrist.add(this.part(0.068, 0.028, 0.086, glove, 0, -0.018, -0.004));
      for (let i = 0; i < 4; i++) {
        const z = 0.03 - i * 0.021;
        seg([side * 0.022, -0.012, z], [side * 0.02, 0.022, z], 0.0105);
        seg([side * 0.02, 0.022, z], [0, 0.034, z], 0.0095);
      }
      seg([-side * 0.028, -0.014, 0.012], [-side * 0.04, 0.012, -0.012], 0.013);
      seg([-side * 0.04, 0.012, -0.012], [-side * 0.026, 0.026, -0.032], 0.0115);
    }

    return { group: g, wrist, arm, armBase: arm.quaternion.clone() };
  }

  private attachHands(build: Build): void {
    if (this.fpArms) {
      this.hideFallbackHands();
      this.parkGrenadeRigs();
      if (this.fpArms.root.parent !== build.group) {
        build.group.add(this.fpArms.root);
      }
      this.fpArms.root.position.set(0, 0, 0);
      this.fpArms.root.rotation.set(0, 0, 0);
      this.fpArms.root.visible = true;
      return;
    }
    if (!this.hands) return;
    const { right, left } = this.hands;
    /* The hands live inside the active weapon group, so any bounds pass run
       while they are attached would union the glove and the 62 cm sleeve into
       the rifle's silhouette. Tag the subtrees; `localBounds` skips them. */
    for (const h of [right.group, left.group]) {
      h.traverse((o) => {
        o.userData.vmHand = true;
      });
    }
    build.group.add(right.group, left.group);
    right.group.position.copy(build.grip);
    left.group.position.copy(build.support);
  }

  /* ----------------------------------------------------------- geometry */

  /**
   * Group-local bounds over **visible** meshes only.
   *
   * `Box3.setFromObject` expands through invisible meshes, and the M4's
   * suppressor is hidden by default — using it here would stretch every hand
   * anchor forward onto a part that is not on screen.
   */
  private localBounds(group: THREE.Group): THREE.Box3 {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const saved = group.position.clone();
    group.position.set(0, 0, 0);
    group.updateMatrixWorld(true);
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      /* Gloves and forearms are never part of a weapon silhouette. */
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

  /**
   * Seat a finished weapon and derive its hand anchors from the silhouette.
   *
   * Fractions rather than literals: the trigger grip always sits low and toward
   * the stock, the support hand forward and near the bore line. Measured this
   * way, the same numbers hold for a box-built rifle and for a fitted glTF asset
   * whose proportions differ.
   */
  private finish(g: THREE.Group, base: THREE.Vector3, tip: THREE.Vector3, id: WeaponId): Build {
    g.position.copy(base);
    const box = this.localBounds(g);
    const size = box.getSize(new THREE.Vector3());
    const h = Math.max(1e-4, size.y);
    const d = Math.max(1e-4, size.z);

    const grip = new THREE.Vector3(-0.035, box.min.y + h * 0.5, box.min.z + d * 0.74 + 0.02);
    /* A pistol is held two-handed around the firing hand, not out on the frame. */
    const support =
      id === 4
        ? new THREE.Vector3(-0.05, box.min.y + h * 0.54, box.min.z + d * 0.64 + 0.03)
        : new THREE.Vector3(-0.045, box.min.y + h * 0.54, box.min.z + d * 0.33 + 0.03);
    const mag =
      id === 4
        ? grip.clone().add(new THREE.Vector3(0, -0.07, 0.01))
        : new THREE.Vector3(0, box.min.y + h * 0.1, box.min.z + d * 0.64);

    return {
      group: g,
      tip,
      base,
      /* Stored before `attachHands` ever runs, so this box is the rifle alone. */
      bounds: box.clone(),
      pivot: new THREE.Vector3(0, 0, box.max.z),
      grip,
      support,
      mag,
    };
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
    return this.finish(g, base, new THREE.Vector3(0, 0.024, -0.74), 1);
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
    // suppressor (toggled) — invisible here, and excluded from the anchors by
    // `localBounds`, so the support hand stays on the handguard when it appears.
    const sil = this.cyl(0.031, 0.031, 0.22, this.mats.metal, 0, 0.014, -0.72);
    sil.visible = false;
    g.add(sil);
    this.silencerMesh = sil;
    return this.finish(g, base, this.m4ProcUnsuppressedTip.clone(), 2);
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
    const b = this.finish(g, base, new THREE.Vector3(0, 0.008, -0.4), 3);
    b.grip.set(-0.008, -0.1, 0.1);
    b.support.set(-0.008, -0.032, -0.19);
    b.mag.set(-0.008, -0.15, -0.02);
    return b;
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
    const b = this.finish(g, base, new THREE.Vector3(0, 0.024, -0.37), 4);
    b.grip.set(0.008, -0.095, 0.075);
    b.support.set(-0.022, -0.11, 0.062);
    b.mag.set(-0.008, -0.16, 0.06);
    return b;
  }

  private buildAWP(): Build {
    const g = new THREE.Group();
    const base = new THREE.Vector3(0.21, -0.165, -0.64);
    g.add(this.part(0.062, 0.088, 0.5, this.mats.olive, 0, 0, -0.08));
    g.add(this.cyl(0.014, 0.014, 0.52, this.mats.metal, 0, 0.026, -0.6));
    const stock = this.part(0.052, 0.11, 0.3, this.mats.olive, 0, -0.014, 0.3);
    g.add(stock);
    const grip = this.part(0.042, 0.12, 0.068, this.mats.dark, 0, -0.09, 0.12);
    grip.rotation.x = -0.2;
    g.add(grip);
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
    const b = this.finish(g, base, new THREE.Vector3(0, 0.026, -0.9), 5);
    b.grip.set(-0.008, -0.092, 0.125);
    b.support.set(-0.008, -0.042, -0.25);
    b.mag.set(-0.008, -0.13, -0.02);
    return b;
  }

  /**
   * Swap a procedural rifle for its authored `LOD0` PBR rig once decoded.
   * Procedural geometry stays visible until hydrated (zero empty-hand frames).
   */
  private installAuthoredWeapon(id: WeaponId): Promise<void> {
    if (!hasAuthoredWeapon(id)) return Promise.resolve();
    const procedural = this.builds.get(id);
    if (!procedural) return Promise.resolve();

    /* Weapon-only silhouette captured in `finish()`. Re-measuring the group here
       was the AK-47 bug: `setWeapon(1)` runs before this call, so the hands were
       already parented onto the AK group and the 62 cm sleeve inflated the fit
       box from 0.072 m to 0.523 m wide, shifting the rifle −0.22 m in X. */
    const target = procedural.bounds.clone();
    if (target.max.x - target.min.x > 0.25) {
      console.warn('[viewmodel] authored fit bounds too wide — hands included?', target);
    }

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
          grip: rig.grip.clone(),
          support: rig.support.clone(),
          mag: rig.magGrab.clone(),
          rig,
        };
        this.scene.add(rig.group);
        this.builds.set(id, build);

        /* Retire procedural placeholder; geometries remain tracked for dispose. */
        this.scene.remove(procedural.group);
        procedural.group.visible = false;

        if (this.weaponId === id && this.grenadeMode === null) {
          this.current = build;
          this.attachHands(build);
          this.fpArms?.applyWeaponPose(id, rig, this.reloadT > 0, this.reloadDur > 0 ? this.reloadT / this.reloadDur : 0, 0);
          // Synthesize custom skin lazily only for the active weapon!
          rig.applySkin(this.skinId);
        } else {
          rig.group.visible = false;
        }
      })
      .catch((err: unknown) => {
        console.warn(`[viewmodel] Weapon ${id} authored asset unavailable, keeping procedural build`, err);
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
    // Synthesize custom PBR skin lazily for the currently equipped weapon (other rifles apply on equip!)
    this.authoredRigs.get(this.weaponId)?.applySkin(this.skinId);
  }

  /** Toggle optional tactical red-dot optics on authored AK-47 & M4A1 viewmodels live. */
  setWeaponOptics(akOptic: boolean, m4Optic: boolean): void {
    this.opticPrefs[1] = akOptic;
    this.opticPrefs[2] = m4Optic;
    this.authoredRigs.get(1)?.setOpticVisible(akOptic);
    this.authoredRigs.get(2)?.setOpticVisible(m4Optic);
  }

  /* ----------------------------------------------------------- controls */
  /** Share the arena PMREM envMap so metallic grenade fuzes, brass rings & rifle steel gleam. */
  setEnvironment(env: THREE.Texture | null): void {
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.78;
  }

  /** Lazily mount the 3 Blender grenade rigs & dedicated grenade hands inside the viewmodel scene. */
  private ensureGrenadeRig(kind: GrenadeKind): GrenadeParts {
    if (!this.grenadeHands) {
      this.grenadeRoot.visible = false;
      this.scene.add(this.grenadeRoot);

      const right = this.makeHand(1, 'grip');
      const left = this.makeHand(-1, 'support');
      // Right hand wraps cleanly around the grenade canister from lower-right
      right.group.position.set(0.022, -0.048, 0.032);
      right.group.rotation.set(0.32, -0.25, 0.22);
      // Left hand rests lower-left and sweeps across to hook & pull `PullPinRing`!
      left.group.position.set(-0.175, -0.095, 0.045);
      left.group.rotation.set(0.18, 0.45, -0.28);
      this.grenadeRoot.add(right.group, left.group);
      this.grenadeHands = { left, right };
      if (this.fpArms) {
        right.group.visible = false;
        left.group.visible = false;
      }
    }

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
    const sc = kind === 'he' ? 1.52 : kind === 'flash' ? 1.38 : 1.28;
    parts.root.scale.setScalar(sc);
    parts.root.position.set(0, kind === 'he' ? 0.012 : 0.0, 0);
    // Clean tactical hero angle showing front stencil, brass PullPinRing (-X), and SafetySpoon (+X)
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

  /** Equip a tactical grenade in first-person (`he` | `flash` | `smoke`). */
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
      this.hideFallbackHands();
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

  /** Drive live pin-pull & overhand/underhand throw animation from the engine. */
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
    this.swayAccX = 0;
    this.swayAccY = 0;
    this.vmAdsOff.set(0, 0, 0);
    this.flashLife = 0;
    this.flashFresh = false;
    this.flash.visible = false;
    this.recoilZ = 0;
    this.recoilZVel = 0;
    this.recoilPitch = 0;
    this.recoilPitchVel = 0;
    this.recoilYaw = 0;
    this.recoilYawVel = 0;
    this.recoilRoll = 0;
    this.recoilRollVel = 0;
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
    const prof = VM_RECOIL_PROFILES[this.weaponId];
    const adsMix = ads ? Math.max(0.7, this.adsBlend) : this.adsBlend;
    const supMult = suppressed ? 0.82 : 1.0;

    /* Inject velocity impulses into the 2nd-order spring-damper rather than stacking
       unbounded displacements — hip-fire gets lively muzzle lift, while ADS converts
       shot energy into crisp axial shoulder kickback + tiny mechanical roll. */
    const zVel = (prof.hipZVel + (prof.adsZVel - prof.hipZVel) * adsMix) * supMult;
    const pVel = (prof.hipPitchVel + (prof.adsPitchVel - prof.hipPitchVel) * adsMix) * supMult;
    const yVel = (prof.hipYawVel + (prof.adsYawVel - prof.hipYawVel) * adsMix) * supMult;
    const rVel = prof.adsRollVel * (0.4 + 0.6 * adsMix) * supMult;

    this.recoilZVel += zVel * (0.92 + Math.random() * 0.16);
    this.recoilPitchVel += pVel * (0.9 + Math.random() * 0.2);
    this.recoilYawVel += (Math.random() - 0.5) * 2 * yVel;
    this.recoilRollVel += (Math.random() - 0.5) * 2 * rVel;

    /* Scale muzzle flash cleanly for ADS sight clarity & M4A1 suppressor flash hiding */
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

  /**
   * Closed-form analytical under-damped harmonic oscillator across all 4 recoil axes.
   * 100% frame-rate independent (identical peak kickback at 30 / 60 / 144 / 240 fps)
   * with tight per-axis displacement clamps that smoothly tighten when entering ADS.
   */
  private stepRecoilSprings(dt: number, prof: VmRecoilProfile): void {
    if (dt <= 0) return;
    const t = this.adsBlend;
    const omega = 22 + 6 * t;
    const zeta = 0.72 + 0.08 * t;
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * dt);
    const cosT = Math.cos(wd * dt);
    const sinT = Math.sin(wd * dt);
    const zwOverWd = (zeta * omega) / wd;
    const invWd = 1 / wd;
    const w2OverWd = (omega * omega) / wd;

    const zMax = prof.hipZMax + (prof.adsZMax - prof.hipZMax) * t;
    const pMax = prof.hipPitchMax + (prof.adsPitchMax - prof.hipPitchMax) * t;
    const yMax = prof.hipYawMax + (prof.adsYawMax - prof.hipYawMax) * t;
    const rMax = prof.adsRollMax * (0.45 + 0.55 * t);

    let x = this.recoilZ;
    let v = this.recoilZVel;
    this.recoilZ = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.recoilZVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.recoilZ > zMax) {
      this.recoilZ = zMax;
      if (this.recoilZVel > 0) this.recoilZVel = 0;
    } else if (this.recoilZ < -zMax * 0.25) {
      this.recoilZ = -zMax * 0.25;
      if (this.recoilZVel < 0) this.recoilZVel = 0;
    }

    x = this.recoilPitch;
    v = this.recoilPitchVel;
    this.recoilPitch = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.recoilPitchVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.recoilPitch > pMax) {
      this.recoilPitch = pMax;
      if (this.recoilPitchVel > 0) this.recoilPitchVel = 0;
    } else if (this.recoilPitch < -pMax * 0.3) {
      this.recoilPitch = -pMax * 0.3;
      if (this.recoilPitchVel < 0) this.recoilPitchVel = 0;
    }

    x = this.recoilYaw;
    v = this.recoilYawVel;
    this.recoilYaw = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.recoilYawVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.recoilYaw > yMax) {
      this.recoilYaw = yMax;
      if (this.recoilYawVel > 0) this.recoilYawVel = 0;
    } else if (this.recoilYaw < -yMax) {
      this.recoilYaw = -yMax;
      if (this.recoilYawVel < 0) this.recoilYawVel = 0;
    }

    x = this.recoilRoll;
    v = this.recoilRollVel;
    this.recoilRoll = decay * (x * (cosT + zwOverWd * sinT) + v * invWd * sinT);
    this.recoilRollVel = decay * (v * (cosT - zwOverWd * sinT) - x * w2OverWd * sinT);
    if (this.recoilRoll > rMax) {
      this.recoilRoll = rMax;
      if (this.recoilRollVel > 0) this.recoilRollVel = 0;
    } else if (this.recoilRoll < -rMax) {
      this.recoilRoll = -rMax;
      if (this.recoilRollVel < 0) this.recoilRollVel = 0;
    }
  }

  /** Smoothly narrow viewmodel FOV in ADS to eliminate wide-angle distortion & barrel whip. */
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

  /** Subtle downward dip impulse when the player lands from a jump. */
  addLandingDip(strength: number): void {
    this.landDip = Math.min(0.055, this.landDip + strength * 0.0075);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Solve the wall-clearance pose for this frame.
   *
   * The viewmodel renders in its own pass on top of the world, so nothing stops
   * a 1.3 m rifle from drawing straight through a wall the camera is standing
   * against. The response is a small muzzle-up lift about the **stock**, which
   * stays pinned at the shoulder.
   *
   * The amount is a smoothstep over the approach band rather than the angle that
   * would put the muzzle exactly on the wall: the stock pivot is only ~17 cm
   * from the eye, so solving for real clearance swung the muzzle through ~85°
   * and the rifle covered the whole screen. A capped, eased lift reads as the
   * barrel coming up against the wall and keeps the weapon in the lower right.
   */
  private solveWallTuck(dt: number, wallDist: number, baseZ: number, tip: THREE.Vector3): void {
    /* Muzzle reach from the eye at rest, and the band the lift ramps over. */
    const reach = Math.max(0.2, -(baseZ + tip.z));
    /* Long guns get the full anticipation band, the held grenade a short one. */
    const lead = Math.min(WALL_LEAD, reach * 0.5);
    const start = reach + lead;
    const full = Math.min(start - 0.05, Math.max(0.35, WALL_NEAR));
    const room = wallDist - WALL_MARGIN;

    let wantTuck = 0;
    if (room < start) {
      /* 0 at the edge of the lead band → 1 once the wall is `WALL_NEAR` away. */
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

    /* draw */
    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt / Math.max(0.05, this.drawDur));
    const drawEase = 1 - Math.pow(1 - this.drawT, 3);
    const drawDrop = (1 - drawEase) * 0.42;

    /* reload (4-stage detachable magazine choreography on authored rifles!) */
    const rig = b.rig;
    const smoothstep = (a: number, e: number, x: number): number => {
      const t = Math.max(0, Math.min(1, (x - a) / (e - a)));
      return t * t * (3 - 2 * t);
    };

    let reloadX = 0;
    let reloadDrop = 0;
    let reloadPitch = 0;
    let reloadRoll = 0;
    let reloadArc = 0;
    let magHandX = 0;
    let magHandY = 0;
    let magHandZ = 0;
    let seatKickY = 0;
    let activeReloadP = 0;
    const isReloading = this.reloadT > 0;

    if (this.reloadT > 0) {
      this.reloadT += dt;
      const p = Math.min(1, this.reloadT / Math.max(0.1, this.reloadDur));
      activeReloadP = p;

      if (this.fpArms) {
        /* Real Blender V9 `Reload_Rifle` / `Reload_Pistol` choreography!
           Gently lift & cant the weapon so the gloved left hand + magwell + detaching
           STANAG / Bakelite magazine sit heroically in full view of the 1st-person camera. */
        const env = smoothstep(0.0, 0.14, p) * smoothstep(1.0, 0.86, p);
        const isPistol = this.weaponId === 4;
        reloadX = -env * (isPistol ? 0.032 : 0.044);
        reloadDrop = -env * (isPistol ? 0.028 : 0.056);
        reloadPitch = env * (isPistol ? 0.22 : 0.24);
        reloadRoll = -env * (isPistol ? 0.34 : 0.46);

        // Tactile mechanical upward impulse right as fresh magazine locks into receiver (0.61..0.72)
        if (p >= 0.61 && p < 0.72) {
          const sp = (p - 0.61) / 0.11;
          seatKickY = Math.sin(sp * Math.PI) * 0.014;
          reloadPitch += Math.sin(sp * Math.PI) * 0.038;
        }
      } else if (rig && rig.magazine) {
        const env = smoothstep(0.0, 0.16, p) * smoothstep(1.0, 0.84, p);
        const reachToMag = smoothstep(0.02, 0.20, p) * smoothstep(0.98, 0.78, p);
        reloadArc = reachToMag;
        /* Cant top of rifle rightward & lift slightly so the magwell & detaching magazine sit heroically in view! */
        reloadX = -env * 0.048;
        reloadDrop = -env * 0.052;
        reloadPitch = env * 0.24;
        reloadRoll = -env * 0.58;

        /* Tactile upward impulse when fresh magazine locks into receiver (0.76..0.88) */
        if (p >= 0.76 && p < 0.88) {
          const sp = (p - 0.76) / 0.12;
          seatKickY = Math.sin(sp * Math.PI) * 0.015;
          reloadPitch += Math.sin(sp * Math.PI) * 0.04;
        }

        const isAk = rig.reloadStyle === 'rock-ak';
        const mag = rig.magazine;
        const magScale = mag.parent ? mag.parent.scale.x : 1;
        const maxDrop = isAk ? 0.19 : 0.175;
        const maxFwd = isAk ? -0.065 : -0.018;
        const maxSide = isAk ? -0.024 : -0.014;
        if (p < 0.20) {
          mag.visible = true;
          mag.position.copy(rig.magazineRestPos);
          mag.rotation.copy(rig.magazineRestRot);
        } else if (p < 0.46) {
          const tOut = smoothstep(0.20, 0.46, p);
          const drop = tOut * maxDrop;
          const fwd = tOut * maxFwd;
          const side = tOut * maxSide;
          mag.visible = true;
          mag.position.set(
            rig.magazineRestPos.x + side,
            rig.magazineRestPos.y - drop,
            rig.magazineRestPos.z + fwd,
          );
          mag.rotation.set(
            rig.magazineRestRot.x + tOut * (isAk ? 0.48 : 0.08),
            rig.magazineRestRot.y,
            rig.magazineRestRot.z + tOut * (isAk ? 0.12 : 0.04),
          );
          magHandX = side * magScale;
          magHandY = -drop * magScale;
          magHandZ = fwd * magScale;
        } else if (p < 0.56) {
          /* Continuous smoothstep dip off-screen for the fresh magazine swap (zero 1-frame snap) */
          const dip = Math.sin(((p - 0.46) / 0.10) * Math.PI);
          const outX = maxSide * magScale;
          const outY = -maxDrop * magScale;
          const outZ = maxFwd * magScale;
          mag.visible = p < 0.49 || p > 0.53;
          mag.position.set(
            rig.magazineRestPos.x + maxSide,
            rig.magazineRestPos.y - maxDrop - dip * 0.045,
            rig.magazineRestPos.z + maxFwd,
          );
          mag.rotation.set(
            rig.magazineRestRot.x + (isAk ? 0.48 : 0.08),
            rig.magazineRestRot.y,
            rig.magazineRestRot.z + (isAk ? 0.12 : 0.04),
          );
          magHandX = outX;
          magHandY = outY - dip * 0.045 * magScale;
          magHandZ = outZ;
        } else if (p < 0.76) {
          const tIn = 1 - smoothstep(0.56, 0.76, p);
          const drop = tIn * maxDrop;
          const fwd = tIn * maxFwd;
          const side = tIn * maxSide;
          mag.visible = true;
          mag.position.set(
            rig.magazineRestPos.x + side,
            rig.magazineRestPos.y - drop,
            rig.magazineRestPos.z + fwd,
          );
          mag.rotation.set(
            rig.magazineRestRot.x + tIn * (isAk ? 0.48 : 0.08),
            rig.magazineRestRot.y,
            rig.magazineRestRot.z + tIn * (isAk ? 0.12 : 0.04),
          );
          magHandX = side * magScale;
          magHandY = -drop * magScale;
          magHandZ = fwd * magScale;
        } else {
          mag.visible = true;
          mag.position.copy(rig.magazineRestPos);
          mag.rotation.copy(rig.magazineRestRot);
        }
      } else {
        reloadArc = Math.sin(p * Math.PI);
        reloadDrop = reloadArc * 0.2;
        reloadPitch = -reloadArc * 0.85;
        reloadRoll = reloadArc * 0.38;
      }

      if (p >= 1) {
        this.reloadT = 0;
        reloadArc = 0;
        this.resetActiveMagazine();
      }
    } else if (rig?.magazine && !rig.magazine.visible) {
      this.resetActiveMagazine();
    }

    /* ADS stance (authored rifles align active optic or iron-sight straight onto screen center) */
    const wantAds = s.scoped && spec.id !== 5 && this.reloadT === 0 && this.drawT > 0.75;
    this.adsBlend += ((wantAds ? 1 : 0) - this.adsBlend) * (1 - Math.exp(-16 * dt));
    /* Cut translational bob/sway by 90% in ADS so the 3D sight never lies about bullet center. */
    const adsTransDamp = 1 - 0.9 * this.adsBlend;
    const adsRotDamp = 1 - 0.78 * this.adsBlend;

    /* Smoothly tighten viewmodel FOV in ADS (58 deg -> 44/46 deg) so optics frame cleanly
       without wide-angle stock distortion or exaggerated front-barrel motion. */
    const adsVmFov = rig
      ? rig.opticVisible
        ? VM_FOV_ADS_OPTIC
        : VM_FOV_ADS_IRON
      : VM_FOV_ADS_PROC;
    this.syncViewmodelFov(dt, VM_FOV_HIP + (adsVmFov - VM_FOV_HIP) * this.adsBlend);

    /* Glowing 2 MOA red-dot reticle intensifies cleanly when aiming down sights */
    if (rig?.opticReticle) {
      const sm = rig.opticReticle.material as THREE.SpriteMaterial;
      sm.opacity = 0.55 + 0.45 * this.adsBlend;
    }

    /* bob + subtle organic ADS breathing micro-motion */
    const moveAmt = Math.min(1, s.speed / 4.2) * adsTransDamp;
    this.bobT += dt * (5.2 + s.speed * 1.35);
    this.breathT += dt * 1.75;
    const breathY = Math.sin(this.breathT) * 0.00055 * this.adsBlend;
    const bobX = Math.sin(this.bobT) * 0.014 * moveAmt;
    const bobY = Math.abs(Math.cos(this.bobT)) * 0.012 * moveAmt + breathY;

    /* sway + landing dip recovery */
    this.swayX += (s.swayX - this.swayX) * (1 - Math.exp(-9 * dt));
    this.swayY += (s.swayY - this.swayY) * (1 - Math.exp(-9 * dt));
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);
    this.landDip *= Math.exp(-11 * dt);

    /* 2nd-order Hooke's Law spring-damper recoil (separate hip-fire vs cheek-weld ADS profiles) */
    this.stepRecoilSprings(dt, VM_RECOIL_PROFILES[this.weaponId]);

    /* Never drop the weapon off the eye-line when crouching in ADS */
    const crouchDrop = s.crouching ? 0.012 * (1 - this.adsBlend) : 0;
    const dipAmt = this.landDip * (1 - 0.72 * this.adsBlend);
    let targetAdsX = -b.base.x * 0.52 * this.adsBlend;
    let targetAdsY = 0.032 * this.adsBlend;
    let targetAdsZ = 0.042 * this.adsBlend;
    let activeSight: THREE.Vector3 | null = null;
    if (rig) {
      activeSight = rig.opticVisible ? rig.opticSightLocal : rig.ironSightLocal;
      targetAdsX = -(b.base.x + activeSight.x) * this.adsBlend;
      targetAdsY = -(b.base.y + activeSight.y) * this.adsBlend;
      targetAdsZ = (rig.opticVisible ? 0.095 : 0.055) * this.adsBlend;
    }
    /* Smoothly damp ADS offset so toggling M4 DOT / AK DOT live in ADS never snaps 4 cm in 1 frame (frozen when dt === 0) */
    const adsOffEase = dt > 0 ? 1 - Math.exp(-26 * dt) : 0;
    this.vmAdsOff.x += (targetAdsX - this.vmAdsOff.x) * adsOffEase;
    this.vmAdsOff.y += (targetAdsY - this.vmAdsOff.y) * adsOffEase;
    this.vmAdsOff.z += (targetAdsZ - this.vmAdsOff.z) * adsOffEase;
    const adsX = this.vmAdsOff.x;
    const adsY = this.vmAdsOff.y;
    const adsZ = this.vmAdsOff.z;

    /* keep the muzzle out of any wall the camera is pressed against (ADS pushes
       the weapon forward, so the clearance has to measure from the ADS offset) */
    this.solveWallTuck(dt, s.wallDist, b.base.z + adsZ, b.tip);

    this.vmPos.set(
      b.base.x + adsX + reloadX + bobX + (this.swayX + this.swayAccX) * adsTransDamp,
      b.base.y + adsY + bobY + (this.swayY + this.swayAccY) * adsTransDamp - drawDrop - reloadDrop + seatKickY - crouchDrop - dipAmt,
      b.base.z + adsZ + this.recoilZ,
    );
    const swayRoll = Math.max(-0.025, Math.min(0.025, -(this.swayX + this.swayAccX) * 1.4)) * this.adsBlend;
    const rx = this.recoilPitch + reloadPitch - dipAmt * 0.45;
    const ry = this.recoilYaw + (this.swayX + this.swayAccX) * 0.55 * adsRotDamp;
    const rz = reloadRoll + this.recoilRoll + swayRoll;

    /* Sight-anchored recoil pivot in ADS:
       Rotate the rifle around the active sightline point (`activeSight`) as `adsBlend -> 1`
       so pitch/yaw/roll micro-kicks leave the red dot / iron sight dead-steady on target,
       preventing the front barrel from whipping across the optic during full-auto fire. */
    this.vmEuler.set(rx, ry, rz);
    this.vmQuat.setFromEuler(this.vmEuler);
    if (activeSight && this.adsBlend > 0.001) {
      this.vmRecoilPivot.lerpVectors(ZERO_VEC, activeSight, this.adsBlend);
      this.vmTmp.copy(this.vmRecoilPivot).applyQuaternion(this.vmQuat);
      this.vmPos.add(this.vmRecoilPivot).sub(this.vmTmp);
    }

    /* Wall pose rotates about the stock anchor in hipfire, while full ADS locks
       sight alignment (zero tilt drift) and substitutes subtle axial shoulder pullback. */
    const invAds = 1 - this.adsBlend;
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
    } else if (this.hands) {
      /* Counter-rotate fallback sleeves by the full inverse rifle orientation so elbows stay
         anchored toward the torso across reload cants, recoil kicks, and wall lifts. */
      this.vmInvQuat.copy(this.vmQuat).invert();
      this.hands.left.arm.quaternion.copy(this.vmInvQuat).multiply(this.hands.left.armBase);
      this.hands.right.arm.quaternion.copy(this.vmInvQuat).multiply(this.hands.right.armBase);

      /* the support hand tracks the detachable magazine out & back in during reload */
      this.hands.left.group.position.copy(b.support).lerp(b.mag, reloadArc);
      this.hands.left.group.position.x += magHandX;
      this.hands.left.group.position.y += magHandY;
      this.hands.left.group.position.z += magHandZ;

      const rw = this.hands.right.wrist;
      const lw = this.hands.left.wrist;
      rw.rotation.x = Math.max(-0.55, Math.min(0.45, -reloadArc * 0.32 + this.recoilPitch * (0.85 - 0.45 * this.adsBlend)));
      rw.rotation.z = Math.max(-0.35, Math.min(0.35, this.recoilYaw * 1.4));
      lw.rotation.x = Math.max(-0.6, Math.min(0.35, -reloadArc * 0.55));
      lw.rotation.z = Math.max(-0.35, Math.min(0.35, reloadArc * 0.25));
    }

    /* muzzle flash follows the rotated & recoiling barrel tip (guaranteed >= 1 rendered frame; frozen when dt === 0) */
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

    // Only AWP hides the 3D viewmodel when its sniper scope overlay is active.
    b.group.visible = !(spec.id === 5 && s.scoped) && this.drawT > 0.02;
  }

  /** Animate held Blender grenade: draw, left-hand PullPinRing extraction, & throw swing! */
  private updateGrenadeView(dt: number, s: VmState): void {
    const kind = this.grenadeMode;
    if (!kind) return;
    this.adsBlend = 0;
    this.syncViewmodelFov(dt, VM_FOV_HIP);
    const rig = this.ensureGrenadeRig(kind);
    this.solveWallTuck(dt, s.wallDist, this.grenadeBase.z, GRENADE_TIP);

    if (this.drawT < 1) this.drawT = Math.min(1, this.drawT + dt / Math.max(0.05, this.drawDur));
    const drawEase = 1 - Math.pow(1 - this.drawT, 3);
    const drawDrop = (1 - drawEase) * 0.34;

    const moveAmt = Math.min(1, s.speed / 4.2);
    this.bobT += dt * (5.2 + s.speed * 1.35);
    const bobX = Math.sin(this.bobT) * 0.011 * moveAmt;
    const bobY = Math.abs(Math.cos(this.bobT)) * 0.01 * moveAmt;

    this.swayX += (s.swayX - this.swayX) * (1 - Math.exp(-9 * dt));
    this.swayY += (s.swayY - this.swayY) * (1 - Math.exp(-9 * dt));
    this.swayAccX *= Math.exp(-12 * dt);
    this.swayAccY *= Math.exp(-12 * dt);
    this.landDip *= Math.exp(-11 * dt);

    const p = this.grenadePrimeT;
    const under = this.grenadePrimeMode === 'under';
    const crouchDrop = s.crouching ? 0.012 : 0;

    if (this.fpArms) {
      if (this.fpArms.root.parent !== this.grenadeRoot) {
        this.grenadeRoot.add(this.fpArms.root);
      }
      this.hideFallbackHands();
      // Keep grenadeRoot at camera eye origin with draw drop, bob, sway & wall-clearance motion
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
        p,
        this.grenadeThrowing,
        this.grenadeThrowT,
        this.grenadeCockAtRelease,
      );
      if (this.grenadeThrowing && this.grenadeThrowT >= 0.25) {
        this.grenadeHiddenAfterThrow = true;
      } else if (!this.grenadeThrowing && this.grenadeHiddenAfterThrow) {
        rig.root.visible = false;
      }

      this.builds.forEach((b) => {
        if (b.group.visible) b.group.visible = false;
      });
      this.grenadeRoot.visible = this.drawT > 0.02;
      return;
    }

    // Fallback procedural grenade animation (only before fpArms resolves)
    const approach = Math.min(1, p / 0.42);
    const pull = Math.max(0, Math.min(1, (p - 0.36) / 0.56));
    const pullEase = pull * pull * (3 - 2 * pull);

    // Cock-back stance once primed
    const cock = Math.max(0, Math.min(1, (p - 0.55) / 0.45));
    const cockEase = cock * cock * (3 - 2 * cock);

    // Release throw swing
    let throwX = 0;
    let throwY = 0;
    let throwZ = 0;
    let throwPitch = 0;
    if (this.grenadeThrowing) {
      const th = this.grenadeThrowT;
      const whip = Math.sin(Math.min(1, th * 1.65) * Math.PI);
      throwX = -0.05 * whip;
      throwY = (under ? 0.09 : -0.04) * whip;
      throwZ = -0.24 * whip;
      throwPitch = (under ? 0.62 : -0.88) * whip;

      // SafetySpoon visibly flips off at the actual moment of launch (th >= 0.22)!
      const spoonPop = Math.max(0, Math.min(1, (th - 0.22) * 5.2));
      rig.safetySpoon.position.set(
        rig.spoonRestPos.x + spoonPop * 0.035,
        rig.spoonRestPos.y + spoonPop * 0.025,
        rig.spoonRestPos.z,
      );
      rig.safetySpoon.rotation.z = -spoonPop * 1.1;
      rig.root.visible = th < 0.28;
      this.grenadeHiddenAfterThrow = th >= 0.28;
    } else {
      rig.root.visible = !this.grenadeHiddenAfterThrow;
      rig.safetySpoon.position.copy(rig.spoonRestPos);
      rig.safetySpoon.rotation.set(0, 0, 0);
    }

    // Physical PullPinRing extraction straight out of the M213/M201A1 fuze shaft along -X!
    const pinOffX = -pullEase * 0.056;
    const pinOffY = pullEase * 0.005;
    const pinOffZ = pullEase * 0.006;
    rig.pullPinRing.position.set(
      rig.pinRestPos.x + pinOffX,
      rig.pinRestPos.y + pinOffY,
      rig.pinRestPos.z + pinOffZ,
    );
    rig.pullPinRing.rotation.set(0, 0, pullEase * 0.32);
    rig.pullPinRing.visible = !this.grenadeThrowing;

    const cockX = (under ? -0.012 : 0.022) * cockEase;
    const cockY = (under ? -0.045 : 0.032) * cockEase;
    const cockZ = (under ? 0.015 : 0.032) * cockEase;
    const cockPitch = (under ? -0.24 : 0.24) * cockEase;
    const cockRoll = (under ? 0.18 : -0.14) * cockEase;

    this.grenadeRoot.position.set(
      this.grenadeBase.x + bobX + (this.swayX + this.swayAccX) + cockX + throwX,
      this.grenadeBase.y + bobY + (this.swayY + this.swayAccY) - drawDrop - crouchDrop - this.landDip + cockY + throwY,
      this.grenadeBase.z + cockZ + throwZ,
    );
    this.grenadeRoot.rotation.set(
      cockPitch + throwPitch - this.landDip * 0.5 + this.wallTuck * 0.85,
      (this.swayX + this.swayAccX) * 0.55 - approach * 0.12,
      cockRoll - this.wallTuck * 0.1,
    );

    if (this.grenadeHands) {
      const lh = this.grenadeHands.left;
      const rh = this.grenadeHands.right;
      // Compute exact world-equivalent pin grip target inside grenadeRoot local space
      this.vmPinPos
        .copy(rig.pinGripLocal)
        .multiply(rig.root.scale)
        .applyEuler(rig.root.rotation)
        .add(rig.root.position);
      this.vmTmp
        .set(pinOffX, pinOffY, pinOffZ)
        .multiply(rig.root.scale)
        .applyEuler(rig.root.rotation);
      this.vmPinPos.add(this.vmTmp);
      const gripBlend = approach * (1 - cockEase);
      const restLx = -0.175;
      const restLy = -0.095;
      const restLz = 0.045;
      lh.group.position.set(
        restLx + (this.vmPinPos.x - 0.014 - restLx) * gripBlend,
        restLy + (this.vmPinPos.y - 0.008 - restLy) * gripBlend,
        restLz + (this.vmPinPos.z + 0.022 - restLz) * gripBlend,
      );
      lh.wrist.rotation.set(
        Math.max(-0.5, Math.min(0.45, approach * 0.28 - pullEase * 0.18)),
        0,
        Math.max(-0.35, Math.min(0.35, pullEase * 0.32)),
      );
      rh.wrist.rotation.set(
        Math.max(-0.5, Math.min(0.45, cockPitch * 0.4 + throwPitch * 0.4)),
        0,
        0,
      );
      /* Counter-rotate grenade sleeves by inverse grenadeRoot quaternion across cock, throw & wall lift */
      this.vmInvQuat.copy(this.grenadeRoot.quaternion).invert();
      lh.arm.quaternion.copy(this.vmInvQuat).multiply(lh.armBase);
      rh.arm.quaternion.copy(this.vmInvQuat).multiply(rh.armBase);
    }

    // Guarantee firearm builds stay hidden while grenade mode is active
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
    if (this.hands) {
      this.hands.left.group.removeFromParent();
      this.hands.right.group.removeFromParent();
      this.hands = null;
    }
    if (this.grenadeHands) {
      this.grenadeHands.left.group.removeFromParent();
      this.grenadeHands.right.group.removeFromParent();
      this.grenadeHands = null;
    }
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
    Object.values(this.handMats).forEach((m) => m.dispose());
    this.flashMat.dispose();
  }
}
