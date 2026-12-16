import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../js/rules.js';
import { PLACES, EVENTS, NIGHT_PLACES, SIGHT, TUNNEL_HALF, buildRoute, legIndex, lookAt, fits, tunnelAt } from '../js/stages.js';
import { speedAt } from '../js/rules.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

const freshRun = () => R.createRun(R.carStats(R.defaultSave()));

function seeded(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

const routes = Array.from({ length: 120 }, (_, i) => buildRoute(seeded((i + 1) * 977)));

test('every run starts in the city and the same seed gives the same route', () => {
  assert.deepEqual(buildRoute(seeded(5)), buildRoute(seeded(5)));
  for (const route of routes) assert.equal(route.legs[0].place, 'city');
});

test('only neighbouring places follow each other, so snow never turns straight into coast', () => {
  for (const { legs } of routes) {
    legs.forEach((leg, i) => {
      if (!i) return;
      assert.ok(PLACES[legs[i - 1].place].next.includes(leg.place), `${legs[i - 1].place} -> ${leg.place}`);
      assert.equal(leg.from, legs[i - 1].to);
    });
  }
  const seen = new Set(routes.flatMap(r => r.legs.slice(0, 12).map(l => l.place)));
  assert.equal(seen.size, Object.keys(PLACES).length);
});

test('every event belongs to its place and is over before the next one shows', () => {
  for (const { legs } of routes) {
    for (const leg of legs) {
      if (!leg.event) continue;
      if (leg.event === 'starfall') assert.equal(leg.night, 'starfall');
      else assert.ok(PLACES[leg.place].events.includes(leg.event), `${leg.event} in ${leg.place}`);
      assert.ok(fits(leg, leg.eventAt, leg.event), `${leg.event} does not fit in ${leg.place}`);
      assert.ok(leg.eventAt + EVENTS[leg.event] * speedAt(leg.to) <= leg.to - SIGHT);
    }
  }
});

test('nights fall only on unlit places, with a sunset before and both kinds in turn', () => {
  for (const route of routes) {
    const nights = route.legs.filter(l => l.night);
    assert.ok(nights.length > 3);
    nights.forEach((l, i) => {
      assert.ok(NIGHT_PLACES.includes(l.place));
      if (i) assert.notEqual(l.night, nights[i - 1].night);
    });
    const first = route.legs.indexOf(nights[0]);
    assert.ok(!route.legs[first - 1].night);
    assert.equal(lookAt(route, nights[0].from - 100), 'dusk');
    assert.equal(lookAt(route, nights[0].from + 1), nights[0].night);
  }
  assert.ok(buildRoute(seeded(11)).legs.at(-1).to > 100000, 'the road must not run out of places');
});

test('finds the leg for a distance', () => {
  const route = buildRoute(seeded(3));
  assert.equal(legIndex(route, 0), 0);
  assert.equal(legIndex(route, route.legs[1].from), 1);
  assert.equal(legIndex(route, 1e9), route.legs.length - 1);
});

test('the road keeps getting harder, and upgrades push back', () => {
  const bare = R.carStats(R.defaultSave());
  const kitted = R.carStats({ levels: Object.fromEntries(Object.entries(R.UPGRADES).map(([id, u]) => [id, u.costs.length])) });
  for (const kind of ['armoured', 'thrower', 'latch', 'thrown', 'wreck', 'rock', 'gap', 'stomp']) {
    for (let km = 1; km < 25; km++) {
      assert.ok(R.impactDamage(kind, km * 1000, bare) > R.impactDamage(kind, (km - 1) * 1000, bare), `${kind} at ${km} km`);
    }
  }
  assert.ok(R.impactDamage('armoured', 5000, kitted) < R.impactDamage('armoured', 5000, bare) / 2);
  assert.ok(R.swampDamage(bare) > bare.maxHp, 'a wave kills an unsealed truck');
  assert.ok(R.swampDamage(kitted) < kitted.maxHp, 'a sealed truck survives one');
  assert.ok(R.rowSeconds(10000) < R.rowSeconds(1000));
  assert.ok(R.speedAt(3000) > R.speedAt(0));
});

test('plain zombies are harmless; the armoured, the throwers and the latcher are not', () => {
  const bare = R.carStats(R.defaultSave());
  for (const km of [0, 3, 10]) assert.equal(R.impactDamage('zombie', km * 1000, bare), 0);
  for (const kind of ['armoured', 'thrower', 'latch', 'thrown']) assert.ok(R.impactDamage(kind, 0, bare) > 0, kind);
});

test('armour and latchers arrive with distance and get worse each kilometre', () => {
  assert.equal(R.armouredShare(999), 0);
  assert.ok(R.armouredShare(1000) > 0);
  assert.equal(R.armourHp(500), 1);
  assert.ok(R.armourHp(1000) >= 2);
  for (let km = 2; km < 20; km++) {
    assert.ok(R.armouredShare(km * 1000) >= R.armouredShare((km - 1) * 1000));
    assert.ok(R.armourHp(km * 1000) >= R.armourHp((km - 1) * 1000));
    assert.ok(R.latcherOdds(km * 1000) >= R.latcherOdds((km - 1) * 1000));
    assert.ok(R.shakeFlips(km * 1000) >= R.shakeFlips((km - 1) * 1000));
  }
  assert.equal(R.latcherOdds(100), 0);
  assert.ok(R.armouredShare(1e6) <= 0.6 && R.shakeFlips(1e6) <= 9 && R.latcherOdds(1e6) <= 0.7, 'every ramp has a ceiling');
});

test('supplies never fill the truck past what it can carry', () => {
  const run = freshRun();
  R.resupply(run);
  assert.equal(run.jumps, run.maxJumps);
  assert.equal(run.ammo, run.maxAmmo);
  run.jumps = 0;
  run.ammo = 0;
  R.resupply(run);
  assert.equal(run.jumps, 1);
  assert.equal(run.ammo, 2);
});

test('an old save keeps its progress and gains the new upgrades', () => {
  const storage = memoryStorage();
  storage.setItem(R.SAVE_KEY, JSON.stringify({ coins: 1689, best: 28457, rank: 2, levels: { hull: 3, tyres: 2, jumps: 1, ammo: 1, turret: 0 } }));
  const save = R.loadSave(storage);
  assert.equal(save.best, 28457);
  assert.equal(save.coins, 1689);
  assert.equal(save.levels.hull, 3);
  assert.equal(save.levels.ram, 0);
  assert.equal(save.levels.seal, 0);
  assert.equal(R.carStats(save).maxHp, 210);
});

test('damage drains the hull and ends the run at zero', () => {
  const run = freshRun();
  R.damage(run, 40);
  assert.equal(run.hp, 60);
  assert.equal(run.over, false);
  R.damage(run, 999);
  assert.equal(run.hp, 0);
  assert.equal(run.over, true);
  R.heal(run, 50);
  assert.equal(run.hp, 0);
});

test('repairs never exceed the maximum hull', () => {
  const run = freshRun();
  R.damage(run, 10);
  R.heal(run, 50);
  assert.equal(run.hp, run.maxHp);
});

test('buying spends coins, raises stats and stops at the top level', () => {
  const save = R.defaultSave();
  assert.deepEqual(R.buy(save, 'hull'), { ok: false, reason: 'poor' });
  save.coins = 100000;
  assert.equal(R.buy(save, 'hull').ok, true);
  assert.equal(save.coins, 100000 - R.UPGRADES.hull.costs[0]);
  assert.equal(R.carStats(save).maxHp, R.UPGRADES.hull.values[1]);
  R.buy(save, 'hull');
  R.buy(save, 'hull');
  assert.deepEqual(R.buy(save, 'hull'), { ok: false, reason: 'maxed' });
});

test('deals three different missions', () => {
  for (let i = 0; i < 50; i++) {
    const missions = R.dealMissions(i % 6);
    assert.equal(new Set(missions.map(m => m.type)).size, 3);
  }
});

test('timed missions use the longest streak', () => {
  const run = freshRun();
  const mission = { type: 'untouched', target: 10, done: false };
  R.tickRun(run, 8, 100);
  R.damage(run, 1);
  R.tickRun(run, 8, 100);
  assert.equal(R.checkMissions([mission], run).length, 0);
  R.tickRun(run, 3, 30);
  assert.equal(R.checkMissions([mission], run).length, 1);
  assert.equal(mission.done, true);
});

test('only truck hits break the no-husk streak', () => {
  const run = freshRun();
  R.tickRun(run, 5, 50);
  R.killHusk(run, false);
  assert.equal(run.sinceRoadkill, 5);
  R.killHusk(run, true);
  assert.equal(run.sinceRoadkill, 0);
  assert.equal(run.kills, 2);
  assert.equal(run.roadkills, 1);
});

test('finishing all three missions raises the rank and deals new ones', () => {
  const save = R.loadSave(memoryStorage());
  save.missions = [
    { type: 'coins', target: 5, done: false },
    { type: 'distance', target: 100, done: false },
    { type: 'wrecks', target: 1, done: true },
  ];
  const run = freshRun();
  run.coins = 8;
  R.tickRun(run, 5, 150);
  const result = R.finishRun(save, run);
  assert.equal(result.rank, 1);
  assert.equal(result.rankReward, 100);
  assert.equal(save.coins, 108);
  assert.ok(save.missions.every(m => !m.done));
  assert.equal(result.newBest, true);
  assert.equal(save.best, R.score(run));
});

test('progress survives a save and load, and bad data is ignored', () => {
  const storage = memoryStorage();
  const save = R.loadSave(storage);
  save.coins = 321;
  save.levels.ammo = 2;
  R.writeSave(storage, save);
  assert.deepEqual(R.loadSave(storage), save);

  storage.setItem(R.SAVE_KEY, '{not json');
  assert.equal(R.loadSave(storage).coins, 0);
  storage.setItem(R.SAVE_KEY, JSON.stringify({ coins: -5, levels: { hull: 99 } }));
  const fixed = R.loadSave(storage);
  assert.equal(fixed.coins, 0);
  assert.equal(fixed.levels.hull, 3);
  assert.equal(fixed.missions.length, 3);
});

test('fatal crashes end even a fully upgraded run in one go', () => {
  const save = R.defaultSave();
  for (const [id, up] of Object.entries(R.UPGRADES)) save.levels[id] = up.costs.length;
  for (const [kind, cause] of Object.entries(R.FATAL)) {
    const run = R.createRun(R.carStats(save));
    R.wreck(run, cause);
    assert.equal(run.over, true, kind);
    assert.equal(run.hp, 0, kind);
    assert.equal(run.cause, cause);
  }
  assert.deepEqual(Object.keys(R.FATAL).sort(), ['breach', 'channel', 'fallen', 'sound', 'stomp', 'twister']);
});

test('every change of place is inside a tunnel, and events end before it', () => {
  const route = buildRoute();
  assert.equal(tunnelAt(route, 0), null);
  for (const leg of route.legs.slice(1, 12)) {
    assert.ok(tunnelAt(route, leg.from), 'border');
    assert.ok(tunnelAt(route, leg.from - TUNNEL_HALF + 1), 'entry');
    assert.ok(tunnelAt(route, leg.from + TUNNEL_HALF - 1), 'exit');
    assert.equal(tunnelAt(route, leg.from + TUNNEL_HALF + 1), null);
    assert.equal(tunnelAt(route, leg.from - TUNNEL_HALF - 1), null);
  }
  assert.ok(SIGHT > TUNNEL_HALF);
});

test('a damaged save falls back to the last good backup, then to a new game', () => {
  const store = memoryStorage();
  const save = R.loadSave(store);
  save.coins = 321;
  R.writeSave(store, save);
  save.coins = 400;
  R.writeSave(store, save);
  store.setItem(R.SAVE_KEY, '{ not json');
  assert.equal(R.loadSave(store).coins, 321);
  store.setItem(R.BACKUP_KEY, 'nope');
  assert.equal(R.loadSave(store).coins, 0);
});

test('an exported save imports back identically, and junk is refused', () => {
  const save = R.loadSave(memoryStorage());
  save.coins = 777; save.best = 4321; save.rank = 3; save.levels.hull = 2;
  const back = R.importSave(R.exportSave(save));
  assert.deepEqual(back, save);
  assert.deepEqual(R.importSave(JSON.stringify(save)), save);
  for (const junk of ['', 'hello', '[]', 'null', '{}', '{"game":"final-mile-save"}', '{"coins":"lots"}']) {
    assert.equal(R.importSave(junk), null, junk);
  }
});

test('an imported save is clamped: no negative coins, no upgrade levels past the top', () => {
  const back = R.importSave(JSON.stringify({ coins: -50, best: 12.9, runs: 1e3, levels: { hull: 99, ram: -4, bogus: 5 }, missions: [{ type: 'nope', target: 1 }] }));
  assert.equal(back.coins, 0);
  assert.equal(back.best, 12);
  assert.equal(back.levels.hull, R.UPGRADES.hull.costs.length);
  assert.equal(back.levels.ram, 0);
  assert.equal(back.levels.bogus, undefined);
  assert.equal(back.missions.length, 3);
});
