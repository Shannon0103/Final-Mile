// The big events. Each belongs to a place, gives fair warning you can see and hear, and then really hurts.
import * as THREE from 'three';
import * as E from './entities.js';
import { model } from './models.js';
import { textures } from './textures.js';
import { surgeWater } from './water.js';
import { EVENTS, legIndex, fits } from './stages.js';
import { LANES } from './world.js';

const rand = (a, b) => a + Math.random() * (b - a);
const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const pick = list => list[Math.floor(Math.random() * list.length)];
// Frees the per-copy data of a creature model.
const release = object => object.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); });

class SetPiece {
  constructor(world) {
    this.world = world;
    this.t = 0;
    this.done = false;
    this.leaving = 0;
    // What the road may hold meanwhile; null means business as usual.
    this.rows = { coins: 3, husks: 1 };
  }

  // The truck has driven on into the next place: stop making trouble and clear off.
  leave() {
    this.leaving ||= 0.001;
  }

  step(dt) {
    this.t += dt;
    if (this.leaving) {
      this.leaving += dt;
      if (this.leaving > 3) this.done = true;
    }
  }

  dispose() {}
}

// Pieces of a split road or shelter. Nothing may take these away from under a truck.
const FORKY = ['deck', 'channel', 'shed'];

// A rough stand-in if a creature model has not loaded.
function standIn(colour) {
  const root = new THREE.Group();
  const skin = E.mat(colour, { flatShading: true });
  E.part(root, E.geo.ball, skin, 2.6, 2.6, 4.4, 0, 3, 0);
  E.part(root, E.geo.ball, skin, 1.5, 1.4, 2, 0, 4.4, 2.4);
  for (const x of [-0.9, 0.9]) E.part(root, E.geo.box, skin, 0.7, 2.6, 0.9, x, 1.3, 0);
  return { root, bones: null };
}

// --- The giants. They cannot be killed: get out from under their feet. ---

const GIANTS = {
  rex:  { model: 'trex', scale: 3.0, feet: ['footL', 'footR'], spread: 0.98, colour: 0x2a2018 },
  yeti: { model: 'yeti', scale: 2.9, feet: ['shinL', 'shinR'], spread: 0.82, colour: 0xdfe6ee },
};

// How far ahead it first shows, and how fast it runs at you over the ground.
const GIANT_START = -190;
const GIANT_RUN = 11;

// One pass down the road. It takes up two lanes; the third is clear. Only its feet can hurt.
class Giant extends SetPiece {
  constructor(world, kind) {
    super(world);
    this.kind = kind;
    this.info = GIANTS[kind];
    Object.assign(this, model(this.info.model) ?? standIn(this.info.colour));
    this.root.scale.setScalar(this.info.scale);
    // It keeps to one side of the road and leaves the other lane open.
    this.side = pick([-1, 1]);
    this.freeX = -this.side * 4;
    this.x = this.side * (this.info.spread * this.info.scale - 0.4);
    this.z = GIANT_START;
    this.facing = 0;
    this.stride = 0;
    this.foot = new THREE.Vector3();
    this.root.position.set(this.x, 0, this.z);
    world.scene.add(this.root);
    world.sfx('roar');
    // The road was kept bare before it came. Anything solid still on the clear lane goes; zombies and coins stay.
    world.clearLane(this.freeX, GIANT_START - 20, 12, ['coin', 'husk', 'crate', 'repair', 'gap', 'lava', 'thrower']);
  }

  // Zombies and coins under its feet are trampled as it passes, in plain sight.
  trample() {
    for (const e of this.world.entities) {
      if (!e.alive || (e.type !== 'coin' && e.type !== 'husk') || !this.blocksCoin(e.x) || Math.abs(e.z - this.z) > 3.5) continue;
      if (e.type === 'husk') this.world.burst(e.x, 0.5, e.z, 0x6a2a20, 10, 6);
      this.world.remove(e);
    }
  }

  // The giant lets nothing else spoil its pass.
  leave() {}

  blocksCoin(x) {
    return Math.abs(x - this.freeX) > 2.3;
  }

  crush(run, truck, x, z, reach) {
    this.struckBy ??= new Set();
    if (this.struckBy.has(truck) || Math.abs(z) > 3 || Math.abs(x - truck.x) > reach || truck.y > (truck.ground ?? 0) + 2) return;
    this.struckBy.add(truck);
    if (this.world.hurt(run, truck, 'stomp')) truck.vx += Math.sign(truck.x - x || 1) * 12;
    this.world.burst(truck.x, 1, 0, 0xd8c0a0, 26, 12);
  }

  update(dt, speed, run, truck) {
    this.step(dt);
    this.world.chase = 0.6;
    // Moves over the ground at running pace, so on the screen it comes at the road's speed plus its own.
    this.z += (speed + GIANT_RUN) * dt;
    for (const f of this.footPositions()) for (const r of this.world.riders) this.crush(r.run, r.truck, f.x, f.z, 1.5);
    this.trample();
    if (this.z > 26) this.done = true;
    this.root.position.set(this.x, this.root.position.y, this.z);
    this.pose(dt, 0);
  }

  // Where its feet are right now.
  footPositions() {
    if (!this.bones) {
      const s = this.info.spread * this.info.scale;
      return [new THREE.Vector3(this.x - s, 0, this.z), new THREE.Vector3(this.x + s, 0, this.z)];
    }
    this.root.updateMatrixWorld(true);
    return this.info.feet.map(name => this.bones[name].getWorldPosition(new THREE.Vector3()));
  }

  pose(dt, lean) {
    const b = this.bones;
    this.stride += dt * 5;
    const s = Math.sin(this.stride), c = Math.cos(this.stride);
    this.root.position.y = Math.abs(c) * 0.5;
    if (Math.abs(s) > 0.98 && !this.stepped) {
      this.stepped = true;
      this.world.shake = Math.max(this.world.shake, 0.45);
      this.world.sfx('thud');
    } else if (Math.abs(s) < 0.5) {
      this.stepped = false;
    }
    if (!b) return;
    const rearing = Math.max(0, -lean), slamming = Math.max(0, lean);
    const walking = 1 - slamming;
    // Doubling over at the hips; the thighs turn back so the feet stay planted.
    const bow = slamming * (this.kind === 'rex' ? 0.62 : 0.85) - rearing * 0.12;
    b.hips.rotation.x = bow;
    b.thighL.rotation.x = s * 0.4 * walking - bow;
    b.thighR.rotation.x = -s * 0.4 * walking - bow;
    b.shinL.rotation.x = Math.max(0, c) * 0.6 * walking;
    b.shinR.rotation.x = Math.max(0, -c) * 0.6 * walking;
    if (this.kind === 'rex') {
      b.footL.rotation.x = -Math.max(0, c) * 0.3 * walking;
      b.footR.rotation.x = -Math.max(0, -c) * 0.3 * walking;
      b.tail1.rotation.y = s * 0.2;
      b.tail2.rotation.y = Math.sin(this.stride - 0.8) * 0.28;
      b.tail3.rotation.y = Math.sin(this.stride - 1.6) * 0.38;
      b.neck.rotation.x = -rearing * 0.55 + slamming * 0.55;
      b.head.rotation.x = -rearing * 0.3 + slamming * 0.3;
      b.jaw.rotation.x = 0.5;
    } else {
      b.armL.rotation.x = -s * 0.7;
      b.armR.rotation.x = s * 0.7;
      b.foreL.rotation.x = -0.3;
      b.foreR.rotation.x = -0.3;
      b.head.rotation.x = -bow * 0.7;
    }
  }

  dispose() {
    this.world.chase = 0;
    this.world.scene.remove(this.root);
    release(this.root);
  }
}

// --- Siren Head: a gaunt giant that walks down the roadside towards you, firing sonic booms from its horns as it comes. ---

const SIREN_SCALE = 1.6;
const SIREN_START = -250;
const SIREN_RUN = 4; // its own pace over the ground, on top of the road rolling past

class Wailer extends SetPiece {
  constructor(world) {
    super(world);
    Object.assign(this, model('wailer') ?? standIn(0x4a3038));
    this.root.scale.setScalar(SIREN_SCALE);
    // It keeps to one side, well clear of the lanes, and turns to face the road. On the Sea Link it wades beside the bridge.
    this.side = pick([-1, 1]);
    this.x = this.side * 11.5;
    this.baseY = world.leg?.place === 'bridge' ? -6 : 0;
    this.z = SIREN_START;
    this.root.rotation.y = -this.side * 0.12;
    this.stride = 0;
    this.calls = 0;
    this.recoil = 0;
    this.waves = [];
    this.blasts = [];
    this.root.position.set(this.x, this.baseY, this.z);
    world.scene.add(this.root);
    // Its howl builds for several seconds and carries on behind you after it has gone by. It is only cut short if the run ends.
    world.sfx('siren');
  }

  // It lets nothing else spoil its pass.
  leave() {}

  // Where the horns are.
  hornPoint(out) {
    if (this.bones) return this.bones.head.getWorldPosition(out);
    return out.set(this.x, 14 * SIREN_SCALE, this.z);
  }

  // A ring of force leaves the horns, then a sonic boom runs down the road: two lanes (steer clear) or the whole road (jump it).
  call(run, speed) {
    const full = run.jumps > 0 && this.calls % 3 === 2;
    const clear = pick([0, 1, 2]);
    const lanes = full ? LANES : LANES.filter((_, i) => i !== clear);
    const group = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ color: 0xdff0ff, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const vapour = new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.11, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const ripples = [];
    for (const x of lanes) {
      for (let k = 0; k < 4; k++) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(2.05 - k * 0.12, 0.13 - k * 0.02, 6, 20, Math.PI), material);
        arc.position.set(x, 0, -k * 1.3);
        arc.scale.y = 0.85;
        arc.userData.own = true;
        group.add(arc);
        ripples.push(arc);
      }
      // The air piled up in front of it, a long shock cone behind the rings.
      const cone = new THREE.Mesh(new THREE.SphereGeometry(2.0, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2), vapour);
      cone.position.set(x, 0, -1.2);
      cone.scale.set(1, 0.85, 3.2);
      cone.userData.own = true;
      group.add(cone);
    }
    const start = Math.max(this.z + 8, -96); // a boom takes the same time to arrive however far away it was fired
    group.position.z = start;
    this.world.scene.add(group);
    // Every boom takes the same time to reach you, however fast you are going.
    this.waves.push({ group, material, vapour, ripples, lanes, struck: false, passed: false, z: start, speed: -start / 1.45, age: 0 });
    this.calls += 1;
    this.recoil = 1;
    this.launchRings();
    this.world.sfx('sonic', { gain: 0.55 });
    if (full && this.calls === 3) this.world.toast('Jump the sonic boom!');
  }

  // Shock rings that burst off the horns and spread.
  launchRings() {
    const at = this.hornPoint(new THREE.Vector3());
    for (let k = 0; k < 2; k++) {
      const material = new THREE.MeshBasicMaterial({ color: 0xe8f4ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.0, 40), material);
      mesh.position.copy(at);
      mesh.lookAt(0, 2, 0);
      this.world.scene.add(mesh);
      this.blasts.push({ mesh, material, age: -k * 0.12 });
    }
  }

  update(dt, speed, run, truck) {
    this.step(dt);
    this.world.chase = 0.4;
    // It walks at the truck: the road rolls it in, and its own stride adds to that.
    this.z += (speed + SIREN_RUN) * dt;
    this.x = lerp(this.x, this.side * (11.5 - 1.5 * Math.sin(this.t * 0.7)), Math.min(1, dt * 2));
    this.stride += dt * 3.4;
    const s = Math.sin(this.stride), c = Math.cos(this.stride);
    this.root.position.set(this.x, this.baseY + Math.abs(c) * 0.45, this.z);
    // Each heavy step shakes the ground, more the nearer it is.
    if (Math.abs(s) > 0.98 && !this.stepped) {
      this.stepped = true;
      const near = clamp(1 - Math.abs(this.z) / 140, 0, 1);
      this.world.shake = Math.max(this.world.shake, 0.5 * near);
      if (near > 0.1) this.world.sfx('thud', { gain: 0.5 + near });
    } else if (Math.abs(s) < 0.5) {
      this.stepped = false;
    }

    // It fires as it comes, while it is still far enough off to dodge: three or four booms about a second apart.
    const next = 0.5 + this.calls * 1.15;
    const inhale = clamp(1 - (next - this.t) / 0.5, 0, 1);
    if (this.calls < 4 && this.z < -70 && this.t >= next) this.call(run, speed);
    this.recoil = Math.max(0, this.recoil - dt * 2.5);
    const b = this.bones;
    if (b) {
      b.thighL.rotation.x = s * 0.4;
      b.thighR.rotation.x = -s * 0.4;
      b.shinL.rotation.x = Math.max(0, c) * 0.6;
      b.shinR.rotation.x = Math.max(0, -c) * 0.6;
      b.armL.rotation.x = -s * 0.3;
      b.armR.rotation.x = s * 0.3;
      b.foreL.rotation.x = -0.15 - Math.max(0, -s) * 0.25;
      b.foreR.rotation.x = -0.15 - Math.max(0, s) * 0.25;
      b.chest.rotation.x = 0.06 + inhale * -0.12 + this.recoil * 0.1;
      // The neck rears back to breathe in, then snaps forward to fire; the horns swing to follow the truck.
      b.neck.rotation.x = -inhale * 0.35 + this.recoil * 0.45;
      b.neck.rotation.z = Math.sin(this.t * 1.3) * 0.06;
      b.head.rotation.y = clamp((truck.x - this.x) * this.side * 0.02, -0.4, 0.4) * -1 + Math.sin(this.t * 2.1) * 0.08;
      b.head.rotation.x = inhale * 0.2 - this.recoil * 0.25;
    }

    for (const w of this.waves) {
      w.age += dt;
      w.z += w.speed * dt;
      w.group.position.z = w.z;
      w.ripples.forEach((r, i) => { r.scale.x = 0.92 + 0.08 * Math.sin(this.t * 24 + i); });
      const fade = clamp(w.age / 0.35, 0, 1);
      w.material.opacity = (0.4 + 0.12 * Math.sin(this.t * 30)) * fade;
      w.vapour.opacity = 0.11 * fade;
      // Dust is thrown up along the road in front of it.
      for (const x of w.lanes) {
        if (Math.random() < dt * 26) this.world.fx.emit('dust', x + rand(-1.6, 1.6), 0.2, w.z - 1.5, { spread: 1.2, scale: 1.3, life: 0.7, color: 0xcfc6b8 });
      }
      w.hit ??= new Set();
      for (const r of this.world.riders) {
        if (w.hit.has(r.truck) || !(w.z > -0.5 && w.z < 4 && r.truck.y < 1.0 && w.lanes.some(x => Math.abs(r.truck.x - x) < 2.0))) continue;
        w.hit.add(r.truck);
        this.world.hurt(r.run, r.truck, 'sound');
        this.world.shake = 1;
      }
      // The crack as it goes by, hit or not.
      if (!w.passed && w.z > -1) {
        w.passed = true;
        this.world.sfx('sonic');
        this.world.shake = Math.max(this.world.shake, 0.4);
      }
      if (w.z > 20) this.drop(w);
    }
    this.waves = this.waves.filter(w => !w.gone);
    for (const r of this.blasts) {
      r.age += dt;
      const k = clamp(r.age / 0.55, 0, 1);
      r.mesh.scale.setScalar(0.6 + k * 4.5);
      r.material.opacity = r.age < 0 ? 0 : 0.8 * (1 - k);
      if (r.age > 0.55) {
        r.gone = true;
        r.mesh.geometry.dispose();
        r.material.dispose();
        this.world.scene.remove(r.mesh);
      }
    }
    this.blasts = this.blasts.filter(r => !r.gone);
    if (this.z > 30 && this.waves.length === 0) this.done = true;
  }

  drop(w) {
    w.gone = true;
    w.group.traverse(o => { if (o.userData.own) o.geometry.dispose(); });
    w.material.dispose();
    w.vapour.dispose();
    this.world.scene.remove(w.group);
  }

  dispose() {
    for (const w of this.waves) if (!w.gone) this.drop(w);
    for (const r of this.blasts) {
      r.mesh.geometry.dispose();
      r.material.dispose();
      this.world.scene.remove(r.mesh);
    }
    this.world.chase = 0;
    this.world.scene.remove(this.root);
    release(this.root);
  }
}

// --- Tower blocks give way on both sides, then an overpass comes down across the road. ---

class Collapse extends SetPiece {
  constructor(world) {
    super(world);
    this.count = 0;
    this.finished = false;
    this.falling = [];
    this.arches = [];
    this.side = pick([-1, 1]);
    this.rows = { coins: 2, husks: 1 };
  }

  topple(side, speed) {
    const z = -Math.max(100, speed * 3);
    const height = rand(17, 22), width = 5;
    const pivot = new THREE.Group();
    const face = E.mat(0xffffff, { map: textures().dayFacades[Math.floor(rand(0, 4))], roughness: 0.9 });
    const block = E.part(pivot, E.geo.box, face, width, height, 7, side * (width / 2), height / 2, 0);
    block.castShadow = true;
    pivot.position.set(side * 8, 0, z);
    this.world.scene.add(pivot);
    // Rubble spills into the lanes on that side as the tower comes down.
    const spill = new THREE.Group();
    const concrete = E.mat(0x9c958a, { map: textures().concrete });
    for (let i = 0; i < 20; i++) {
      const chunk = E.part(spill, E.geo.rock, concrete, rand(0.7, 2), rand(0.5, 1.6), rand(0.7, 2), rand(-2.8, 2.8), rand(0.1, 0.8), rand(-1.4, 1.4));
      chunk.rotation.set(rand(0, 3), rand(0, 3), 0);
      chunk.castShadow = true;
    }
    spill.position.set(side * 3.0, -3, z);
    this.world.scene.add(spill);
    this.world.addHazard({ type: 'fallen', mesh: spill, x: side * 3.0, z, hw: 2.9, hd: 1.4, h: 1.8 });
    this.falling.push({ pivot, spill, side, fall: 0 });
    this.world.sfx('rumble');
  }

  finale(speed) {
    const z = -Math.max(115, speed * 3.4);
    const arch = E.makeOverpass();
    arch.position.z = z - 8;
    this.world.scene.add(arch);
    this.arches.push(arch);
    this.world.spawn('ramp', 0, z, { width: 12 });
    this.world.spawn('gap', 0, z - 9, { width: 12.6, length: 8 });
    [2.6, 3.6, 4.2, 4.2, 3.6, 2.6].forEach((y, i) => this.world.spawn('coin', (i % 3 - 1) * 2, z - 4 - i * 2.4, { y }));
    this.world.toast('Road collapsed: hit the ramp!');
  }

  update(dt, speed) {
    this.step(dt);
    // The wait at the start lets hazards already on the road go past first.
    if (!this.leaving && this.count < 3 && this.t > 1.5 + this.count * 2.3) {
      this.topple(this.count % 2 ? -this.side : this.side, speed);
      // Nothing else may stand beside the rubble: the other lanes are the only way past.
      const at = this.falling.at(-1).pivot.position.z;
      this.world.sweepAway(e => !['fallen', 'coin', 'husk'].includes(e.type) && !FORKY.includes(e.type) && Math.abs(e.z - at) < 16);
      this.count += 1;
    } else if (!this.leaving && !this.finished && this.t > 8.2) {
      this.finale(speed);
      this.finished = true;
    }
    if (this.t > EVENTS.collapse) this.done = true;

    for (const f of this.falling) {
      f.pivot.position.z += speed * dt;
      f.spill.position.z = f.pivot.position.z;
      if (f.fall < 1) {
        f.fall = Math.min(1, f.fall + dt * 0.8);
        f.pivot.rotation.z = f.side * f.fall * f.fall * 1.18;
        f.spill.position.y = -3 + 3 * f.fall * f.fall;
        if (f.fall === 1) {
          for (let i = 0; i < 26; i++) this.world.fx.emit('dust', f.side * rand(0, 7), 1, f.pivot.position.z, { spread: 2.5, scale: 2.4 });
          this.world.burst(f.side * 3, 0.5, f.pivot.position.z, 0xd8c8b0, 22, 10);
          this.world.sfx('boom');
          this.world.shake = 1;
        }
      }
    }
    for (const arch of this.arches) arch.position.z += speed * dt;
  }

  dispose() {
    for (const f of this.falling) this.world.scene.remove(f.pivot, f.spill);
    for (const a of this.arches) this.world.scene.remove(a);
  }
}

// --- Burning rock from the sky. Watch the fireball, not the ground. ---

class Bombardment extends SetPiece {
  constructor(world, shower) {
    super(world);
    this.shower = shower;
    this.left = shower ? 5 : 6;
    this.gapTime = shower ? 3.0 : 1.6;
    this.timer = 1.5;
    this.bombs = [];
    // The lava and the night road keep coming meanwhile.
    this.rows = shower ? { block: 2, coins: 2, husks: 1 } : { lava: 2, husks: 1, coins: 2 };
  }

  update(dt, speed, run, truck) {
    this.step(dt);
    this.timer -= dt;
    if (!this.leaving && this.left > 0 && this.timer <= 0) {
      this.timer = this.gapTime;
      this.left -= 1;
      const flight = 2.2;
      // Some come down on you; others crater the road ahead.
      const direct = Math.random() < (this.shower ? 0.4 : 0.55);
      const x = direct ? clamp(pick(this.world.riders).truck.x + rand(-1.2, 1.2), -4.8, 4.8) : rand(-4.8, 4.8);
      const z = -speed * flight - (direct ? 0 : rand(14, 34));
      const bomb = { x, z, t: 0, flight, mesh: E.makeMeteor(), from: new THREE.Vector3(x + rand(-26, 26), 34, z - 40) };
      bomb.mesh.traverse(o => { if (o.isMesh) o.castShadow = true; });
      this.world.scene.add(bomb.mesh);
      this.bombs.push(bomb);
      this.world.sfx('incoming');
    }

    for (const bomb of this.bombs) {
      bomb.t += dt;
      bomb.z += speed * dt;
      const k = Math.min(1, bomb.t / bomb.flight);
      bomb.mesh.position.set(lerp(bomb.from.x, bomb.x, k), lerp(bomb.from.y, 0.8, k), lerp(bomb.from.z + speed * bomb.t, bomb.z, k));
      bomb.mesh.rotation.x += dt * 6;
      const p = bomb.mesh.position;
      this.world.fx.emit('fire', p.x, p.y + 0.5, p.z, { scale: 2 });
      this.world.fx.emit('smoke', p.x, p.y + 1, p.z, { scale: 1.3 });
      if (k < 1) continue;
      bomb.done = true;
      this.world.scene.remove(bomb.mesh);
      for (const r of this.world.riders) if (Math.abs(r.truck.x - bomb.x) < 2.3 && Math.abs(bomb.z) < 4 && r.truck.y < 2.5) this.world.hurt(r.run, r.truck, 'bomb');
      this.world.spawn('gap', bomb.x, Math.min(bomb.z, -1), { width: 3.4, length: 5 });
      this.world.fireball(bomb.x, bomb.z, 1.4);
      this.world.burst(bomb.x, 0.5, bomb.z, 0xff9a30, 24, 12);
      this.world.sfx('boom');
      this.world.shake = Math.max(this.world.shake, 0.6);
    }
    this.bombs = this.bombs.filter(b => !b.done);
    if ((this.left === 0 || this.leaving) && this.bombs.length === 0) {
      this.after = (this.after ?? 0) + dt;
      if (this.after > 1.5) this.done = true;
    }
  }

  dispose() {
    for (const b of this.bombs) this.world.scene.remove(b.mesh);
  }
}

// --- A wall of water or snow takes the whole road. The only way out is shelter. ---

// The front of a breaking wave, seen end on, moving towards +x. It stands 5.4 high.
function surgeFront(material, length) {
  const shape = new THREE.Shape();
  shape.moveTo(-26, 0);
  shape.bezierCurveTo(-14, 1.2, -8, 4.2, -3, 5.2);
  shape.bezierCurveTo(0.5, 5.9, 3.6, 5.2, 4.4, 3.4);
  shape.bezierCurveTo(2.8, 4.3, 1.4, 3.9, 1.4, 2.8);
  shape.bezierCurveTo(1.8, 1.6, 3.2, 0.8, 4.6, 0);
  shape.lineTo(-26, 0);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 20 });
  geometry.translate(0, 0, -length / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.own = true;
  return mesh;
}

const SURGES = {
  tsunami: { headOn: true, height: 2.8, shelter: 'deck', warning: 'TSUNAMI! Get up the ramp!', colour: 0x1f7a78, foam: 0xffffff, spray: 0xbfe0e8, sound: 'splash' },
  avalanche: { headOn: false, height: 1.6, shelter: 'shed', warning: 'AVALANCHE! Into the snow shelter!', colour: 0xc2d0e2, foam: 0xffffff, spray: 0xffffff, sound: 'rumble' },
};

class Surge extends SetPiece {
  constructor(world, kind, speed, truck) {
    super(world);
    this.kind = kind;
    this.info = SURGES[kind];
    this.side = pick([-1, 1]);
    // The shelter stands in one lane, far enough off to reach.
    const lead = 3.8 * speed;
    const slope = this.info.shelter === 'deck' ? 46 : 0;
    const length = slope * 2 + speed * 3.4;
    const centre = -lead - length / 2;
    // The lane with the least already lying in the way.
    const inWay = l => world.entities.filter(e => e.alive && Math.abs(e.x - l) < e.hw + 2 && e.z < -lead && e.z > -lead - length - 8).length;
    const x = world.setpieces.dueLane ?? LANES.slice().sort((a, b) => inWay(a) - inWay(b))[0];
    this.laneX = x;
    // Coins only go where it is safe to be: inside the shelter, never on the lanes the wave takes.
    this.freeX = x;
    this.rows = this.info.shelter === 'deck' ? { husks: 1 } : { coins: 1 };
    // Only the solid things that would sit in its footprint go. Coins and zombies there stay and are overrun.
    world.clearLane(x, centre - length / 2, -lead, ['coin', 'husk', 'crate', 'repair', 'gap', 'lava', 'thrower']);
    // Under a raised slab a coin on the ground could never be reached.
    if (this.info.shelter === 'deck') world.sweepAway(e => e.type === 'coin' && e.y < 1.5 && Math.abs(e.x - x) < 2.4 && e.z < -lead);
    if (this.info.shelter === 'deck') {
      this.shelter = world.spawn('deck', x, centre, { length, height: 14.5, slope, width: 4.8 });
      for (let u = slope + 4; u < length - slope; u += 4) world.spawn('coin', x, -lead - u, { y: 15.5 });
    } else {
      this.shelter = world.spawn('shed', x, centre, { length });
      for (let u = 6; u < length - 4; u += 4) world.spawn('coin', x, -lead - u);
    }
    // Arrives when the truck is well inside.
    this.strikeAt = (lead + slope + speed * 1.1) / speed;
    // The road already streams towards the truck at `speed`, so to look like it is rolling in the wave has to beat
    // that: it runs the sea's own pace on top of it, and overtakes the houses and the ground as it comes.
    this.rate = speed + 24;

    const water = kind === 'tsunami';
    this.material = water
      ? surgeWater()
      : new THREE.MeshStandardMaterial({
        color: this.info.colour, roughness: 0.85, metalness: 0, map: textures().concrete, side: THREE.DoubleSide, emissive: 0x2a323c,
      });
    this.wall = new THREE.Group();
    const span = this.info.headOn ? 260 : 420;
    this.wall.add(surgeFront(this.material, span));
    const foam = E.mat(this.info.foam, { emissive: 0x71828a, roughness: 0.6 });
    this.foam = [];
    for (let i = 0; i < 150; i++) {
      const along = this.info.headOn ? rand(-45, 45) : rand(-190, 60);
      // Head-on, the foam rides the lip so the dark face shows beneath it.
      const lump = this.info.headOn
        ? E.part(this.wall, E.geo.rock, foam, rand(0.5, 1.3), rand(0.2, 0.55), rand(0.8, 2.6), rand(0.5, 4.2), rand(4.8, 5.6), along)
        : E.part(this.wall, E.geo.rock, foam, rand(0.6, 2.4), rand(0.4, 1.4), rand(1, 3.4), rand(-1, 4.6), rand(3.4, 5.4), along);
      lump.userData.home = lump.position.y;
      this.foam.push(lump);
    }
    if (this.info.headOn) {
      // A wall of sea across the whole road, coming straight at the windscreen.
      this.wall.rotation.y = -Math.PI / 2;
      this.wall.position.set(0, 0, -4.6 - this.strikeAt * this.rate);
    } else {
      this.wall.scale.x = -this.side; // face the road
      this.wall.position.set(this.side * 75, 0, -60);
    }
    world.scene.add(this.wall);
    world.toast(this.info.warning);
    world.sfx('alarm');
    world.sfx('rumble');
  }

  blocksCoin(x, y) {
    return this.info.shelter === 'deck' && Math.abs(x - this.laneX) < 2.4 && y < 3;
  }

  update(dt, speed, run, truck) {
    this.step(dt);
    const wait = this.strikeAt - this.t;
    const { headOn, height, spray } = this.info;
    if (headOn) {
      this.wall.position.z = -4.6 - wait * this.rate;
    } else {
      // It looms closer, then pours across the road in a little over a second.
      let offset;
      if (wait > 0.5) offset = lerp(75, 17, clamp(1 - (wait - 0.5) / this.strikeAt, 0, 1));
      else offset = 17 - (0.5 - wait) * 36;
      this.wall.position.x = this.side * Math.max(offset, -34);
    }
    this.wall.position.y = wait < -1.1 ? (wait + 1.1) * 5 : 0;
    this.wall.scale.y = height * (0.6 + 0.4 * clamp(this.t / 2.5, 0, 1));
    this.foam.forEach((f, i) => { f.position.y = f.userData.home + Math.sin(this.t * 9 + i) * 0.5; });
    if (this.material.map) this.material.map.offset.y += dt * 0.25;

    this.world.shake = Math.max(this.world.shake, clamp(1 - Math.abs(wait) / 4, 0, 1) * 0.6);

    // Spray or powder boils off the front all the way in.
    const puff = (color, x, y, z, scale) => this.world.fx.emit('dust', x, y, z, { color, spread: 2.5, scale, life: 1 });
    const boil = wait < 2 && wait > -1.5 ? 5 : 2;
    for (let i = 0; i < boil; i++) {
      if (headOn) {
        // Churn at the foot of the wave, leaving the face of it in view.
        const front = this.wall.position.z + 5.5;
        if (front < 4) puff(spray, rand(-22, 22), rand(0.2, 1.6), front, 2.4);
      } else {
        puff(spray, this.wall.position.x - this.side * rand(3, 6), rand(0, 8), rand(-70, 4), 3.4);
      }
    }

    // The crest reaches each truck in turn.
    this.struckBy ??= new Set();
    for (const r of this.world.riders) {
      const t = r.truck;
      const arrived = headOn ? wait <= 0 : wait < 0.5 && this.wall.position.x * this.side < t.x * this.side + 3;
      if (this.struckBy.has(t) || !arrived) continue;
      this.struckBy.add(t);
      if (!this.struck) {
        this.struck = true;
        this.world.sfx(this.info.sound);
        this.world.sfx('boom');
      }
      const sheltered = this.info.shelter === 'deck' ? t.y > 11 : this.world.inShed(this.shelter, t);
      if (!sheltered) {
        this.world.swamp(r.run, t);
        for (let i = 0; i < 30; i++) this.world.fx.emit('dust', t.x + rand(-3, 3), rand(0, 4), rand(-4, 2), { color: spray, spread: 2, scale: 4, life: 1.2 });
      }
    }
    if (this.t > this.strikeAt + 2.6) this.done = true;
  }

  dispose() {
    this.wall.traverse(o => { if (o.userData.own) o.geometry.dispose(); });
    if (!this.material.isShaderMaterial) this.material.dispose();
    this.world.scene.remove(this.wall);
  }
}

// --- A twister comes down the road, dragging the truck towards it and flinging wreckage. ---

class Tornado extends SetPiece {
  constructor(world) {
    super(world);
    Object.assign(this, E.makeTornado());
    this.side = pick([-1, 1]);
    this.z = -170;
    this.x = this.side * 8;
    this.timer = 2.5;
    this.rows = { coins: 2, husks: 1 };
    this.mesh.position.set(this.x, 0, this.z);
    world.scene.add(this.mesh);
    world.sfx('rumble');
  }

  update(dt, speed, run, truck) {
    this.step(dt);
    // It closes in, hangs ahead throwing things, then sweeps past.
    const hanging = this.t < 8.5 && !this.leaving;
    this.z += (this.t < 3.5 ? 36 : hanging ? 0 : speed * 0.9) * dt;
    if (hanging) this.z = Math.min(this.z, -38);
    this.x = Math.sin(this.t * 0.85) * 5.5 * this.side;
    this.mesh.position.set(this.x, 0, this.z);
    this.layers.forEach((layer, i) => {
      layer.rotation.y += dt * (9 - i * 0.25);
      layer.position.x = Math.sin(this.t * 3 + i * 0.4) * i * 0.07;
      const a = layer.rotation.y * 0.8 + i * i * 1.7;
      const r = layer.geometry.parameters.radiusTop * 1.15;
      layer.userData.chunk.position.set(Math.cos(a) * r, layer.position.y, Math.sin(a) * r);
    });
    for (let i = 0; i < 2; i++) this.world.fx.emit('dust', this.x, 0.5, this.z, { spread: 4, scale: 2.4 });
    if (this.z > -75) {
      for (const r of this.world.riders) r.truck.x = clamp(r.truck.x + Math.sign(this.x - r.truck.x) * 4 * dt, -5.2, 5.2);
      this.world.shake = Math.max(this.world.shake, 0.3);
    }
    this.timer -= dt;
    if (this.t > 2.5 && hanging && this.timer <= 0) {
      this.timer = 0.75;
      this.world.lob(new THREE.Vector3(this.x, rand(5, 10), this.z), pick(this.world.riders).truck, speed, { kind: pick(['rubble', 'can']), spread: 1.4, time: 1.3 });
    }
    this.struckBy ??= new Set();
    for (const r of this.world.riders) {
      if (this.struckBy.has(r.truck) || Math.abs(this.z) >= 4 || Math.abs(this.x - r.truck.x) >= 2.2) continue;
      this.struckBy.add(r.truck);
      if (this.world.hurt(r.run, r.truck, 'twister')) r.truck.launch(12);
    }
    if (this.z > 30 || this.t > EVENTS.tornado) this.done = true;
  }

  dispose() {
    for (const layer of this.layers) {
      layer.geometry.dispose();
      layer.material.dispose();
    }
    this.world.scene.remove(this.mesh);
  }
}

const KINDS = {
  rex: { make: w => new Giant(w, 'rex'), warning: 'It is enormous. Do not get trodden on!' },
  yeti: { make: w => new Giant(w, 'yeti'), warning: 'Something huge is coming out of the snow!' },
  wailer: { make: w => new Wailer(w), warning: 'Siren Head! Dodge the sonic booms!' },
  collapse: { make: w => new Collapse(w), warning: 'The towers are coming down!' },
  bombs: { make: w => new Bombardment(w, false), warning: 'The volcano is throwing rock!' },
  starfall: { make: w => new Bombardment(w, true), warning: 'Meteors!' },
  tsunami: { make: (w, speed, truck) => new Surge(w, 'tsunami', speed, truck) },
  avalanche: { make: (w, speed, truck) => new Surge(w, 'avalanche', speed, truck) },
  tornado: { make: w => new Tornado(w), warning: 'Tornado on the road!' },
};

export class SetPieces {
  constructor(world) {
    this.world = world;
    this.active = null;
    this.due = false;
    this.enabled = true;
    this.reset();
  }

  reset() {
    this.active?.dispose();
    this.active = null;
    this.fired = new Set();
  }

  start(name, speed, truck, leg = 0) {
    this.active?.dispose();
    // A fallen building is never taken away from under the player: update() waits for it to pass.
    this.active = KINDS[name].make(this.world, speed, truck);
    this.active.leg = leg;
    this.active.name = name;
    if (KINDS[name].warning) {
      this.world.toast(KINDS[name].warning);
      this.world.sfx('alarm');
    }
  }

  // Each stretch of the route has at most one event, and it ends where it belongs.
  update(dt, speed, run, truck) {
    const i = legIndex(this.world.route, run.dist);
    const leg = this.world.route.legs[i];
    // Shortly before an event no new split roads are laid, and it waits for any still there to pass.
    this.due = this.enabled && !this.active && leg.event && !this.fired.has(i) && run.dist >= leg.eventAt - 250;
    this.dueEvent = this.due ? leg.event : null;
    // For a wave, the shelter lane is settled early, so the coins laid before it lead the way there.
    if (!['tsunami', 'avalanche'].includes(this.dueEvent)) this.dueLane = undefined;
    else this.dueLane ??= pick(LANES);
    if (this.due && run.dist >= leg.eventAt && !this.world.hasFork() && !this.world.hasBreach()) {
      this.fired.add(i);
      if (fits(leg, run.dist, leg.event)) this.start(leg.event, speed, truck, i);
    }
    if (!this.active) return;
    if (this.active.leg !== i) this.active.leave();
    this.active.update(dt, speed, run, truck);
    if (this.active.done) {
      this.active.dispose();
      this.active = null;
    }
  }
}
