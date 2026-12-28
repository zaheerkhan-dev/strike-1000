/**
 * Writes the estate's built parts to estate-solids.json, for estate.py to dress.
 * Run again after changing walls in map-long-second.ts:  node scripts/map/dump-estate.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = await build({
  stdin: { contents: "export { buildLongSecond, LIFT } from './src/game/map/map-long-second';", resolveDir: root, loader: 'ts' },
  bundle: true, format: 'esm', write: false, platform: 'neutral',
});
const { buildLongSecond, LIFT } = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`);
const BUILT = /^(wall|sill|floor|balcony|stair|roof walk|hanging slab|high roof|parapet|clock tower|dome rim|lodge roof|screen wall|garden wall|cliff buttress|edge|landing|ground)$/;
const r = (v) => Math.round(v * 1000) / 1000;
/** name, x0, x1, y0, y1, z0, z1 with y = 0 at the garden */
const stage = (n) => buildLongSecond(n).solids
  .filter((s) => BUILT.test(s.name))
  .map((s) => [s.name, r(s.minX), r(s.maxX), r(s.minY - LIFT), r(s.maxY - LIFT), r(s.minZ), r(s.maxZ)]);
const data = { party: stage(0), frozen: stage(1) };
writeFileSync(new URL('./estate-solids.json', import.meta.url), `${JSON.stringify(data)}\n`);
console.log(`party ${data.party.length}, frozen ${data.frozen.length}`);
