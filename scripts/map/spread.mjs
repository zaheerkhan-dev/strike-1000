/**
 * Moves the modelled scenery out to where the big map wants it.
 *
 * `build-props.py` still models everything in the first, close-together plan.
 * `pack-kit.mjs` comes after this one, and makes what the game downloads.
 * Here, whatever stood beyond the cuts in
 * `src/game/map/spread.ts` is shifted with the ground it stands on. Things keep
 * their shape; only the open country is stretched to meet them.
 *
 * Run it again after changing `OUT_X` or `OUT_NORTH`: files that were spread before only move the
 * difference. A file that already agrees is left alone.
 *
 *   node scripts/map/spread.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bundled = await build({ entryPoints: [`${root}src/game/map/spread.ts`], bundle: true, format: 'esm', write: false });
const { CUT_X, CUT_NORTH, OUT_X, OUT_NORTH, spreadX, spreadZ, hangsByHouse } = await import(`data:text/javascript,${encodeURIComponent(bundled.outputFiles[0].text)}`);
/** name -> [x0, x1, y0, y1, z0, z1][] in the first plan */
const boxes = JSON.parse(readFileSync(new URL('./obstacle-boxes.json', import.meta.url), 'utf8'));

/** The numbers of files that were spread before they were kept in them. */
const FIRST_OUT_X = 26;
const FIRST_OUT_NORTH = 22;

/** The move still to be made by a file already spread by `was`. Zero means it is in the first plan. */
const further = (was) => (was ? { x: (x) => (Math.abs(x) > CUT_X + was.x ? x + Math.sign(x) * (OUT_X - was.x) : x), z: (z) => (z < CUT_NORTH - was.north ? z - (OUT_NORTH - was.north) : z) } : { x: spreadX, z: spreadZ });

/** Anything bigger than this that crosses a cut is ground or wall, not a thing. */
const THING = 5;

/** How far each box of an obstacle moves: boxes within a metre of each other move as one. */
function boxShifts(list) {
  const root = list.map((_, i) => i);
  const find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
  const near = (a, b) => a[0] < b[1] + 1 && b[0] < a[1] + 1 && a[4] < b[5] + 1 && b[4] < a[5] + 1;
  list.forEach((a, i) => list.slice(0, i).forEach((b, j) => near(a, b) && (root[find(i)] = find(j))));
  return list.map((_, i) => {
    const mates = list.filter((_, j) => find(j) === find(i));
    const mid = (k) => (Math.min(...mates.map((m) => m[k])) + Math.max(...mates.map((m) => m[k + 1]))) / 2;
    return [spreadX(mid(0)) - mid(0), spreadZ(mid(4)) - mid(4)];
  });
}

/** Which vertices belong to one connected piece. */
function pieces(pos, idx) {
  const n = pos.length / 3;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const same = new Map();
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(pos[i * 3] * 200)},${Math.round(pos[i * 3 + 1] * 200)},${Math.round(pos[i * 3 + 2] * 200)}`;
    const first = same.get(key);
    if (first === undefined) same.set(key, i);
    else parent[find(i)] = find(first);
  }
  for (let i = 0; i < idx.length; i += 3) {
    parent[find(idx[i + 1])] = find(idx[i]);
    parent[find(idx[i + 2])] = find(idx[i]);
  }
  return Int32Array.from({ length: n }, (_, i) => find(i));
}

function moveScenery(name, pos, idx, was) {
  const go = further(was);
  const piece = pieces(pos, idx);
  const bounds = new Map();
  for (let i = 0; i < piece.length; i++) {
    const b = bounds.get(piece[i]) ?? [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < 3; k++) {
      b[k * 2] = Math.min(b[k * 2], pos[i * 3 + k]);
      b[k * 2 + 1] = Math.max(b[k * 2 + 1], pos[i * 3 + k]);
    }
    bounds.set(piece[i], b);
  }
  const drop = new Set();
  const shift = new Float64Array(piece.length * 2);
  for (let i = 0; i < piece.length; i++) {
    const [x0, x1, y0, y1, z0, z1] = bounds.get(piece[i]);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    if (!was && hangsByHouse(cx, (y0 + y1) / 2, cz)) continue;
    // The little walls at the ends of the old north garden are gone.
    if (!was && Math.abs(cx) > 18.2 && Math.abs(cx) < 19.4 && z0 > -26.4 && z1 < -22.1 && y1 > 0.1 && y1 < 3.2) drop.add(piece[i]);
    const x = x1 - x0 < THING ? cx : pos[i * 3];
    const z = z1 - z0 < THING ? cz : pos[i * 3 + 2];
    shift[i * 2] = go.x(x) - x;
    shift[i * 2 + 1] = go.z(z) - z;
  }
  const country = name.startsWith('outland');
  let gone = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    const torn = [b, c].some((v) => shift[v * 2] !== shift[a * 2] || shift[v * 2 + 1] !== shift[a * 2 + 1]);
    if ((torn && !country) || drop.has(piece[a])) {
      idx[i + 1] = idx[i + 2] = a;
      gone++;
    }
  }
  for (let i = 0; i < piece.length; i++) {
    pos[i * 3] += shift[i * 2];
    pos[i * 3 + 2] += shift[i * 2 + 1];
  }
  return gone;
}

function moveObstacle(name, pos, origin, was) {
  const list = boxes[name];
  if (!list) throw new Error(`no boxes for ${name}`);
  const all = boxShifts(list);
  // Where each box stands in this file now, and what it has still to go.
  const done = all.map(([dx, dz]) => (was ? [Math.sign(dx) * was.x, dz < 0 ? -was.north : dz] : [0, 0]));
  const shifts = all.map(([dx, dz], k) => [dx - done[k][0], dz - done[k][1]]);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] + origin[0];
    const z = pos[i + 2] + origin[2];
    let best = 0;
    let least = Infinity;
    list.forEach((b, k) => {
      const [dx, dz] = done[k];
      const d = Math.hypot(Math.max(b[0] + dx - x, 0, x - b[1] - dx), Math.max(b[4] + dz - z, 0, z - b[5] - dz));
      if (d < least) [least, best] = [d, k];
    });
    pos[i] += shifts[best][0];
    pos[i + 2] += shifts[best][1];
  }
}

for (const file of ['props', 'obstacles', 'vehicles', 'indoors', 'arch', 'scatter']) {
  const path = `${root}scripts/map/kit/${file}.bin`;
  const raw = inflateSync(readFileSync(path));
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const headLen = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLen)));
  const was = head.spread ? { x: head.outX ?? FIRST_OUT_X, north: head.outNorth ?? FIRST_OUT_NORTH } : null;
  if (was?.x === OUT_X && was.north === OUT_NORTH) {
    console.log(`${file}: already spread`);
    continue;
  }
  const body = 4 + headLen;
  const packed = new Int16Array(buf, body, head.corners * 3);
  const indices = new Uint16Array(buf, body + head.corners * 6, head.indices);
  let moved = 0;
  let gone = 0;
  for (const [name, [v0, verts, i0, count, , ...origin]] of Object.entries(head.props)) {
    const obstacle = name.startsWith('o:');
    if (!obstacle && !/^((arch|wreck|scatter|outland)\d+|always|party|ruin)$/.test(name)) continue;
    const [unit, ...mid] = head.at[name];
    const pos = Float64Array.from(packed.subarray(v0 * 3, (v0 + verts) * 3), (v, i) => (v * unit) / 1000 + mid[i % 3]);
    if (obstacle) moveObstacle(name.slice(2), pos, origin, was);
    else gone += moveScenery(name, pos, indices.subarray(i0, i0 + count), was);
    const lo = [0, 1, 2].map((k) => pos.reduce((m, v, i) => (i % 3 === k ? Math.min(m, v) : m), Infinity));
    const hi = [0, 1, 2].map((k) => pos.reduce((m, v, i) => (i % 3 === k ? Math.max(m, v) : m), -Infinity));
    const c = lo.map((v, k) => (v + hi[k]) / 2);
    const u = Math.max(...lo.map((v, k) => hi[k] - v)) / 2 / 32.7;
    for (let i = 0; i < pos.length; i++) packed[v0 * 3 + i] = Math.round(((pos[i] - c[i % 3]) * 1000) / u);
    head.at[name] = [u, ...c].map((v) => Number(v.toFixed(6)));
    moved++;
  }
  head.spread = true;
  head.outX = OUT_X;
  head.outNorth = OUT_NORTH;
  let text = JSON.stringify(head);
  while ((4 + Buffer.byteLength(text)) % 4) text += ' ';
  const start = Buffer.alloc(4);
  start.writeUInt32LE(Buffer.byteLength(text));
  writeFileSync(path, deflateSync(Buffer.concat([start, Buffer.from(text), Buffer.from(buf, body)]), { level: 9 }));
  console.log(`${file}: ${moved} models moved, ${gone} torn triangles dropped`);
}
