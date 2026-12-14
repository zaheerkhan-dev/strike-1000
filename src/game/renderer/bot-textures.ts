/**
 * Procedural CanvasTextures for CT / T combatants.
 *
 * Flat vertex-coloured cylinders read as plastic dolls under Three.js standard
 * lighting because every face has uniform albedo and zero micro-relief. These
 * 256×256 procedural textures add ripstop weave, subtle tactical camo breakup,
 * fabric bump relief, and a soft radial contact shadow — zero external URLs.
 */
import * as THREE from '../three';
import type { Team } from '../types';

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Neutral-luminance cloth texture meant to multiply with vertex colours.
 *
 * Values hover around ~215–250 (near white) so the vertex colours still control
 * garment hue (jacket vs trousers vs pouches vs collar) while the map injects
 * fine ripstop fabric grain, woven seams, and subtle tactical camo variation.
 */
function buildClothAlbedo(team: Team, size = 256): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const r = rng(team === 'CT' ? 0x2c4b6e : 0x8b6e44);

  // Neutral high-value base so vertex colours stay faithful without muddying
  ctx.fillStyle = team === 'CT' ? '#e8ecf2' : '#f0eadf';
  ctx.fillRect(0, 0, size, size);

  // Soft tonal fabric folds & subtle tactical camo breakup (never polka-dotted)
  const blotches = team === 'CT' ? 32 : 36;
  for (let i = 0; i < blotches; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 26 + r() * 54;
    const dark = r() > 0.48;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    if (team === 'CT') {
      g.addColorStop(0, dark ? 'rgba(135, 152, 175, 0.14)' : 'rgba(255, 255, 255, 0.08)');
      g.addColorStop(1, 'rgba(232, 236, 242, 0)');
    } else {
      g.addColorStop(0, dark ? 'rgba(162, 144, 114, 0.13)' : 'rgba(255, 250, 238, 0.10)');
      g.addColorStop(1, 'rgba(240, 234, 223, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine ripstop crosshatch grid (4 px cell)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.045)';
  for (let p = 0; p < size; p += 4) {
    ctx.fillRect(p, 0, 1, size);
    ctx.fillRect(0, p, size, 1);
  }

  // Subtle diagonal twill micro-grain
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const twill = ((x + y) & 3) === 0 ? -4 : ((x - y) & 3) === 0 ? 3 : 0;
      const grain = (r() - 0.5) * 9 + twill;
      d[idx] = Math.max(0, Math.min(255, d[idx] + grain));
      d[idx + 1] = Math.max(0, Math.min(255, d[idx + 1] + grain));
      d[idx + 2] = Math.max(0, Math.min(255, d[idx + 2] + grain));
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle stitched seam line
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.09)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Fine ripstop & weave height map for cloth bump shading. */
function buildClothBump(size = 256): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const r = rng(0x55aa33);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  // Ripstop raised threads
  ctx.fillStyle = '#a4a4a4';
  for (let p = 0; p < size; p += 4) {
    ctx.fillRect(p, 0, 1, size);
    ctx.fillRect(0, p, size, 1);
  }

  // Soft cloth fold undulation
  for (let i = 0; i < 24; i++) {
    const x = r() * size;
    const y = r() * size;
    const rad = 18 + r() * 36;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    const hi = r() > 0.5;
    g.addColorStop(0, hi ? 'rgba(215,215,215,0.22)' : 'rgba(40,40,40,0.22)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/** Smooth Gaussian radial alpha shadow — no hard polygon disc edge. */
function buildSoftShadow(size = 128): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const half = size / 2;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.56)');
  g.addColorStop(0.35, 'rgba(0, 0, 0, 0.36)');
  g.addColorStop(0.68, 'rgba(0, 0, 0, 0.12)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Star-burst muzzle flash texture with hot white core and crisp petals. */
function buildBotFlashTexture(size = 128): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const cx = size / 2;
  const cy = size / 2;

  // Soft amber halo
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.48);
  g.addColorStop(0.0, 'rgba(255, 252, 232, 1.0)');
  g.addColorStop(0.24, 'rgba(255, 214, 130, 0.85)');
  g.addColorStop(0.55, 'rgba(255, 136, 40, 0.34)');
  g.addColorStop(1.0, 'rgba(255, 80, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Four sharp directional flame spikes
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    const spike = ctx.createLinearGradient(0, 0, 0, -size * 0.46);
    spike.addColorStop(0, 'rgba(255, 250, 224, 0.95)');
    spike.addColorStop(0.5, 'rgba(255, 180, 82, 0.55)');
    spike.addColorStop(1, 'rgba(255, 110, 20, 0)');
    ctx.fillStyle = spike;
    ctx.beginPath();
    ctx.moveTo(-size * 0.055, 0);
    ctx.lineTo(0, -size * (i % 2 === 0 ? 0.47 : 0.34));
    ctx.lineTo(size * 0.055, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface BotTextureBundle {
  clothCT: THREE.CanvasTexture;
  clothT: THREE.CanvasTexture;
  clothBump: THREE.CanvasTexture;
  shadow: THREE.CanvasTexture;
  flash: THREE.CanvasTexture;
}

let bundle: BotTextureBundle | null = null;

export function getBotTextures(): BotTextureBundle {
  if (!bundle) {
    bundle = {
      clothCT: buildClothAlbedo('CT'),
      clothT: buildClothAlbedo('T'),
      clothBump: buildClothBump(),
      shadow: buildSoftShadow(),
      flash: buildBotFlashTexture(),
    };
  }
  return bundle;
}

export function disposeBotTextures(): void {
  if (!bundle) return;
  bundle.clothCT.dispose();
  bundle.clothT.dispose();
  bundle.clothBump.dispose();
  bundle.shadow.dispose();
  bundle.flash.dispose();
  bundle = null;
}
