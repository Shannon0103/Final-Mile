// Road, scenery, hazard spawning, collisions, thrown objects, cannon shells and particles.
import * as THREE from 'three';
import * as R from './rules.js';
import * as E from './entities.js';
import { Effects } from './effects.js';
import { decorate, decorateTunnel, queueDecorate, queueTunnel, pumpScenery, cancelScenery, animateScenery, SEG_LENGTH } from './scenery.js';
import { flowLava } from './lava.js';
import { flowWater } from './water.js';
import { PLACES, buildRoute, legAt, tunnelAt, TUNNEL_HALF } from './stages.js';
import { SetPieces } from './setpieces.js';
import { textures } from './textures.js';
import { setGlow } from './models.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];

export const LANES = [-4, 0, 4];
export const SPAWN_Z = -170;

const SEG_COUNT = 13;
const { geo, mat, glow, part } = E;
const CHUNK = [0x3a342e, 0x6a5a4a, 0x8a8074];
const SHOOTABLE = ['wreck', 'rock', 'drum', 'husk', 'thrower', 'latcher', 'roller'];
const SPLAT_GEO = new THREE.PlaneGeometry(1, 1);
const SCRAP_GEO = new THREE.BoxGeometry(0.34, 0.26, 0.05);
const SCRAP_MAT = new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.85, roughness: 0.4 });
const ROAD_KILLS = ['SPLAT!', 'SQUISH!', 'SPLOOSH!', 'BONK!', 'FLATTENED!', 'SPLORT!'];
const SHOT_KILLS = ['POP!', 'BLAM!', 'HEADSHOT!', 'KABLAM!'];
const STEEL_KILLS = ['CLANG!', 'DING!', 'CRUNCH!'];
const SHED_HALF = 1.9;
const DECK_HEIGHT = 2.4;
const FORK_LENGTH = 56;
// Seconds before arrival that rolling snow and water start to cross the road.
const SWEEP_TIME = 1.7;

// The row that opens each place, so its own danger always shows up.
// Inside a tunnel: only things that fit under its roof.
const TUNNEL_ROWS = { block: 1, husks: 1.5, coins: 2 };

const SIGNATURE = { eruption: 'lava', quake: 'crack', flood: 'fork', frost: 'roller', storm: 'thrower' };

// How often each kind of row turns up in each place.
const ROWS = {
  city:     { block: 4, husks: 2, leapers: 1.8, thrower: 1.4, coins: 1.2, drums: 1, breach: 0.7, fork: 0.5, gap: 0.25, supply: 0.45 },
  quake:    { block: 1.8, crack: 1.8, gap: 0.5, fork: 1.4, breach: 0.8, husks: 1, leapers: 1.6, thrower: 0.7, coins: 1, supply: 0.45 },
  eruption: { block: 1.8, lava: 2.8, rockfall: 1.4, fork: 0.6, husks: 1, leapers: 1.5, thrower: 0.8, drums: 0.6, coins: 1, supply: 0.45 },
  flood:    { block: 2.4, gap: 0.7, fork: 1.8, husks: 1.4, leapers: 1.6, thrower: 1, drums: 1, coins: 0.8, supply: 0.45 },
  bridge:   { block: 2.6, husks: 1.5, leapers: 1.8, thrower: 0.9, drums: 1, gap: 0.3, fork: 0.7, coins: 1, supply: 0.45 },
  frost:    { block: 2, roller: 2.4, gap: 0.35, breach: 0.5, husks: 1.2, leapers: 1.5, thrower: 1.2, coins: 1, supply: 0.45 },
  storm:    { block: 2.4, husks: 1.6, leapers: 1.8, thrower: 1.4, crack: 1, drums: 1, rockfall: 1, fork: 0.5, coins: 1, supply: 0.45 },
};

export class World {
  constructor(scene, sfx, toast) {
    this.scene = scene;
    this.sfx = sfx;
    this.toast = toast;
    this.entities = [];
    this.shells = [];
    this.riders = [];
    this.debris = [];
    this.lobs = [];
    this.segments = [];
    this.setpieces = new SetPieces(this);
    this.fx = new Effects(scene);
    this.route = buildRoute();
    // A few real lights that jump to whichever fires are closest.
    this.fireLights = [0, 1, 2, 3].map(() => {
      const light = new THREE.PointLight(0xff7a20, 0, 22, 1.6);
      scene.add(light);
      return light;
    });
    this.clock = 0;
    for (let i = 0; i < SEG_COUNT; i++) {
      const group = new THREE.Group();
      scene.add(group);
      this.segments.push(group);
    }
    this.shake = 0;
    this.reset();
  }

  reset(route = this.route) {
    this.route = route;
    for (const e of this.entities) this.remove(e);
    for (const s of this.shells) this.scene.remove(s.mesh);
    for (const d of this.debris) this.discard(d.mesh);
    for (const l of this.lobs) this.scene.remove(l.mesh);
    this.entities = [];
    this.shells = [];
    for (const s of this.splats ?? []) this.dropSplat(s);
    this.splats = [];
    this.eyeGlow = 1;
    this.combo = 0;
    this.comboT = 9;
    this.debris = [];
    this.lobs = [];
    this.setpieces.reset();
    this.lastHole = -1e9;
    this.fx.clear();
    cancelScenery();
    this.segments.forEach((group, i) => {
      group.position.z = 30 - i * SEG_LENGTH;
    });
    this.redecorate(0);
    this.leg = route.legs[0];
    this.ahead = route.legs[0];
    this.freeLane = 1;
    this.opened = null;
    this.untilRow = 30;
    this.turretTimer = 0;
    this.shake = 0;
    this.chase = 0;
    this.quakeTimer = 3;
    this.dist = 0;
    this.shedSide = new Map();
  }

  // `later` hands the work to the scenery builder, a little each frame; otherwise it is done at once.
  dress(group, dist, later = false) {
    const at = dist - group.position.z;
    const leg = legAt(this.route, at);
    if (!tunnelAt(this.route, at)) {
      (later ? queueDecorate : decorate)(group, leg, PLACES[leg.place]);
      return;
    }
    const places = [legAt(this.route, at - 2 * TUNNEL_HALF).place, legAt(this.route, at + 2 * TUNNEL_HALF).place];
    (later ? queueTunnel : decorateTunnel)(group, {
      entry: !tunnelAt(this.route, at - SEG_LENGTH),
      exit: !tunnelAt(this.route, at + SEG_LENGTH),
      snowy: places.includes('frost'),
      sea: places.includes('bridge'),
    });
  }

  redecorate(dist) {
    for (const group of this.segments) this.dress(group, dist);
  }

  // Opening stretch so a new run has something to do straight away.
  prefill() {
    this.coinLine(0, -30, 5);
    this.husks(-55, 3);
    this.spawn('wreck', -4, -80);
    this.coinLine(0, -92, 5);
    this.husks(-120, 3);
    this.spawn('rock', 4, -145);
  }

  spawn(type, x, z, extra = {}) {
    const factory = {
      wreck: E.makeWreck, drum: E.makeDrum, husk: () => E.makeHusk('walker'), thrower: () => E.makeHusk('thrower'), latcher: E.makeLatcher,
      rock: () => (this.ahead.place === 'frost' ? this.iceRock() : E.makeRock(this.ahead.place === 'city' || this.ahead.place === 'quake')),
      coin: E.makeCoin, repair: E.makeRepair, crate: E.makeCrate, roller: E.makeSnowball,
      ramp: () => E.makeRamp(extra.width ?? 4.2),
      gap: () => E.makeGap(extra.width ?? 3.8, extra.length ?? 7),
      lava: () => E.makeLava(extra.width ?? 12.6, extra.length ?? 7),
      breach: () => E.makeBreach(extra.holeX ?? 0),
      deck: () => E.makeDeck(extra.length ?? FORK_LENGTH, extra.height ?? DECK_HEIGHT, extra.width ?? 4.8, extra.slope ?? 12),
      shed: () => E.makeShed(extra.length),
      channel: () => E.makeChannel(FORK_LENGTH, extra.fill),
    }[type];
    // A coin nobody could collect is not made.
    if (type === 'coin' && this.coinBlocked(x, extra.y ?? 1.0, z)) return null;
    const made = factory();
    const entity = { type, x, z, y: 0, ...made, alive: true };
    if (type === 'coin') entity.y = extra.y ?? 1.0;
    if (type === 'repair' || type === 'crate') entity.y = 1.0 + (extra.lift ?? 0);
    if (type === 'husk' || type === 'latcher') entity.drift = rand(-1.2, 1.2);
    if (type === 'deck') entity.slope = extra.slope ?? 12;
    if (type === 'thrower') entity.wind = 0;
    if (extra.vx) entity.vx = extra.vx;
    if (extra.fall) {
      entity.fall = extra.fall;
      entity.mesh.traverse(o => { if (o.isMesh) o.castShadow = true; });
    }
    if (extra.opening) {
      entity.opening = entity.hw;
      entity.mesh.scale.x = 0.06;
    }
    entity.mesh.position.set(x, entity.y, z);
    this.scene.add(entity.mesh);
    this.entities.push(entity);
    this.clearCoins(entity);
    return entity;
  }

  // Whether something solid, a pit or a giant's path makes a coin there impossible to collect.
  hides(e, x, y, z) {
    const pit = e.type === 'gap' || e.type === 'lava';
    if (!pit && e.type !== 'breach' && !['wreck', 'rock', 'drum', 'fallen'].includes(e.type)) return false;
    if (Math.abs(z - e.z) > e.hd + 1.2) return false;
    if (e.type === 'breach') return Math.abs(x - e.holeX) > 0.9;
    if (Math.abs(x - e.x) > e.hw + 1.0) return false;
    return y < (pit ? 1.6 : e.h + 0.5);
  }

  coinBlocked(x, y, z) {
    if (this.setpieces.active?.blocksCoin?.(x, y, z)) return true;
    return this.entities.some(e => e.alive && this.hides(e, x, y, z));
  }

  // New obstacles take the coins they land on.
  clearCoins(obstacle) {
    for (const c of this.entities) {
      if (c.alive && c.type === 'coin' && this.hides(obstacle, c.x, c.y, c.z)) this.remove(c);
    }
  }

  // Coins in the air only make sense over a ramp, a pit or a raised road.
  pruneAirCoins() {
    const holds = ['ramp', 'lava', 'gap', 'deck', 'channel'];
    for (const c of this.entities) {
      if (!c.alive || c.type !== 'coin' || c.y < 1.5) continue;
      const held = this.entities.some(e => e.alive && holds.includes(e.type) && Math.abs(c.x - e.x) < e.hw + 1.5 && Math.abs(c.z - e.z) < e.hd + 14);
      if (!held) this.remove(c);
    }
  }

  hasBreach() {
    return this.entities.some(e => e.alive && e.type === 'breach');
  }

  hasFork() {
    return this.entities.some(e => e.alive && (e.type === 'deck' || e.type === 'channel' || e.type === 'shed'));
  }

  // Sends rolling snow or a surge of water across the road, aimed to arrive somewhere on it.
  sweep(type, startX, z) {
    return this.spawn(type, startX, z, { vx: (rand(-4.5, 4.5) - startX) / SWEEP_TIME });
  }

  iceRock() {
    const made = E.makeRock(false);
    const ice = mat(0xbfe0f4, { roughness: 0.12, metalness: 0.3, flatShading: true });
    made.mesh.traverse(o => { if (o.isMesh) o.material = ice; });
    return made;
  }

  // Adds a collision box for something that draws itself (fallen buildings).
  addHazard(hazard) {
    const entity = { alive: true, y: 0, ...hazard };
    entity.mesh.position.z = entity.z;
    this.entities.push(entity);
    this.clearCoins(entity);
    return entity;
  }

  coinLine(x, z, count, y) {
    for (let i = 0; i < count; i++) this.spawn('coin', x, z - i * 2.6, { y });
  }

  // Past the first kilometre some of the pack wear armour: bigger, shells to stop, and they dent the truck.
  husk(x, z, dist = this.dist, armoured = Math.random() < R.armouredShare(dist)) {
    const e = this.spawn('husk', x, z);
    if (armoured && dist >= 1000) {
      e.armoured = true;
      e.hp = e.maxHp = R.armourHp(dist);
      e.hw = 0.62;
      e.mesh.scale.setScalar(1.28);
      E.addArmour(e.mesh);
    }
    return e;
  }

  husks(z, count) {
    // Every pack of three or more has one in armour once the road is a kilometre old.
    const lead = count >= 3 && this.dist >= 1000 && Math.random() < 0.75;
    const share = R.armouredShare(this.dist);
    let plated = 0;
    for (let i = 0; i < count; i++) {
      // Never more than two plated in a row, so there is always a gap to drive through.
      const wants = (i === 0 && lead) || Math.random() < share;
      const armoured = wants && plated < 2;
      if (armoured) plated++;
      this.husk(rand(-5, 5), z - rand(0, 12), this.dist, armoured);
    }
  }

  // Makes room on one lane for a shelter.
  clearLane(x, from, to, keep = []) {
    for (const e of this.entities) {
      if (e.alive && !keep.includes(e.type) && e.z > from - 8 && e.z < to && Math.abs(e.x - x) < e.hw + 2.6) this.remove(e);
    }
    this.entities = this.entities.filter(e => e.alive);
  }

  // A split road: each branch holds something different.
  fork(z, place) {
    const centre = z - FORK_LENGTH / 2;
    const fill = place === 'eruption' ? 'lava' : place === 'flood' || place === 'bridge' ? 'water' : 'void';
    this.spawn('channel', 0, centre, { fill });
    const side = pick([-1, 1]);
    const rich = side * 3.7, poor = -side * 3.7;
    if (Math.random() < 0.6) {
      // High road: up on the slab for coins and a supply drop.
      this.spawn('deck', rich, centre);
      for (let u = 6; u < FORK_LENGTH - 4; u += 3.2) {
        const y = 1 + DECK_HEIGHT * Math.min(1, u / 12, (FORK_LENGTH - u) / 12);
        this.spawn('coin', rich, z - u, { y });
      }
      if (Math.random() < R.supplyOdds(this.dist)) this.spawn(pick(['repair', 'crate']), rich, z - 34, { lift: DECK_HEIGHT });
      this.spawn('wreck', poor, z - 18);
      this.husks(z - 34, 2);
    } else {
      // Two low roads: one with coins and rocks, one with a repair guarded by husks.
      this.coinLine(rich, z - 8, 6);
      this.spawn('rock', rich + rand(-0.6, 0.6), z - 30);
      this.coinLine(rich, z - 38, 5);
      for (let i = 0; i < 4; i++) this.husk(poor + rand(-1.4, 1.4), z - 14 - i * 7);
      if (Math.random() < R.supplyOdds(this.dist)) this.spawn('repair', poor, z - 46);
    }
    this.toast('The road splits: pick a side');
  }

  spawnRow(dist, run) {
    const d = Math.min(1, dist / 2500);
    const z = SPAWN_Z;
    this.dist = dist;
    // Rows belong to the place where they appear, which may be ahead of the truck's.
    this.ahead = legAt(this.route, dist - z);
    const place = this.ahead.place;
    // The clear lane moves at most one step per row, so every row can be driven through.
    this.freeLane = Math.min(2, Math.max(0, this.freeLane + pick([-1, 0, 1])));
    const free = LANES[this.freeLane];
    const others = LANES.filter(x => x !== free);

    const busy = this.setpieces.active?.rows ? this.setpieces.active : null;
    // Long rows (forks reach furthest) have to stop well short of a tunnel mouth.
    const tunnel = tunnelAt(this.route, dist - z, FORK_LENGTH + 24, 20);
    // Before a giant, a wave or a collapse only coins and zombies are laid, so the road is already clear when it shows up.
    const calm = this.setpieces.due && ['rex', 'yeti', 'tsunami', 'avalanche', 'collapse'].includes(this.setpieces.dueEvent);
    const toShelter = calm && this.setpieces.dueLane !== undefined;
    const table = Object.entries(tunnel ? TUNNEL_ROWS : busy ? busy.rows : calm ? { coins: 3, husks: 1 } : ROWS[place]);
    let roll = Math.random() * table.reduce((sum, row) => sum + row[1], 0);
    let kind = table.find(row => (roll -= row[1]) <= 0)?.[0] ?? 'coins';
    if (kind === 'supply' && Math.random() > R.supplyOdds(dist)) kind = 'coins';
    if (!busy && !tunnel && this.opened !== this.ahead) {
      this.opened = this.ahead;
      kind = SIGNATURE[place] ?? kind;
    }
    if (kind === 'fork' && this.setpieces.due) kind = 'coins';
    if (kind === 'breach' && this.setpieces.due) kind = 'coins';
    if (kind === 'leapers' && Math.random() > R.latcherOdds(dist)) kind = 'husks';
    // Holes in the road come well apart.
    if ((kind === 'gap' || kind === 'crack') && !busy) {
      if (dist - (this.lastHole ?? -1e9) < 160) kind = 'block';
      else this.lastHole = dist;
    }

    if (kind === 'block') {
      const blocked = Math.random() < R.squeeze(dist) ? others : [pick(others)];
      for (const x of blocked) this.spawn(Math.random() < 0.6 ? 'wreck' : 'rock', x + rand(-0.4, 0.4), z + rand(-2, 2));
      if (Math.random() < 0.7) this.coinLine(free, z + 4, 5);
    } else if (kind === 'husks') {
      this.husks(z, Math.round(rand(2, 4 + d * 3 + Math.min(4, dist / 3000))));
    } else if (kind === 'thrower') {
      const side = pick([-1, 1]);
      this.spawn('thrower', side * rand(5.6, 6.3), z);
      if (Math.random() < d) this.spawn('thrower', -side * rand(5.6, 6.3), z - 10);
      this.coinLine(free, z + 2, 4);
    } else if (kind === 'coins') {
      this.coinLine(busy?.freeX ?? (toShelter ? this.setpieces.dueLane : pick(LANES)), z, 6);
    } else if (kind === 'drums') {
      const x = pick(others);
      this.spawn('drum', x - 0.7, z);
      this.spawn('drum', x + 0.7, z - 1.5);
      this.husks(z - 3, 2);
    } else if (kind === 'rockfall') {
      others.forEach((x, i) => this.spawn('rock', x, z + i * 6, { fall: rand(45, 65) }));
    } else if (kind === 'gap' || kind === 'crack') {
      // Holes in the road; in a quake they tear open as you get close.
      const lanes = Math.random() < d ? others : [pick(others)];
      for (const x of lanes) this.spawn('gap', x, z, { width: 3.8, length: 7, opening: kind === 'crack' });
      this.coinLine(free, z + 3, 4);
    } else if (kind === 'leapers') {
      // Zombies that leap at the truck, with a few ordinary ones for cover.
      this.spawn('latcher', rand(-4.6, 4.6), z);
      this.husks(z - 4, 2);
    } else if (kind === 'lava') {
      this.lavaRow(z, free, run);
    } else if (kind === 'breach') {
      this.spawn('breach', 0, z, { holeX: free });
      this.coinLine(free, z + 6, 5);
    } else if (kind === 'fork') {
      this.fork(z, place);
    } else if (kind === 'roller') {
      const side = pick([-1, 1]);
      this.sweep(kind, side * 10, z);
      if (Math.random() < d) this.sweep(kind, -side * 13, z - 14);
    } else {
      this.spawn(Math.random() < 0.5 ? 'repair' : 'crate', free, z);
      this.husks(z - 6, 2);
    }
    // Further out even the clear lane is guarded: shoot, jump or take the hit.
    if (!busy && kind === 'block' && Math.random() < Math.min(0.7, (dist - 3000) / 9000)) this.husk(free, z - 6);
    return kind;
  }

  // Lava across the road needs a ramp or a saved jump.
  lavaRow(z, free, run) {
    if (Math.random() < 0.25) {
      for (const x of LANES.filter(l => l !== free)) this.spawn('lava', x, z, { width: 3.9, length: 9 });
      this.coinLine(free, z + 4, 5);
      return;
    }
    const needsJump = run.jumps > 0 && Math.random() < 0.35;
    this.spawn('lava', 0, z - 1, { width: 12.6, length: 7 });
    if (needsJump) {
      this.toast('Lava ahead: jump it!');
    } else {
      this.spawn('ramp', free, z + 8, { width: 4.4 });
      [2.4, 3.4, 3.8, 3.4, 2.4].forEach((y, i) => this.spawn('coin', free, z + 3 - i * 3, { y }));
    }
  }

  fire(x, y, z, targetX = x, targetZ = z - 40, owner = null) {
    const mesh = part(this.scene, geo.box, glow(0xffe066), 0.22, 0.22, 1.6, x, y, z);
    const travel = Math.max(0.05, (z - targetZ) / 120);
    this.shells.push({ mesh, x, z, vx: (targetX - x) / travel, life: 1.2, owner });
  }

  // Something thrown at where the truck is about to be. It lands on the marked spot.
  lob(from, truck, speed, { kind = 'rubble', spread = 2.2, time = 1.15 } = {}) {
    const targetX = THREE.MathUtils.clamp(truck.x + rand(-spread, spread), -5, 5);
    const mesh = E.makeThrown(kind);
    mesh.position.copy(from);
    mesh.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(mesh);
    this.lobs.push({ mesh, from: from.clone(), targetX, t: 0, time, kind });
    this.sfx('throw');
  }

  // The truck a zombie or a thrower has its eye on: the one nearest across the road.
  nearestTruck(e) {
    const riders = this.riders;
    if (riders.length < 2) return riders[0].truck;
    return Math.abs(riders[1].truck.x - e.x) < Math.abs(riders[0].truck.x - e.x) ? riders[1].truck : riders[0].truck;
  }

  updateLobs(dt, speed, run, truck) {
    for (const l of this.lobs) {
      l.t += dt;
      l.from.z += speed * dt;
      const k = Math.min(1, l.t / l.time);
      l.mesh.position.set(
        THREE.MathUtils.lerp(l.from.x, l.targetX, k),
        THREE.MathUtils.lerp(l.from.y, 0.8, k) + Math.sin(Math.PI * k) * 3.2,
        THREE.MathUtils.lerp(l.from.z, 0, k),
      );
      l.mesh.rotation.x += dt * 7;
      l.mesh.rotation.z += dt * 4;
      if (k < 1) continue;
      l.done = true;
      this.scene.remove(l.mesh);
      for (const r of this.riders) {
        if (Math.abs(r.truck.x - l.targetX) < 1.7 && r.truck.y < (r.truck.ground ?? 0) + 1.8) {
          // How hard it lands is down to luck.
          const before = r.run.hp;
          if (this.hurt(r.run, r.truck, 'thrown', rand(0.6, 1.4)) && this.riders.length === 1) this.toast(`Hit!  -${before - r.run.hp}`);
        }
      }
      this.burst(l.targetX, 0.6, 0, l.kind === 'ice' ? 0xcfeaff : 0xffb060, 10, 7);
    }
    this.lobs = this.lobs.filter(l => !l.done);
  }

  burst(x, y, z, color, count = 10, power = 9) {
    for (let i = 0; i < count; i++) this.fx.emit('spark', x, y, z, { speed: power, color });
    for (let i = 0; i < count / 5; i++) this.fx.emit('haze', x, y, z, { spread: 0.6, speed: 1.5 });
    for (let i = 0; i < count / 3 && this.debris.length < 120; i++) {
      const s = rand(0.1, 0.4);
      const mesh = part(this.scene, geo.rock, mat(pick(CHUNK)), s, s, s, x, y, z);
      this.debris.push({
        mesh, life: rand(0.5, 1),
        v: new THREE.Vector3(rand(-1, 1) * power, rand(0.3, 1.2) * power, rand(-1, 1) * power),
        spin: new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)),
      });
    }
  }

  // Throws a destroyed object's model into the air.
  fling(entity, side) {
    this.debris.push({
      mesh: entity.mesh,
      v: new THREE.Vector3(side * rand(5, 12), rand(7, 13), rand(-14, -4)),
      spin: new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)),
      life: 1.0,
    });
  }

  // Takes a model out of the scene and frees what only it was using.
  discard(object) {
    object.traverse(o => {
      if (o.userData.own) o.geometry.dispose();
      if (o.isSkinnedMesh) o.skeleton.dispose();
    });
    this.scene.remove(object);
  }

  remove(entity) {
    entity.alive = false;
    this.discard(entity.mesh);
  }

  // Every kill is a show: it goes flying, there is goo in the air and on the road, and a word to shout.
  killHusk(entity, run, byTruck) {
    entity.alive = false;
    R.killHusk(run, byTruck);
    this.fling(entity, Math.sign(entity.x) || 1);
    if (byTruck) {
      const d = this.debris.at(-1);
      d.v.y *= 1.35;
      d.v.z -= 6;
      d.spin.multiplyScalar(1.6);
    }
    const steel = entity.armoured;
    this.burst(entity.x, 1.1, entity.z, steel ? 0xffd890 : 0x86b52e, steel ? 14 : 20, 8);
    for (let i = 0; i < 6; i++) this.fx.emit('dust', entity.x, 1, entity.z, { color: 0x86b52e, spread: 0.9, scale: 1.4, life: 0.8 });
    this.splat(entity.x, entity.z, 0x86b52e);
    this.sfx(steel ? 'clang' : 'squish');
    this.shake = Math.max(this.shake, byTruck ? 0.25 : 0.1);
    this.combo = this.comboT < 1.3 ? this.combo + 1 : 1;
    this.comboT = 0;
    let text, cls;
    if (this.combo >= 3) {
      text = this.combo >= 6 ? `MEGA KILL x${this.combo}!` : `COMBO x${this.combo}!`;
      cls = 'combo';
    } else if (steel) {
      text = pick(STEEL_KILLS);
      cls = 'steel';
    } else if (byTruck) {
      text = pick(ROAD_KILLS);
      cls = 'splat';
    } else {
      text = pick(SHOT_KILLS);
      cls = 'shot';
    }
    this.pop?.(entity.x, 1.8, entity.z, text, cls);
  }

  // A plate torn off an armoured zombie spins away.
  scrap(entity) {
    const piece = new THREE.Mesh(SCRAP_GEO, SCRAP_MAT);
    piece.scale.set(rand(0.6, 1.1), rand(0.4, 0.8), 1);
    piece.position.set(entity.x, 1.3, entity.z);
    this.scene.add(piece);
    this.debris.push({
      mesh: piece,
      v: new THREE.Vector3(rand(-6, 6), rand(6, 10), rand(-6, 3)),
      spin: new THREE.Vector3(rand(-12, 12), rand(-12, 12), rand(-12, 12)),
      life: 1.1,
    });
    this.fx.emit('spark', entity.x, 1.4, entity.z, { spread: 0.5, speed: 3, scale: 1.2 });
  }

  // A green smear left on the road, scrolling away behind.
  splat(x, z, color) {
    if (z > 4 || z < -90) return;
    const material = new THREE.MeshBasicMaterial({
      map: textures().soft, color, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const mesh = new THREE.Mesh(SPLAT_GEO, material);
    const s = rand(1.6, 2.8);
    mesh.rotation.set(-Math.PI / 2, 0, rand(0, 6));
    mesh.scale.set(s * rand(0.8, 1.3), s, 1);
    mesh.position.set(x, 0.04, z);
    this.scene.add(mesh);
    this.splats.push({ mesh, material, life: 6 });
    if (this.splats.length > 20) this.dropSplat(this.splats.shift());
  }

  dropSplat(s) {
    this.scene.remove(s.mesh);
    s.material.dispose();
  }

  // A latcher has hold of the roof.
  latchOn(e, truck, run) {
    e.alive = false;
    this.scene.remove(e.mesh);
    truck.latchOn(e.mesh, R.shakeFlips(run.dist));
    this.shake = Math.max(this.shake, 0.5);
    this.sfx('growl');
    this.burst(truck.x, 1.6, 0, 0xc84a2a, 8, 5);
    this.pop?.(truck.x, 2.8, 0, 'LATCHED!', 'warn');
  }

  // Thrown clear, to the side the driver swerved from.
  shakeOffLatcher(truck, run) {
    const L = truck.latch;
    if (!L) return;
    const side = L.dir || 1;
    this.scene.attach(L.mesh);
    truck.latch = null;
    this.debris.push({
      mesh: L.mesh,
      v: new THREE.Vector3(side * rand(7, 11), rand(9, 13), rand(-12, -6)),
      spin: new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-12, 12)),
      life: 1.3,
    });
    R.killHusk(run, false);
    const p = L.mesh.position;
    this.burst(p.x, p.y, p.z, 0x86b52e, 18, 9);
    this.shake = Math.max(this.shake, 0.3);
    this.pop?.(p.x, p.y + 0.8, p.z, 'GET OFF!', 'combo');
  }

  explode(x, z, run, truck, exclude) {
    this.fireball(x, z, 1);
    this.burst(x, 1, z, 0xffa030, 24, 13);
    this.shake = Math.max(this.shake, 0.5);
    this.sfx('boom');
    for (const e of this.entities) {
      if (!e.alive || e === exclude || Math.hypot(e.x - x, e.z - z) > 5) continue;
      if (e.type === 'husk' || e.type === 'thrower' || e.type === 'latcher') this.killHusk(e, run, false);
      else if (e.type === 'wreck') { e.alive = false; this.fling(e, Math.sign(e.x - x) || 1); }
    }
  }

  fireball(x, z, size) {
    this.fx.emit('flash', x, 1.2, z, { scale: size });
    for (let i = 0; i < 14 * size; i++) this.fx.emit('fire', x, 1, z, { spread: 1.2, speed: 4, scale: 1.5 });
    for (let i = 0; i < 10 * size; i++) this.fx.emit('smoke', x, 1.4, z, { spread: 1.4, speed: 2 });
  }

  // A shell or turret round destroys an obstacle.
  blast(entity, run, truck) {
    if (entity.hp > 1) {
      entity.hp -= 1;
      this.burst(entity.x, 1.4, entity.z, entity.armoured ? 0xffe08a : 0x8a0c06, 9, 6);
      this.sfx(entity.armoured ? 'clang' : 'splat');
      this.pop?.(entity.x, 2.1, entity.z, 'CLANG!', 'steel');
      if (entity.armoured && E.shedArmour(entity.mesh, entity.hp, entity.maxHp)) this.scrap(entity);
      return;
    }
    if (entity.type === 'husk' || entity.type === 'thrower' || entity.type === 'latcher') {
      this.killHusk(entity, run, false);
      return;
    }
    run.wrecks += 1;
    this.remove(entity);
    if (entity.type === 'drum') {
      this.explode(entity.x, entity.z, run, truck, entity);
    } else {
      if (entity.type === 'wreck') this.fireball(entity.x, entity.z, 0.8);
      this.burst(entity.x, 1, entity.z, entity.type === 'roller' ? 0xe8f4ff : 0xffb050, 16, 10);
      this.sfx('boom');
    }
  }

  hurt(run, truck, kind, luck = 1) {
    if (R.FATAL[kind]) return this.kill(run, R.FATAL[kind]);
    if (truck.invuln > 0) return false;
    R.damage(run, Math.round(R.impactDamage(kind, run.dist, run) * luck));
    truck.invuln = 0.9;
    this.shake = Math.max(this.shake, 0.7);
    this.sfx('hit');
    return true;
  }

  // Ends the run outright. `god` is only ever set by the test hook.
  kill(run, cause) {
    if (this.god || run.over) return false;
    R.wreck(run, cause);
    this.shake = 1;
    this.sfx('hit');
    this.toast(cause);
    return true;
  }

  // Takes away whatever matches, so a disaster never arrives with the road already blocked.
  sweepAway(test) {
    for (const e of this.entities) if (e.alive && test(e)) this.remove(e);
    this.pruneAirCoins();
    this.entities = this.entities.filter(e => e.alive);
  }

  // Height of a raised slab at a point across the road, level with the truck.
  deckHeight(deck, x) {
    const along = deck.z + deck.hd; // how far the truck is past the near end
    if (Math.abs(x - deck.x) > deck.hw || along < 0 || along > deck.hd * 2) return 0;
    return deck.h * Math.min(1, along / deck.slope, (deck.hd * 2 - along) / deck.slope);
  }

  groundAt(x) {
    let ground = 0;
    for (const e of this.entities) if (e.type === 'deck') ground = Math.max(ground, this.deckHeight(e, x));
    return ground;
  }

  inShed(shed, truck) {
    const along = shed.z + shed.hd;
    return along > 0 && along < shed.hd * 2 && Math.abs(truck.x - shed.x) < SHED_HALF;
  }

  // Stops the truck driving into the side of a raised slab or through a shelter's wall.
  blockSides(truck) {
    for (const e of this.entities) {
      if (e.type === 'deck' && truck.y < this.deckHeight(e, truck.x) - 0.9) {
        truck.x = e.x + Math.sign(truck.x - e.x || 1) * (e.hw + 0.02);
        truck.vx = 0;
      } else if (e.type === 'shed') {
        const along = e.z + e.hd;
        const off = truck.x - e.x;
        if (along < 0 || along > e.hd * 2 || Math.abs(off) > 3) continue;
        const wall = this.shedSide?.get(e);
        // Which side of the wall the truck was on when it drew level decides where it stays.
        const inside = wall ?? Math.abs(off) < SHED_HALF + 0.3;
        (this.shedSide ??= new Map()).set(e, inside);
        if (inside && Math.abs(off) > 0.75) truck.x = e.x + Math.sign(off) * 0.75;
        else if (!inside && Math.abs(off) < 3) truck.x = e.x + Math.sign(off || 1) * 3;
        else continue;
        truck.vx = 0;
      }
    }
  }

  // Caught in the open by a wall of water or snow.
  swamp(run, truck) {
    R.damage(run, R.swampDamage(run));
    truck.invuln = 1.2;
    this.shake = 1;
    this.sfx('hit');
    if (run.over) run.cause = 'Swept away';
    else this.toast('The sealed cab held. Barely.');
  }

  touches(e, truck) {
    if (e.type === 'deck' || e.type === 'shed') return false;
    // Flat hazards only count when the middle of the truck is over them; solid things use its full size.
    const flat = e.type === 'gap' || e.type === 'lava' || e.type === 'channel';
    const [wide, deep] = flat ? [0.2, 0] : [0.95, 1.8];
    return Math.abs(e.x - truck.x) < e.hw + wide && Math.abs(e.z) < e.hd + deep;
  }

  collide(e, run, truck) {
    const side = Math.sign(e.x - truck.x) || 1;
    switch (e.type) {
      case 'coin':
        if (Math.abs(truck.y + 1.2 - e.y) > 1.7) return;
        run.coins += 1;
        this.burst(e.x, e.y, e.z, 0xffd447, 3, 3);
        this.sfx('coin');
        this.remove(e);
        return;
      case 'repair':
      case 'crate':
        if (Math.abs(truck.y + 1 - e.y) > 2.2) return;
        if (e.type === 'repair') {
          R.heal(run, 20);
          this.toast('Hull repaired');
        } else {
          R.resupply(run);
          this.toast('Resupplied');
        }
        this.sfx('pickup');
        this.remove(e);
        return;
      case 'husk':
        if (truck.y >= 1.3) return;
        // Flesh and bone make a mess, not a dent. Armour plate does dent the truck; a bull bar softens it.
        if (e.armoured) {
          const before = run.hp;
          if (this.hurt(run, truck, 'armoured')) this.toast(`Armoured zombie!  -${before - run.hp}`);
        }
        this.killHusk(e, run, true);
        return;
      case 'thrower':
        if (truck.y >= 1.3) return;
        this.hurt(run, truck, 'thrower');
        this.killHusk(e, run, true);
        return;
      case 'latcher':
        // Jump it and it misses. Otherwise it is on the roof, unless one already is.
        if (truck.y >= 1.3 || run.over) return;
        if (truck.latch) this.killHusk(e, run, true);
        else this.latchOn(e, truck, run);
        return;
      case 'ramp':
        // Also catches a truck coming down from a jump, so it cannot drop past the ramp into trouble.
        if (truck.y < 1.2 && !e.hit) {
          e.hit = true;
          truck.launch(13);
          run.airtimes += 1;
          this.sfx('jump');
        }
        return;
      case 'gap':
      case 'lava':
        if (truck.y > 0.2 || truck.vy > 0 || e.hit) return;
        e.hit = true;
        if (this.hurt(run, truck, e.type)) truck.launch(8);
        this.burst(truck.x, 0.5, 0, 0xff8a30, 14, 8);
        return;
      case 'channel':
        if (truck.y > 0.2 || truck.vy > 0) return;
        this.hurt(run, truck, 'channel');
        if (run.over) return;
        // Only a test run survives it: bounce into the middle of a road, on top of it if that side is raised.
        truck.x = (truck.x >= 0 ? 1 : -1) * 3.7;
        truck.vx = 0;
        truck.y = Math.max(truck.y, this.groundAt(truck.x));
        truck.launch(6);
        return;
      case 'breach':
        if (e.hit || Math.abs(truck.x - e.holeX) < 1.3) return;
        e.hit = true;
        this.hurt(run, truck, 'breach');
        this.burst(truck.x, 1.5, -1, 0xd8c8b0, 24, 11);
        // A wreck stays where it hit; a survivor (test runs only) is put through the gap.
        if (!run.over) truck.x = e.holeX;
        return;
      default: {
        if (truck.y > e.h * 0.7 || e.hit) return;
        e.hit = true;
        this.hurt(run, truck, e.type);
        if (e.type === 'fallen') {
          this.burst(truck.x, 1.2, -1, 0xd8c8b0, 18, 9);
          return;
        }
        this.remove(e);
        if (e.type === 'drum') {
          this.explode(e.x, e.z, run, truck, e);
        } else {
          this.scene.add(e.mesh);
          this.fling(e, side);
          this.burst(e.x, 1, 0, 0xffb060, 12, 8);
        }
      }
    }
  }

  autoTurret(dt, run, truck) {
    this.turretTimer -= dt;
    if (this.turretTimer > 0) return;
    const target = this.entities
      .filter(e => e.alive && !e.fall && SHOOTABLE.includes(e.type) && e.z < -8 && e.z > -55 && Math.abs(e.x - truck.x) < 3.5)
      .sort((a, b) => b.z - a.z)[0];
    if (!target) return;
    this.turretTimer = 2.2;
    this.fire(truck.x + 0.75, truck.y + 2.3, -1, target.x, target.z);
    this.sfx('shot');
  }

  groan(e) {
    const now = performance.now();
    if (now < (this.groanAt ?? 0)) return;
    this.groanAt = now + 700;
    this.sfx('zombie', { gain: THREE.MathUtils.clamp((46 + e.z) / 30, 0.25, 1), pan: e.x / 6 });
  }

  // A hunched, lurching walk: knees bent, back bowed, head up on the prey, both arms stretched out to grab.
  shamble(walk) {
    const p = walk.phase;
    const bow = 0.42 * walk.lurch;
    walk.hips.rotation.x = bow + Math.sin(p * 2) * 0.035;
    walk.chest.rotation.x = 0.2;
    walk.head.rotation.x = -0.55 + Math.sin(p) * 0.05;
    walk.head.rotation.z = Math.sin(p * 0.5) * 0.14;
    walk.body.position.y = -0.14;
    walk.legs.forEach((leg, i) => { leg.rotation.x = -bow - 0.35 + Math.sin(p + i * Math.PI) * 0.45; });
    walk.shins.forEach((shin, i) => { shin.rotation.x = 0.7 + Math.max(0, -Math.cos(p + i * Math.PI)) * 0.7; });
    // The arms are held out in front whatever the stoop, hands clutching at the air.
    walk.arms.forEach((arm, i) => { arm.rotation.x = -1.45 - bow - 0.2 + walk.reach + Math.sin(p * 0.7 + i * 2) * 0.1; });
    walk.fores.forEach((fore, i) => { fore.rotation.x = 1.3 + Math.sin(p * 1.4 + i * 2) * 0.15; });
  }

  animate(e, dt, speed, truck) {
    if (e.type === 'husk' || e.type === 'thrower' || e.type === 'latcher') {
      const walk = e.mesh.userData.walk;
      // The ordinary dead groan as the truck comes up on them, not all at once.
      if (e.type === 'husk' && e.z > -42 && e.z < -4 && Math.random() < dt * 0.15) this.groan(e);
      // The dead shamble at the truck: they edge sideways into its lane, slowly enough that a swerve still beats them.
      if (e.type !== 'thrower' && e.z > -60) {
        const homing = THREE.MathUtils.clamp(truck.x - e.x, -1, 1) * 0.6 + e.drift * 0.15;
        e.x = THREE.MathUtils.clamp(e.x + homing * dt, -5.5, 5.5);
      }
      // Pure luck: only some of them notice the truck and go for it.
      if (e.type === 'latcher' && e.keen === undefined) e.keen = Math.random() < 0.65;
      if (e.type === 'latcher' && e.keen && e.z > -20 && e.z < 3 && truck.y < 1.3 && !truck.latch) {
        // It sees the truck and leaps for it.
        if (!e.lunge) {
          e.lunge = true;
          this.sfx('growl');
        }
        const dx = truck.x - e.x;
        e.x += Math.sign(dx) * Math.min(Math.abs(dx), 4.6 * dt);
      }
      // They walk: on top of the road rolling past they keep coming at the truck, and turn to face the way they are going.
      const stride = e.type === 'latcher' ? 3.2 : e.type === 'thrower' ? 0 : 1.7;
      e.z += stride * dt;
      if (stride) {
        const sideways = e.lastX === undefined ? 0 : (e.x - e.lastX) / Math.max(dt, 1e-3);
        const want = Math.atan2(sideways, stride);
        e.mesh.rotation.y += (want - e.mesh.rotation.y) * Math.min(1, dt * 9);
      }
      e.lastX = e.x;
      // One full leg cycle per two strides of about 0.75 m.
      walk.phase += dt * (stride ? Math.max(4.5, stride * 2.6) * 1.35 : 6);
      const moving = e.type === 'thrower' ? 0 : 1;
      if (walk.hips && moving) {
        this.shamble(walk);
      } else {
        walk.legs.forEach((leg, i) => { leg.rotation.x = Math.sin(walk.phase + i * Math.PI) * 0.55 * moving; });
        walk.shins?.forEach((shin, i) => { shin.rotation.x = Math.max(0, -Math.cos(walk.phase + i * Math.PI)) * 0.8 * moving; });
        walk.arms.forEach((arm, i) => { arm.rotation.z = Math.sin(walk.phase * 0.7 + i * 2) * 0.15; });
        e.mesh.rotation.z = Math.sin(walk.phase * 0.5) * 0.1 * moving;
      }
      if (e.type === 'thrower') this.windUp(e, dt, speed, truck);
    } else if (e.type === 'lava') {
      // Embers pop off the melt and a shimmer of heat rises from it.
      if (e.z > -80 && Math.random() < dt * 9) this.fx.emit('spark', e.x + rand(-e.hw, e.hw), 0.2, e.z + rand(-e.hd, e.hd), { speed: 7, scale: 0.7, spread: 0.1 });
      if (e.z > -80 && Math.random() < dt * 3) this.fx.emit('haze', e.x + rand(-e.hw, e.hw), 0.4, e.z + rand(-e.hd, e.hd), { color: 0x8a3a18, scale: 0.9, life: 1.0 });
    } else if (e.type === 'coin') {
      e.mesh.rotation.y += dt * 5;
    } else if (e.type === 'repair' || e.type === 'crate') {
      e.mesh.rotation.y += dt * 2;
    } else if (e.type === 'gap') {
      if (e.opening) {
        const open = THREE.MathUtils.clamp((e.z + 90) / 45, 0.06, 1);
        if (open > 0.1 && open < 0.95) this.shake = Math.max(this.shake, 0.3);
        e.mesh.scale.x = open;
        e.hw = e.opening * open;
      }
      if (Math.random() < dt * 4) this.fx.emit(this.leg.place === 'frost' ? 'dust' : 'smoke', e.x, 0.3, e.z, { spread: e.hw * 0.5, scale: 0.8 });
    } else if (e.type === 'roller' && e.vx && e.z > -speed * SWEEP_TIME) {
      e.x += e.vx * dt;
      e.ball.rotation.z -= (e.vx * dt) / 1.3;
      if (Math.random() < dt * 14) this.fx.emit('dust', e.x, 0.3, e.z, { color: 0xe8f2f8, spread: 0.8 });
    }
  }

  // A thrower raises its arm, then lets fly.
  windUp(e, dt, speed, truck) {
    // Nobody throws into a tunnel from outside it.
    const inRange = e.z > -speed * 1.9 && e.z < -18 && !tunnelAt(this.route, this.now, speed * 1.2, 0);
    if (!e.thrown && inRange) e.wind += dt;
    const arm = e.mesh.userData.walk.arms[1];
    if (!e.thrown) {
      arm.rotation.x = -Math.min(1, e.wind / 0.45) * 2.7;
      if (e.wind > 0.45) {
        e.thrown = true;
        const from = new THREE.Vector3(e.x, 2.3, e.z);
        this.lob(from, truck, speed, { kind: Math.random() < 0.3 ? 'can' : this.leg.place === 'frost' ? 'ice' : 'rubble' });
      }
    } else {
      arm.rotation.x += (-0.6 - arm.rotation.x) * Math.min(1, dt * 14);
    }
  }

  // `rival` is a second truck sharing the road (versus mode): {truck, run}. Everything on the road can hurt either of them.
  update(dt, speed, run, truck, playing, rival = null) {
    const move = speed * dt;
    this.riders = rival ? [{ run, truck }, rival] : [{ run, truck }];
    this.clock += dt;
    this.now = run?.dist ?? 0;
    this.leg = legAt(this.route, this.now);

    for (const group of this.segments) {
      group.position.z += move;
      if (group.position.z > 40) {
        group.position.z -= SEG_LENGTH * SEG_COUNT;
        this.dress(group, run?.dist ?? 0, true);
      }
    }
    pumpScenery();
    animateScenery(dt);
    flowLava(dt, move);
    flowWater(dt, move);
    this.burn(dt);
    this.fx.update(dt, move);
    this.updateDebris(dt, move);
    this.comboT += dt;
    // Eyes and visors burn brighter the darker it gets.
    this.eyeGlow += (((this.leg.night ? 2.6 : 1) - this.eyeGlow) * Math.min(1, dt * 2));
    setGlow(this.eyeGlow);
    for (const s of this.splats) {
      s.mesh.position.z += move;
      s.life -= dt;
      s.material.opacity = 0.8 * Math.min(1, s.life / 2);
    }
    for (const s of this.splats.filter(s => s.life <= 0 || s.mesh.position.z > 14)) this.dropSplat(s);
    this.splats = this.splats.filter(s => s.life > 0 && s.mesh.position.z <= 14);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    if (!playing) return;
    // `playing` is 'dying' while a wrecked truck coasts to a stop: everything keeps moving with the road,
    // but nothing new appears and nothing can be hit.
    const live = playing === true;

    // The ground keeps shaking along the fault line.
    if (live && this.leg.place === 'quake') {
      this.quakeTimer -= dt;
      if (this.quakeTimer <= 0) {
        this.quakeTimer = rand(3, 6);
        this.shake = 0.9;
        this.sfx('rumble');
      }
    }

    if (live) this.untilRow -= move;
    if (live && this.untilRow <= 0) {
      const kind = this.spawnRow(run.dist, run);
      // Row spacing is measured in seconds, tightening as the run goes on.
      this.untilRow += speed * R.rowSeconds(run.dist) + 5;
      // Ramp launches fly far and forks are long, so leave room after them.
      if (kind === 'lava') this.untilRow += speed * 0.8;
      if (kind === 'fork') this.untilRow += FORK_LENGTH + 8;
    }

    this.setpieces.update(dt, speed, run, truck);
    for (const r of this.riders) this.blockSides(r.truck);
    this.updateLobs(dt, speed, run, truck);
    for (const e of this.entities) {
      if (!e.alive) continue;
      e.z += move;
      this.animate(e, dt, speed, this.nearestTruck(e));
      if (e.type !== 'fallen') e.mesh.position.x = e.x;
      e.mesh.position.z = e.z;

      if (e.fall) {
        // Falling rocks drop as they approach; the ring shows where they will land.
        const height = Math.max(0, (-e.z - e.fall) * 0.55);
        e.mesh.position.y = height;
        if (height === 0) {
          e.fall = 0;
          this.burst(e.x, 0.3, e.z, 0xd0a070, 10, 6);
          for (let i = 0; i < 6; i++) this.fx.emit('dust', e.x, 0.4, e.z, { spread: 1.5 });
          this.sfx('thud');
          this.shake = Math.max(this.shake, 0.25);
        }
      }

      if (e.z - e.hd > 16) {
        this.remove(e);
      } else if (live && !e.fall) {
        for (const r of this.riders) {
          if (e.alive && this.touches(e, r.truck)) this.collide(e, r.run, r.truck);
        }
      }
    }

    if (live && truck.turretPod.visible) this.autoTurret(dt, run, truck);
    this.updateShells(dt, move, run, truck);
    this.entities = this.entities.filter(e => e.alive);
  }

  updateShells(dt, move, run, truck) {
    for (const s of this.shells) {
      const from = s.z;
      s.life -= dt;
      s.z -= 120 * dt;
      s.x += s.vx * dt;
      s.mesh.position.x = s.x;
      s.mesh.position.z = s.z;
      // Check the whole distance covered this frame so fast shells cannot skip past things.
      const hit = this.entities
        .filter(e => e.alive && !e.fall && SHOOTABLE.includes(e.type)
          && Math.abs(e.x - s.x) < e.hw + 0.35 && e.z + e.hd >= s.z && e.z - e.hd <= from + move)
        .sort((a, b) => b.z - a.z)[0];
      if (hit) {
        this.blast(hit, s.owner?.run ?? run, s.owner?.truck ?? truck);
        s.life = 0;
      }
      if (s.life <= 0 || s.z < -150) this.scene.remove(s.mesh);
    }
    this.shells = this.shells.filter(s => s.life > 0 && s.z >= -150);
  }

  // Flickers every fire, gives off smoke and lights the closest ones.
  burn(dt) {
    const near = [];
    const visit = (holder) => {
      for (const f of holder.userData.fires ?? []) {
        const x = holder.position.x + f.x, z = holder.position.z + f.z;
        f.flames.forEach((s, i) => {
          const wobble = 0.82 + 0.18 * Math.sin(this.clock * (13 + i * 5) + f.x * 7 + i) + rand(-0.08, 0.08);
          const size = f.size * [1, 0.65, 0.3][i] * wobble;
          s.scale.set(size, size * 1.45, 1);
        });
        if (z < 8 && z > -90 && Math.random() < dt * 2.2) this.fx.emit('smoke', x, f.y + f.size * 0.6, z, { scale: f.size * 0.5 });
        if (z < 6 && z > -70) near.push({ x, y: f.y, z, size: f.size, rank: z * z + x * x });
      }
    };
    this.segments.forEach(visit);
    for (const e of this.entities) visit(e.mesh);
    near.sort((a, b) => a.rank - b.rank);
    this.fireLights.forEach((light, i) => {
      const f = near[i];
      light.intensity = f ? f.size * (11 + Math.sin(this.clock * 17 + i * 3) * 3) : 0;
      if (f) light.position.set(f.x * 0.92, f.y + 0.6, f.z);
    });
  }

  updateDebris(dt, move) {
    for (const d of this.debris) {
      d.life -= dt;
      d.v.y -= 28 * dt;
      d.mesh.position.addScaledVector(d.v, dt);
      d.mesh.position.z += move;
      if (d.spin) {
        d.mesh.rotation.x += d.spin.x * dt;
        d.mesh.rotation.y += d.spin.y * dt;
        d.mesh.rotation.z += d.spin.z * dt;
      }
      if (d.life <= 0 || d.mesh.position.y < -1) {
        d.life = 0;
        this.discard(d.mesh);
      }
    }
    this.debris = this.debris.filter(d => d.life > 0);
  }
}
