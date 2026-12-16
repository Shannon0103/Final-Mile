// Game rules: economy, upgrades, run state, missions and saving.
// No DOM or 3D code here, so this file can be tested with Node.

export const SAVE_KEY = 'ashfall-highway-save-v1';
// The previous good save, kept beside the current one in case it is ever damaged.
export const BACKUP_KEY = SAVE_KEY + '-backup';
export const SAVE_FILE_TAG = 'final-mile-save';

// Every upgrade also bolts something onto the car.
export const UPGRADES = {
  hull:   { name: 'Armour plating', blurb: 'Take more hits',                 unit: 'hull',   values: [100, 135, 170, 210], costs: [200, 600, 1500] },
  ram:    { name: 'Bull bar',       blurb: 'Armoured zombies, wrecks hurt less',   unit: '% less', values: [0, 35, 60, 80],      costs: [200, 600, 1500] },
  tyres:  { name: 'Tyres',          blurb: 'Steer faster, grip ice',         unit: 'grip',   values: [10, 12, 13.5, 15],   costs: [150, 450, 1100] },
  jumps:  { name: 'Jump jets',      blurb: 'Carry more jumps',               unit: 'jumps',  values: [2, 3, 4, 5],         costs: [200, 600, 1400] },
  ammo:   { name: 'Shell rack',     blurb: 'Carry more cannon shells',       unit: 'shells', values: [4, 6, 9, 12],        costs: [150, 450, 1000] },
  lights: { name: 'Light bar',      blurb: 'See further in the dark',        unit: 'level',  values: [0, 1, 2],            costs: [200, 700] },
  seal:   { name: 'Sealed cab',     blurb: 'Survive a wave or an avalanche', unit: 'level',  values: [0, 1, 2],            costs: [500, 1500] },
  turret: { name: 'Auto-turret',    blurb: 'Fires on its own',               unit: 'turret', values: [0, 1],               costs: [5000] },
};

// --- Difficulty: everything keeps getting worse the further you go. ---

export const speedAt = dist => Math.min(58, 24 + dist / 110);

// Seconds between rows of hazards.
export const rowSeconds = dist => Math.max(0.68, 1.25 - dist / 14000);

// The chance that a roadblock closes two lanes, not one.
export const squeeze = dist => Math.min(0.92, 0.3 + dist / 7000);

// The chance that a repair or supply drop appears when one is due.
export const supplyOdds = dist => 1 / (1 + dist / 5000);

// Plain zombies are only a mess to drive through. The ones that throw, the armoured ones and the one
// chewing on the roof are what hurt.
const HITS = {
  zombie: 0, armoured: 20, thrower: 8, latch: 5, wreck: 22, rock: 28, drum: 22, fallen: 30, roller: 26, thrown: 13,
  gap: 32, lava: 45, breach: 32, channel: 28, stomp: 40, sound: 30, bomb: 36, twister: 38,
};
const RAMMED = ['armoured', 'wreck', 'drum'];
// (Armour plate scales with distance on its own; the rest of the dead also get angrier.)
const UNDEAD = ['thrower', 'latch', 'thrown'];

// --- The undead get tougher with every kilometre. ---

// Past the first kilometre some of every pack wear armour, more of them each kilometre.
export const armouredShare = dist => (dist < 1000 ? 0 : Math.min(0.6, 0.2 + 0.07 * (Math.floor(dist / 1000) - 1)));
// Shells to stop one.
export const armourHp = dist => (dist < 1000 ? 1 : Math.min(4, 2 + Math.floor((dist - 1000) / 2500)));
// Chance that a row meant for latchers really has them.
export const latcherOdds = dist => (dist < 400 ? 0 : Math.min(0.7, 0.35 + dist / 8000));
// How many quick left-right swerves it takes to throw one off.
export const shakeFlips = dist => Math.min(9, 4 + Math.floor(dist / 2000));
// Seconds a latcher can hold on before it starts to chew through the roof.
export const CHEW_DELAY = 3.5;

// What one hit costs the hull. Zombies toughen with every kilometre.
export function impactDamage(kind, dist, stats) {
  if (!HITS[kind]) return 0;
  const km = Math.floor(dist / 1000);
  let amount = HITS[kind] * (1 + 0.13 * km);
  if (UNDEAD.includes(kind)) amount *= 1 + 0.2 * km;
  if (RAMMED.includes(kind)) amount *= 1 - (stats.ram ?? 0) / 100;
  return Math.max(1, Math.round(amount));
}

// Crashes no armour can save you from, with what the summary says afterwards.
export const FATAL = {
  breach: 'Straight into the building',
  fallen: 'Buried under a fallen tower',
  stomp: 'Trodden flat',
  sound: "Blown apart by Siren Head's sonic boom",
  twister: 'Swallowed by the twister',
  channel: 'Fell into the gap between the roads',
};

export function wreck(run, cause) {
  if (run.over) return;
  damage(run, run.hp);
  run.cause = cause;
}

// Being caught by a wall of water or snow. Without a sealed cab it is the end.
export function swampDamage(stats) {
  const share = [Infinity, 0.75, 0.45][stats.seal ?? 0];
  return Math.ceil(share * stats.maxHp);
}

export function defaultSave() {
  return {
    coins: 0,
    best: 0,
    rank: 0,
    runs: 0,
    muted: false,
    lowGraphics: false,
    levels: Object.fromEntries(Object.keys(UPGRADES).map(id => [id, 0])),
    missions: null,
  };
}

// Reads one stored save, or null if it is missing or is not a save at all.
function readSaved(raw, rng) {
  let data;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  // Real saves always carry at least one of these numbers.
  if (!['coins', 'best', 'rank', 'runs'].some(key => Number.isFinite(data[key]))) return null;
  const save = defaultSave();
  for (const key of ['coins', 'best', 'rank', 'runs']) {
    if (Number.isFinite(data[key]) && data[key] >= 0) save[key] = Math.floor(data[key]);
  }
  save.muted = data.muted === true;
  save.lowGraphics = data.lowGraphics === true;
  for (const id of Object.keys(UPGRADES)) {
    const lvl = data.levels?.[id];
    if (Number.isInteger(lvl)) save.levels[id] = Math.min(Math.max(lvl, 0), UPGRADES[id].costs.length);
  }
  if (Array.isArray(data.missions) && data.missions.length === 3
      && data.missions.every(m => m && MISSION_TYPES[m.type] && Number.isFinite(m.target))) {
    save.missions = data.missions.map(m => ({ type: m.type, target: m.target, done: m.done === true }));
  }
  if (!save.missions) save.missions = dealMissions(save.rank, rng);
  return save;
}

export function loadSave(storage, rng = Math.random) {
  for (const key of [SAVE_KEY, BACKUP_KEY]) {
    let raw = null;
    try { raw = storage.getItem(key); } catch { /* unreadable: try the backup */ }
    const found = raw && readSaved(raw, rng);
    if (found) return found;
  }
  // A missing or damaged save starts a new game.
  const save = defaultSave();
  save.missions = dealMissions(save.rank, rng);
  return save;
}

export function writeSave(storage, save) {
  try {
    const previous = storage.getItem(SAVE_KEY);
    // Keep the last good copy: only a save that reads back properly replaces the backup.
    if (previous && readSaved(previous, Math.random)) storage.setItem(BACKUP_KEY, previous);
    storage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Storage can be unavailable (private mode); the game still plays.
  }
}

// The save as a file or a block of text a player can keep, move to another device, or paste back in.
export function exportSave(save, now = Date.now()) {
  return JSON.stringify({ game: SAVE_FILE_TAG, version: 1, savedAt: new Date(now).toISOString(), save }, null, 2);
}

// Returns a clean save from exported text (or bare save JSON), or null if it is not one. Never trusts the text.
export function importSave(text, rng = Math.random) {
  let data;
  try { data = JSON.parse(String(text).trim()); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const inner = data.game === SAVE_FILE_TAG ? data.save : data;
  return readSaved(JSON.stringify(inner ?? null), rng);
}

export function upgradeCost(save, id) {
  return UPGRADES[id].costs[save.levels[id]] ?? null;
}

export function buy(save, id) {
  const cost = upgradeCost(save, id);
  if (cost === null) return { ok: false, reason: 'maxed' };
  if (save.coins < cost) return { ok: false, reason: 'poor' };
  save.coins -= cost;
  save.levels[id] += 1;
  return { ok: true };
}

export function carStats(save) {
  const value = id => UPGRADES[id].values[save.levels[id]];
  return {
    maxHp: value('hull'),
    steer: value('tyres'),
    jumps: value('jumps'),
    ammo: value('ammo'),
    ram: value('ram'),
    lights: value('lights'),
    seal: value('seal'),
    turret: value('turret') === 1,
  };
}

export function createRun(stats) {
  return {
    maxHp: stats.maxHp,
    hp: stats.maxHp,
    jumps: stats.jumps,
    ammo: stats.ammo,
    maxJumps: stats.jumps,
    maxAmmo: stats.ammo,
    ram: stats.ram,
    seal: stats.seal,
    time: 0,
    dist: 0,
    coins: 0,
    kills: 0,       // every husk destroyed
    roadkills: 0,   // husks hit with the truck
    wrecks: 0,      // obstacles destroyed by cannon
    airtimes: 0,    // jumps and ramp launches
    sinceHit: 0,
    sinceRoadkill: 0,
    longestUntouched: 0,
    longestClean: 0,
    over: false,
  };
}

export function tickRun(run, dt, units) {
  if (run.over) return;
  run.time += dt;
  run.dist += units;
  run.sinceHit += dt;
  run.sinceRoadkill += dt;
  run.longestUntouched = Math.max(run.longestUntouched, run.sinceHit);
  run.longestClean = Math.max(run.longestClean, run.sinceRoadkill);
}

export function damage(run, amount) {
  if (run.over) return;
  run.hp = Math.max(0, run.hp - amount);
  run.sinceHit = 0;
  if (run.hp === 0) run.over = true;
}

export function heal(run, amount) {
  if (!run.over) run.hp = Math.min(run.maxHp, run.hp + amount);
}

// A supply crate tops the truck up, never past what it can carry.
export function resupply(run) {
  run.jumps = Math.min(run.maxJumps, run.jumps + 1);
  run.ammo = Math.min(run.maxAmmo, run.ammo + 2);
}

export function killHusk(run, byTruck) {
  run.kills += 1;
  run.coins += 1;
  if (byTruck) {
    run.roadkills += 1;
    run.sinceRoadkill = 0;
  }
}

export function score(run) {
  return Math.floor(run.dist) + run.kills * 10 + run.coins * 2;
}

export const MISSION_TYPES = {
  untouched: { metric: r => r.longestUntouched, target: rank => Math.min(15 + rank * 5, 90),    text: n => `Drive ${n}s without damage` },
  clean:     { metric: r => r.longestClean,     target: rank => Math.min(10 + rank * 4, 60),    text: n => `Go ${n}s without hitting a husk` },
  coins:     { metric: r => r.coins,            target: rank => 30 + rank * 25,                 text: n => `Collect ${n} coins in one run` },
  roadkills: { metric: r => r.roadkills,        target: rank => 6 + rank * 4,                   text: n => `Run over ${n} husks in one run` },
  distance:  { metric: r => r.dist,             target: rank => 400 + rank * 250,               text: n => `Drive ${n} m in one run` },
  wrecks:    { metric: r => r.wrecks,           target: rank => Math.min(2 + rank, 8),          text: n => `Blast ${n} obstacles in one run` },
  airtimes:  { metric: r => r.airtimes,         target: rank => Math.min(2 + rank, 8),          text: n => `Get airborne ${n} times in one run` },
};

export function missionText(mission) {
  return MISSION_TYPES[mission.type].text(mission.target);
}

export function missionProgress(mission, run) {
  if (mission.done) return mission.target;
  if (!run) return 0;
  return Math.min(mission.target, Math.floor(MISSION_TYPES[mission.type].metric(run)));
}

export function dealMissions(rank, rng = Math.random) {
  const pool = Object.keys(MISSION_TYPES);
  const picked = [];
  while (picked.length < 3) {
    const type = pool.splice(Math.floor(rng() * pool.length), 1)[0];
    picked.push({ type, target: MISSION_TYPES[type].target(rank), done: false });
  }
  return picked;
}

// Marks missions that the run has just completed and returns them.
export function checkMissions(missions, run) {
  const fresh = [];
  for (const m of missions) {
    if (!m.done && MISSION_TYPES[m.type].metric(run) >= m.target) {
      m.done = true;
      fresh.push(m);
    }
  }
  return fresh;
}

// Banks a finished run into the save and returns what to show on the summary.
export function finishRun(save, run, rng = Math.random) {
  checkMissions(save.missions, run);
  const total = score(run);
  const newBest = total > save.best;
  save.best = Math.max(save.best, total);
  save.coins += run.coins;
  save.runs += 1;

  let rankReward = 0;
  if (save.missions.every(m => m.done)) {
    save.rank += 1;
    rankReward = 100 * save.rank;
    save.coins += rankReward;
    save.missions = dealMissions(save.rank, rng);
  }
  return { score: total, best: save.best, newBest, rankReward, rank: save.rank };
}
