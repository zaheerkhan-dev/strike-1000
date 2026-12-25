/**
 * STRIKE 1000 — Lazy Modular Character Asset Loader & Shared GPU Resource Cache.
 *
 * Decodes each gzipped base64 GLB chunk once via `DecompressionStream('gzip')` +
 * `GLTFLoader.parse()`, validates exact 19-bone `OperatorRig` joint alignment,
 * preserves Astra's authored PBR roughness/metalness/specular materials, applies
 * a safe r171-guarded `OperatorSkin` wrap-diffuse hook on `BaseOperator`, and
 * shares every `BufferGeometry`, `Material`, and `Texture` across all bots
 * (0 KB extra VRAM per additional operator!).
 */
import * as THREE from '../three';
import {
  BASE_OPERATOR_LOADER,
  OUTFIT_SLOTS,
  getOutfitItem,
  type CharacterLoadout,
  type OutfitItemDef,
} from './character-catalog';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

export interface BaseOperatorTemplate {
  readonly scene: THREE.Group;
  readonly hipsHeight: number;
  readonly jointNames: readonly string[];
  readonly boneInverses: readonly THREE.Matrix4[];
}

export interface SlotMeshSpec {
  readonly groupName: string;
  readonly templateMesh: THREE.SkinnedMesh;
  /** Mapping from this slot's skeleton joint index -> BaseOperator master skeleton joint index. */
  readonly boneRemap: readonly number[];
  readonly isIdentityOrder: boolean;
  readonly bindMatrix: THREE.Matrix4;
}

export interface SlotAssetTemplate {
  readonly itemId: string;
  readonly def: OutfitItemDef;
  readonly groups: ReadonlyMap<string, readonly SlotMeshSpec[]>;
}

export interface OperatorAnimationPack {
  readonly clips: ReadonlyMap<string, THREE.AnimationClip>;
  /** Lower-body (hips + legs, 7 bone tracks) split clips shared immutably across all bots. */
  readonly lowerClips: ReadonlyMap<string, THREE.AnimationClip>;
  /** Upper-body (spine + head + arms, 12 bone tracks) M4 / default profile shared immutably. */
  readonly upperClips: ReadonlyMap<string, THREE.AnimationClip>;
  /** Upper-body (12 bone tracks) with AK-47 arm overrides pre-decoded once and shared immutably. */
  readonly upperClipsAk: ReadonlyMap<string, THREE.AnimationClip>;
  readonly socketPos: THREE.Vector3;
  readonly socketQuat: THREE.Quaternion;
  readonly socketScale: THREE.Vector3;
}

const UPPER_TRACK_RE = /^(Spine2?|Head|Neck|(Left|Right)(Shoulder|Arm|ForeArm|Hand))\./;
const AK_ARM_BONES = [
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightArm',
  'RightForeArm',
  'RightHand',
] as const;

const OPERATOR_ANIMATIONS_LOADER = (): Promise<string> =>
  import('../assets/characters/operator-animations-data').then(
    (m) => m.OPERATOR_ANIMATIONS_GLB_GZ_B64,
  );

/* ----------------------------------------------------- shared caches */

interface ParsedGltf {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

let gltfLoaderPromise: Promise<{
  parse: (
    data: ArrayBuffer,
    path: string,
    onLoad: (g: ParsedGltf) => void,
    onError: (err: unknown) => void,
  ) => void;
}> | null = null;

let currentAnisotropy = 4;

let basePromise: Promise<BaseOperatorTemplate> | null = null;
let baseCached: BaseOperatorTemplate | null = null;
let animPromise: Promise<OperatorAnimationPack> | null = null;
let animCached: OperatorAnimationPack | null = null;
const slotPromises = new Map<string, Promise<SlotAssetTemplate>>();
const slotCached = new Map<string, SlotAssetTemplate>();

const trackedGeos = new Set<THREE.BufferGeometry>();
const trackedMats = new Set<THREE.Material>();
const trackedTexs = new Set<THREE.Texture>();

let assetEpoch = 0;

function disposeSceneResources(scene: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  scene.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    if (m.geometry) geos.add(m.geometry);
    const list = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of list) if (mat) mats.add(mat);
  });
  geos.forEach((g) => g.dispose());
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

/* ----------------------------------------------------------- helpers */

async function getLoader() {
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

async function decodeGzipBase64(b64: string): Promise<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable');
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Response(stream).arrayBuffer();
}

async function parseGltfFromGzB64(b64: string): Promise<ParsedGltf> {
  const [loader, buf] = await Promise.all([getLoader(), decodeGzipBase64(b64)]);
  return new Promise<ParsedGltf>((resolve, reject) => {
    loader.parse(buf, '', (gltf) => resolve(gltf), reject);
  });
}

async function parseGlbFromGzB64(b64: string): Promise<THREE.Group> {
  const gltf = await parseGltfFromGzB64(b64);
  return gltf.scene;
}

function trackTexture(tex: THREE.Texture | null | undefined): void {
  if (!tex) return;
  tex.anisotropy = currentAnisotropy;
  tex.needsUpdate = true;
  trackedTexs.add(tex);
}

/**
 * Calibrate Astra's imported PBR materials for Strike 1000's torch-lit arena IBL
 * WITHOUT overwriting authored roughness, metalness, or KHR_materials_specular.
 */
function calibrateSlotMaterials(root: THREE.Object3D, isBaseOperator: boolean): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    trackedGeos.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      trackedMats.add(mat);
      const std = mat as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;

      trackTexture(std.map);
      trackTexture(std.normalMap);
      trackTexture(std.roughnessMap);
      trackTexture(std.metalnessMap);
      trackTexture(std.aoMap);

      const isGlossyLens = !std.roughnessMap && std.roughness < 0.2;
      const isMetallicPart = !std.metalnessMap && std.metalness > 0.4;

      // Smoked panoramic goggle shield reflects warm torches + cool arena skylight
      if (isGlossyLens) {
        std.envMapIntensity = 1.35;
      } else if (isMetallicPart) {
        std.envMapIntensity = 1.1;
      } else {
        std.envMapIntensity = 0.92;
      }

      if (isBaseOperator) {
        applySafeOperatorSkinWrap(std);
      }
      std.needsUpdate = true;
    }
  });
}

/**
 * Safe port of Astra's `OperatorSkin.mjs` warm wrap-diffuse skin shader.
 * Uses exact substring guards so Three.js r171 (or any future upgrade) never
 * fails shader compilation if a chunk signature changes.
 */
function applySafeOperatorSkinWrap(mat: THREE.MeshStandardMaterial): void {
  if (mat.userData.operatorSkinWrapped) return;
  mat.userData.operatorSkinWrapped = true;
  mat.customProgramCacheKey = () => 'strike1000-operator-skin-wrap-v1';
  mat.onBeforeCompile = (shader) => {
    const hasVert =
      shader.vertexShader.includes('#include <common>') &&
      shader.vertexShader.includes('#include <begin_vertex>');
    const hasFragCommon = shader.fragmentShader.includes('#include <common>');
    const hasFragLight = shader.fragmentShader.includes('#include <lights_physical_pars_fragment>');
    if (!hasVert || !hasFragCommon || !hasFragLight) return;

    const target = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    if (!chunk || !chunk.includes(target)) return;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _skinscatter;\nvarying float vSkinScatter;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkinScatter = _skinscatter;');

    const wrappedChunk = chunk
      .replace(
        'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
        'float rawNL = dot( geometryNormal, directLight.direction );\n\tfloat dotNL = saturate( rawNL );',
      )
      .replace(
        target,
        `float skinWrap = clamp( ( rawNL + 0.34 ) / 1.34, 0.0, 1.0 );
\tfloat wrapBand = max( skinWrap - dotNL, 0.0 ) * vSkinScatter;
\tvec3 scatterTint = vec3( 0.88, 0.42, 0.28 );
\treflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
\treflectedLight.directDiffuse += directLight.color * wrapBand * 0.22 * scatterTint * diffuseBRDF * ( 1.0 - F );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSkinScatter;')
      .replace('#include <lights_physical_pars_fragment>', wrappedChunk);
  };
}

function findFirstSkeleton(root: THREE.Object3D): THREE.Skeleton | null {
  let skel: THREE.Skeleton | null = null;
  root.traverse((o) => {
    if (skel) return;
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && sm.skeleton) skel = sm.skeleton;
  });
  return skel;
}

/* ----------------------------------------------------------- public API */

/** Update texture anisotropy on all loaded & future character textures. */
export function setCharacterAnisotropy(aniso: number): void {
  const next = Math.max(1, Math.floor(aniso));
  if (next === currentAnisotropy) return;
  currentAnisotropy = next;
  trackedTexs.forEach((tex) => {
    tex.anisotropy = next;
    tex.needsUpdate = true;
  });
}

/** Load & cache the 19-bone BaseOperator V9 template once. */
export function loadBaseOperatorTemplate(): Promise<BaseOperatorTemplate> {
  if (baseCached) return Promise.resolve(baseCached);
  if (!basePromise) {
    const epoch = assetEpoch;
    basePromise = (async () => {
      try {
        const b64 = await BASE_OPERATOR_LOADER();
        const scene = await parseGlbFromGzB64(b64);
        if (epoch !== assetEpoch) {
          disposeSceneResources(scene);
          throw new Error('BaseOperator load aborted after dispose');
        }
        calibrateSlotMaterials(scene, true);
        scene.updateMatrixWorld(true);

        const skel = findFirstSkeleton(scene);
        if (!skel || skel.bones.length !== 19) {
          throw new Error(`Expected 19-bone OperatorRig on BaseOperator, got ${skel?.bones.length ?? 0}`);
        }

        const hips = skel.bones.find((b) => b.name === 'Hips');
        const hipsPos = new THREE.Vector3(0, 0.9, 0);
        if (hips) hips.getWorldPosition(hipsPos);

        const tpl: BaseOperatorTemplate = {
          scene,
          hipsHeight: hipsPos.y || 0.9,
          jointNames: skel.bones.map((b) => b.name),
          boneInverses: skel.boneInverses.map((m) => m.clone()),
        };
        baseCached = tpl;
        return tpl;
      } catch (err) {
        if (epoch === assetEpoch) basePromise = null;
        throw err;
      }
    })();
  }
  return basePromise;
}

/** Load & cache a single detachable outfit slot template, validated against BaseOperator's 19-bone bind pose. */
export function loadOutfitItemTemplate(itemId: string): Promise<SlotAssetTemplate> {
  const hit = slotCached.get(itemId);
  if (hit) return Promise.resolve(hit);

  let p = slotPromises.get(itemId);
  if (!p) {
    const epoch = assetEpoch;
    p = (async () => {
      try {
        const def = getOutfitItem(itemId);
        if (!def) throw new Error(`Unknown outfit item: ${itemId}`);

        const [base, b64] = await Promise.all([loadBaseOperatorTemplate(), def.loadGlbGzB64()]);
        const scene = await parseGlbFromGzB64(b64);
        if (epoch !== assetEpoch) {
          disposeSceneResources(scene);
          throw new Error(`Slot "${itemId}" load aborted after dispose`);
        }
        calibrateSlotMaterials(scene, false);
        scene.updateMatrixWorld(true);

        const baseIndexByName = new Map<string, number>();
        base.jointNames.forEach((name, idx) => baseIndexByName.set(name, idx));

        const groups = new Map<string, SlotMeshSpec[]>();
        for (const groupName of def.meshGroups) {
          const node = scene.getObjectByName(groupName);
          if (!node) continue;
          const specs: SlotMeshSpec[] = [];
          node.traverse((obj) => {
            const sm = obj as THREE.SkinnedMesh;
            if (!sm.isSkinnedMesh || !sm.skeleton) return;
            const sk = sm.skeleton;
            const boneRemap: number[] = [];
            let isIdentityOrder = sk.bones.length === base.jointNames.length;

            for (let i = 0; i < sk.bones.length; i++) {
              const masterIdx = baseIndexByName.get(sk.bones[i].name);
              if (masterIdx === undefined) {
                throw new Error(`Slot "${itemId}" joint "${sk.bones[i].name}" missing from BaseOperator`);
              }
              boneRemap.push(masterIdx);
              if (masterIdx !== i) isIdentityOrder = false;

              const se = sk.boneInverses[i].elements;
              const be = base.boneInverses[masterIdx].elements;
              for (let k = 0; k < 16; k++) {
                if (Math.abs(se[k] - be[k]) > 1e-3) {
                  throw new Error(
                    `Incompatible bind pose on slot "${itemId}" bone "${sk.bones[i].name}" (delta=${Math.abs(se[k] - be[k]).toFixed(5)})`,
                  );
                }
              }
            }

            specs.push({
              groupName,
              templateMesh: sm,
              boneRemap,
              isIdentityOrder,
              bindMatrix: sm.bindMatrix.clone(),
            });
          });
          if (specs.length > 0) {
            groups.set(groupName, specs);
          }
        }

        const tpl: SlotAssetTemplate = { itemId, def, groups };
        slotCached.set(itemId, tpl);
        return tpl;
      } catch (err) {
        if (epoch === assetEpoch) slotPromises.delete(itemId);
        throw err;
      }
    })();
    slotPromises.set(itemId, p);
  }
  return p;
}

export interface LoadedLoadoutBundle {
  readonly base: BaseOperatorTemplate;
  readonly slots: ReadonlyMap<string, SlotAssetTemplate>;
}

/** Preload BaseOperator + all outfit slot templates referenced by a CharacterLoadout in parallel. */
export async function preloadLoadoutAssets(loadout: CharacterLoadout): Promise<LoadedLoadoutBundle> {
  const itemIds: string[] = [];
  for (const slot of OUTFIT_SLOTS) {
    const id = loadout.slots[slot];
    if (id) itemIds.push(id);
  }
  const [base, loadedSlots] = await Promise.all([
    loadBaseOperatorTemplate(),
    Promise.all(itemIds.map((id) => loadOutfitItemTemplate(id))),
  ]);
  const slotMap = new Map<string, SlotAssetTemplate>();
  for (const s of loadedSlots) slotMap.set(s.itemId, s);
  return { base, slots: slotMap };
}

function splitClipLayer(clip: THREE.AnimationClip, upper: boolean): THREE.AnimationClip {
  return new THREE.AnimationClip(
    `${clip.name}${upper ? '_top' : '_legs'}`,
    clip.duration,
    clip.tracks.filter((tr) => UPPER_TRACK_RE.test(tr.name) === upper).map((tr) => tr.clone()),
  );
}

/** Decode Astra's Int16-packed `akSupport` quaternion tracks once into a cloned upper clip. */
function buildAkUpperClip(
  upperClip: THREE.AnimationClip,
  akB64: string,
): THREE.AnimationClip {
  const clone = upperClip.clone();
  clone.name = `${upperClip.name}_ak`;
  const bin = atob(akB64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const data = new Int16Array(bytes.buffer);

  for (let bi = 0; bi < AK_ARM_BONES.length; bi++) {
    const trackName = `${AK_ARM_BONES[bi]}.quaternion`;
    const tr = clone.tracks.find((t) => t.name === trackName);
    if (!tr) continue;
    const len = tr.values.length;
    const out = new Float32Array(len);
    const baseOff = bi * len;
    for (let j = 0; j < len; j += 4) {
      const x = data[baseOff + j];
      const y = data[baseOff + j + 1];
      const z = data[baseOff + j + 2];
      const w = data[baseOff + j + 3];
      const inv = 1 / (Math.hypot(x, y, z, w) || 1);
      out[j] = x * inv;
      out[j + 1] = y * inv;
      out[j + 2] = z * inv;
      out[j + 3] = w * inv;
    }
    tr.values = out;
  }
  return clone;
}

/** Load & cache the 20-clip V9 `operator_animations.glb` once, pre-splitting lower/upper/AK layers. */
export function loadOperatorAnimations(): Promise<OperatorAnimationPack> {
  if (animCached) return Promise.resolve(animCached);
  if (!animPromise) {
    const epoch = assetEpoch;
    animPromise = (async () => {
      try {
        const b64 = await OPERATOR_ANIMATIONS_LOADER();
        const gltf = await parseGltfFromGzB64(b64);
        if (epoch !== assetEpoch) {
          throw new Error('Operator animations load aborted after dispose');
        }
        const socketNode = gltf.scene.getObjectByName('WeaponSocket');
        if (!socketNode) {
          throw new Error('operator_animations.glb missing WeaponSocket node');
        }
        const akMap = (gltf.scene.userData?.akSupport ?? {}) as Record<string, string>;

        const clips = new Map<string, THREE.AnimationClip>();
        const lowerClips = new Map<string, THREE.AnimationClip>();
        const upperClips = new Map<string, THREE.AnimationClip>();
        const upperClipsAk = new Map<string, THREE.AnimationClip>();

        for (const clip of gltf.animations) {
          clips.set(clip.name, clip);
          const lower = splitClipLayer(clip, false);
          if (lower.tracks.length > 0) lowerClips.set(clip.name, lower);
          const upper = splitClipLayer(clip, true);
          if (upper.tracks.length > 0) {
            upperClips.set(clip.name, upper);
            const akB64 = akMap[clip.name];
            upperClipsAk.set(clip.name, akB64 ? buildAkUpperClip(upper, akB64) : upper);
          }
        }

        const pack: OperatorAnimationPack = {
          clips,
          lowerClips,
          upperClips,
          upperClipsAk,
          socketPos: socketNode.position.clone(),
          socketQuat: socketNode.quaternion.clone(),
          socketScale: socketNode.scale.clone(),
        };
        animCached = pack;
        return pack;
      } catch (err) {
        if (epoch === assetEpoch) animPromise = null;
        throw err;
      }
    })();
  }
  return animPromise;
}

/** Dispose all cached character geometries, materials, and textures on match teardown. */
export function disposeCharacterAssets(): void {
  assetEpoch++;
  trackedGeos.forEach((g) => g.dispose());
  trackedGeos.clear();
  trackedMats.forEach((m) => m.dispose());
  trackedMats.clear();
  trackedTexs.forEach((t) => t.dispose());
  trackedTexs.clear();
  baseCached = null;
  basePromise = null;
  animCached = null;
  animPromise = null;
  slotCached.clear();
  slotPromises.clear();
}
