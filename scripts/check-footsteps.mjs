/** Exercise the real mansion stairs and movement solver. Run with node scripts/check-footsteps.mjs. */
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
});
try {
  const load = name => vite.ssrLoadModule('/src/game/' + name + '.ts');
  const { Gait, stepPath, supportSound } = await load('audio/footfalls');
  const { createBody, stepPlayer } = await load('physics/player-physics');
  const { setActiveMap } = await load('map/active-map');
  const { PLAYER_RADIUS } = await load('constants');
  setActiveMap('long-second');
  const { SOLIDS } = await load('map/active-map');
  const { solidsNear } = await load('map/solid-grid');
  const surface = p => supportSound(solidsNear(SOLIDS, p.x, p.z), p, PLAYER_RADIUS, 'stepStone');
  const body = createBody(-3.4, -10.1, 2.6);
  const gait = new Gait();
  for (const sign of [-1, 1]) {
    const input = { wishX: 0, wishZ: sign, wishSpeed: 5.35, maxSpeed: 5.35, jump: false, crouch: false, walk: false, scoped: false };
    const contacts = [];
    body.vel.z = 0;
    gait.reset();
    for (let i = 0; i < 180; i++) {
      const { y, z } = body.pos;
      stepPlayer(body, input, SOLIDS, 1 / 120);
      const direction = gait.advance(Math.abs(body.pos.z - z), body.pos.y - y, Math.abs(body.vel.z));
      if (direction) contacts.push([direction, surface(body.pos)]);
      if (sign < 0 ? body.pos.z < -15.55 : body.pos.z > -10.1) break;
    }
    console.log(body.pos, contacts);
    assert.ok(Math.abs(body.pos.y - (sign < 0 ? 6.2 : 2.6)) < 0.01);
    assert.ok(contacts.filter(([, s]) => s === 'stepStair').length >= 2);
    for (const [d, s] of contacts) if (s === 'stepStair') assert.equal(d, sign < 0 ? 'up' : 'down');
    assert.equal(surface(body.pos), sign < 0 ? 'stepWood' : 'stepStone');
  }
  gait.reset();
  for (let i = 0; i < 120; i++) assert.equal(gait.advance(0, 0, 5), null);
  assert.equal(gait.advance(0.1, 3.6, 5), null);
  const open = stepPath(3, 1, 3.6, false);
  const above = stepPath(3, 1, 3.6, true);
  const below = stepPath(3, 1, -3.6, true);
  assert.ok(above.overhead && !below.overhead && !open.overhead);
  assert.ok(above.dist > 3 && above.pan < open.pan && open.pan < 1);
  assert.ok(above.far > open.far && below.gain < above.gain && above.gain < open.gain);
  assert.equal(stepPath(0, 1, 3.6, true).pan, 0);
  console.log('Footstep checks passed');
} finally {
  await vite.close();
}
