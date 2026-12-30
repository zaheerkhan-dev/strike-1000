// Run with node --experimental-strip-types scripts/check-temporal.mjs
import assert from 'node:assert/strict';
import { Temporal, PLAYER, abilities, RECHARGE, inReach } from '../src/game/systems/temporal.ts';

assert(inReach({ x: 0, y: 0, z: -9.5 }, 0));
assert(!inReach({ x: 0, y: 2.6, z: -9.5 }, 0));
assert(!inReach({ x: 0, y: 0, z: -9.5 }, Math.PI));

for (const ffa of [false, true]) {
  for (const owner of [PLAYER, 0]) {
    const team = owner === PLAYER ? 'CT' : 'T';
    const other = owner === PLAYER ? 'T' : 'CT';
    for (let i = 0; i < abilities.length; i++) {
      const t = new Temporal(ffa);
      assert(t.begin(owner));
      assert(!t.begin(42));
      assert(!t.engage(team));
      t.cancel();
      assert(t.ready);
      assert(t.begin(owner));
      for (let j = 0; j < i; j++) t.choose(1);
      t.tick(1);
      assert(t.engage(team));
      assert.equal(t.hud(false, true).mode, 'warning');
      assert.equal(t.effect, -1);
      assert(!t.tick(1));
      assert(t.tick(1));
      assert.equal(t.effect, i);
      assert(t.friendly(owner, team));
      assert.equal(t.friendly(7, team), !ffa);
      assert(!t.friendly(9, other));
      assert.equal(t.speed(owner, team), i === 0 ? 1.2 : 1);
      assert.equal(t.speed(9, other), i === 0 ? 0.85 : i === 4 ? 0.4 : 1);
      assert.equal(t.handling(owner, team), i === 1 ? 1.3 : 1);
      assert.equal(t.handling(9, other), i === 1 ? 0.8 : 1);
      t.tick(abilities[i].duration);
      assert.equal(t.effect, -1);
      assert(!t.ready);
      t.tick(RECHARGE + 0.01);
      assert(t.begin(9));
      assert.notEqual(t.index, i);
      t.choose(-1);
      assert.notEqual(t.index, i);
    }
  }
}

const t = new Temporal(false);
for (let i = 0; i <= 140; i++) t.record(PLAYER, { x: i, y: 0, z: 0, health: 100 - i / 2 });
assert.equal(t.restored(PLAYER, 30), 80);
assert.equal(t.restored(PLAYER, 95), 95);
assert.equal(t.past(PLAYER, 3).x, 80);
assert.equal(t.past(PLAYER, 2).x, 100);
t.history.delete(PLAYER);
assert.equal(t.past(PLAYER, 3), undefined);
assert.equal(t.restored(PLAYER, 25), 25);
console.log('Temporal controls, team effects, cooldowns and history passed.');
