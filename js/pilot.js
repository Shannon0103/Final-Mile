// The computer driver for versus mode. It looks at the road ahead the way a person would: only so far,
// only so fast, and it gets things wrong now and then, more often the further it has come.
import { LANES } from './world.js';

const BLOCKS = new Set(['wreck', 'drum', 'rock', 'crate', 'roller', 'gap', 'lava', 'breach', 'channel']);
const HOSTILE = new Set(['thrower', 'latcher']);
// Things worth a shell when they are in the way.
const SHOT = new Set(['rock', 'wreck', 'drum']);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// How good each driver is: reaction time, how far it sees (seconds of road), and how often it slips.
export const LEVELS = {
  easy: { react: 0.6, sight: 0.9, slip: 0.3 },
  normal: { react: 0.38, sight: 1.25, slip: 0.1 },
  hard: { react: 0.2, sight: 1.7, slip: 0.025 },
};

export function createPilot(world, level = 'normal') {
  const skill = LEVELS[level] ?? LEVELS.normal;
  let laneX = 0, timer = 0, shakeT = 0, fireT = 0, jumpT = 0;
  let wander = null;

  const splitNear = speed => world.entities.some(e => e.alive && e.type === 'channel' && e.z - e.hd < 6 && -(e.z + e.hd) < speed * 1.9);

  // The lane with the most clear road in front of it, as far as this driver can see.
  function pickLane(truck, speed) {
    const sight = clamp(speed * skill.sight, 28, 95);
    let best = laneX, bestScore = -1;
    // Once a split in the road is close there is no crossing it: only the lanes on this side are open.
    const split = splitNear(speed);
    for (const lane of LANES) {
      if (split && Math.abs(truck.x) > 1.2 && Math.sign(lane) !== Math.sign(truck.x)) continue;
      let clear = sight, hostile = 0;
      for (const e of world.entities) {
        if (!e.alive || e.z > 4 || e.z < -sight) continue;
        // A building across the road is only open where its hole is.
        if (e.type === 'breach' ? Math.abs(lane - e.holeX) < 1.1 : Math.abs(e.x - lane) > e.hw + 1.7) continue;
        const d = -(e.z + (e.hd ?? 0));
        if (BLOCKS.has(e.type) && d > -2) clear = Math.min(clear, Math.max(d, 0));
        else if (HOSTILE.has(e.type) && d > 0) hostile += 14;
        else if (e.type === 'fallen' && d > 0) hostile += 18; // rubble can be jumped, but it is better not to
      }
      // Walls of sound sweeping down a lane: it is not a place to be.
      for (const w of world.setpieces.active?.waves ?? []) {
        if (w.z < 3 && w.lanes.some(x => Math.abs(x - lane) < 2.2)) clear = Math.min(clear, Math.max(-w.z / 3, 0));
      }
      const score = clear - hostile + (lane === laneX ? 10 : 0);
      if (score > bestScore) { bestScore = score; best = lane; }
    }
    return best;
  }

  // Returns what the driver does this frame: how to steer, and whether to jump or fire.
  return function drive(dt, truck, run, speed) {
    const out = { steer: 0, jump: false, fire: false };
    if (truck.latch) {
      // Shake the zombie off: left, right, left, right.
      shakeT += dt;
      out.steer = Math.sign(Math.sin(shakeT * 11));
      return out;
    }
    timer -= dt;
    const active = world.setpieces.active;
    if (active && (active.laneX !== undefined || active.freeX !== undefined)) {
      // A wave or a giant: head for the lane that is safe.
      laneX = active.laneX ?? active.freeX;
      wander = null;
    } else if (timer <= 0) {
      timer = skill.react;
      // Every so often it simply misjudges: it stays put, or drifts into the next lane over.
      const slip = skill.slip + Math.min(0.3, run.dist / 50000);
      if (Math.random() < slip) {
        wander = Math.random() < 0.5 || splitNear(speed) ? truck.x : LANES[Math.floor(Math.random() * 3)];
        timer += 0.5;
      } else {
        wander = null;
        laneX = pickLane(truck, speed);
      }
    }
    const aim = wander ?? laneX;
    out.steer = clamp((aim - truck.x) * 1.3, -1, 1);

    jumpT -= dt;
    if (!truck.airborne && run.jumps > 0 && jumpT <= 0) {
      for (const e of world.entities) {
        if (!e.alive || (e.type !== 'gap' && e.type !== 'lava')) continue;
        const d = -(e.z + (e.hd ?? 0));
        if (d > 3 && d < 13 && Math.abs(e.x - truck.x) < e.hw + 0.8) { out.jump = true; break; }
      }
      // Rubble from a fallen tower: be in the air as it arrives.
      if (!out.jump) {
        for (const e of world.entities) {
          if (!e.alive || e.type !== 'fallen' || Math.abs(e.x - truck.x) > e.hw + 0.6) continue;
          const d = -(e.z + (e.hd ?? 0));
          if (d > speed * 0.14 && d < speed * 0.3) { out.jump = true; break; }
        }
      }
      // A wall of sound coming down the lane: hop over it.
      if (!out.jump && active?.waves) {
        for (const w of active.waves) {
          if (w.z > -13 && w.z < -3 && w.lanes.some(x => Math.abs(truck.x - x) < 2.4)) { out.jump = true; break; }
        }
      }
      if (out.jump) jumpT = 0.8;
    }

    fireT -= dt;
    if (fireT <= 0 && run.ammo > 0 && Math.random() < 0.9) {
      fireT = 0.3;
      if (world.entities.some(e => e.alive && (HOSTILE.has(e.type) || SHOT.has(e.type)) && e.z < -8 && e.z > -60 && Math.abs(e.x - truck.x) < 1.6)) out.fire = true;
    }
    return out;
  };
}
