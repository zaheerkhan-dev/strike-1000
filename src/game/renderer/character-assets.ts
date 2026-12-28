/**
 * STRIKE 1000 — Lazy Modular Character Asset Loader & Shared GPU Resource Cache.
 *
 * Fetches binary `.glb` models directly from `public/models/characters/` via
 * `fetch()` + `GLTFLoader.parse()`, validates exact `OperatorRig` joint
 * alignment, preserves Astra's authored PBR roughness/metalness/specular
 * materials, applies a safe r171-guarded `OperatorSkin` wrap-diffuse hook on
 * `BaseOperator`, and shares every `BufferGeometry`, `Material`, and `Texture`
 * across all bots (0 KB extra VRAM per additional operator!).
 */
import * as THREE from '../three';
import {
  BASE_OPERATOR_GLB_URL,
  OPERATOR_ANIMATIONS_GLB_URL,
  OUTFIT_SLOTS,
  getOutfitItem,
  type CharacterLoadout,
  type OutfitItemDef,
  type Dye,
} from './character-catalog';
import { buildRaiderGear } from './raider-gear';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.188.0/examples/jsm/loaders/GLTFLoader.js';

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
  /** Upper-body (spine + head + arms, 12 bone tracks) split clips shared immutably. */
  readonly upperClips: ReadonlyMap<string, THREE.AnimationClip>;
  readonly socketPos: THREE.Vector3;
  readonly socketQuat: THREE.Quaternion;
  readonly socketScale: THREE.Vector3;
}

const UPPER_TRACK_RE = /^(Spine2?|Head|Neck|(Left|Right)(Shoulder|Arm|ForeArm|Hand))\./;

/** Core body, forearm twists, then five three-joint fingers per hand (see scripts/handrig/export.py). */
export const OPERATOR_JOINT_COUNT = 51;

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

async function fetchBinaryBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch binary asset "${url}" (HTTP ${res.status})`);
  }
  return res.arrayBuffer();
}

async function parseGltfFromUrl(url: string): Promise<ParsedGltf> {
  const [loader, buf] = await Promise.all([getLoader(), fetchBinaryBuffer(url)]);
  return new Promise<ParsedGltf>((resolve, reject) => {
    loader.parse(buf, '', (gltf) => resolve(gltf), reject);
  });
}

async function parseGlbFromUrl(url: string): Promise<THREE.Group> {
  const gltf = await parseGltfFromUrl(url);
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

/** Average brightness of a cloth texture, so a dye lands at its own colour whatever the cloth was. */
const lightOf = new WeakMap<object, number>();
function averageLight(map: THREE.Texture | null): number {
  if (!map?.image) return 1;
  const known = lightOf.get(map.image as object);
  if (known !== undefined) return known;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(map.image as CanvasImageSource, 0, 0, 32, 32);
  const { data } = c.getImageData(0, 0, 32, 32);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    const l = ((data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255) ** 2.2;
    // Unused parts of the sheet are pure black or empty.
    if (data[i + 3] < 8 || l < 0.0004) continue;
    sum += l;
    n++;
  }
  const light = n > 0 ? Math.max(0.004, sum / n) : 1;
  lightOf.set(map.image as object, light);
  return light;
}

const PRINTS: Record<Exclude<Dye, number>['print'], number> = { plaid: 1, camo: 2, stripe: 3, yoke: 4 };
const PRINT_GLSL = /* glsl */ `
float blot(vec3 p) {
  return sin(p.x * 1.7 + sin(p.y * 2.3 + p.z)) + sin(p.y * 1.9 + sin(p.z * 2.1 - p.x * 1.3)) + sin(p.z * 1.6 + sin(p.x * 2.6 + p.y * 1.1));
}
float band(float at, float width) {
  float f = abs(fract(at) - 0.5) * 2.0;
  float w = fwidth(at) * 2.0 + 0.02;
  return smoothstep(width + w, width - w, f);
}
vec3 printed() {
  if (uPrint < 0.5) return uDye;
  float round_ = vCut.x + vCut.z * 0.8;
  if (uPrint < 1.5) {
    // Two sets of bands that darken where they cross, with a thin bright thread.
    float cross_ = (band(vCut.y * 13.0, 0.42) + band(round_ * 13.0, 0.42)) * 0.5;
    float thread = max(band(vCut.y * 13.0 + 0.5, 0.07), band(round_ * 13.0 + 0.5, 0.07));
    return mix(mix(uDye, uDyeB, cross_), uDyeC, thread * 0.75);
  }
  if (uPrint < 2.5) {
    float n = blot(vCut * 17.0);
    float m = blot(vCut.zxy * 24.0 + 7.0);
    vec3 c = mix(uDye, uDyeB, smoothstep(0.35, 0.5, n));
    return mix(c, uDyeC, smoothstep(0.95, 1.1, m) * 0.9);
  }
  if (uPrint < 3.5) return mix(uDye, uDyeB, band(vCut.y * 16.0, 0.45));
  // Shoulders in one cloth, body in the other, with piping between.
  float edge = vCut.y - 1.32;
  float w = fwidth(edge) + 0.001;
  return mix(mix(uDye, uDyeB, smoothstep(-w, w, edge)), uDyeC * 1.3, smoothstep(0.006 + w, 0.006, abs(edge)) * 0.6);
}`;

/** The same cloth in another colour: hue from the dye, light and shade from the original. */
function dyed(source: THREE.MeshStandardMaterial, cloth: Dye): THREE.MeshStandardMaterial {
  const mat = source.clone();
  const print = typeof cloth === 'number' ? null : cloth;
  const hex = typeof cloth === 'number' ? cloth : cloth.a;
  if (!source.map) {
    // Plain parts are glass, rims and rubber. Only the glass takes the colour.
    if (source.roughness < 0.2) mat.color.setHex(hex);
    trackedMats.add(mat);
    return mat;
  }
  const light = averageLight(source.map) * (source.color.r * 0.3 + source.color.g * 0.59 + source.color.b * 0.11);
  const dye = { value: new THREE.Color(hex) };
  const second = { value: new THREE.Color(print?.b ?? hex) };
  const third = { value: new THREE.Color(print?.c ?? print?.b ?? hex) };
  const kind = { value: print ? PRINTS[print.print] : 0 };
  const gain = { value: 1 / light };
  mat.customProgramCacheKey = () => 'strike1000-dyed-cloth-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDye = dye;
    shader.uniforms.uDyeGain = gain;
    shader.uniforms.uDyeB = second;
    shader.uniforms.uDyeC = third;
    shader.uniforms.uPrint = kind;
    // Prints are laid on in the tailor's pose, so they stay put while the body moves.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCut;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCut;\nuniform vec3 uDye;\nuniform vec3 uDyeB;\nuniform vec3 uDyeC;\nuniform float uPrint;\nuniform float uDyeGain;\n${PRINT_GLSL}`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = printed() * clamp(pow(dot(diffuseColor.rgb, vec3(.3, .59, .11)) * uDyeGain, .7), .22, 1.9);');
  };
  trackedMats.add(mat);
  return mat;
}

/** An outfit piece that reuses another's model in different cloth. */
async function loadVariant(def: OutfitItemDef): Promise<SlotAssetTemplate> {
  const source = await loadOutfitItemTemplate(def.variantOf!);
  const groups = new Map<string, SlotMeshSpec[]>();
  source.groups.forEach((specs, name) => {
    groups.set(name, specs.map((spec) => {
      const templateMesh = spec.templateMesh.clone(false) as THREE.SkinnedMesh;
      const mat = spec.templateMesh.material as THREE.MeshStandardMaterial;
      const hex = def.dye?.[name];
      if (hex !== undefined && mat.isMeshStandardMaterial) templateMesh.material = dyed(mat, hex);
      return { ...spec, templateMesh };
    }));
  });
  return { itemId: def.id, def, groups };
}

async function buildGear(def: OutfitItemDef): Promise<SlotAssetTemplate> {
  const base = await loadBaseOperatorTemplate();
  const groups = new Map<string, SlotMeshSpec[]>();
  buildRaiderGear(base.jointNames, def.built!).forEach((meshes, groupName) => {
    groups.set(groupName, meshes.map((templateMesh) => {
      const mat = templateMesh.material as THREE.MeshStandardMaterial;
      trackedGeos.add(templateMesh.geometry);
      trackedMats.add(mat);
      trackTexture(mat.map);
      return { groupName, templateMesh, boneRemap: base.jointNames.map((_, i) => i), isIdentityOrder: true, bindMatrix: new THREE.Matrix4() };
    }));
  });
  return { itemId: def.id, def, groups };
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

/** Load & cache the BaseOperator template once. */
export function loadBaseOperatorTemplate(): Promise<BaseOperatorTemplate> {
  if (baseCached) return Promise.resolve(baseCached);
  if (!basePromise) {
    const epoch = assetEpoch;
    basePromise = (async () => {
      try {
        const scene = await parseGlbFromUrl(BASE_OPERATOR_GLB_URL);
        if (epoch !== assetEpoch) {
          disposeSceneResources(scene);
          throw new Error('BaseOperator load aborted after dispose');
        }
        calibrateSlotMaterials(scene, true);
        scene.updateMatrixWorld(true);

        const skel = findFirstSkeleton(scene);
        if (!skel || skel.bones.length !== OPERATOR_JOINT_COUNT) {
          throw new Error(`Expected ${OPERATOR_JOINT_COUNT}-bone OperatorRig on BaseOperator, got ${skel?.bones.length ?? 0}`);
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

/** Load & cache a single detachable outfit slot template, validated against BaseOperator's bind pose. */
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
        if (def.variantOf || def.built) {
          const made = await (def.built ? buildGear(def) : loadVariant(def));
          if (epoch !== assetEpoch) throw new Error(`Slot "${itemId}" load aborted after dispose`);
          slotCached.set(itemId, made);
          return made;
        }

        const [base, scene] = await Promise.all([
          loadBaseOperatorTemplate(),
          parseGlbFromUrl(def.glbUrl),
        ]);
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

/** Load & cache the 20-clip V9 `operator_animations.glb` once, pre-splitting lower/upper layers. */
export function loadOperatorAnimations(): Promise<OperatorAnimationPack> {
  if (animCached) return Promise.resolve(animCached);
  if (!animPromise) {
    const epoch = assetEpoch;
    animPromise = (async () => {
      try {
        const gltf = await parseGltfFromUrl(OPERATOR_ANIMATIONS_GLB_URL);
        if (epoch !== assetEpoch) {
          throw new Error('Operator animations load aborted after dispose');
        }
        const socketNode = gltf.scene.getObjectByName('WeaponSocket');
        if (!socketNode) {
          throw new Error('operator_animations.glb missing WeaponSocket node');
        }

        const clips = new Map<string, THREE.AnimationClip>();
        const lowerClips = new Map<string, THREE.AnimationClip>();
        const upperClips = new Map<string, THREE.AnimationClip>();

        for (const clip of gltf.animations) {
          clips.set(clip.name, clip);
          const lower = splitClipLayer(clip, false);
          if (lower.tracks.length > 0) lowerClips.set(clip.name, lower);
          const upper = splitClipLayer(clip, true);
          if (upper.tracks.length > 0) upperClips.set(clip.name, upper);
        }

        const pack: OperatorAnimationPack = {
          clips,
          lowerClips,
          upperClips,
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
