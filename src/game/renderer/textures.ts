/**
 * Texture factory — Cycles-baked seamless photogrammetry PBR maps (embedded
 * WebP data URLs, zero network 404s) with instant 4×4 calibrated solid
 * placeholders (eliminating ~200 ms of discarded startup procedural canvas
 * rendering) + crisp radial glow, flame, bullet-hole, and muzzle decals.
 */
import * as THREE from '../three';
import {
  WALL_SANDSTONE_ALBEDO_URL,
  WALL_SANDSTONE_NORMAL_URL,
  WALL_SANDSTONE_ORM_URL,
} from '../assets/wall-sandstone-textures';
import {
  WALL_BRICK_ALBEDO_URL,
  WALL_BRICK_NORMAL_URL,
  WALL_BRICK_ORM_URL,
} from '../assets/wall-brick-textures';
import {
  ARENA_FLOOR_ALBEDO_URL,
  ARENA_FLOOR_NORMAL_URL,
  ARENA_FLOOR_ORM_URL,
  ARENA_CEILING_ALBEDO_URL,
  ARENA_CEILING_NORMAL_URL,
  ARENA_CEILING_ORM_URL,
} from '../assets/arena-surface-textures';

const TAU = Math.PI * 2;

function loadWebpIntoTexture(tex: THREE.Texture, dataUrl: string): void {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    tex.image = img;
    tex.needsUpdate = true;
  };
  img.src = dataUrl;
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
  const t = solidCanvasTexture(152, 134, 108, THREE.SRGBColorSpace, anisotropy);
  loadWebpIntoTexture(t, WALL_SANDSTONE_ALBEDO_URL);
  return t;
}

export function stoneNormalTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
  loadWebpIntoTexture(t, WALL_SANDSTONE_NORMAL_URL);
  return t;
}

export function stoneOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 235, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  loadWebpIntoTexture(t, WALL_SANDSTONE_ORM_URL);
  return t;
}

/* ----------------------------------------------------------------- brick */
export function brickTexture(anisotropy = 4): THREE.CanvasTexture {
  const t = solidCanvasTexture(114, 50, 36, THREE.SRGBColorSpace, anisotropy);
  loadWebpIntoTexture(t, WALL_BRICK_ALBEDO_URL);
  return t;
}

export function brickNormalTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
  loadWebpIntoTexture(t, WALL_BRICK_NORMAL_URL);
  return t;
}

export function brickOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 238, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  loadWebpIntoTexture(t, WALL_BRICK_ORM_URL);
  return t;
}

/* ----------------------------------------------------------------- floor */
export function floorTexture(anisotropy = 4): THREE.CanvasTexture {
  const t = solidCanvasTexture(116, 98, 72, THREE.SRGBColorSpace, anisotropy);
  loadWebpIntoTexture(t, ARENA_FLOOR_ALBEDO_URL);
  return t;
}

export function floorNormalTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
  loadWebpIntoTexture(t, ARENA_FLOOR_NORMAL_URL);
  return t;
}

export function floorOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 240, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  loadWebpIntoTexture(t, ARENA_FLOOR_ORM_URL);
  return t;
}

/* --------------------------------------------------------------- ceiling */
export function ceilingTexture(anisotropy = 4): THREE.CanvasTexture {
  const t = solidCanvasTexture(112, 98, 76, THREE.SRGBColorSpace, anisotropy);
  loadWebpIntoTexture(t, ARENA_CEILING_ALBEDO_URL);
  return t;
}

export function ceilingNormalTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace, anisotropy);
  loadWebpIntoTexture(t, ARENA_CEILING_NORMAL_URL);
  return t;
}

export function ceilingOrmTexture(anisotropy = 4): THREE.Texture {
  const t = solidCanvasTexture(255, 242, 0, THREE.NoColorSpace, anisotropy);
  t.channel = 0;
  loadWebpIntoTexture(t, ARENA_CEILING_ORM_URL);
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
  return {
    stone: stoneTexture(anisotropy),
    stoneNormal: stoneNormalTexture(anisotropy),
    stoneOrm: stoneOrmTexture(anisotropy),
    brick: brickTexture(anisotropy),
    brickNormal: brickNormalTexture(anisotropy),
    brickOrm: brickOrmTexture(anisotropy),
    floor: floorTexture(anisotropy),
    floorNormal: floorNormalTexture(anisotropy),
    floorOrm: floorOrmTexture(anisotropy),
    ceiling: ceilingTexture(anisotropy),
    ceilingNormal: ceilingNormalTexture(anisotropy),
    ceilingOrm: ceilingOrmTexture(anisotropy),
    flame: flameTexture(),
    glow: glowTexture(),
    hole: bulletHoleTexture(),
    muzzle: muzzleTexture(),
  };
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
  Object.values(t).forEach((tex) => tex.dispose());
}
