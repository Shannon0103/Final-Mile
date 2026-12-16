// Game loop, states and input.
import * as THREE from 'three';
import * as R from './rules.js';
import { Truck } from './entities.js';
import { World } from './world.js';
import { Sky } from './sky.js';
import { PLACES, NIGHTS, CAUSES, buildRoute, legIndex, legAt, lookAt, tunnelAt, TUNNEL_HALF } from './stages.js';
import { loadModels, model } from './models.js';
import { createGraphics } from './graphics.js';
import { createAudio } from './audio.js';
import { createUI } from './ui.js';
import { textures } from './textures.js';
import { decorate, decorateTunnel } from './scenery.js';
import { createTrailer } from './trailer.js';
import { createPilot } from './pilot.js';

const rand = (a, b) => a + Math.random() * (b - a);
const debug = new URLSearchParams(location.search).has('debug');
const filming = new URLSearchParams(location.search).has('trailer');
let director = null; // the trailer's camera and autopilot, when filming

// Test runs (?debug) keep no save, so they cannot touch the player's progress.
const storage = (() => {
  const none = { getItem: () => null, setItem: () => {} };
  if (debug || filming) return none;
  try { return window.localStorage; } catch { return none; }
})();
const save = R.loadSave(storage);
const persist = () => R.writeSave(storage, save);

const gfx = createGraphics(document.getElementById('game'));
const { scene, camera } = gfx;
const popAt = new THREE.Vector3();

const audio = createAudio();
audio.setMuted(save.muted);
const ui = createUI({
  play: startRun,
  garage: openGarage,
  missions: openMissions,
  title: openTitle,
  resume,
  // The round buttons on screen do what their keys do.
  pause() {
    if (state === 'play') pause();
    else if (state === 'pause') resume();
  },
  jump() { if (state === 'play') jump(); },
  fire() { if (state === 'play') shoot(); },
  quit() {
    if (vs) openTitle();
    else endRun();
  },
  // Banks what this run earned, then sets off afresh.
  restart() {
    if (vs) return startVersus(vs.mode);
    endRun();
    startRun();
  },
  versus: openVersus,
  vs: startVersus,
  vsagain() { startVersus(vs?.mode ?? 'cpu'); },
  vslevel(level) {
    versusLevel = level;
    ui.versusMenu(level);
  },
  reset: resetGame,
  mute: toggleMute,
  quality: toggleQuality,
  buy(id) {
    if (R.buy(save, id).ok) {
      audio.sfx('reward');
      persist();
      truck.reset(save.levels);
      ui.garage(save);
    }
  },
});
const truck = new Truck(scene);
// The second truck, for versus mode. It has no headlamp of its own: another light would make every material recompile.
const truck2 = new Truck(scene);
truck2.group.remove(truck2.lamp, truck2.lamp.target);
truck2.tint(0x3f7fb8, 0x0a1a2c);
truck2.group.visible = false;
const world = new World(scene, (name, opt) => audio.sfx(name, opt), text => ui.toast(text));
// Words that burst out where something dies, put on the screen where it happened.
world.pop = (x, y, z, text, cls) => {
  popAt.set(x, y, z).project(camera);
  if (popAt.z > 1) return;
  ui.pop(text, (popAt.x * 0.5 + 0.5) * innerWidth, (-popAt.y * 0.5 + 0.5) * innerHeight, cls);
};
const sky = new Sky(scene, gfx.hemi, gfx.sun, () => { if (state === 'play') audio.sfx('thunder'); });
gfx.setQuality(!save.lowGraphics);
window.addEventListener('resize', gfx.resize);
let stage = 0;
let chaseView = 0;
let cardDue = false;
let hurtFlash = 0;
let lastHp = 0;

let state = 'title';
let run = null;
let stats = R.carStats(save);
let speed = 0;
let dyingTimer = 0;
let cooldown = 0;
let clock = 0;

function startRun() {
  leaveVersus();
  audio.unlock();
  audio.sfx('click');
  stats = R.carStats(save);
  run = R.createRun(stats);
  const route = buildRoute();
  world.reset(route);
  world.prefill();
  sky.setCause(route.cause);
  truck.reset(save.levels);
  speed = 24;
  cooldown = 0;
  keys.clear();
  state = 'play';
  audio.silence();
  stage = 0;
  cardDue = false;
  lastHp = run.hp;
  sky.snap(route.legs[0].look);
  audio.music(true);
  ui.show(null);
  ui.stage({ name: PLACES.city.name, line: CAUSES[route.cause] });
}

function resetToIdle() {
  leaveVersus();
  audio.silence();
  run = null;
  speed = 0;
  stage = 0;
  world.reset();
  sky.snap(world.route.legs[0].look);
  truck.reset(save.levels);
}

function openTitle() {
  if (run) resetToIdle();
  state = 'title';
  audio.music(false);
  ui.title(save);
}

function openGarage() {
  audio.unlock();
  audio.sfx('click');
  if (run) resetToIdle();
  state = 'garage';
  audio.music(false);
  ui.garage(save);
}

function openMissions() {
  state = 'missions';
  ui.missions(save);
}

function pause() {
  if (state !== 'play' || director) return;
  state = 'pause';
  audio.hold(true);
  audio.music(false);
  audio.engine(0, false);
  keys.clear();
  ui.latch(null);
  ui.show('pause');
}

function resume() {
  if (state !== 'pause') return;
  state = 'play';
  audio.hold(false);
  audio.music(true);
  ui.show(null);
}

// --- Versus: a second truck on the same road. Each has its own hull, jumps and shells; the road, and what is on it, is shared. ---
let vs = null;
let versusLevel = 'normal';
const TWO_KEYS = [
  { left: ['KeyA'], right: ['KeyD'], jump: ['KeyW', 'Space'], fire: ['KeyS', 'KeyF'] },
  { left: ['ArrowLeft'], right: ['ArrowRight'], jump: ['ArrowUp'], fire: ['ArrowDown', 'Enter', 'Slash', 'ShiftRight'] },
];
// Against the computer the usual keys work; with two players each has a side of the keyboard.
const keysFor = i => (vs.mode === 'cpu' ? { left: LEFT, right: RIGHT, jump: JUMP, fire: FIRE } : TWO_KEYS[i]);

function leaveVersus() {
  if (!vs) return;
  vs = null;
  truck2.group.visible = false;
  truck2.dropLatch();
  truck.rollsAway = truck2.rollsAway = false;
  ui.versusMode(false);
  ui.latch(null);
}

function openVersus() {
  audio.unlock();
  audio.sfx('click');
  if (run) resetToIdle();
  state = 'vsmenu';
  audio.music(false);
  ui.versusMenu(versusLevel);
}

function startVersus(mode) {
  leaveVersus();
  audio.unlock();
  audio.sfx('click');
  // Both trucks are the stock truck: nothing bought in the garage counts here, and nothing earned here is kept.
  const stock = R.loadSave({ getItem: () => null });
  stats = R.carStats(stock);
  const route = buildRoute();
  world.reset(route);
  world.prefill();
  sky.setCause(route.cause);
  sky.snap(route.legs[0].look);
  truck.reset(stock.levels);
  truck2.reset(stock.levels);
  truck.x = -1.9;
  truck2.x = 1.9;
  truck.apply(0);
  truck2.apply(0);
  truck.rollsAway = truck2.rollsAway = true;
  truck2.group.visible = true;
  const player = (t, name, pilot) => ({ truck: t, run: R.createRun(stats), name, pilot, cooldown: 0, latch: null, dead: false });
  vs = {
    mode, phase: 'count', t: 0, over: 0,
    players: [
      player(truck, 'PLAYER 1', null),
      player(truck2, mode === 'cpu' ? 'COMPUTER' : 'PLAYER 2', mode === 'cpu' ? createPilot(world, versusLevel) : null),
    ],
  };
  run = vs.players[0].run;
  speed = 0;
  keys.clear();
  state = 'play';
  audio.silence();
  stage = 0;
  cardDue = false;
  lastHp = run.hp;
  audio.music(true);
  ui.show(null);
  ui.versusMode(true);
  ui.versusNames(vs.players[0].name, vs.players[1].name);
  ui.latch(null);
}

function vsJump(p) {
  if (p.dead || p.truck.airborne || vs.phase !== 'race') return;
  if (p.run.jumps <= 0) return p === vs.players[0] && audio.sfx('empty');
  p.run.jumps -= 1;
  p.run.airtimes += 1;
  p.truck.launch(11);
  if (p === vs.players[0]) audio.sfx('jump');
}

function vsShoot(p) {
  if (p.dead || p.cooldown > 0 || vs.phase !== 'race') return;
  p.cooldown = 0.28;
  if (p.run.ammo <= 0) return p === vs.players[0] && audio.sfx('empty');
  p.run.ammo -= 1;
  p.truck.recoil = 1;
  world.fire(p.truck.x, p.truck.y + 2.3, -1.6, p.truck.x, -41.6, { run: p.run, truck: p.truck });
  if (p === vs.players[0]) audio.sfx('shot');
}

function vsKey(code) {
  vs.players.forEach((p, i) => {
    if (p.pilot) return;
    const map = keysFor(i);
    if (map.jump.includes(code)) vsJump(p);
    else if (map.fire.includes(code)) vsShoot(p);
  });
}

function trackStage(dist) {
  if (legIndex(world.route, dist) !== stage) {
    // The border is mid-tunnel, so the whole sky can change at once unseen.
    stage = legIndex(world.route, dist);
    sky.snap(lookAt(world.route, dist));
    cardDue = true;
  }
  if (cardDue && !tunnelAt(world.route, dist)) {
    cardDue = false;
    const next = world.route.legs[stage];
    ui.stage(next.night ? NIGHTS[next.night] : PLACES[next.place]);
    audio.sfx('stage');
  }
}

function updateVersus(dt) {
  const [a, b] = vs.players;
  vs.t += dt;
  if (vs.phase === 'count') {
    const left = 3.2 - vs.t;
    ui.versusCount(left > 2.2 ? '3' : left > 1.2 ? '2' : left > 0.2 ? '1' : 'GO!');
    world.update(dt, 0, a.run, a.truck, false);
    if (left <= 0) {
      vs.phase = 'race';
      vs.t = 0;
      speed = 24;
    }
    return;
  }
  if (vs.t > 0.7) ui.versusCount('');
  const alive = vs.players.filter(p => !p.run.over);
  speed = alive.length ? R.speedAt(Math.max(...alive.map(p => p.run.dist))) : Math.max(0, speed - 30 * dt);
  vs.players.forEach((p, i) => {
    p.cooldown = Math.max(0, p.cooldown - dt);
    if (p.run.over) {
      p.truck.wreckStep(dt, speed);
      return;
    }
    R.tickRun(p.run, dt, speed * dt);
    let steer;
    if (p.pilot) {
      const act = p.pilot(dt, p.truck, p.run, speed);
      steer = act.steer;
      if (act.jump) vsJump(p);
      if (act.fire) vsShoot(p);
    } else {
      const map = keysFor(i);
      steer = (map.right.some(k => keys.has(k)) ? 1 : 0) - (map.left.some(k => keys.has(k)) ? 1 : 0);
    }
    let grip = legAt(world.route, p.run.dist).place === 'frost' && !tunnelAt(world.route, p.run.dist) ? 0.28 : 1;
    p.latch = null;
    if (p.truck.latch) {
      const hold = p.truck.latch;
      const r = p.truck.latchStep(dt, steer);
      steer = r.steer;
      grip *= 0.6;
      hold.chew += dt;
      if (hold.chew > R.CHEW_DELAY) {
        hold.chew -= 1.2;
        world.hurt(p.run, p.truck, 'latch');
      }
      p.latch = r.progress;
      if (r.shaken) {
        world.shakeOffLatcher(p.truck, p.run);
        if (i === 0) audio.sfx('shake');
        p.latch = null;
      }
    }
    p.truck.update(dt, steer, stats.steer, speed, world.groundAt(p.truck.x), grip);
    if (p.truck.landed) {
      p.truck.landed = false;
      world.burst(p.truck.x, 0.2, 0.8, 0x8a7a6a, 8, 4);
    }
  });
  const lead = alive[0] ?? a;
  const rival = alive[1] ? { run: alive[1].run, truck: alive[1].truck } : null;
  run = lead.run;
  world.update(dt, speed, lead.run, lead.truck, alive.length ? true : 'dying', rival);
  trackStage(lead.run.dist);
  if (a.run.hp < lastHp) hurtFlash = 1;
  lastHp = a.run.hp;
  for (const p of vs.players) {
    if (!p.run.over || p.dead) continue;
    p.dead = true;
    p.latch = null;
    world.burst(p.truck.x, 1.2, 0, 0xff7a18, 40, 14);
    world.burst(p.truck.x, 1.2, 0, 0x222222, 20, 8);
    p.truck.crash();
    world.shake = 1;
    audio.sfx('boom');
    if (p === a) audio.sfx('over');
  }
  const wrecked = vs.players.filter(p => p.dead).length;
  if (wrecked) {
    // The one still driving gets a few seconds to enjoy it.
    vs.over += dt;
    if (vs.over > (wrecked === 2 ? 1.8 : 3)) finishVersus();
  }
}

function finishVersus() {
  const [a, b] = vs.players;
  let title, line;
  if (a.dead && b.dead && Math.abs(a.run.dist - b.run.dist) < 1) {
    title = 'A draw';
    line = 'Both trucks were wrecked together.';
  } else {
    const win = !a.dead ? a : !b.dead ? b : a.run.dist > b.run.dist ? a : b;
    const lose = win === a ? b : a;
    const called = p => (p.pilot ? 'the computer' : p.name.toLowerCase());
    title = `${win.pilot ? 'The computer' : win.name[0] + win.name.slice(1).toLowerCase()} wins`;
    line = `Drove ${Math.floor(win.run.dist - lose.run.dist)} m further than ${called(lose)}.`;
    if (!win.pilot) audio.sfx('reward');
  }
  state = 'vsresult';
  speed = 0;
  audio.silence();
  audio.music(false);
  audio.engine(0, false);
  ui.versusCount('');
  ui.versusResult({ title, line, names: [a.name, b.name].map(n => n[0] + n.slice(1).toLowerCase()), dists: [a.run.dist, b.run.dist] });
}

function endRun() {
  const result = R.finishRun(save, run);
  persist();
  state = 'summary';
  audio.silence();
  speed = 0;
  audio.music(false);
  audio.engine(0, false);
  if (result.rankReward) audio.sfx('reward');
  ui.summary(save, run, result);
}

// Wipes coins, upgrades, rank and best score. It cannot be undone, so it takes two clicks.
let resetArmed = 0;
function armReset(on) {
  clearTimeout(resetArmed);
  resetArmed = on ? setTimeout(() => armReset(false), 4000) : 0;
  const button = document.getElementById('reset-button');
  button.textContent = on ? 'Click again to erase everything' : 'Reset game';
  button.classList.toggle('armed', on);
}

function resetGame() {
  audio.unlock();
  audio.sfx('click');
  if (!resetArmed) {
    armReset(true);
    return;
  }
  armReset(false);
  const { muted, lowGraphics } = save;
  Object.assign(save, R.loadSave({ getItem: () => null }), { muted, lowGraphics });
  persist();
  truck.reset(save.levels);
  ui.title(save);
  ui.toast('Game reset');
}

function toggleMute() {
  save.muted = !save.muted;
  audio.unlock();
  audio.setMuted(save.muted);
  persist();
  if (state === 'title') ui.title(save);
  else ui.toast(save.muted ? 'Sound off' : 'Sound on');
}

function toggleQuality() {
  save.lowGraphics = !save.lowGraphics;
  gfx.setQuality(!save.lowGraphics);
  persist();
  ui.title(save);
}

function jump() {
  if (truck.airborne) return;
  if (run.jumps <= 0) {
    audio.sfx('empty');
    ui.toast('No jumps left');
    return;
  }
  run.jumps -= 1;
  run.airtimes += 1;
  truck.launch(11);
  audio.sfx('jump');
}

function shoot() {
  if (cooldown > 0) return;
  cooldown = 0.28;
  if (run.ammo <= 0) {
    audio.sfx('empty');
    ui.toast('Out of shells');
    return;
  }
  run.ammo -= 1;
  truck.recoil = 1;
  world.fire(truck.x, truck.y + 2.3, -1.6);
  audio.sfx('shot');
}

// Input
const keys = new Set();
const LEFT = ['ArrowLeft', 'KeyA'];
const RIGHT = ['ArrowRight', 'KeyD'];
const JUMP = ['Space'];
const FIRE = ['ArrowUp', 'KeyJ', 'KeyW'];

window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (state === 'play' && [...LEFT, ...RIGHT, ...JUMP, ...FIRE, ...(vs ? ['KeyS', 'KeyF', 'ArrowDown', 'Enter', 'Slash', 'ShiftRight'] : [])].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'KeyM') toggleMute();
  else if (e.code === 'KeyP' || e.code === 'Escape') {
    if (state === 'play') pause();
    else if (state === 'pause') resume();
    else if (state === 'garage' || state === 'missions' || state === 'vsmenu') openTitle();
  } else if (state === 'play') {
    if (vs) vsKey(e.code);
    else if (JUMP.includes(e.code)) jump();
    else if (FIRE.includes(e.code)) shoot();
  }
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// How far under the roof the truck is, from 0 to 1.
function tunnelCover(dist) {
  const tunnel = tunnelAt(world.route, dist, 6, 6);
  if (!tunnel) return 0;
  return Math.max(0, Math.min(1, (dist - tunnel.from + 4) / 20, (tunnel.to + 4 - dist) / 20));
}

function update(dt) {
  clock += dt;
  cooldown = Math.max(0, cooldown - dt);
  if (state === 'pause') return;
  director?.tick(dt);

  if (state === 'play' && vs) {
    updateVersus(dt);
  } else if (state === 'play') {
    speed = R.speedAt(run.dist);
    let steer = (RIGHT.some(k => keys.has(k)) ? 1 : 0) - (LEFT.some(k => keys.has(k)) ? 1 : 0);
    if (director) steer = director.steer(dt);
    R.tickRun(run, dt, speed * dt);
    // Ice makes the truck slide.
    let grip = legAt(world.route, run.dist).place === 'frost' && !tunnelAt(world.route, run.dist) ? 0.28 : 1;
    if (truck.latch) {
      // A zombie on the roof: the wheel fights back, and only quick swerves left and right shake it off.
      const hold = truck.latch;
      const r = truck.latchStep(dt, steer);
      steer = r.steer;
      grip *= 0.6;
      world.shake = Math.max(world.shake, 0.1);
      hold.chew += dt;
      if (hold.chew > R.CHEW_DELAY) {
        hold.chew -= 1.2;
        world.hurt(run, truck, 'latch');
      }
      ui.latch(r.progress);
      if (r.shaken) {
        world.shakeOffLatcher(truck, run);
        audio.sfx('shake');
        ui.latch(null);
      }
    } else {
      ui.latch(null);
    }
    truck.update(dt, steer, stats.steer, speed, world.groundAt(truck.x), grip);
    if (truck.landed) {
      truck.landed = false;
      world.burst(truck.x, 0.2, 0.8, 0x8a7a6a, 8, 4);
      world.shake = Math.max(world.shake, 0.2);
    }
    world.update(dt, speed, run, truck, true);
    if (legIndex(world.route, run.dist) !== stage) {
      // The border is mid-tunnel, so the whole sky can change at once unseen.
      stage = legIndex(world.route, run.dist);
      sky.snap(lookAt(world.route, run.dist));
      cardDue = true;
    }
    if (cardDue && !tunnelAt(world.route, run.dist)) {
      cardDue = false;
      const next = world.route.legs[stage];
      ui.stage(next.night ? NIGHTS[next.night] : PLACES[next.place]);
      audio.sfx('stage');
    }
    if (run.hp < lastHp) hurtFlash = 1;
    lastHp = run.hp;

    for (const m of R.checkMissions(save.missions, run)) {
      ui.toast(`Mission complete: ${R.missionText(m)}`);
      audio.sfx('reward');
      persist();
    }
    // Nothing ends a film.
    if (director && run.over) {
      run.over = false;
      run.hp = run.maxHp;
    }
    if (run.over) {
      state = 'dying';
      dyingTimer = 1.3;
      world.burst(truck.x, 1.2, 0, 0xff7a18, 40, 14);
      world.burst(truck.x, 1.2, 0, 0x222222, 20, 8);
      truck.crash();
      ui.latch(null);
      world.shake = 1;
      audio.sfx('boom');
      audio.sfx('over');
      audio.engine(0, false);
    }
  } else if (state === 'dying') {
    speed = Math.max(0, speed - 30 * dt);
    world.update(dt, speed, run, truck, 'dying');
    truck.wreckStep(dt, speed);
    dyingTimer -= dt;
    if (dyingTimer <= 0) endRun();
  } else {
    world.update(dt, 0, run, truck, false);
    truck.wreckStep(dt, 0);
    if (vs) truck2.wreckStep(dt, 0);
  }
  // A wreck burns where it lies.
  for (const t of vs ? [truck, truck2] : [truck]) {
    if (!t.wrecked) continue;
    const z = t.group.position.z;
    if (Math.random() < dt * 22) world.fx.emit('smoke', t.x + rand(-0.6, 0.6), 1.2, z + rand(-1, 1), { scale: 1.8 });
    if (Math.random() < dt * 7) world.fx.emit('fire', t.x + rand(-0.5, 0.5), 0.9, z + rand(-0.8, 0.8), { scale: 1.2 });
  }

  hurtFlash = Math.max(0, hurtFlash - dt * 1.8);
  const leg = world.route.legs[stage];
  const look = run ? lookAt(world.route, run.dist) : world.route.legs[0].look;
  sky.update(dt, look, speed * dt);
  const cover = run ? tunnelCover(run.dist) : 0;
  sky.indoors(cover);
  const night = look === 'blackout' ? 1 : look === 'starfall' || look === 'dusk' ? 0.5 : 0;
  truck.lights(Math.max(night, cover * 0.7), stats.lights);
  gfx.setBloom(sky.look.bloom);
  gfx.setDarkness(Math.max(cover * 0.75, Math.min(1, (0.8 - sky.look.ambient) / 0.6)));
  if (!director) audio.stage(stage);
  chaseView += ((world.chase ?? 0) - chaseView) * Math.min(1, dt * 3);
  if (state === 'play') audio.engine(speed, true);
  // The hull bar goes down to nothing when the run ends, too.
  const where = leg.night ? `Night · ${NIGHTS[leg.night].name}` : PLACES[leg.place].name;
  if (vs) ui.versusHud(vs.players, run.dist, where);
  else if (state === 'play' || state === 'dying') ui.hud(run, save, where);
}

function render() {
  if (state === 'title' || state === 'garage' || state === 'missions' || state === 'vsmenu') {
    const a = Math.sin(clock * 0.2) * 0.18 + 0.36;
    const radius = state === 'garage' ? 8 : 9;
    camera.position.set(Math.sin(a) * radius, 3.1, Math.cos(a) * radius);
    // Aim to one side so the truck is not hidden behind the menu.
    const shift = window.innerWidth > 760 ? -3 : 0; // the menu sits left on wide windows
    camera.lookAt(Math.cos(a) * shift, 1.7, -Math.sin(a) * shift);
  } else if (!director?.camera(camera)) {
    const s = world.shake * world.shake * 0.5;
    // In versus the camera keeps both trucks in view, or follows the one still running.
    const watch = vs ? vs.players.filter(p => !p.dead) : [];
    const focus = watch.length ? {
      x: watch.reduce((sum, p) => sum + p.truck.x, 0) / watch.length,
      y: watch.reduce((sum, p) => sum + p.truck.y, 0) / watch.length,
    } : truck;
    const wide = watch.length > 1 ? Math.abs(watch[0].truck.x - watch[1].truck.x) * 0.3 : 0;
    // Pulls back and up while something is running alongside.
    camera.position.set(
      focus.x * 0.62 + (Math.random() - 0.5) * s,
      5.0 + focus.y * 0.8 + chaseView * 2.6 + wide * 0.5 + (Math.random() - 0.5) * s,
      9.4 + chaseView * 5 + wide,
    );
    camera.lookAt(focus.x * 0.75, 1.9 + focus.y * 0.65 - chaseView * 0.6, -10 + chaseView * 4);
  }
  gfx.render(clock, hurtFlash);
  director?.compose();
}

let frozen = false; // test hook: holds the game still for screenshots
let previous = performance.now();
let fps = 60;
function frame(now) {
  const elapsed = (now - previous) / 1000;
  previous = now;
  if (elapsed > 0) fps += (1 / elapsed - fps) * 0.05;
  if (!frozen) update(Math.min(elapsed, 0.05));
  render();
  requestAnimationFrame(frame);
}

// Everything that will ever be drawn is built and compiled now, behind the loading text,
// so nothing has to be prepared for the first time in the middle of a run.
// Draws one frame with nothing skipped, so shadow shaders and buffers are made too.
// The graphics card throws a compiled program away when its last user goes, so each is held on to.
const kept = new Set();
function drawEverything() {
  const culled = [];
  scene.traverse(o => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
  gfx.render(0, 0);
  for (const o of culled) o.frustumCulled = true;
  for (const program of gfx.renderer.info.programs) {
    if (!kept.has(program)) {
      kept.add(program);
      program.usedTimes += 1;
    }
  }
}

function warmUp() {
  const { toast, sfx } = world;
  world.toast = world.sfx = () => {};
  try {
    for (const group of Object.values(textures())) {
      for (const t of [].concat(group)) if (t?.isTexture) gfx.renderer.initTexture(t);
    }
    const segment = world.segments[0];
    for (const [name, place] of Object.entries(PLACES)) {
      decorate(segment, { place: name, look: place.look }, place);
      drawEverything();
    }
    decorateTunnel(segment, { entry: true, exit: true, snowy: true });
    for (const kind of ['wreck', 'drum', 'husk', 'thrower', 'rock', 'coin', 'repair', 'crate', 'roller', 'ramp', 'gap', 'lava', 'breach', 'deck', 'shed', 'channel']) {
      world.spawn(kind, 0, -30);
    }
    drawEverything();
    // Play each event through unseen, so every shape and material it ever makes has been compiled.
    const pretend = R.createRun(R.carStats(save));
    world.riders = [{ run: pretend, truck }];
    for (const name of ['rex', 'yeti', 'wailer', 'tornado', 'tsunami', 'avalanche', 'collapse', 'bombs', 'starfall']) {
      world.setpieces.start(name, 30, truck);
      for (let i = 0; i < 150 && world.setpieces.active; i++) {
        world.setpieces.update(0.1, 30, pretend, truck);
        if (i % 25 === 0) drawEverything();
      }
    }
    drawEverything();
  } catch (error) {
    console.warn('Warm-up skipped', error);
  }
  Object.assign(world, { toast, sfx });
  world.reset(world.route);
  sky.snap(world.route.legs[0].look);
}

sky.setCause(world.route.cause);
sky.snap(world.route.legs[0].look);
// Show the parts already bought, before the first run.
truck.reset(save.levels);
openTitle();
requestAnimationFrame(frame);
loadModels()
  .then(() => {
    const car = model('car');
    if (car) {
      truck.useModel(car);
      truck2.useModel(model('car'));
      truck2.tintModel(0.25, 1.0, 3.6);
    }
  })
  .catch(() => {})
  .then(() => {
    warmUp();
    document.getElementById('loading')?.remove();
    if (filming) openCinema();
  });

// ?trailer: the game films itself. Everything on the page is hidden except the picture being recorded.
function openCinema() {
  document.body.classList.add('trailer');
  save.muted = false;
  audio.setMuted(false);
  const button = document.createElement('button');
  button.id = 'cinema-start';
  button.textContent = new URLSearchParams(location.search).has('record') ? 'Click to film the trailer' : 'Click to play the trailer';
  button.onclick = () => {
    button.remove();
    audio.unlock();
    director = createTrailer({
      world, truck, gfx, audio, camera,
      record: new URLSearchParams(location.search).has('record'),
      visit: visitPlace,
      setLevels(max) {
        for (const id of Object.keys(R.UPGRADES)) save.levels[id] = max ? R.UPGRADES[id].costs.length : 0;
      },
      jump: () => { if (state === 'play') jump(); },
      shoot: () => { if (state === 'play') shoot(); },
      run: () => run,
      speed: () => speed,
      stage: () => stage,
    });
    director.start();
  };
  document.body.append(button);
}

// Starts a run already inside the named place, with the given cause.
function visitPlace(place, cause = 'quake', skip = 0) {
  // Routes are random, and a place or night may be missing from one: try again until it is on the road.
  const find = route => route.legs.findIndex(l => (l.night ? l.night === place : l.place === place));
  startRun();
  for (let tries = 0; tries < 40 && find(world.route) < 0; tries++) startRun();
  const route = world.route;
  route.cause = cause;
  sky.setCause(cause);
  const i = find(route);
  stage = i;
  // Past the tunnel that leads in.
  const leg = route.legs[i];
  run.dist = leg.from + (i ? TUNNEL_HALF + 20 : 1) + Math.min(skip, Math.max(0, leg.to - leg.from - 2 * TUNNEL_HALF - 500));
  world.leg = world.ahead = leg;
  for (const e of world.entities) world.remove(e);
  world.entities = [];
  world.redecorate(run.dist);
  speed = R.speedAt(run.dist);
  sky.snap(leg.look);
  run.maxHp = run.hp = 1e6;
  document.getElementById('stage-card').classList.remove('show');
}

// Test hook, only with ?debug in the address.
if (debug) {
  window.__game = {
    get state() { return state; },
    get run() { return run; },
    get fps() { return fps; },
    get speed() { return speed; },
    save, truck, world, keys, gfx, audio,
    start: startRun,
    jump, shoot,
    // Makes the fatal crashes harmless, so a test can watch a whole event.
    set god(on) { world.god = on; },
    freeze(on = true) { frozen = on; },
    step(seconds, dt = 1 / 60) {
      for (let t = 0; t < seconds; t += dt) update(dt);
      render();
    },
    // One update without drawing, for fast automated playtests.
    tick(dt = 1 / 60) { update(dt); },
    setpiece(name) { world.setpieces.start(name, speed, truck, stage); },
    get vs() { return vs; },
    truck2,
    versus(mode = 'cpu', level = 'normal') {
      versusLevel = level;
      startVersus(mode);
    },
    // Starts a run already inside the named place, with the given cause.
    visit: visitPlace,
  };
}
