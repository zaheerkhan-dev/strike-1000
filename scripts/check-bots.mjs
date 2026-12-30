import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  plugins: [{ name: 'local-three', transform(code, id) {
    if (id.endsWith('/game/three.ts')) return "export * from 'three';";
  } }],
  server: { middlewareMode: true, hmr: false },
  esbuild: { jsx: 'automatic' },
});
try {
  const load = (name) => vite.ssrLoadModule('/src/' + name);
  const { roster, botSettings } = await load('game/roster.ts');
  const { BotController, createBot } = await load('game/ai/bot-controller.ts');
  const { H_STAND, PLAYER_RADIUS } = await load('game/constants.ts');
  const { buildLongSecond } = await load('game/map/map-long-second.ts');
  const { CT_SPAWNS, T_SPAWNS } = await load('game/map/map-1000.ts');
  const { BotControls } = await load('components/lobby/SettingsControls.tsx');
  const team = { mode: 'TDM', ...botSettings({ allyBots: 0, enemyBots: 19, allyDifficulty: 'low', enemyDifficulty: 'high' }) };
  let n = 0;
  function check(name, run) {
    run();
    console.log(++n, name);
  }
  check('Solo against 19 enemies', () => {
    assert.deepEqual(roster(team), { CT: 0, T: 19 });
  });
  check('Custom elimination teams', () => {
    assert.deepEqual(roster({ ...team, mode: 'ELIMINATION', allyBots: 2, enemyBots: 9 }), { CT: 2, T: 9 });
  });
  check('At least one opponent and at most 19 bots', () => {
    for (const allyBots of [-3, 0, 4.6, 18, 30, NaN]) {
      for (const enemyBots of [-1, 0, 2.3, 99, Infinity]) {
        const { CT, T } = roster(botSettings({ allyBots, enemyBots }));
        assert.ok(CT >= 0 && T >= 1 && CT + T <= 19 && Number.isInteger(CT) && Number.isInteger(T));
      }
    }
  });
  check('Old saves retain their split and level', () => {
    for (let botCount = 1; botCount <= 19; botCount++) {
      const s = botSettings({ botCount, difficulty: 'expert' });
      assert.equal(s.allyBots, Math.floor(botCount / 2));
      assert.equal(s.enemyBots, Math.ceil(botCount / 2));
      assert.equal(s.allyDifficulty, 'expert');
      assert.equal(s.enemyDifficulty, 'expert');
    }
  });
  check('Saved team preferences survive FFA', () => {
    const saved = botSettings(JSON.parse(JSON.stringify({ ...team, botCount: 6 })));
    assert.deepEqual(roster({ ...saved, mode: 'FFA' }), { CT: 3, T: 3 });
    assert.deepEqual(saved, { ...botSettings(team), botCount: 6 });
  });
  const ai = new BotController();
  function heard(s) {
    ai.setDifficulty(s);
    ai.bots = ['CT', 'T'].map((side, i) => createBot(i, side, 0, 0, 0, 0));
    for (const b of ai.bots) b.hasTarget = true;
    ai.alertBots(18, 0, { mode: s.mode });
    return ai.bots.map(b => b.alerted > 0);
  }
  check('Easy teammates and hard opponents sense differently', () => {
    assert.deepEqual(heard(team), [false, true]);
  });
  check('Difficulty changes work in both directions', () => {
    assert.deepEqual(heard({ ...team, allyDifficulty: 'expert', enemyDifficulty: 'low' }), [true, false]);
  });
  check('FFA applies one difficulty to every bot', () => {
    assert.deepEqual(heard({ ...team, mode: 'FFA', difficulty: 'high' }), [true, true]);
  });
  check('Full teams have distinct names and starting positions on both maps', () => {
    const map = buildLongSecond();
    for (const a of [...map.ctSpawns, ...map.tSpawns]) {
      const obstacle = map.solids.find(b => b.minY < a.y + H_STAND && b.maxY > a.y + 0.01 &&
        a.x > b.minX - PLAYER_RADIUS && a.x < b.maxX + PLAYER_RADIUS && a.z > b.minZ - PLAYER_RADIUS && a.z < b.maxZ + PLAYER_RADIUS);
      assert.ok(!obstacle, JSON.stringify({ a, obstacle }));
    }
    for (const side of ['CT', 'T']) {
      assert.equal(new Set(Array.from({ length: 19 }, (_, i) => createBot(i, side, 0, 0, 0, i).name)).size, 19);
    }
    for (const slots of [CT_SPAWNS, T_SPAWNS, map.ctSpawns, map.tSpawns]) {
      assert.ok(slots.length >= 19);
      for (const [i, a] of slots.entries()) {
        for (const b of slots.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 1);
      }
    }
  });
  check('Setup shows team counts and levels only in team modes', () => {
    const render = mode => renderToStaticMarkup(createElement(BotControls, { settings: { ...team, mode } }));
    for (const mode of ['TDM', 'ELIMINATION']) {
      assert.match(render(mode), /1v19 including you.*Friendly bots.*EASY.*Enemy bots.*HARD/);
    }
    assert.doesNotMatch(render('FFA'), /Friendly bots|Enemy bots/);
  });
} finally {
  await vite.close();
}
