/**
 * Texture factory — Cycles-baked seamless photogrammetry PBR maps served from
 * `public/textures/arena/*.webp` with instant 4×4 calibrated solid placeholders
 * (eliminating ~200 ms of discarded startup procedural canvas rendering) +
 * crisp radial glow, flame, bullet-hole, and muzzle decals.
 */
import * as THREE from '../three';

const WALL_SANDSTONE_ALBEDO_URL = '/textures/arena/sandstone-albedo.webp';
const WALL_SANDSTONE_NORMAL_URL = '/textures/arena/sandstone-normal.webp';
const WALL_SANDSTONE_ORM_URL = '/textures/arena/sandstone-orm.webp';
const WALL_BRICK_ALBEDO_URL = '/textures/arena/brick-albedo.webp';
const WALL_BRICK_NORMAL_URL = '/textures/arena/brick-normal.webp';
const WALL_BRICK_ORM_URL = '/textures/arena/brick-orm.webp';
const ARENA_FLOOR_ALBEDO_URL = '/textures/arena/floor-albedo.webp';
const ARENA_FLOOR_NORMAL_URL = '/textures/arena/floor-normal.webp';
const ARENA_FLOOR_ORM_URL = '/textures/arena/floor-orm.webp';
const ARENA_CEILING_ALBEDO_URL = '/textures/arena/ceiling-albedo.webp';
const ARENA_CEILING_NORMAL_URL = '/textures/arena/ceiling-normal.webp';
const ARENA_CEILING_ORM_URL = '/textures/arena/ceiling-orm.webp';

const TAU = Math.PI * 2;

export type PbrTextureKey =
  | 'stone'
  | 'stoneNormal'
  | 'stoneOrm'
  | 'brick'
  | 'brickNormal'
  | 'brickOrm'
  | 'floor'
  | 'floorNormal'
  | 'floorOrm'
  | 'ceiling'
  | 'ceilingNormal'
  | 'ceilingOrm';

type TextureSwapListener = (tex: THREE.Texture) => void;

const swapListeners = new WeakMap<TextureSet, Map<PbrTextureKey, TextureSwapListener[]>>();
const loadedKeys = new WeakMap<TextureSet, Set<PbrTextureKey>>();
const disposedSets = new WeakSet<TextureSet>();
const decodedImageCache = new Map<PbrTextureKey, Promise<HTMLImageElement>>();

function decodeWebpCached(key: PbrTextureKey, url: string): Promise<HTMLImageElement> {
  const cached = decodedImageCache.get(key);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      decodedImageCache.delete(key);
      reject(err);
    };
    img.src = url;
  });
  decodedImageCache.set(key, p);
  return p;
}

/**
 * Decode an embedded WebP data URL into a **brand-new `THREE.Texture(img)`**
 * and swap it onto every bound material. Reuses module-cached decoded images
 * across match restarts and guards against StrictMode/early-unmount leaks.
 */
function loadWebpFresh(
  set: TextureSet,
  key: PbrTextureKey,
  dataUrl: string,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  channel = 0,
): void {
  if (typeof Image === 'undefined') return;
  void decodeWebpCached(key, dataUrl)
    .then((img) => {
      if (disposedSets.has(set)) return;
      const oldTex = set[key];
      const fresh = new THREE.Texture(img);
      fresh.wrapS = THREE.RepeatWrapping;
      fresh.wrapT = THREE.RepeatWrapping;
      fresh.repeat.copy(oldTex.repeat);
      fresh.colorSpace = colorSpace;
      fresh.anisotropy = Math.max(1, oldTex.anisotropy || anisotropy);
      fresh.channel = channel;
      fresh.needsUpdate = true;

      set[key] = fresh;
      loadedKeys.get(set)?.add(key);

      const map = swapListeners.get(set);
      const list = map?.get(key);
      if (list) {
        for (let i = 0; i < list.length; i++) list[i](fresh);
        map?.delete(key);
      }
      oldTex.dispose();
    })
    .catch((err) => {
      console.warn(`[textures] failed to decode ${key}`, err);
    });
}

/**
 * Bind a PBR texture slot to a material property so that once the WebP finishes
 * decoding into a fresh `THREE.Texture`, the material swaps cleanly onto the
 * real GPU texture object (never stuck on the 4×4 placeholder).
 */
export function bindTexture<M extends THREE.Material>(
  set: TextureSet,
  key: PbrTextureKey,
  material: M,
  prop: 'map' | 'normalMap' | 'roughnessMap' | 'aoMap',
): void {
  const mat = material as unknown as Record<string, THREE.Texture | null> & THREE.Material;
  mat[prop] = set[key];
  if (loadedKeys.get(set)?.has(key)) return;
  let map = swapListeners.get(set);
  if (!map) {
    map = new Map();
    swapListeners.set(set, map);
  }
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push((fresh) => {
    mat[prop] = fresh;
    mat.needsUpdate = true;
  });
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function solidCanvasTexture(
  r: number,
  g: number,
  b: number,
  colorSpace: THREE.ColorSpace,
  anisotropy = 4,
): THREE.CanvasTexture {
  const [c, ctx] = canvas(4);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 4, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/* ------------------------------------------------------------ sandstone */
export function stoneTexture(anisotropy = 4): THREE.CanvasTexture {
  return solidCanvasTexture(152, 134, 108, THREE.SRGBColorSpace, anisotropy);
}

export function stoneNormalTexture(anisotropy = 4): THREE.Texture {
  return solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
}

export function stoneOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 235, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  return t;
}

/* ----------------------------------------------------------------- brick */
export function brickTexture(anisotropy = 4): THREE.CanvasTexture {
  return solidCanvasTexture(114, 50, 36, THREE.SRGBColorSpace, anisotropy);
}

export function brickNormalTexture(anisotropy = 4): THREE.Texture {
  return solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
}

export function brickOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 238, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  return t;
}

/* ----------------------------------------------------------------- floor */
export function floorTexture(anisotropy = 4): THREE.CanvasTexture {
  return solidCanvasTexture(116, 98, 72, THREE.SRGBColorSpace, anisotropy);
}

export function floorNormalTexture(anisotropy = 4): THREE.Texture {
  return solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
}

export function floorOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 240, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  return t;
}

/* --------------------------------------------------------------- ceiling */
export function ceilingTexture(anisotropy = 4): THREE.CanvasTexture {
  return solidCanvasTexture(112, 98, 76, THREE.SRGBColorSpace, anisotropy);
}

export function ceilingNormalTexture(anisotropy = 4): THREE.Texture {
  return solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
}

export function ceilingOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 242, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  return t;
}

/* ---------------------------------------------------------------- flames */
export function flameTexture(size = 128): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const g = ctx.createRadialGradient(cx, size * 0.62, 2, cx, size * 0.6, size * 0.5);
  g.addColorStop(0, 'rgba(255,252,226,1)');
  g.addColorStop(0.18, 'rgba(255,226,140,0.95)');
  g.addColorStop(0.42, 'rgba(255,158,48,0.62)');
  g.addColorStop(0.72, 'rgba(214,74,16,0.18)');
  g.addColorStop(1, 'rgba(120,20,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, size * 0.58, size * 0.3, size * 0.44, 0, 0, TAU);
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowTexture(size = 128): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,196,110,0.85)');
  g.addColorStop(0.35, 'rgba(255,150,60,0.30)');
  g.addColorStop(0.7, 'rgba(190,90,30,0.07)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------- decals */
export function bulletHoleTexture(size = 64): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size * 0.42);
  g.addColorStop(0, 'rgba(10,8,6,0.95)');
  g.addColorStop(0.45, 'rgba(24,18,12,0.7)');
  g.addColorStop(1, 'rgba(30,22,14,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.42, 0, TAU);
  ctx.fill();
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU + (i % 3) * 0.19;
    const r0 = size * 0.12;
    const r1 = size * (0.22 + ((i * 37) % 24) * 0.01);
    ctx.strokeStyle = `rgba(40,30,20,${0.12 + (i % 5) * 0.04})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(size / 2 + Math.cos(a) * r0, size / 2 + Math.sin(a) * r0);
    ctx.lineTo(size / 2 + Math.cos(a) * r1, size / 2 + Math.sin(a) * r1);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function muzzleTexture(size = 64): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,240,1)');
  g.addColorStop(0.25, 'rgba(255,224,150,0.9)');
  g.addColorStop(0.55, 'rgba(255,150,50,0.4)');
  g.addColorStop(1, 'rgba(255,90,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface TextureSet {
  stone: THREE.Texture;
  stoneNormal: THREE.Texture;
  stoneOrm: THREE.Texture;
  brick: THREE.Texture;
  brickNormal: THREE.Texture;
  brickOrm: THREE.Texture;
  floor: THREE.Texture;
  floorNormal: THREE.Texture;
  floorOrm: THREE.Texture;
  ceiling: THREE.Texture;
  ceilingNormal: THREE.Texture;
  ceilingOrm: THREE.Texture;
  flame: THREE.CanvasTexture;
  glow: THREE.CanvasTexture;
  hole: THREE.CanvasTexture;
  muzzle: THREE.CanvasTexture;
}

export function buildTextures(anisotropy = 4): TextureSet {
  const set: TextureSet = {
    stone: solidCanvasTexture(152, 134, 108, THREE.SRGBColorSpace, anisotropy),
    stoneNormal: solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy),
    stoneOrm: solidCanvasTexture(255, 235, 0, THREE.NoColorSpace, anisotropy),
    brick: solidCanvasTexture(114, 50, 36, THREE.SRGBColorSpace, anisotropy),
    brickNormal: solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy),
    brickOrm: solidCanvasTexture(255, 238, 0, THREE.NoColorSpace, anisotropy),
    floor: solidCanvasTexture(116, 98, 72, THREE.SRGBColorSpace, anisotropy),
    floorNormal: solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy),
    floorOrm: solidCanvasTexture(255, 240, 0, THREE.NoColorSpace, anisotropy),
    ceiling: solidCanvasTexture(112, 98, 76, THREE.SRGBColorSpace, anisotropy),
    ceilingNormal: solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy),
    ceilingOrm: solidCanvasTexture(255, 242, 0, THREE.NoColorSpace, anisotropy),
    flame: flameTexture(),
    glow: glowTexture(),
    hole: bulletHoleTexture(),
    muzzle: muzzleTexture(),
  };
  set.stoneOrm.channel = 0;
  set.brickOrm.channel = 0;
  set.floorOrm.channel = 0;
  set.ceilingOrm.channel = 0;

  loadedKeys.set(set, new Set());
  swapListeners.set(set, new Map());

  loadWebpFresh(set, 'stone', WALL_SANDSTONE_ALBEDO_URL, THREE.SRGBColorSpace, anisotropy);
  loadWebpFresh(set, 'stoneNormal', WALL_SANDSTONE_NORMAL_URL, THREE.NoColorSpace, anisotropy);
  loadWebpFresh(set, 'stoneOrm', WALL_SANDSTONE_ORM_URL, THREE.NoColorSpace, anisotropy, 0);
  loadWebpFresh(set, 'brick', WALL_BRICK_ALBEDO_URL, THREE.SRGBColorSpace, anisotropy);
  loadWebpFresh(set, 'brickNormal', WALL_BRICK_NORMAL_URL, THREE.NoColorSpace, anisotropy);
  loadWebpFresh(set, 'brickOrm', WALL_BRICK_ORM_URL, THREE.NoColorSpace, anisotropy, 0);
  loadWebpFresh(set, 'floor', ARENA_FLOOR_ALBEDO_URL, THREE.SRGBColorSpace, anisotropy);
  loadWebpFresh(set, 'floorNormal', ARENA_FLOOR_NORMAL_URL, THREE.NoColorSpace, anisotropy);
  loadWebpFresh(set, 'floorOrm', ARENA_FLOOR_ORM_URL, THREE.NoColorSpace, anisotropy, 0);
  loadWebpFresh(set, 'ceiling', ARENA_CEILING_ALBEDO_URL, THREE.SRGBColorSpace, anisotropy);
  loadWebpFresh(set, 'ceilingNormal', ARENA_CEILING_NORMAL_URL, THREE.NoColorSpace, anisotropy);
  loadWebpFresh(set, 'ceilingOrm', ARENA_CEILING_ORM_URL, THREE.NoColorSpace, anisotropy, 0);

  return set;
}

/** Update anisotropic filtering across all arena PBR maps when graphics preset changes. */
export function applyTextureAnisotropy(t: TextureSet, anisotropy: number): void {
  const cap = Math.max(1, anisotropy);
  const list = [
    t.stone,
    t.stoneNormal,
    t.stoneOrm,
    t.brick,
    t.brickNormal,
    t.brickOrm,
    t.floor,
    t.floorNormal,
    t.floorOrm,
    t.ceiling,
    t.ceilingNormal,
    t.ceilingOrm,
  ];
  for (let i = 0; i < list.length; i++) {
    if (list[i].anisotropy !== cap) {
      list[i].anisotropy = cap;
      list[i].needsUpdate = true;
    }
  }
}

export function disposeTextures(t: TextureSet): void {
  disposedSets.add(t);
  swapListeners.get(t)?.clear();
  Object.values(t).forEach((tex) => tex.dispose());
}
