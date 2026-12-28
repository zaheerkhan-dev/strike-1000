/**
 * Turns the modelled scenery into what the game downloads.
 *
 *   node scripts/map/pack-kit.mjs
 *
 * `scripts/map/kit/*.bin` hold everything as it was modelled. From those, this
 * makes `public/models/estate/`:
 *
 *   party*.bin   what stands there when a match starts, needed before anybody can play
 *   country.bin  litter and the land beyond the walls, brought in just after
 *   ruin*.bin    what only exists once the bomb has gone off
 *   fine.bin     the smallest things, which slower machines never ask for
 *
 * Every model also gets a second, simpler set of triangles over the same
 * corners, for when it is far away. Numbers are kept as differences from the
 * one before, low and high bytes apart, which deflate squeezes far better.
 * Names carry a hash of what is inside, so a browser may keep a file for good.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { build } from 'esbuild';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const root = fileURLToPath(new URL('../../', import.meta.url));
const OUT = `${root}public/models/estate/`;
/** How far a surface may move in the far version, in metres: about a pixel at the distance it takes over. */
const FAR_ERROR = 0.05;
/** The host takes files up to about this size. */
const LIMIT = 4.6e6;

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const bundled = await build({ stdin: { contents: `export { buildLongSecond } from './src/game/map/map-long-second';`, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', write: false, define: { 'import.meta.env.BASE_URL': '"/"' } });
const { buildLongSecond } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const atParty = new Set(buildLongSecond(0).solids.map((b) => b.name).filter(Boolean));

/* ------------------------------------------------------------------ read */

const props = [];
for (const file of ['props', 'obstacles', 'vehicles', 'indoors', 'arch', 'scatter']) {
  const raw = inflateSync(readFileSync(`${root}scripts/map/kit/${file}.bin`));
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const headLen = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLen)));
  const n = head.corners;
  let at = 4 + headLen;
  const take = (Type, count) => {
    const a = new Type(buf, at, count);
    at += a.byteLength;
    return a;
  };
  const pos = take(Int16Array, n * 3);
  const idx = take(Uint16Array, head.indices);
  const nor = take(Int8Array, n * 3);
  const col = take(Uint8Array, n * 4);
  const surf = take(Uint8Array, n);
  for (const [name, [v0, verts, i0, count, base, ...origin]] of Object.entries(head.props)) {
    props.push({
      name, origin, at: head.at[name],
      pos: pos.slice(v0 * 3, (v0 + verts) * 3), nor: nor.slice(v0 * 3, (v0 + verts) * 3), col: col.slice(v0 * 4, (v0 + verts) * 4), surf: surf.slice(v0, v0 + verts),
      near: Uint32Array.from(idx.subarray(i0, i0 + count)), base,
    });
  }
}

/* --------------------------------------------------------------- arrange */

/** Triangles with no area left were only there to be dropped. */
function solidOnly(index) {
  const out = [];
  for (let i = 0; i < index.length; i += 3) if (index[i] !== index[i + 1] && index[i + 1] !== index[i + 2] && index[i] !== index[i + 2]) out.push(index[i], index[i + 1], index[i + 2]);
  return Uint32Array.from(out);
}

/** One model, or part of one: only the corners it uses, in the order they are drawn. */
function shape(p, name, index) {
  const near = solidOnly(index);
  if (near.length === 0) return null;
  const used = new Map();
  const own = near.map((v) => used.get(v) ?? (used.set(v, used.size), used.size - 1));
  const [remap, unique] = MeshoptEncoder.reorderMesh(own, true, false);
  const pos = new Int16Array(unique * 3);
  const nor = new Int8Array(unique * 3);
  const col = new Uint8Array(unique * 4);
  const surf = new Uint8Array(unique);
  for (const [from, k] of used) {
    const to = remap[k];
    if (to === 0xffffffff) continue;
    pos.set(p.pos.subarray(from * 3, from * 3 + 3), to * 3);
    nor.set(p.nor.subarray(from * 3, from * 3 + 3), to * 3);
    col.set(p.col.subarray(from * 4, from * 4 + 4), to * 4);
    surf[to] = p.surf[from];
  }
  const unit = p.at[0] / 1000;
  const metres = Float32Array.from(pos, (v) => v * unit);
  const looks = new Float32Array(unique * 7);
  for (let i = 0; i < unique; i++) {
    for (let c = 0; c < 3; c++) {
      looks[i * 7 + c] = nor[i * 3 + c] / 127;
      looks[i * 7 + 3 + c] = col[i * 4 + c] / 255;
    }
    // Never let one surface's texture run over onto another's.
    looks[i * 7 + 6] = surf[i];
  }
  const [far] = MeshoptSimplifier.simplifyWithAttributes(own, metres, 3, looks, 7, [0.08, 0.08, 0.08, 0.15, 0.15, 0.15, 4], null, 0, FAR_ERROR, ['ErrorAbsolute', 'Prune']);
  const farOrder = Uint32Array.from(far);
  return { name, origin: p.origin, at: p.at, pos, nor, col, surf, near: own, far: farOrder };
}

const files = { party: [], country: [], ruin: [], fine: [] };
for (const p of props) {
  const home = /^outland|^scatter/.test(p.name) ? 'country' : /^wreck|^ruin$/.test(p.name) || (p.name.startsWith('o:') && !atParty.has(p.name.slice(2))) ? 'ruin' : 'party';
  const strewn = home === 'country' && p.base < p.near.length;
  const whole = shape(p, p.name, strewn ? p.near.subarray(0, p.base) : p.near);
  if (whole) files[home].push(whole);
  const small = strewn && shape(p, `fine:${p.name}`, p.near.subarray(p.base));
  if (small) files.fine.push(small);
}

/* ----------------------------------------------------------------- write */

/** Differences from the value `stride` back, folded so small steps either way are small numbers; low bytes, then high. */
function squeeze(values, stride, bits) {
  const n = values.length;
  const out = new Uint8Array(bits > 8 ? n * (bits > 16 ? 3 : 2) : n);
  const mask = 2 ** bits - 1;
  const each = n / stride;
  for (let c = 0; c < stride; c++) {
    let last = 0;
    for (let i = 0; i < each; i++) {
      const v = values[i * stride + c];
      const d = ((v - last) << (32 - bits)) >> (32 - bits);
      last = v;
      const z = ((d << 1) ^ (d >> 31)) & mask;
      const k = c * each + i;
      out[k] = z & 255;
      if (bits > 8) out[n + k] = (z >> 8) & 255;
      if (bits > 16) out[n * 2 + k] = (z >> 16) & 255;
    }
  }
  return out;
}

function unsqueeze(bytes, n, stride, bits, Type) {
  const out = new Type(n);
  const each = n / stride;
  for (let c = 0; c < stride; c++) {
    let last = 0;
    for (let i = 0; i < each; i++) {
      const k = c * each + i;
      const z = bytes[k] | (bits > 8 ? bytes[n + k] << 8 : 0) | (bits > 16 ? bytes[n * 2 + k] << 16 : 0);
      last += (z >>> 1) ^ -(z & 1);
      out[i * stride + c] = last;
      last = out[i * stride + c];
    }
  }
  return out;
}

function pack(list) {
  const head = {};
  const body = [];
  let at = 0;
  for (const p of list) {
    const streams = [
      [p.pos, 3, 16], [p.nor, 3, 8], [p.col, 4, 8], [p.surf, 1, 8], [p.near, 1, 18], [p.far, 1, 18],
    ];
    head[p.name] = [at, p.surf.length, p.near.length, p.far.length, ...p.at, ...p.origin];
    for (const [values, stride, bits] of streams) {
      const bytes = squeeze(values, stride, bits);
      // Every number must come back exactly as it went in.
      const back = unsqueeze(bytes, values.length, stride, bits, values.constructor);
      for (let i = 0; i < values.length; i++) if (back[i] !== values[i]) throw new Error(`${p.name}: value ${i} does not survive packing`);
      body.push(bytes);
      at += bytes.length;
    }
  }
  const text = Buffer.from(JSON.stringify(head));
  const start = Buffer.alloc(4);
  start.writeUInt32LE(text.length);
  return deflateSync(Buffer.concat([start, text, ...body]), { level: 9 });
}

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith('.bin')) rmSync(OUT + f);
const made = {};
let before = 0;
for (const [group, list] of Object.entries(files)) {
  // As many files as it takes, each about as big as the next.
  const weight = (p) => p.surf.length * 14 + (p.near.length + p.far.length) * 2;
  const total = pack(list).length;
  const count = Math.ceil(total / LIMIT);
  const bins = Array.from({ length: count }, () => ({ list: [], w: 0 }));
  for (const p of [...list].sort((a, b) => weight(b) - weight(a))) {
    const least = bins.reduce((a, b) => (b.w < a.w ? b : a));
    least.list.push(p);
    least.w += weight(p);
  }
  made[group] = bins.map(({ list: l }, i) => {
    const data = pack(l);
    const name = `${group}${count > 1 ? i + 1 : ''}-${createHash('sha256').update(data).digest('hex').slice(0, 8)}.bin`;
    writeFileSync(OUT + name, data);
    before += data.length;
    return name;
  });
  const sum = (k) => list.reduce((n, p) => n + p[k].length / 3, 0);
  console.log(`${group}: ${list.length} models, ${count} files, ${(total / 1e6).toFixed(2)} MB, ${sum('near') | 0} triangles near, ${sum('far') | 0} far`);
}
const round = (v) => Math.round(v * 1000) / 1000;
const rows = Object.entries(files).flatMap(([group, list]) => list.map((p) => `  ${JSON.stringify(p.name)}: ['${group}', ${[...p.at.slice(1), ...p.origin].map(round).join(', ')}],`));
const lists = Object.entries(made).map(([group, names]) => `  ${group}: [${names.map((n) => `'${n}'`).join(', ')}],`);
writeFileSync(`${root}src/game/renderer/kit-files.ts`, `/** Written by \`scripts/map/pack-kit.mjs\`. Do not edit. */
export type KitGroup = ${Object.keys(files).map((g) => `'${g}'`).join(' | ')};

/** The files under \`models/estate/\` that hold each group. */
export const KIT_FILES: Record<KitGroup, readonly string[]> = {
${lists.join('\n')}
};

/** Every model: its group, its own middle, and for an obstacle where it stands with the garden at 0. */
export const KIT_MODELS: Record<string, readonly [group: KitGroup, mx: number, my: number, mz: number, x?: number, y?: number, z?: number]> = {
${rows.join('\n')}
};
`);
console.log(`all: ${(before / 1e6).toFixed(2)} MB`);
