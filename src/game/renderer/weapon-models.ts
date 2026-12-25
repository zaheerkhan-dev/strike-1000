/**
 * STRIKE 1000 — Unified Dual-LOD Authored Weapon Asset Registry & Zone Skin Engine.
 *
 * Future-proof config-driven registry serving:
 *   - 1st-person Hero ViewModels (`LOD0` full detail, detachable `Magazine`,
 *     optional `Optic` + glowing `2 MOA` red-dot reticle, M4A1 `V`-key tactical
 *     suppressor, and 7 luminance-preserving `Zones` PBR skins).
 *   - 3rd-person Bot Weapons (`LOD2` 6× lighter geometry sharing the EXACT same
 *     GPU textures & factory PBR material — 0 KB extra VRAM!).
 *   - Spawn-Floor Pickups (single merged `LOD2` geometry for 1-draw-call
 *     `InstancedMesh` rendering per rifle type!).
 *
 * Adding future authored models (AWM, MP5, Deagle) requires only registering
 * one declarative `WeaponAssetDef` entry in `WEAPON_REGISTRY`.
 */
import * as THREE from '../three';
import type { SkinId, WeaponId } from '../types';
import { SOCKET_WEAPON_FITS } from './hand-grips';
import { SKINS } from './skins';
import {
  AK47_ALBEDO_URL,
  AK47_LOD0_GLB_GZ_B64,
  AK47_LOD2_GLB_GZ_B64,
  AK47_NORMAL_URL,
  AK47_ORM_URL,
  AK47_ZONES_URL,
} from '../assets/ak47-asset-data';
import {
  M4A1_ALBEDO_URL,
  M4A1_LOD0_GLB_GZ_B64,
  M4A1_LOD2_GLB_GZ_B64,
  M4A1_NORMAL_URL,
  M4A1_ORM_URL,
  M4A1_ZONES_URL,
} from '../assets/m4a1-asset-data';

const GLTF_LOADER_URL = 'https://esm.sh/three@0.171.0/examples/jsm/loaders/GLTFLoader.js';

type Vec3Tuple = readonly [number, number, number];

export type MagReloadStyle = 'rock-ak' | 'drop-stanag';

interface SuppressorSpec {
  /** Center of barrel bore in baked normalized weapon space (-Z forward, +Y up). */
  boreY: number;
  /** Rear Z where QD collar overlaps the flash hider. */
  rearZ: number;
  /** Front Z of suppressor exit aperture. */
  frontZ: number;
  radius: number;
  collarRadius: number;
  suppressedTip: Vec3Tuple;
}

interface WeaponAssetDef {
  id: WeaponId;
  lod0GlbGzB64: string;
  lod2GlbGzB64: string;
  albedoUrl: string;
  normalUrl: string;
  ormUrl: string;
  zonesUrl: string;
  /** Exact per-zone average base luminance from Astra's `variants.py` (R, G, B). */
  zoneRefLuma: Vec3Tuple;
  defaultOpticVisible: boolean;
  /** Real-world display length (m) when lying on the arena floor as a pickup. */
  worldLength: number;
  /** Baked normalized space coordinates (-Z muzzle, +Y up, +X right receiver). */
  muzzleLocal: Vec3Tuple;
  ironSightLocal: Vec3Tuple;
  opticReticleLocal: Vec3Tuple;
  gripLocal: Vec3Tuple;
  supportLocal: Vec3Tuple;
  magGrabLocal: Vec3Tuple;
  reloadStyle: MagReloadStyle;
  suppressor?: SuppressorSpec;
}

const WEAPON_REGISTRY: Partial<Record<WeaponId, WeaponAssetDef>> = {
  1: {
    id: 1,
    lod0GlbGzB64: AK47_LOD0_GLB_GZ_B64,
    lod2GlbGzB64: AK47_LOD2_GLB_GZ_B64,
    albedoUrl: AK47_ALBEDO_URL,
    normalUrl: AK47_NORMAL_URL,
    ormUrl: AK47_ORM_URL,
    zonesUrl: AK47_ZONES_URL,
    zoneRefLuma: [60, 91, 78],
    defaultOpticVisible: false,
    worldLength: 0.88,
    muzzleLocal: [0, 0.2371, -0.4994],
    ironSightLocal: [0, 0.292, -0.055],
    opticReticleLocal: [0, 0.3278, 0.0954],
    gripLocal: [-0.012, 0.128, 0.195],
    supportLocal: [-0.006, 0.168, -0.138],
    magGrabLocal: [-0.014, 0.088, -0.018],
    reloadStyle: 'rock-ak',
  },
  2: {
    id: 2,
    lod0GlbGzB64: M4A1_LOD0_GLB_GZ_B64,
    lod2GlbGzB64: M4A1_LOD2_GLB_GZ_B64,
    albedoUrl: M4A1_ALBEDO_URL,
    normalUrl: M4A1_NORMAL_URL,
    ormUrl: M4A1_ORM_URL,
    zonesUrl: M4A1_ZONES_URL,
    zoneRefLuma: [60, 49, 78],
    defaultOpticVisible: true,
    worldLength: 0.84,
    muzzleLocal: [0, 0.2195, -0.4987],
    ironSightLocal: [0, 0.286, -0.02],
    opticReticleLocal: [0, 0.3024, 0.0537],
    gripLocal: [-0.012, 0.105, 0.174],
    supportLocal: [-0.006, 0.172, -0.152],
    magGrabLocal: [-0.014, 0.068, 0.015],
    reloadStyle: 'drop-stanag',
    suppressor: {
      boreY: 0.2195,
      rearZ: -0.466,
      frontZ: -0.662,
      radius: 0.0205,
      collarRadius: 0.0222,
      suppressedTip: [0, 0.2195, -0.672],
    },
  },
};

export interface WeaponViewModelRig {
  weaponId: WeaponId;
  group: THREE.Group;
  body: THREE.Object3D;
  magazine: THREE.Object3D | null;
  magazineRestPos: THREE.Vector3;
  magazineRestRot: THREE.Euler;
  optic: THREE.Object3D | null;
  opticReticle: THREE.Sprite | null;
  suppressor: THREE.Group | null;
  unsuppressedTip: THREE.Vector3;
  suppressedTip: THREE.Vector3;
  grip: THREE.Vector3;
  support: THREE.Vector3;
  magGrab: THREE.Vector3;
  ironSightLocal: THREE.Vector3;
  opticSightLocal: THREE.Vector3;
  opticVisible: boolean;
  reloadStyle: MagReloadStyle;
  applySkin: (skinId: SkinId) => void;
  setOpticVisible: (visible: boolean) => void;
  setSilenced: (silenced: boolean) => THREE.Vector3;
  dispose: () => void;
}

/* ----------------------------------------------------- shared caches */

interface SharedWeaponResources {
  def: WeaponAssetDef;
  albedoTex: THREE.Texture;
  normalTex: THREE.Texture;
  ormTex: THREE.Texture;
  baseImage: HTMLImageElement;
  zonesImage: HTMLImageElement;
  /** Shared world material for LOD2 bots & floor pickups (always Factory finish). */
  worldMaterial: THREE.MeshStandardMaterial;
  /** Cached per-skin synthesized sRGB albedo textures for 1st-person viewmodel. */
  skinCache: Map<SkinId, THREE.Texture>;
  /** Raw decoded pixel buffers cached lazily on first non-factory skin synthesis. */
  basePixels: Uint8ClampedArray | null;
  zonesPixels: Uint8ClampedArray | null;
  /** Cached luminance LUTs (constant per weapon across all 7 skins!). */
  lut0: Float32Array | null;
  lut1: Float32Array | null;
  lut2: Float32Array | null;
  baseW: number;
  baseH: number;
  zonesW: number;
  zonesH: number;
}

interface ParsedGlbParts {
  bodyGeo: THREE.BufferGeometry;
  magGeo: THREE.BufferGeometry | null;
  magPivot: THREE.Vector3;
  opticGeo: THREE.BufferGeometry | null;
  hollowOpticGeo?: THREE.BufferGeometry | null;
}

let gltfLoaderPromise: Promise<{
  parse: (
    data: ArrayBuffer,
    path: string,
    onLoad: (g: { scene: THREE.Group }) => void,
    onError: (err: unknown) => void,
  ) => void;
}> | null = null;

let currentAnisotropy = 4;
let weaponAssetGen = 0;
let redDotTex: THREE.CanvasTexture | null = null;

const resourceCache = new Map<WeaponId, Promise<SharedWeaponResources>>();
const parsedLod0Cache = new Map<WeaponId, Promise<ParsedGlbParts>>();
const parsedLod2Cache = new Map<WeaponId, Promise<ParsedGlbParts>>();
const worldLodCache = new Map<WeaponId, Promise<THREE.Group | null>>();
const socketLodCache = new Map<WeaponId, Promise<THREE.Group | null>>();
const worldOpticNodes = new Map<WeaponId, Set<THREE.Object3D>>();
const worldOpticState = new Map<WeaponId, boolean>([
  [1, false],
  [2, true],
]);

/* ----------------------------------------------------------- helpers */

export function hasAuthoredWeapon(id: WeaponId): boolean {
  return id in WEAPON_REGISTRY;
}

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

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

function makeGltfTexture(img: HTMLImageElement, srgb: boolean): THREE.Texture {
  const tex = new THREE.Texture(img);
  /* Critical glTF 2.0 convention: TEXCOORD_0 origin is top-left -> flipY MUST be false! */
  tex.flipY = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = currentAnisotropy;
  tex.channel = 0;
  tex.needsUpdate = true;
  return tex;
}

function getRedDotTexture(): THREE.CanvasTexture {
  if (redDotTex) return redDotTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  const g = ctx.createRadialGradient(32, 32, 0.5, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(255, 240, 225, 1.0)');
  g.addColorStop(0.14, 'rgba(255, 68, 34, 1.0)');
  g.addColorStop(0.32, 'rgba(255, 36, 16, 0.65)');
  g.addColorStop(0.62, 'rgba(220, 24, 10, 0.14)');
  g.addColorStop(1.0, 'rgba(200, 12, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  redDotTex = new THREE.CanvasTexture(c);
  redDotTex.colorSpace = THREE.SRGBColorSpace;
  return redDotTex;
}

async function parseGeometryGlb(gzB64: string): Promise<ParsedGlbParts> {
  const [loader, buf] = await Promise.all([getLoader(), decodeGzipBase64(gzB64)]);
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buf, '', resolve, reject);
  });

  let bodyGeo: THREE.BufferGeometry | null = null;
  let magGeo: THREE.BufferGeometry | null = null;
  const magPivot = new THREE.Vector3();
  let opticGeo: THREE.BufferGeometry | null = null;

  gltf.scene.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const n = m.name.toLowerCase();
    if (n === 'body') {
      bodyGeo = m.geometry;
    } else if (n === 'magazine') {
      magGeo = m.geometry;
      magPivot.copy(m.position);
    } else if (n === 'optic') {
      opticGeo = m.geometry;
    }
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });

  if (!bodyGeo) throw new Error('Weapon GLB missing Body mesh');
  return { bodyGeo, magGeo, magPivot, opticGeo };
}

function getParsedLod0(id: WeaponId): Promise<ParsedGlbParts> {
  let p = parsedLod0Cache.get(id);
  if (!p) {
    const def = WEAPON_REGISTRY[id];
    if (!def) return Promise.reject(new Error(`No authored weapon ${id}`));
    const gen = weaponAssetGen;
    p = parseGeometryGlb(def.lod0GlbGzB64)
      .then((parts) => {
        if (gen !== weaponAssetGen) {
          parts.bodyGeo.dispose();
          parts.magGeo?.dispose();
          parts.opticGeo?.dispose();
          throw new Error('Weapon LOD0 load aborted after dispose');
        }
        return parts;
      })
      .catch((err) => {
        if (gen === weaponAssetGen) parsedLod0Cache.delete(id);
        throw err;
      });
    parsedLod0Cache.set(id, p);
  }
  return p;
}

function getParsedLod2(id: WeaponId): Promise<ParsedGlbParts> {
  let p = parsedLod2Cache.get(id);
  if (!p) {
    const def = WEAPON_REGISTRY[id];
    if (!def) return Promise.reject(new Error(`No authored weapon ${id}`));
    const gen = weaponAssetGen;
    p = parseGeometryGlb(def.lod2GlbGzB64)
      .then((parts) => {
        if (gen !== weaponAssetGen) {
          parts.bodyGeo.dispose();
          parts.magGeo?.dispose();
          parts.opticGeo?.dispose();
          throw new Error('Weapon LOD2 load aborted after dispose');
        }
        return parts;
      })
      .catch((err) => {
        if (gen === weaponAssetGen) parsedLod2Cache.delete(id);
        throw err;
      });
    parsedLod2Cache.set(id, p);
  }
  return p;
}

function createWeaponPbrMaterial(
  albedo: THREE.Texture,
  normal: THREE.Texture,
  orm: THREE.Texture,
  isWorld: boolean,
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: albedo,
    normalMap: normal,
    normalScale: new THREE.Vector2(1.0, 1.0),
    aoMap: orm,
    aoMapIntensity: isWorld ? 0.55 : 0.65,
    roughnessMap: orm,
    roughness: 1.0,
    metalnessMap: orm,
    metalness: 1.0,
    envMapIntensity: isWorld ? 0.85 : 0.96,
    /* Gentle ambient lift keeps dark charcoal gunmetal crisp in dim torch corridors */
    emissive: new THREE.Color(0x100e0c),
    emissiveIntensity: isWorld ? 0.22 : 0.14,
  });
}

function getSharedResources(id: WeaponId): Promise<SharedWeaponResources> {
  let p = resourceCache.get(id);
  if (!p) {
    const def = WEAPON_REGISTRY[id];
    if (!def) return Promise.reject(new Error(`No authored weapon ${id}`));
    const gen = weaponAssetGen;
    p = (async () => {
      try {
        const [baseImage, normalImg, ormImg, zonesImage] = await Promise.all([
          loadImage(def.albedoUrl),
          loadImage(def.normalUrl),
          loadImage(def.ormUrl),
          loadImage(def.zonesUrl),
        ]);
        if (gen !== weaponAssetGen) {
          throw new Error('Weapon resources load aborted after dispose');
        }
        const albedoTex = makeGltfTexture(baseImage, true);
        const normalTex = makeGltfTexture(normalImg, false);
        const ormTex = makeGltfTexture(ormImg, false);
        const worldMaterial = createWeaponPbrMaterial(albedoTex, normalTex, ormTex, true);
        const skinCache = new Map<SkinId, THREE.Texture>();
        skinCache.set('factory', albedoTex);

        return {
          def,
          albedoTex,
          normalTex,
          ormTex,
          baseImage,
          zonesImage,
          worldMaterial,
          skinCache,
          basePixels: null,
          zonesPixels: null,
          lut0: null,
          lut1: null,
          lut2: null,
          baseW: baseImage.naturalWidth || baseImage.width,
          baseH: baseImage.naturalHeight || baseImage.height,
          zonesW: zonesImage.naturalWidth || zonesImage.width,
          zonesH: zonesImage.naturalHeight || zonesImage.height,
        };
      } catch (err) {
        if (gen === weaponAssetGen) resourceCache.delete(id);
        throw err;
      }
    })();
    resourceCache.set(id, p);
  }
  return p;
}

/* ------------------------------------------- luminance-preserving skins */

function ensureSourcePixels(res: SharedWeaponResources): void {
  if (res.basePixels && res.zonesPixels) return;
  const c1 = document.createElement('canvas');
  c1.width = res.baseW;
  c1.height = res.baseH;
  const ctx1 = c1.getContext('2d', { willReadFrequently: true })!;
  ctx1.drawImage(res.baseImage, 0, 0, res.baseW, res.baseH);
  res.basePixels = ctx1.getImageData(0, 0, res.baseW, res.baseH).data;

  const c2 = document.createElement('canvas');
  c2.width = res.zonesW;
  c2.height = res.zonesH;
  const ctx2 = c2.getContext('2d', { willReadFrequently: true })!;
  ctx2.drawImage(res.zonesImage, 0, 0, res.zonesW, res.zonesH);
  res.zonesPixels = ctx2.getImageData(0, 0, res.zonesW, res.zonesH).data;

  // Precompute weapon luminance LUTs once (shared across all 7 skins!)
  const ref = res.def.zoneRefLuma;
  const lut0 = new Float32Array(256);
  const lut1 = new Float32Array(256);
  const lut2 = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    lut0[v] = Math.pow(v / ref[0], 0.72);
    lut1[v] = Math.pow(v / ref[1], 0.72);
    lut2[v] = Math.pow(v / ref[2], 0.72);
  }
  res.lut0 = lut0;
  res.lut1 = lut1;
  res.lut2 = lut2;
}

/**
 * Synthesizes Astra's exact luminance-preserving 3-zone skin texture once per
 * `(weaponId, skinId)` pair using cached LUTs directly into a GPU-mipmapped
 * `DataTexture` (zero persistent 4 MB DOM `<canvas>` or `putImageData` copy).
 */
function getOrSynthesizeSkinTexture(res: SharedWeaponResources, skinId: SkinId): THREE.Texture {
  const cached = res.skinCache.get(skinId);
  if (cached) return cached;

  const skin = SKINS[skinId];
  if (!skin || !skin.zones) return res.albedoTex;

  ensureSourcePixels(res);
  const src = res.basePixels!;
  const zsrc = res.zonesPixels!;
  const bw = res.baseW;
  const bh = res.baseH;
  const zw = res.zonesW;
  const zh = res.zonesH;
  const [c0, c1, c2] = skin.zones;
  const lut0 = res.lut0!;
  const lut1 = res.lut1!;
  const lut2 = res.lut2!;
  const dst = new Uint8Array(bw * bh * 4);

  const inv255 = 1 / 255;
  const scaleX = zw / bw;
  const scaleY = zh / bh;

  for (let y = 0; y < bh; y++) {
    const zy = Math.min(zh - 1, (y * scaleY) | 0);
    const zRow = zy * zw;
    const bRow = y * bw;
    for (let x = 0; x < bw; x++) {
      const bi = (bRow + x) << 2;
      const zi = (zRow + Math.min(zw - 1, (x * scaleX) | 0)) << 2;

      const br = src[bi];
      const bg = src[bi + 1];
      const bb = src[bi + 2];

      const wr = zsrc[zi] * inv255;
      const wg = zsrc[zi + 1] * inv255;
      const wb = zsrc[zi + 2] * inv255;

      if (wr + wg + wb < 0.004) {
        dst[bi] = br;
        dst[bi + 1] = bg;
        dst[bi + 2] = bb;
        dst[bi + 3] = 255;
        continue;
      }

      const luma = ((br + bg + bb) / 3 + 0.5) | 0;
      const f0 = lut0[luma];
      const f1 = lut1[luma];
      const f2 = lut2[luma];

      let or = br;
      let og = bg;
      let ob = bb;

      const wSum = wr + wg + wb;
      const wScale = wSum > 1 ? 1 / wSum : 1;
      const nwr = wr * wScale;
      const nwg = wg * wScale;
      const nwb = wb * wScale;

      if (nwr > 0) {
        or += nwr * (c0[0] * f0 - br);
        og += nwr * (c0[1] * f0 - bg);
        ob += nwr * (c0[2] * f0 - bb);
      }
      if (nwg > 0) {
        or += nwg * (c1[0] * f1 - br);
        og += nwg * (c1[1] * f1 - bg);
        ob += nwg * (c1[2] * f1 - bb);
      }
      if (nwb > 0) {
        or += nwb * (c2[0] * f2 - br);
        og += nwb * (c2[1] * f2 - bg);
        ob += nwb * (c2[2] * f2 - bb);
      }

      dst[bi] = or < 0 ? 0 : or > 255 ? 255 : or | 0;
      dst[bi + 1] = og < 0 ? 0 : og > 255 ? 255 : og | 0;
      dst[bi + 2] = ob < 0 ? 0 : ob > 255 ? 255 : ob | 0;
      dst[bi + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(dst, bw, bh, THREE.RGBAFormat);
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = currentAnisotropy;
  tex.needsUpdate = true;

  res.skinCache.set(skinId, tex);
  return tex;
}

/* ------------------------------------------- M4A1 tactical suppressor */

function buildTacticalSuppressor(spec: SuppressorSpec): {
  group: THREE.Group;
  dispose: () => void;
} {
  const g = new THREE.Group();
  g.name = 'M4_Suppressor';
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x26292e,
    roughness: 0.48,
    metalness: 0.72,
    envMapIntensity: 0.95,
    emissive: new THREE.Color(0x0b0c0e),
    emissiveIntensity: 0.16,
  });
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    roughness: 0.36,
    metalness: 0.82,
    envMapIntensity: 1.0,
    emissive: new THREE.Color(0x0d0e10),
    emissiveIntensity: 0.16,
  });
  const boreMat = new THREE.MeshStandardMaterial({
    color: 0x060708,
    roughness: 0.9,
    metalness: 0.1,
  });
  mats.push(bodyMat, collarMat, boreMat);

  const addCyl = (
    rFront: number,
    rRear: number,
    zFront: number,
    zRear: number,
    mat: THREE.Material,
    segs = 20,
  ) => {
    const len = Math.abs(zRear - zFront);
    const cyl = new THREE.CylinderGeometry(rFront, rRear, len, segs, 1);
    cyl.rotateX(Math.PI / 2);
    geos.push(cyl);
    const m = new THREE.Mesh(cyl, mat);
    m.position.set(0, spec.boreY, (zFront + zRear) * 0.5);
    g.add(m);
  };

  /* 1. QD locking collar seated firmly over the birdcage flash hider */
  addCyl(spec.collarRadius * 0.92, spec.collarRadius * 0.96, spec.rearZ - 0.036, spec.rearZ, collarMat, 18);
  /* 2. Stepped detent ring */
  addCyl(spec.collarRadius, spec.collarRadius, spec.rearZ - 0.048, spec.rearZ - 0.036, bodyMat, 20);
  /* 3. Main anodized cylindrical baffle tube */
  addCyl(spec.radius, spec.radius, spec.frontZ + 0.008, spec.rearZ - 0.048, bodyMat, 22);
  /* 4. Subtle knurled grip bands */
  for (let i = 0; i < 3; i++) {
    const z0 = spec.rearZ - 0.062 - i * 0.011;
    addCyl(spec.radius + 0.0012, spec.radius + 0.0012, z0 - 0.0045, z0, collarMat, 20);
  }
  /* 5. Beveled muzzle cap + dark recessed bore aperture */
  addCyl(spec.radius * 0.86, spec.radius, spec.frontZ, spec.frontZ + 0.008, collarMat, 20);
  addCyl(0.0082, 0.0082, spec.frontZ - 0.001, spec.frontZ + 0.003, boreMat, 14);

  g.visible = false;
  return {
    group: g,
    dispose: () => {
      geos.forEach((x) => x.dispose());
      mats.forEach((x) => x.dispose());
    },
  };
}

/* ----------------------------------------------------- public loaders */

function ptSegDistSq2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return wx * wx + wy * wy;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) {
    const dx = px - bx;
    const dy = py - by;
    return dx * dx + dy * dy;
  }
  const t = c1 / c2;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return dx * dx + dy * dy;
}

function ptTriDist2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  if (!(hasNeg && hasPos)) return 0;
  return Math.sqrt(
    Math.min(
      ptSegDistSq2D(px, py, ax, ay, bx, by),
      ptSegDistSq2D(px, py, bx, by, cx, cy),
      ptSegDistSq2D(px, py, cx, cy, ax, ay),
    ),
  );
}

/**
 * Punch out the opaque flat Z-facing glass end-caps inside an authored red-dot
 * tube so 1st-person ADS looks cleanly straight through the aluminum housing
 * onto the arena with zero sightline obstruction.
 */
function buildHollowOpticGeo(
  src: THREE.BufferGeometry,
  boreX: number,
  boreY: number,
  boreRadius = 0.0112,
): THREE.BufferGeometry {
  const out = src.clone();
  const idxAttr = out.getIndex();
  const posAttr = out.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!idxAttr || !posAttr) return out;

  const srcIdx = idxAttr.array;
  const kept: number[] = [];
  kept.length = 0;

  for (let i = 0; i < srcIdx.length; i += 3) {
    const ia = srcIdx[i];
    const ib = srcIdx[i + 1];
    const ic = srcIdx[i + 2];
    const ax = posAttr.getX(ia);
    const ay = posAttr.getY(ia);
    const az = posAttr.getZ(ia);
    const bx = posAttr.getX(ib);
    const by = posAttr.getY(ib);
    const bz = posAttr.getZ(ib);
    const cx = posAttr.getX(ic);
    const cy = posAttr.getY(ic);
    const cz = posAttr.getZ(ic);

    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const anz = Math.abs(nz) / nl;

    if (anz > 0.72 && ptTriDist2D(boreX, boreY, ax, ay, bx, by, cx, cy) < boreRadius) {
      continue;
    }
    kept.push(ia, ib, ic);
  }

  out.setIndex(kept);
  return out;
}

/**
 * Build a 1st-person Hero `LOD0` weapon rig fitted to `targetBounds` (the local
 * bounds of the procedural rifle it replaces). Scales strictly to `Body` length
 * so optional optics and suppressors never distort rifle scale or hand anchors.
 */
export async function loadWeaponViewModel(
  id: WeaponId,
  targetBounds: THREE.Box3,
): Promise<WeaponViewModelRig> {
  const def = WEAPON_REGISTRY[id];
  if (!def) throw new Error(`Weapon ${id} is not in WEAPON_REGISTRY`);

  const [parts, res] = await Promise.all([getParsedLod0(id), getSharedResources(id)]);
  const vmMat = createWeaponPbrMaterial(res.albedoTex, res.normalTex, res.ormTex, false);

  const inner = new THREE.Group();
  inner.name = `weapon_lod0_${id}`;

  const body = new THREE.Mesh(parts.bodyGeo, vmMat);
  body.name = 'Body';
  inner.add(body);

  let magazine: THREE.Mesh | null = null;
  const magazineRestPos = parts.magPivot.clone();
  const magazineRestRot = new THREE.Euler(0, 0, 0);
  if (parts.magGeo) {
    magazine = new THREE.Mesh(parts.magGeo, vmMat);
    magazine.name = 'Magazine';
    magazine.position.copy(magazineRestPos);
    inner.add(magazine);
  }

  let optic: THREE.Group | null = null;
  let opticReticle: THREE.Sprite | null = null;
  let reticleMat: THREE.SpriteMaterial | null = null;
  let hollowOpticGeo: THREE.BufferGeometry | null = null;
  let opticLensGeo: THREE.BufferGeometry | null = null;
  let opticLensMat: THREE.MeshBasicMaterial | null = null;
  if (parts.opticGeo) {
    optic = new THREE.Group();
    optic.name = 'Optic';
    if (!parts.hollowOpticGeo) {
      parts.hollowOpticGeo = buildHollowOpticGeo(
        parts.opticGeo,
        def.opticReticleLocal[0],
        def.opticReticleLocal[1],
      );
    }
    hollowOpticGeo = parts.hollowOpticGeo;
    const opticMesh = new THREE.Mesh(hollowOpticGeo, vmMat);
    optic.add(opticMesh);

    /* Faint anti-reflective sapphire coating inside the hollowed sight tube */
    opticLensGeo = new THREE.CircleGeometry(0.0115, 24);
    opticLensMat = new THREE.MeshBasicMaterial({
      color: 0x3ad6e8,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const lensDisc = new THREE.Mesh(opticLensGeo, opticLensMat);
    lensDisc.position.set(
      def.opticReticleLocal[0],
      def.opticReticleLocal[1],
      def.opticReticleLocal[2] - 0.002,
    );
    lensDisc.renderOrder = 2;
    optic.add(lensDisc);

    /* Crisp glowing 2 MOA red-dot reticle centered inside the see-through optic tube */
    reticleMat = new THREE.SpriteMaterial({
      map: getRedDotTexture(),
      color: 0xff3b22,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthTest: true,
      depthWrite: false,
    });
    opticReticle = new THREE.Sprite(reticleMat);
    opticReticle.position.set(
      def.opticReticleLocal[0],
      def.opticReticleLocal[1],
      def.opticReticleLocal[2],
    );
    opticReticle.scale.setScalar(0.0135);
    opticReticle.renderOrder = 3;
    optic.add(opticReticle);

    optic.visible = def.defaultOpticVisible;
    inner.add(optic);
  }

  let suppressorObj: { group: THREE.Group; dispose: () => void } | null = null;
  if (def.suppressor) {
    suppressorObj = buildTacticalSuppressor(def.suppressor);
    inner.add(suppressorObj.group);
  }

  /* Fit strictly to Body Z length (never influenced by hidden optic or suppressor!) */
  if (!parts.bodyGeo.boundingBox) parts.bodyGeo.computeBoundingBox();
  const bodyBox = parts.bodyGeo.boundingBox!.clone();
  if (parts.magGeo) {
    if (!parts.magGeo.boundingBox) parts.magGeo.computeBoundingBox();
    const magBox = parts.magGeo.boundingBox!.clone().translate(parts.magPivot);
    bodyBox.union(magBox);
  }
  const bodySize = bodyBox.getSize(new THREE.Vector3());
  const targetSize = targetBounds.getSize(new THREE.Vector3());
  const scale = targetSize.z / Math.max(1e-4, bodySize.z);
  inner.scale.setScalar(scale);

  const scaledCenter = bodyBox.getCenter(new THREE.Vector3()).multiplyScalar(scale);
  const targetCenter = targetBounds.getCenter(new THREE.Vector3());
  inner.position.copy(targetCenter).sub(scaledCenter);
  inner.updateMatrix();

  const toGroup = (pt: Vec3Tuple): THREE.Vector3 =>
    new THREE.Vector3(pt[0], pt[1], pt[2]).applyMatrix4(inner.matrix);

  const unsuppressedTip = toGroup(def.muzzleLocal);
  const suppressedTip = def.suppressor
    ? toGroup(def.suppressor.suppressedTip)
    : unsuppressedTip.clone();
  const grip = toGroup(def.gripLocal);
  const support = toGroup(def.supportLocal);
  const magGrab = toGroup(def.magGrabLocal);
  const ironSightLocal = toGroup(def.ironSightLocal);
  const opticSightLocal = toGroup(def.opticReticleLocal);

  const group = new THREE.Group();
  group.name = `vm_weapon_${id}`;
  group.add(inner);

  const rig: WeaponViewModelRig = {
    weaponId: id,
    group,
    body,
    magazine,
    magazineRestPos,
    magazineRestRot,
    optic,
    opticReticle,
    suppressor: suppressorObj ? suppressorObj.group : null,
    unsuppressedTip,
    suppressedTip,
    grip,
    support,
    magGrab,
    ironSightLocal,
    opticSightLocal,
    opticVisible: def.defaultOpticVisible,
    reloadStyle: def.reloadStyle,
    applySkin(skinId: SkinId) {
      const nextTex = getOrSynthesizeSkinTexture(res, skinId);
      if (vmMat.map !== nextTex) {
        vmMat.map = nextTex;
        vmMat.needsUpdate = true;
      }
    },
    setOpticVisible(visible: boolean) {
      rig.opticVisible = visible;
      if (optic) optic.visible = visible;
    },
    setSilenced(silenced: boolean): THREE.Vector3 {
      if (suppressorObj) suppressorObj.group.visible = silenced;
      return silenced && suppressorObj ? suppressedTip : unsuppressedTip;
    },
    dispose() {
      vmMat.dispose();
      reticleMat?.dispose();
      // hollowOpticGeo is cached on ParsedGlbParts and freed once in disposeAllWeaponAssets()!
      opticLensGeo?.dispose();
      opticLensMat?.dispose();
      suppressorObj?.dispose();
      group.clear();
    },
  };

  return rig;
}

/**
 * Load cached 3rd-person `LOD2` template fitted to `targetBounds` (for bots).
 * Shares `res.worldMaterial` & GPU textures across ALL bots (0 KB extra VRAM!).
 */
export function loadWeaponWorldLod(
  id: WeaponId,
  targetBounds: THREE.Box3,
): Promise<THREE.Group | null> {
  if (!hasAuthoredWeapon(id)) return Promise.resolve(null);
  let p = worldLodCache.get(id);
  if (!p) {
    p = (async () => {
      try {
        const def = WEAPON_REGISTRY[id]!;
        const [parts, res] = await Promise.all([getParsedLod2(id), getSharedResources(id)]);

        const inner = new THREE.Group();
        const body = new THREE.Mesh(parts.bodyGeo, res.worldMaterial);
        body.name = 'Body';
        inner.add(body);

        if (parts.magGeo) {
          const mag = new THREE.Mesh(parts.magGeo, res.worldMaterial);
          mag.name = 'Magazine';
          mag.position.copy(parts.magPivot);
          inner.add(mag);
        }

        if (parts.opticGeo) {
          const opt = new THREE.Mesh(parts.opticGeo, res.worldMaterial);
          opt.name = 'Optic';
          opt.visible = worldOpticState.get(id) ?? def.defaultOpticVisible;
          inner.add(opt);
        }

        if (!parts.bodyGeo.boundingBox) parts.bodyGeo.computeBoundingBox();
        const bodyBox = parts.bodyGeo.boundingBox!.clone();
        if (parts.magGeo) {
          if (!parts.magGeo.boundingBox) parts.magGeo.computeBoundingBox();
          bodyBox.union(parts.magGeo.boundingBox!.clone().translate(parts.magPivot));
        }

        const bodySize = bodyBox.getSize(new THREE.Vector3());
        const targetSize = targetBounds.getSize(new THREE.Vector3());
        const scale = targetSize.z / Math.max(1e-4, bodySize.z);
        inner.scale.setScalar(scale);

        const scaledCenter = bodyBox.getCenter(new THREE.Vector3()).multiplyScalar(scale);
        const targetCenter = targetBounds.getCenter(new THREE.Vector3());
        inner.position.copy(targetCenter).sub(scaledCenter);

        const wrap = new THREE.Group();
        wrap.add(inner);
        return wrap;
      } catch (err) {
        console.warn(`[weapon-models] Failed to load world LOD2 for weapon ${id}`, err);
        return null;
      }
    })();
    worldLodCache.set(id, p);
  }
  return p;
}

/**
 * Load cached 3rd-person `LOD2` template aligned to `0.002 mm` inside `OperatorRig`'s
 * `WeaponSocket` (`M4A1` & `AK-47`). Shares the exact same `res.worldMaterial` and
 * `ParsedGlbParts` GPU buffers as `loadWeaponWorldLod` (0 KB extra VRAM!).
 * Keeps `Body`, `Magazine`, and `Optic` as named child meshes for live reload mag swap
 * and optic visibility toggles.
 */
export function loadWeaponSocketLod(id: WeaponId): Promise<THREE.Group | null> {
  if (!hasAuthoredWeapon(id)) return Promise.resolve(null);
  let p = socketLodCache.get(id);
  if (!p) {
    const gen = weaponAssetGen;
    p = (async () => {
      try {
        const def = WEAPON_REGISTRY[id]!;
        const fit = SOCKET_WEAPON_FITS[id];
        const [parts, res] = await Promise.all([getParsedLod2(id), getSharedResources(id)]);
        if (gen !== weaponAssetGen) return null;

        const inner = new THREE.Group();
        inner.name = `socket_inner_${id}`;
        inner.scale.setScalar(fit.scale);
        inner.position.set(fit.pos[0], fit.pos[1], fit.pos[2]);

        const body = new THREE.Mesh(parts.bodyGeo, res.worldMaterial);
        body.name = 'Body';
        inner.add(body);

        if (parts.magGeo) {
          const mag = new THREE.Mesh(parts.magGeo, res.worldMaterial);
          mag.name = 'Magazine';
          mag.position.copy(parts.magPivot);
          inner.add(mag);
        }

        if (parts.opticGeo) {
          const opt = new THREE.Mesh(parts.opticGeo, res.worldMaterial);
          opt.name = 'Optic';
          opt.visible = worldOpticState.get(id) ?? def.defaultOpticVisible;
          inner.add(opt);
        }

        const wrap = new THREE.Group();
        wrap.name = `socket_weapon_${id}`;
        wrap.add(inner);
        return wrap;
      } catch (err) {
        if (gen === weaponAssetGen) socketLodCache.delete(id);
        console.warn(`[weapon-models] Failed to load socket LOD2 for weapon ${id}`, err);
        return null;
      }
    })();
    socketLodCache.set(id, p);
  }
  return p;
}

/** Track cloned bot weapon optic nodes so toggling M4/AK red-dot updates 3rd-person bots too. */
export function registerWorldWeaponClone(id: WeaponId, clone: THREE.Object3D): void {
  const opt = clone.getObjectByName('Optic');
  if (!opt) return;
  let set = worldOpticNodes.get(id);
  if (!set) {
    set = new Set();
    worldOpticNodes.set(id, set);
  }
  set.add(opt);
  const vis = worldOpticState.get(id);
  if (vis !== undefined) opt.visible = vis;
}

export function unregisterWorldWeaponClone(id: WeaponId, clone: THREE.Object3D): void {
  const opt = clone.getObjectByName('Optic');
  if (!opt) return;
  worldOpticNodes.get(id)?.delete(opt);
}

export function setWeaponWorldOptic(id: WeaponId, visible: boolean): void {
  worldOpticState.set(id, visible);
  worldOpticNodes.get(id)?.forEach((opt) => {
    opt.visible = visible;
  });
}

/**
 * Build one single merged `LOD2` `BufferGeometry` + shared `factory` PBR material
 * rotated flat on its right side for 1-draw-call `InstancedMesh` floor pickups.
 */
export async function loadWeaponPickupGeometry(
  id: WeaponId,
): Promise<{ geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } | null> {
  const def = WEAPON_REGISTRY[id];
  if (!def) return null;
  try {
    const [parts, res] = await Promise.all([getParsedLod2(id), getSharedResources(id)]);
    const chunks: { geo: THREE.BufferGeometry; offset: THREE.Vector3 }[] = [
      { geo: parts.bodyGeo, offset: new THREE.Vector3(0, 0, 0) },
    ];
    if (parts.magGeo) chunks.push({ geo: parts.magGeo, offset: parts.magPivot });
    if (parts.opticGeo && def.defaultOpticVisible) {
      chunks.push({ geo: parts.opticGeo, offset: new THREE.Vector3(0, 0, 0) });
    }

    let vTotal = 0;
    let iTotal = 0;
    for (const c of chunks) {
      vTotal += c.geo.attributes.position.count;
      iTotal += c.geo.index ? c.geo.index.count : c.geo.attributes.position.count;
    }

    const pos = new Float32Array(vTotal * 3);
    const nor = new Float32Array(vTotal * 3);
    const uv = new Float32Array(vTotal * 2);
    const idx = new Uint32Array(iTotal);

    let vo = 0;
    let io = 0;
    for (const c of chunks) {
      const pAttr = c.geo.attributes.position as THREE.BufferAttribute;
      const nAttr = c.geo.attributes.normal as THREE.BufferAttribute;
      const tAttr = c.geo.attributes.uv as THREE.BufferAttribute;
      const ox = c.offset.x;
      const oy = c.offset.y;
      const oz = c.offset.z;
      for (let i = 0; i < pAttr.count; i++) {
        const k3 = (vo + i) * 3;
        pos[k3] = pAttr.getX(i) + ox;
        pos[k3 + 1] = pAttr.getY(i) + oy;
        pos[k3 + 2] = pAttr.getZ(i) + oz;
        nor[k3] = nAttr.getX(i);
        nor[k3 + 1] = nAttr.getY(i);
        nor[k3 + 2] = nAttr.getZ(i);
        const k2 = (vo + i) * 2;
        uv[k2] = tAttr.getX(i);
        uv[k2 + 1] = tAttr.getY(i);
      }
      if (c.geo.index) {
        const arr = c.geo.index.array;
        for (let i = 0; i < arr.length; i++) idx[io + i] = arr[i] + vo;
        io += arr.length;
      } else {
        for (let i = 0; i < pAttr.count; i++) idx[io + i] = vo + i;
        io += pAttr.count;
      }
      vo += pAttr.count;
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));

    /* Scale to realistic floor length, center horizontally, and rest cleanly flat on its side */
    merged.computeBoundingBox();
    const box = merged.boundingBox!;
    const sz = box.getSize(new THREE.Vector3());
    const ctr = box.getCenter(new THREE.Vector3());
    const sc = def.worldLength / Math.max(1e-4, sz.z);
    merged.translate(-ctr.x, -ctr.y, -ctr.z);
    merged.scale(sc, sc, sc);
    merged.rotateZ(Math.PI / 2);
    merged.computeBoundingBox();
    merged.translate(0, -merged.boundingBox!.min.y + 0.008, 0);
    merged.computeBoundingSphere();

    return { geometry: merged, material: res.worldMaterial };
  } catch (err) {
    console.warn(`[weapon-models] Failed to build pickup geometry for weapon ${id}`, err);
    return null;
  }
}

/** Synchronize anisotropy across all loaded weapon PBR maps when graphics preset changes. */
export function setWeaponAnisotropy(cap: number): void {
  currentAnisotropy = Math.max(1, cap);
  resourceCache.forEach((p) => {
    void p
      .then((res) => {
        if (res.normalTex.anisotropy !== currentAnisotropy) {
          res.normalTex.anisotropy = currentAnisotropy;
          res.normalTex.needsUpdate = true;
        }
        if (res.ormTex.anisotropy !== currentAnisotropy) {
          res.ormTex.anisotropy = currentAnisotropy;
          res.ormTex.needsUpdate = true;
        }
        res.skinCache.forEach((t) => {
          if (t.anisotropy !== currentAnisotropy) {
            t.anisotropy = currentAnisotropy;
            t.needsUpdate = true;
          }
        });
      })
      .catch(() => {});
  });
}

/** Release all cached weapon geometries, textures, and materials on engine teardown. */
export function disposeAllWeaponAssets(): void {
  weaponAssetGen++;
  resourceCache.forEach((p) => {
    void p
      .then((res) => {
        res.worldMaterial.dispose();
        res.normalTex.dispose();
        res.ormTex.dispose();
        res.skinCache.forEach((t) => t.dispose());
        res.skinCache.clear();
      })
      .catch(() => {});
  });
  resourceCache.clear();

  const disposeParts = (map: Map<WeaponId, Promise<ParsedGlbParts>>) => {
    map.forEach((p) => {
      void p
        .then((parts) => {
          parts.bodyGeo.dispose();
          parts.magGeo?.dispose();
          parts.opticGeo?.dispose();
          parts.hollowOpticGeo?.dispose();
          parts.hollowOpticGeo = null;
        })
        .catch(() => {});
    });
    map.clear();
  };
  disposeParts(parsedLod0Cache);
  disposeParts(parsedLod2Cache);
  worldLodCache.clear();
  socketLodCache.clear();
  worldOpticNodes.clear();
  worldOpticState.set(1, false);
  worldOpticState.set(2, true);
  if (redDotTex) {
    redDotTex.dispose();
    redDotTex = null;
  }
}
