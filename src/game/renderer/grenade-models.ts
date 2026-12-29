/**
 * Shared loader, cache and factory for our 3 custom Blender 5.3 detachable
 * tactical grenades:
 *   - `'he'`    -> M67 Fragmentation Grenade
 *   - `'flash'` -> M84 Stun / Flashbang Grenade (12-port body)
 *   - `'smoke'` -> M18 Tactical Smoke Grenade (6 top vent holes)
 *
 * Every instantiated rig exposes exact handles to `BodyFuze`, `PullPinRing`,
 * and `SafetySpoon` so first-person pin-pulling and world-space ejected spoon
 * physics operate directly on real 3D detachable geometry.
 */
import * as THREE from '../three';
import type { GrenadeKind } from '../types';
import { getFile } from './files';
import { addGrenadeDetails } from './grenade-detail';
import { BOTTLE_BOTTOM, BOTTLE_HEIGHT, buildFireBottle } from './fire-bottle';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.188.0/examples/jsm/loaders/GLTFLoader.js';

const GRENADE_GLB_URLS: Readonly<Record<GrenadeKind, string>> = {
  he: '/models/grenades/m67.glb',
  flash: '/models/grenades/m84.glb',
  smoke: '/models/grenades/m18.glb',
  /* Built in code, see `fire-bottle.ts`. */
  fire: '',
};

export interface GrenadeParts {
  root: THREE.Group;
  bodyFuze: THREE.Object3D;
  pullPinRing: THREE.Object3D;
  /** Hinged child ring loop pivoted at the cotter-pin eyelet (null on procedural fallback). */
  pullRingLoop: THREE.Object3D | null;
  safetySpoon: THREE.Object3D;
  /** Original local rest positions (non-zero on procedural fallbacks!) */
  pinRestPos: THREE.Vector3;
  spoonRestPos: THREE.Vector3;
  /** Ring grip point inside `root` local space (for exact left-hand pin extraction). */
  pinGripLocal: THREE.Vector3;
  /** True once backed by the real Blender GLB (false while fallback is shown). */
  isGlb: boolean;
  /** Distance from local y=0 down to the lowest vertex (positive number). */
  bottomOffset: number;
  /** Total metric height of the grenade. */
  height: number;
}

export interface GrenadeMetrics {
  bottomOffset: number;
  height: number;
  radius: number;
  accentHex: number;
  label: string;
  shortLabel: string;
}

/** Exact metric dimensions measured from our Blender 5.3 GLB meshes. */
export const GRENADE_METRICS: Record<GrenadeKind, GrenadeMetrics> = {
  he: {
    bottomOffset: 0.032,
    height: 0.098,
    radius: 0.033,
    accentHex: 0xef8338,
    label: 'M67 FRAG',
    shortLabel: 'HE',
  },
  flash: {
    bottomOffset: 0.0533,
    height: 0.131,
    radius: 0.023,
    accentHex: 0x8bd8ff,
    label: 'M84 STUN',
    shortLabel: 'STUN',
  },
  smoke: {
    bottomOffset: 0.0565,
    height: 0.144,
    radius: 0.034,
    accentHex: 0xc2cbd4,
    label: 'M18 SMOKE',
    shortLabel: 'SMOKE',
  },
  fire: {
    bottomOffset: BOTTLE_BOTTOM,
    height: BOTTLE_HEIGHT,
    radius: 0.032,
    accentHex: 0xff6a2b,
    label: 'FIRE BOMB',
    shortLabel: 'FIRE',
  },
};

interface CachedTemplate {
  scene: THREE.Group;
  spoonMesh: THREE.Mesh | null;
}

const templateCache = new Map<GrenadeKind, CachedTemplate>();
const pendingLoads = new Map<GrenadeKind, Promise<CachedTemplate | null>>();

/** The bottle has no file to wait for: it is there the first time anyone asks. */
function readyTemplate(kind: GrenadeKind): CachedTemplate | undefined {
  if (kind === 'fire' && !templateCache.has(kind)) templateCache.set(kind, { scene: buildFireBottle(), spoonMesh: null });
  return templateCache.get(kind);
}
let gltfLoaderPromise: Promise<{
  parse: (
    data: ArrayBuffer,
    path: string,
    onLoad: (g: { scene: THREE.Group }) => void,
    onError: (err: unknown) => void,
  ) => void;
}> | null = null;
let loadGen = 0;

function disposeSceneResources(scene: THREE.Object3D): void {
  const mats = new Set<THREE.Material>();
  scene.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    const list = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of list) if (mat) mats.add(mat);
  });
  mats.forEach((mat) => {
    const std = mat as THREE.MeshStandardMaterial;
    std.map?.dispose();
    std.normalMap?.dispose();
    std.roughnessMap?.dispose();
    std.metalnessMap?.dispose();
    std.aoMap?.dispose();
    std.emissiveMap?.dispose();
    mat.dispose();
  });
}

async function getGrenadeGltfLoader() {
  if (!gltfLoaderPromise) {
    gltfLoaderPromise = import(GLTF_LOADER_URL)
      .then((mod) => new mod.GLTFLoader())
      .catch((err) => {
        gltfLoaderPromise = null;
        throw err;
      });
  }
  return gltfLoaderPromise;
}

/** Tune PBR materials gently so painted bodies and metallic fuzes stay crisp in dim corridors. */
function calibrateGrenadeMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
    if (!mat || !mat.isMeshStandardMaterial) return;
    const name = (mesh.name || '').toLowerCase();
    // Slight roughness floor & emissive lift prevent high-metalness rings/fuzes from crushing black
    // in dark corridor shadows while keeping specular glint vivid under envMap & torchlights.
    if (name.includes('pullpin') || name.includes('spoon')) {
      mat.metalness = Math.min(0.82, mat.metalness ?? 0.75);
      mat.roughness = Math.max(0.24, mat.roughness ?? 0.3);
      mat.envMapIntensity = 1.15;
    } else {
      mat.metalness = Math.min(0.68, mat.metalness ?? 0.35);
      mat.roughness = Math.max(0.28, mat.roughness ?? 0.55);
      mat.envMapIntensity = 1.05;
    }
    mat.needsUpdate = true;
  });
}

/** Load and cache a grenade GLB once per session (safe to call concurrently). */
export function loadGrenadeTemplate(kind: GrenadeKind): Promise<CachedTemplate | null> {
  const hit = readyTemplate(kind);
  if (hit) return Promise.resolve(hit);
  const inflight = pendingLoads.get(kind);
  if (inflight) return inflight;

  const gen = loadGen;
  const job = (async (): Promise<CachedTemplate | null> => {
    try {
      const [loader, buf] = await Promise.all([
        getGrenadeGltfLoader(),
        getFile(GRENADE_GLB_URLS[kind]),
      ]);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(buf, '', (g: unknown) => resolve(g as { scene: THREE.Group }), reject);
      });

      if (gen !== loadGen) {
        disposeSceneResources(gltf.scene);
        return null;
      }

      calibrateGrenadeMaterials(gltf.scene);
      addGrenadeDetails(kind, gltf.scene);

      let spoonMesh: THREE.Mesh | null = null;
      gltf.scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh && m.name.toLowerCase().includes('spoon')) {
          spoonMesh = m;
        }
      });

      const entry: CachedTemplate = { scene: gltf.scene, spoonMesh };
      templateCache.set(kind, entry);
      return entry;
    } catch (err) {
      console.warn(`[grenade-models] Failed to load ${kind} GLB`, err);
      return null;
    } finally {
      pendingLoads.delete(kind);
    }
  })();

  pendingLoads.set(kind, job);
  return job;
}

/** Pre-warm all 3 grenade GLB caches in parallel at engine startup. */
export function preloadAllGrenadeModels(): Promise<void> {
  return Promise.all([
    loadGrenadeTemplate('he'),
    loadGrenadeTemplate('flash'),
    loadGrenadeTemplate('smoke'),
  ]).then(() => undefined);
}

/** Clone a cached Blender GLB into an independent controllable 3-node rig, or null if not yet loaded. */
export function cloneGrenadeGlb(kind: GrenadeKind): GrenadeParts | null {
  const tpl = readyTemplate(kind);
  if (!tpl) return null;

  const root = tpl.scene.clone(true);
  let bodyFuze: THREE.Object3D | null = null;
  let pullPinRing: THREE.Object3D | null = null;
  let pullRingLoop: THREE.Object3D | null = null;
  let safetySpoon: THREE.Object3D | null = null;

  root.traverse((obj) => {
    const n = obj.name.toLowerCase();
    if (n.includes('bodyfuze')) bodyFuze = obj;
    else if (n.includes('pullringloop')) pullRingLoop = obj;
    else if (n.includes('pullpin')) pullPinRing = obj;
    else if (n.includes('spoon')) safetySpoon = obj;
  });

  const dummy = (): THREE.Object3D => {
    const g = new THREE.Group();
    root.add(g);
    return g;
  };

  const pinObj = pullPinRing ?? dummy();
  const spoonObj = safetySpoon ?? dummy();
  const metrics = GRENADE_METRICS[kind];
  // Measure exact PullPinRing loop grip point directly from its real geometry bounding box!
  root.updateMatrixWorld(true);
  const pinBox = new THREE.Box3().setFromObject(pinObj);
  const pinGripLocal = !pinBox.isEmpty()
    ? new THREE.Vector3(
        pinBox.min.x + 0.011,
        (pinBox.min.y + pinBox.max.y) * 0.5,
        (pinBox.min.z + pinBox.max.z) * 0.5,
      )
    : kind === 'smoke'
      ? new THREE.Vector3(-0.025, 0.067, 0.0)
      : new THREE.Vector3(-0.021, 0.045, 0.0);
  return {
    root,
    bodyFuze: bodyFuze ?? dummy(),
    pullPinRing: pinObj,
    pullRingLoop,
    safetySpoon: spoonObj,
    pinRestPos: pinObj.position.clone(),
    spoonRestPos: spoonObj.position.clone(),
    pinGripLocal,
    isGlb: true,
    bottomOffset: metrics.bottomOffset,
    height: metrics.height,
  };
}

/** Return a standalone cloned SafetySpoon mesh for flying-spoon world physics (or fallback). */
export function createDetachedSpoonMesh(kind: GrenadeKind): THREE.Mesh {
  const tpl = templateCache.get(kind);
  if (tpl?.spoonMesh) {
    const geo = tpl.spoonMesh.geometry.clone();
    geo.center();
    const mesh = new THREE.Mesh(geo, tpl.spoonMesh.material);
    return mesh;
  }
  const geo = new THREE.BoxGeometry(0.016, 0.085, 0.012);
  const mat = new THREE.MeshStandardMaterial({
    color: kind === 'flash' ? 0x626c76 : 0x525d42,
    roughness: 0.42,
    metalness: 0.65,
  });
  return new THREE.Mesh(geo, mat);
}

/** Lightweight procedural placeholder while the gzipped GLB decodes (~20 ms). */
export function createFallbackGrenade(kind: GrenadeKind): GrenadeParts {
  const root = new THREE.Group();
  const metrics = GRENADE_METRICS[kind];

  const bodyMat = new THREE.MeshStandardMaterial({
    color: kind === 'he' ? 0x4b563a : kind === 'flash' ? 0x3f464e : 0x525d47,
    roughness: 0.56,
    metalness: kind === 'flash' ? 0.55 : 0.25,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xb6bec6,
    roughness: 0.3,
    metalness: 0.72,
  });

  const bodyGeo =
    kind === 'he'
      ? new THREE.SphereGeometry(0.032, 12, 10)
      : kind === 'flash'
        ? new THREE.CylinderGeometry(0.02, 0.02, 0.108, 10)
        : new THREE.CylinderGeometry(0.032, 0.032, 0.115, 12);

  const bodyFuze = new THREE.Mesh(bodyGeo, bodyMat);
  bodyFuze.name = 'BodyFuze';
  const fuzeNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.024, 8), steelMat);
  fuzeNeck.position.y = kind === 'he' ? 0.042 : 0.064;
  bodyFuze.add(fuzeNeck);

  const pullPinRing = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.0022, 6, 12), steelMat);
  pullPinRing.name = 'PullPinRing';
  pullPinRing.position.set(-0.016, kind === 'he' ? 0.045 : 0.066, 0);

  const safetySpoon = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.072, 0.012), bodyMat);
  safetySpoon.name = 'SafetySpoon';
  safetySpoon.position.set(0.028, kind === 'he' ? 0.018 : 0.032, 0);

  root.add(bodyFuze, pullPinRing, safetySpoon);

  return {
    root,
    bodyFuze,
    pullPinRing,
    pullRingLoop: null,
    safetySpoon,
    pinRestPos: pullPinRing.position.clone(),
    spoonRestPos: safetySpoon.position.clone(),
    pinGripLocal: pullPinRing.position.clone(),
    isGlb: false,
    bottomOffset: metrics.bottomOffset,
    height: metrics.height,
  };
}

/** Dispose procedural fallback geometries & materials when swapped or torn down. */
export function disposeFallbackGrenade(parts: GrenadeParts): void {
  if (parts.isGlb) return;
  const mats = new Set<THREE.Material>();
  parts.root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    const list = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of list) if (mat) mats.add(mat);
  });
  mats.forEach((mat) => mat.dispose());
}

/** Dispose cached GLB template geometries, materials, and textures on full teardown. */
export function disposeGrenadeTemplates(): void {
  loadGen++;
  pendingLoads.clear();
  templateCache.forEach(({ scene }) => {
    disposeSceneResources(scene);
  });
  templateCache.clear();
}
