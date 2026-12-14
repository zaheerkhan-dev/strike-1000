/**
 * Texture factory — Cycles-baked seamless sandstone PBR maps (embedded WebP data
 * URLs, zero network 404s) + procedural brick, floor, ceiling, glow & decals.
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

function solidCanvasTexture(
  r: number,
  g: number,
  b: number,
  colorSpace: THREE.ColorSpace,
): THREE.CanvasTexture {
  const [c, ctx] = canvas(4);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 4, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = 8;
  return t;
}

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function noise(ctx: CanvasRenderingContext2D, size: number, amount: number, alpha: number) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  void alpha;
}

/* ------------------------------------------------------------ sandstone */
export function stoneTexture(size = 512): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const r = rng(0x51a7);
  ctx.fillStyle = '#4a3d2c';
  ctx.fillRect(0, 0, size, size);

  const rows = 12;
  const rh = size / rows;
  for (let row = 0; row < rows; row++) {
    const y = row * rh;
    const offset = row % 2 === 0 ? 0 : rh * 1.3;
    let x = -offset;
    while (x < size) {
      const bw = rh * (1.45 + r() * 0.85);
      const pad = 2.2;
      const base = 128 + r() * 42;
      const warm = 18 + r() * 14;
      ctx.fillStyle = `rgb(${base + warm}, ${base + warm * 0.72}, ${base - 18})`;
      ctx.fillRect(x + pad, y + pad, bw - pad * 2, rh - pad * 2);

      // top highlight bevel
      ctx.fillStyle = 'rgba(255,238,196,0.16)';
      ctx.fillRect(x + pad, y + pad, bw - pad * 2, 2.5);
      // bottom shadow bevel
      ctx.fillStyle = 'rgba(24,16,8,0.42)';
      ctx.fillRect(x + pad, y + rh - pad - 3.5, bw - pad * 2, 3.5);

      // pitting + weathering streaks
      const pits = 6 + Math.floor(r() * 10);
      for (let p = 0; p < pits; p++) {
        const px = x + pad + r() * (bw - pad * 2);
        const py = y + pad + r() * (rh - pad * 2);
        const pr = 0.6 + r() * 2.6;
        ctx.fillStyle = `rgba(${40 + r() * 40},${32 + r() * 30},${20 + r() * 20},${0.12 + r() * 0.3})`;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, TAU);
        ctx.fill();
      }
      for (let s = 0; s < 3; s++) {
        const sx = x + pad + r() * (bw - pad * 2);
        ctx.fillStyle = `rgba(58,46,30,${0.05 + r() * 0.09})`;
        ctx.fillRect(sx, y + pad, 1 + r() * 3, rh - pad * 2);
      }
      x += bw;
    }
  }
  // horizontal band courses (weathered strata)
  for (let b = 0; b < 3; b++) {
    const by = (size / 3) * b + size / 6;
    ctx.fillStyle = 'rgba(30,22,12,0.16)';
    ctx.fillRect(0, by, size, 3);
    ctx.fillStyle = 'rgba(255,240,205,0.07)';
    ctx.fillRect(0, by + 3, size, 1.5);
  }
  noise(ctx, size, 16, 0.5);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  loadWebpIntoTexture(t, WALL_SANDSTONE_ALBEDO_URL);
  return t;
}

export function stoneNormalTexture(): THREE.Texture {
  // Neutral OpenGL tangent-space flat normal (128,128,255) until WebP decodes (~10 ms)
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace);
  loadWebpIntoTexture(t, WALL_SANDSTONE_NORMAL_URL);
  return t;
}

export function stoneOrmTexture(): THREE.Texture {
  // R = AO (255), G = Roughness (235 -> ~0.92), B = 0 until WebP decodes
  const t = solidCanvasTexture(255, 235, 0, THREE.NoColorSpace);
  t.channel = 0;
  loadWebpIntoTexture(t, WALL_SANDSTONE_ORM_URL);
  return t;
}

/* ----------------------------------------------------------------- brick */
export function brickTexture(size = 512): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const r = rng(0x9b13);
  ctx.fillStyle = '#191410';
  ctx.fillRect(0, 0, size, size);

  const rows = 10;
  const rh = size / rows;
  for (let row = 0; row < rows; row++) {
    const y = row * rh;
    const offset = row % 2 === 0 ? 0 : rh * 1.1;
    let x = -offset;
    while (x < size) {
      const bw = rh * (2.0 + r() * 0.5);
      const pad = 2.6;
      const shade = r();
      let rr = 116;
      let gg = 46;
      let bb = 32;
      if (shade > 0.72) {
        rr = 138;
        gg = 62;
        bb = 42;
      } else if (shade < 0.2) {
        rr = 84;
        gg = 32;
        bb = 24;
      }
      ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
      ctx.fillRect(x + pad, y + pad, bw - pad * 2, rh - pad * 2);

      // brick face grain
      for (let i = 0; i < 12; i++) {
        ctx.fillStyle = `rgba(${rr + 30},${gg + 18},${bb + 12},${0.05 + r() * 0.12})`;
        ctx.fillRect(
          x + pad + r() * (bw - pad * 2),
          y + pad + r() * (rh - pad * 2),
          1 + r() * 5,
          1 + r() * 2,
        );
      }
      // chip / spall highlight
      if (r() > 0.7) {
        ctx.fillStyle = 'rgba(226,180,150,0.28)';
        ctx.fillRect(x + pad + r() * (bw - pad * 3), y + pad + r() * (rh - pad * 3), 3, 3);
      }
      // top light, bottom shadow
      ctx.fillStyle = 'rgba(255,214,180,0.10)';
      ctx.fillRect(x + pad, y + pad, bw - pad * 2, 1.6);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(x + pad, y + rh - pad - 2, bw - pad * 2, 2);
      x += bw;
    }
  }
  noise(ctx, size, 12, 0.4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  loadWebpIntoTexture(t, WALL_BRICK_ALBEDO_URL);
  return t;
}

export function brickNormalTexture(): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace);
  loadWebpIntoTexture(t, WALL_BRICK_NORMAL_URL);
  return t;
}

export function brickOrmTexture(): THREE.Texture {
  const t = solidCanvasTexture(255, 238, 0, THREE.NoColorSpace);
  t.channel = 0;
  loadWebpIntoTexture(t, WALL_BRICK_ORM_URL);
  return t;
}

/* ----------------------------------------------------------------- floor */
export function floorTexture(size = 512): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const r = rng(0x3f2a);
  ctx.fillStyle = '#6d5c41';
  ctx.fillRect(0, 0, size, size);

  // mottled earthen-concrete patches
  for (let i = 0; i < 320; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 8 + r() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const light = r() > 0.5;
    g.addColorStop(0, light ? 'rgba(150,130,96,0.16)' : 'rgba(52,42,28,0.18)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fill();
  }

  // cracks
  for (let i = 0; i < 26; i++) {
    let x = r() * size;
    let y = r() * size;
    ctx.strokeStyle = `rgba(28,21,13,${0.25 + r() * 0.35})`;
    ctx.lineWidth = 0.7 + r() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segs = 5 + Math.floor(r() * 9);
    for (let s = 0; s < segs; s++) {
      x += (r() - 0.5) * 34;
      y += (r() - 0.5) * 34;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // dust speckle
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(${180 + r() * 60},${160 + r() * 50},${120 + r() * 40},${r() * 0.14})`;
    ctx.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2);
  }
  noise(ctx, size, 14, 0.6);

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  loadWebpIntoTexture(t, ARENA_FLOOR_ALBEDO_URL);
  return t;
}

export function floorNormalTexture(): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace);
  loadWebpIntoTexture(t, ARENA_FLOOR_NORMAL_URL);
  return t;
}

export function floorOrmTexture(): THREE.Texture {
  const t = solidCanvasTexture(255, 240, 0, THREE.NoColorSpace);
  t.channel = 0;
  loadWebpIntoTexture(t, ARENA_FLOOR_ORM_URL);
  return t;
}

/* --------------------------------------------------------------- ceiling */
export function ceilingTexture(size = 512): THREE.CanvasTexture {
  const [c, ctx] = canvas(size);
  const r = rng(0x77c1);
  ctx.fillStyle = '#57482f';
  ctx.fillRect(0, 0, size, size);

  const slabs = 4;
  const ss = size / slabs;
  for (let sy = 0; sy < slabs; sy++) {
    for (let sx = 0; sx < slabs; sx++) {
      const base = 112 + r() * 26;
      ctx.fillStyle = `rgb(${base + 14},${base - 4},${base - 32})`;
      ctx.fillRect(sx * ss + 3, sy * ss + 3, ss - 6, ss - 6);
      ctx.fillStyle = 'rgba(255,240,200,0.10)';
      ctx.fillRect(sx * ss + 3, sy * ss + 3, ss - 6, 2);
      ctx.fillStyle = 'rgba(20,14,8,0.45)';
      ctx.fillRect(sx * ss + 3, sy * ss + ss - 6, ss - 6, 3);
      for (let i = 0; i < 22; i++) {
        ctx.fillStyle = `rgba(${40 + r() * 50},${32 + r() * 40},${18 + r() * 30},${0.06 + r() * 0.2})`;
        ctx.beginPath();
        ctx.arc(sx * ss + r() * ss, sy * ss + r() * ss, 1 + r() * 9, 0, TAU);
        ctx.fill();
      }
    }
  }
  noise(ctx, size, 12, 0.5);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  loadWebpIntoTexture(t, ARENA_CEILING_ALBEDO_URL);
  return t;
}

export function ceilingNormalTexture(): THREE.Texture {
  const t = solidCanvasTexture(128, 128, 255, THREE.NoColorSpace);
  loadWebpIntoTexture(t, ARENA_CEILING_NORMAL_URL);
  return t;
}

export function ceilingOrmTexture(): THREE.Texture {
  const t = solidCanvasTexture(255, 242, 0, THREE.NoColorSpace);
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

  // licking tongues
  for (let i = 0; i < 7; i++) {
    const ox = cx + (Math.random() - 0.5) * size * 0.24;
    const h = size * (0.18 + Math.random() * 0.3);
    const w = size * (0.03 + Math.random() * 0.05);
    const tg = ctx.createLinearGradient(ox, size * 0.7, ox, size * 0.7 - h);
    tg.addColorStop(0, 'rgba(255,214,120,0.55)');
    tg.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(ox - w, size * 0.7);
    ctx.quadraticCurveTo(ox - w * 0.4, size * 0.7 - h * 0.6, ox, size * 0.7 - h);
    ctx.quadraticCurveTo(ox + w * 0.4, size * 0.7 - h * 0.6, ox + w, size * 0.7);
    ctx.closePath();
    ctx.fill();
  }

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
    const a = Math.random() * TAU;
    const r0 = size * 0.12;
    const r1 = size * (0.2 + Math.random() * 0.24);
    ctx.strokeStyle = `rgba(40,30,20,${0.1 + Math.random() * 0.25})`;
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

export function buildTextures(): TextureSet {
  return {
    stone: stoneTexture(),
    stoneNormal: stoneNormalTexture(),
    stoneOrm: stoneOrmTexture(),
    brick: brickTexture(),
    brickNormal: brickNormalTexture(),
    brickOrm: brickOrmTexture(),
    floor: floorTexture(),
    floorNormal: floorNormalTexture(),
    floorOrm: floorOrmTexture(),
    ceiling: ceilingTexture(),
    ceilingNormal: ceilingNormalTexture(),
    ceilingOrm: ceilingOrmTexture(),
    flame: flameTexture(),
    glow: glowTexture(),
    hole: bulletHoleTexture(),
    muzzle: muzzleTexture(),
  };
}

export function disposeTextures(t: TextureSet): void {
  Object.values(t).forEach((tex) => tex.dispose());
}
