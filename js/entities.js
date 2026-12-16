// The player's truck and every model in the game, built from shapes and painted textures.
import * as THREE from 'three';
import { lavaMaterial } from './lava.js';
import { seaWater } from './water.js';
import { textures } from './textures.js';
import { model, zombieBody } from './models.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];

const materials = new Map();
export function mat(color, extra = {}) {
  const key = color + Object.entries(extra).map(([k, v]) => k + (v?.uuid ?? v)).join();
  if (!materials.has(key)) {
    materials.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.08, envMapIntensity: 0.7, ...extra }));
  }
  return materials.get(key);
}
export const glow = (color, power = 1.5) => mat(0x000000, { emissive: color, emissiveIntensity: power });
const painted = (color, extra = {}) => mat(color, { map: textures().grime, roughness: 0.6, metalness: 0.35, ...extra });

export const geo = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 14),
  cone: new THREE.ConeGeometry(0.5, 1, 7),
  rock: new THREE.DodecahedronGeometry(0.5, 0),
  ball: new THREE.SphereGeometry(0.5, 18, 12),
  capsule: new THREE.CapsuleGeometry(0.5, 1, 3, 8),
  tyre: new THREE.TorusGeometry(0.36, 0.16, 10, 20),
  ring: new THREE.RingGeometry(0.6, 1, 28),
};

export function part(parent, geometry, material, sx, sy, sz, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function shadows(object) {
  object.traverse(o => {
    if (o.isMesh && !o.material.transparent) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return object;
}

// A flickering flame. Its parent's userData.fires list lets the world animate it.
const flameMats = new Map();
export function fire(parent, x, y, z, size) {
  const flames = [];
  for (const [color, scale, lift] of [[0xff4a08, 1.0, 0], [0xff9a20, 0.65, -0.1], [0xffe0a0, 0.3, -0.2]]) {
    if (!flameMats.has(color)) {
      flameMats.set(color, new THREE.SpriteMaterial({ map: textures().soft, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    }
    const sprite = new THREE.Sprite(flameMats.get(color));
    sprite.position.set(x, y + lift * size, z);
    sprite.scale.set(size * scale, size * scale * 1.4, 1);
    parent.add(sprite);
    flames.push(sprite);
  }
  (parent.userData.fires ??= []).push({ flames, size, x, y, z });
}

// A solid shape drawn from the side (forward, up) and given thickness.
function profile(points, width, material, bevel = 0.06) {
  const shape = new THREE.Shape(points.map(([f, u]) => new THREE.Vector2(f, u)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8,
  });
  geometry.translate(0, 0, -(width - bevel * 2) / 2);
  geometry.rotateY(Math.PI / 2);
  // Extrusion texture coordinates are in world units; shrink them so grime is not tiny.
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * 0.4);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.own = true; // freed when the wreck it belongs to leaves the road
  return mesh;
}

function wheel(parent, x, y, z, radius, width) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  const spin = new THREE.Group();
  const scale = radius / 0.52;
  const tyre = part(spin, geo.tyre, mat(0x121011, { roughness: 0.95 }), scale, scale, width / 0.32);
  tyre.rotation.y = Math.PI / 2;
  const hub = part(spin, geo.cyl, mat(0x55504a, { metalness: 0.7, roughness: 0.45 }), radius * 1.05, width * 0.8, radius * 1.05);
  hub.rotation.z = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    part(spin, geo.box, mat(0x2a2624, { metalness: 0.6 }), width * 0.86, radius * 0.95, radius * 0.14).rotation.x = (i * Math.PI) / 4;
  }
  pivot.add(spin);
  parent.add(pivot);
  return spin;
}

// The truck faces -z (away from the camera).
export class Truck {
  constructor(scene) {
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    // Sun-bleached paint with a faint glow of its own, so the truck never melts into the road.
    const paint = painted(0xc4703c, { metalness: 0.15, emissive: 0x2a0f04 });
    this.paint = paint;
    const dark = painted(0x4a423c, { metalness: 0.2 });
    const steel = mat(0x5c5852, { metalness: 0.75, roughness: 0.45 });
    const glass = mat(0x0c1318, { roughness: 0.15, metalness: 0.6 });
    const add = mesh => { this.body.add(mesh); return mesh; };

    // Lower body with wheel arches.
    add(profile([[-1.95, 0.72], [-1.95, 1.34], [0.72, 1.38], [1.9, 1.18], [2.0, 0.72], [1.72, 0.66],
      [1.55, 1.04], [0.85, 1.04], [0.68, 0.6], [-0.68, 0.6], [-0.85, 1.04], [-1.55, 1.04], [-1.72, 0.72]], 2.05, paint));
    add(profile([[-0.62, 1.34], [-0.5, 2.02], [0.34, 2.06], [0.86, 1.36]], 1.74, paint));
    add(profile([[-0.47, 1.47], [-0.4, 1.9], [0.27, 1.93], [0.63, 1.47]], 1.79, glass, 0.01));
    // Pale weathered stripe and tailgate plate to pick out the rear from the camera.
    part(this.body, geo.box, painted(0xcfc4ae), 0.3, 0.02, 1.0, 0, 2.11, -0.05);
    part(this.body, geo.box, painted(0xcfc4ae), 1.2, 0.16, 0.04, 0, 1.2, 2.0);
    part(this.body, geo.box, glass, 1.5, 0.66, 0.05, 0, 1.73, -0.625).rotation.x = 0.66;
    part(this.body, geo.box, glass, 1.4, 0.36, 0.05, 0, 1.75, 0.57).rotation.x = -0.16;
    for (const x of [-1.1, 1.1]) {
      for (const z of [-1.2, 1.2]) {
        part(this.body, geo.box, dark, 0.36, 0.1, 1.05, x, 1.13, z);
        part(this.body, geo.box, dark, 0.3, 0.26, 0.08, x, 0.95, z + 0.55);
      }
      part(this.body, geo.box, dark, 0.22, 0.14, 1.2, x * 0.95, 0.66, 0);
    }
    // Armour, ram bar and cargo.
    for (const x of [-0.62, 0.62]) part(this.body, geo.box, dark, 0.08, 0.3, 1.0, x, 1.52, 1.45);
    part(this.body, geo.box, dark, 1.32, 0.08, 1.0, 0, 1.4, 1.45);
    part(this.body, geo.box, painted(0x4a5236), 0.42, 0.46, 0.22, -0.82, 1.62, 1.6);
    part(this.body, geo.box, painted(0x6a2a1e), 0.42, 0.46, 0.22, -0.82, 1.62, 1.32);
    const spare = part(this.body, geo.tyre, mat(0x121011), 0.82, 0.82, 0.9, 0.2, 1.62, 1.55);
    spare.rotation.set(Math.PI / 2 - 0.12, 0, 0);
    for (const y of [0.78, 1.08]) part(this.body, geo.cyl, steel, 0.11, 2.15, 0.11, 0, y, -2.12).rotation.z = Math.PI / 2;
    for (const x of [-0.85, -0.3, 0.3, 0.85]) part(this.body, geo.box, steel, 0.1, 0.55, 0.14, x, 0.93, -2.14);
    for (const x of [-0.7, -0.23, 0.23, 0.7]) part(this.body, geo.cone, steel, 0.13, 0.4, 0.13, x, 0.93, -2.36).rotation.x = -Math.PI / 2;
    part(this.body, geo.box, steel, 2.1, 0.2, 0.18, 0, 0.74, 2.02);
    for (const x of [-0.82, 0.82]) {
      part(this.body, geo.box, glow(0xff1e10, 1.6), 0.3, 0.14, 0.05, x, 1.16, 2.02);
      part(this.body, geo.box, glow(0xfff0c8, 3), 0.34, 0.14, 0.05, x * 0.9, 1.03, -2.0);
      part(this.body, geo.cyl, steel, 0.15, 1.15, 0.15, x * 0.98, 1.6, 0.72);
      part(this.body, geo.cyl, dark, 0.17, 0.16, 0.17, x * 0.98, 2.22, 0.72);
    }
    for (const x of [-0.82, 0.82]) part(this.body, geo.cyl, dark, 0.09, 0.75, 0.09, x, 1.72, 0.98).rotation.x = -0.5;
    part(this.body, geo.box, dark, 1.6, 0.08, 0.14, 0, 2.11, -0.36);
    for (const x of [-0.54, -0.18, 0.18, 0.54]) part(this.body, geo.box, glow(0xffdca0, 2), 0.2, 0.12, 0.08, x, 2.19, -0.38);
    part(this.body, geo.cyl, dark, 0.025, 1.7, 0.025, -0.8, 2.6, 0.6).rotation.x = 0.25;

    this.gun = new THREE.Group();
    this.gun.position.set(0, 2.24, 0.1);
    part(this.gun, geo.cyl, steel, 0.62, 0.2, 0.62);
    part(this.gun, geo.box, dark, 0.34, 0.3, 0.6, 0, 0.22, 0.05);
    for (const x of [-0.09, 0.09]) part(this.gun, geo.cyl, steel, 0.1, 1.25, 0.1, x, 0.24, -0.78).rotation.x = Math.PI / 2;
    this.body.add(this.gun);

    this.turretPod = new THREE.Group();
    this.turretPod.position.set(0.72, 2.2, 0.45);
    part(this.turretPod, geo.ball, painted(0x9a8426), 0.46, 0.4, 0.46);
    part(this.turretPod, geo.cyl, dark, 0.1, 0.7, 0.1, 0, 0.02, -0.42).rotation.x = Math.PI / 2;
    this.body.add(this.turretPod);

    this.wheels = [];
    for (const x of [-1.12, 1.12]) {
      for (const z of [-1.2, 1.2]) this.wheels.push(wheel(this.group, x, 0.5, z, 0.52, 0.46));
    }
    shadows(this.group);

    this.lamp = new THREE.SpotLight(0xffe2b0, 90, 60, 0.55, 0.6, 1.4);
    this.lamp.position.set(0, 1.6, -2.1);
    this.lamp.target.position.set(0, 0, -20);
    this.group.add(this.lamp, this.lamp.target);

    scene.add(this.group);
    this.parts = [];
    this.gunZ = this.gun.position.z;
    this.levels = {};
    this.reset({});
  }

  // Swaps the stand-in for the modelled car once it has loaded.
  useModel({ root }) {
    for (const w of this.wheels) this.group.remove(w);
    this.wheels = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'].map(name => root.getObjectByName(name));
    this.gun = root.getObjectByName('gun');
    this.gunZ = this.gun.position.z;
    this.turretPod = root.getObjectByName('turret1');
    this.body.clear();
    this.body.add(...root.children);
    this.group.add(...this.wheels);
    this.group.traverse(o => {
      const match = /^(hull|ram|tyres|jumps|ammo|lights|seal|turret)(\d)(_|$)/.exec(o.name);
      if (match) this.parts.push([o, match[1], Number(match[2])]);
    });
    this.fit(this.levels);
  }

  // Bolts on whatever has been bought. Better tyres are bigger ones too.
  fit(levels) {
    this.levels = levels;
    for (const [object, id, tier] of this.parts) object.visible = (levels[id] ?? 0) >= tier;
    this.turretPod.visible = (levels.turret ?? 0) > 0;
    if (this.parts.length) {
      const size = 1 + 0.045 * (levels.tyres ?? 0);
      for (const w of this.wheels) {
        w.scale.setScalar(size);
        w.position.y = 0.52 * size;
      }
    }
  }

  // Repaints the body, so two trucks on one road can be told apart.
  tint(hex, glow = 0x2a0f04) {
    this.paint.color.setHex(hex);
    this.paint.emissive?.setHex(glow);
  }

  // Makes the truck see-through (a rival driving on another machine, who cannot be touched), or solid again.
  ghostly(on) {
    if (on === !!this.ghosted) return;
    this.ghosted = on;
    if (on) {
      this.solid = [];
      const fade = m => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = 0.5;
        c.depthWrite = false;
        return c;
      };
      this.group.traverse(o => {
        if (!o.isMesh) return;
        this.solid.push([o, o.material]);
        o.material = Array.isArray(o.material) ? o.material.map(fade) : fade(o.material);
      });
    } else {
      for (const [o, m] of this.solid ?? []) o.material = m;
      this.solid = [];
    }
  }

  // The modelled truck's paint is in its vertex colours, so a tint multiplies them (the wear and rust still show through).
  tintModel(r, g, b) {
    this.body.traverse(o => {
      if (!o.isMesh || o.material.name !== 'paint') return;
      o.material = o.material.clone();
      o.material.color.setRGB(r, g, b);
    });
  }

  reset(levels) {
    this.dropLatch();
    this.mend();
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.ground = 0;
    this.invuln = 0;
    this.recoil = 0;
    this.fit(levels);
    this.body.visible = true;
    this.group.visible = true;
    this.group.rotation.set(0, 0, 0);
    this.apply(0);
  }

  // The crash: it flips, the paint chars, the body crumples and two wheels fly off.
  crash() {
    if (this.wrecked) return;
    this.dropLatch();
    const scene = this.group.parent;
    this.wrecked = { t: 0, spin: this.vx < -0.5 ? -1 : 1, bounces: 0, paint: [], loose: [] };
    this.vy = 8;
    this.vx *= 0.4;
    this.body.visible = true;
    this.body.traverse(o => {
      if (!o.isMesh) return;
      this.wrecked.paint.push([o, o.material]);
      const burnt = m => {
        const c = m.clone();
        if (c.color) c.color.multiplyScalar(0.22);
        return c;
      };
      o.material = Array.isArray(o.material) ? o.material.map(burnt) : burnt(o.material);
    });
    this.body.scale.set(1.04, 0.8, 0.92);
    const pair = [...this.wheels].sort(() => Math.random() - 0.5).slice(0, 2);
    for (const w of pair) {
      this.wrecked.loose.push({ w, home: w.position.clone(), v: new THREE.Vector3(rand(-6, 6), rand(5, 9), -rand(1, 7)), spin: rand(5, 11) });
      scene.attach(w);
    }
  }

  // A zombie has jumped on. It stays until the driver swerves it off.
  latchOn(mesh, need) {
    mesh.scale.setScalar(1.3);
    mesh.position.set(0, 1.75, 0.35);
    mesh.rotation.set(0, 0, 0);
    this.group.add(mesh);
    this.latch = { mesh, need, t: 0, meter: 0, dir: 0, lastFlip: -9, lurch: 0.6, chew: 0 };
  }

  // Counts quick changes of direction, yanks the wheel now and then, and says how the driver may steer.
  latchStep(dt, steer) {
    const L = this.latch;
    L.t += dt;
    if (steer !== 0 && steer !== L.dir) {
      if (L.dir !== 0 && L.t - L.lastFlip < 0.6) L.meter += 1;
      L.dir = steer;
      L.lastFlip = L.t;
    }
    L.meter = Math.max(0, L.meter - dt * 0.45);
    // It yanks the wheel: every so often the truck is dragged hard to one side for a moment.
    L.lurch -= dt;
    if (L.lurch <= 0) {
      // Always weaker than a full countersteer (0.6), so a driver who fights it is never dragged into a gap.
      L.push = L.push ? 0 : (Math.random() < 0.5 ? -1 : 1) * rand(0.3, 0.45);
      L.lurch = L.push ? rand(0.35, 0.6) : rand(0.25, 0.7);
    }
    // It rocks with every swerve and thrashes at the roof.
    const m = L.mesh;
    m.rotation.z = Math.sin(L.t * 17) * 0.22 - this.vx * 0.05;
    m.rotation.x = 0.35 + Math.sin(L.t * 23) * 0.12;
    // Hands up, clawing at the windscreen.
    m.userData.walk?.arms.forEach((a, i) => {
      a.rotation.x = Math.sin(L.t * 20 + i * 2) * 0.45 - (m.userData.walk.scorched ? 2.2 : 0);
      a.rotation.z = Math.sin(L.t * 13 + i * 3) * 0.3;
    });
    return { steer: THREE.MathUtils.clamp(steer * 0.6 + (L.push || 0), -1.2, 1.2), progress: Math.min(1, L.meter / L.need), shaken: L.meter >= L.need };
  }

  dropLatch() {
    if (!this.latch) return;
    this.group.remove(this.latch.mesh);
    this.latch = null;
  }

  // Puts everything back after a crash.
  mend() {
    const k = this.wrecked;
    if (!k) return;
    for (const [mesh, material] of k.paint) mesh.material = material;
    for (const { w, home } of k.loose) {
      this.group.add(w);
      w.position.copy(home);
      w.rotation.set(0, 0, 0);
    }
    this.body.scale.set(1, 1, 1);
    this.group.rotation.set(0, 0, 0);
    this.wrecked = null;
  }

  // Tumbles over, skids and settles on its roof. `speed` is how fast the road is still going by.
  wreckStep(dt, speed) {
    const k = this.wrecked;
    if (!k) return;
    k.t += dt;
    if (this.y > 0 || this.vy > 0) {
      this.vy -= 28 * dt;
      this.y += this.vy * dt;
      if (this.y <= 0 && this.vy <= 0) {
        this.y = 0;
        this.vy = k.bounces++ < 2 ? -this.vy * 0.3 : 0;
        if (this.vy < 1) this.vy = 0;
      }
    }
    this.vx *= Math.pow(0.05, dt);
    this.x = THREE.MathUtils.clamp(this.x + this.vx * dt, -5.2, 5.2);
    const roll = 1 - (1 - Math.min(1, k.t / 1.2)) ** 2;
    const angle = k.spin * Math.PI * roll;
    this.group.rotation.set(Math.sin(k.t * 7) * 0.06 * (1 - roll), 0, angle);
    // Rolling about its wheels would sink the roof into the road, so lift it.
    // A wreck left behind on a road still going by (versus mode) slides back with it.
    if (this.rollsAway) k.slide = (k.slide ?? 0) + speed * dt;
    this.group.position.set(this.x, this.y + 1.7 * (1 - Math.cos(angle)) / 2, k.slide ?? 0);
    this.group.visible = (k.slide ?? 0) < 24;
    for (const l of k.loose) {
      l.v.y -= 28 * dt;
      l.w.position.x += l.v.x * dt;
      l.w.position.y += l.v.y * dt;
      l.w.position.z += (l.v.z + speed) * dt;
      l.w.rotation.x += l.spin * dt;
      if (l.w.position.y < 0.45) {
        l.w.position.y = 0.45;
        l.v.y = Math.abs(l.v.y) > 3 ? -l.v.y * 0.4 : 0;
        l.v.x *= 0.7;
        l.v.z *= 0.7;
        l.spin *= 0.8;
      }
    }
  }

  // Headlights work harder in the dark; a light bar throws them further.
  lights(dark, level) {
    this.lamp.intensity = 90 + dark * (600 + level * 350);
    this.lamp.distance = 60 + dark * (50 + level * 35);
    this.lamp.angle = 0.55 + dark * (0.05 + level * 0.07);
    this.lamp.target.position.z = -20 - level * 9;
  }

  get airborne() {
    return this.y > (this.ground ?? 0) + 0.05 || this.vy > 0;
  }

  launch(power) {
    this.vy = power;
  }

  update(dt, steerInput, steerSpeed, speed, ground = 0, grip = 1) {
    const targetVx = steerInput * steerSpeed;
    this.vx += (targetVx - this.vx) * Math.min(1, dt * 14 * grip);
    this.ground = ground;
    this.x = THREE.MathUtils.clamp(this.x + this.vx * dt, -5.2, 5.2);
    if (this.airborne) {
      this.vy -= 28 * dt;
      this.y += this.vy * dt;
      if (this.y <= ground && this.vy <= 0) {
        this.landed = this.vy < -4;
        this.y = ground;
        this.vy = 0;
      }
    } else {
      this.y = ground; // follows slopes
    }
    this.invuln = Math.max(0, this.invuln - dt);
    this.recoil = Math.max(0, this.recoil - dt * 4);
    for (const w of this.wheels) w.rotation.x -= (speed * dt) / 0.52;
    this.apply(speed);
  }

  apply(speed) {
    this.time = (this.time || 0) + 0.016;
    this.group.position.set(this.x, this.y, 0);
    this.group.rotation.y = -this.vx * 0.022;
    this.group.rotation.x = this.vy * 0.018;
    this.body.rotation.z = this.vx * 0.012;
    this.body.position.y = speed > 0 && !this.airborne ? Math.sin(this.time * 37) * 0.018 : 0;
    this.gun.position.z = this.gunZ + this.recoil * 0.25;
    this.body.visible = this.invuln <= 0 || Math.floor(this.invuln * 16) % 2 === 0;
  }
}

// Each factory returns a group plus the half width, half depth and height used for collisions.
const CAR_SHAPES = [
  { low: [[-1.8, 0.4], [-1.82, 1.0], [-1.1, 1.08], [1.0, 1.05], [1.8, 0.86], [1.82, 0.4]], cab: [[-1.0, 1.05], [-0.55, 1.6], [0.45, 1.58], [1.0, 1.05]] },
  { low: [[-1.8, 0.4], [-1.82, 1.2], [1.3, 1.2], [1.8, 0.9], [1.82, 0.4]], cab: [[-1.78, 1.18], [-1.72, 1.82], [0.85, 1.8], [1.35, 1.18]] },
  { low: [[-1.82, 0.45], [-1.82, 1.1], [0.9, 1.1], [1.78, 0.95], [1.8, 0.45]], cab: [[-0.15, 1.1], [0.0, 1.72], [0.75, 1.7], [1.15, 1.1]] },
];

export function makeWreck() {
  const g = new THREE.Group();
  const shell = new THREE.Group();
  const paint = painted(pick([0xa85a3c, 0x6e8a96, 0xb09868, 0x84885a, 0xc4beb0]), { metalness: 0.15 });
  const shape = pick(CAR_SHAPES);
  shell.add(profile(shape.low, 2.15, paint));
  shell.add(profile(shape.cab, 1.85, paint));
  const window = shape.cab.map(([f, u], i) => [f * 0.84, i === 0 || i === 3 ? u + 0.08 : u - 0.1]);
  shell.add(profile(window, 1.9, mat(0x060506, { roughness: 0.3, metalness: 0.4 }), 0.01));
  for (const x of [-1.05, 1.05]) {
    for (const z of [-1.2, 1.2]) {
      if (Math.random() < 0.85) wheel(shell, x, 0.38, z, 0.4, 0.34);
    }
  }
  part(shell, geo.box, mat(0x2a2624, { metalness: 0.7 }), 2.2, 0.18, 0.12, 0, 0.55, -1.86).rotation.z = rand(-0.2, 0.2);
  part(shell, geo.box, glow(0x7a1008, 1.2), 1.6, 0.12, 0.05, 0, 0.85, 1.85);
  part(shell, geo.box, paint, 1.0, 0.06, 0.9, -1.2, 1.1, 0.1).rotation.z = rand(0.4, 1.0); // a door hanging open
  shell.rotation.set(0, rand(-0.3, 0.3), rand(-0.06, 0.06));
  g.add(shell);
  shadows(shell);
  if (Math.random() < 0.55) fire(g, rand(-0.4, 0.4), 1.5, rand(-1.4, -0.6), rand(1.3, 2.1));
  return { mesh: g, hw: 1.15, hd: 1.8, h: 1.6 };
}

export function makeRock(urban = false) {
  const g = new THREE.Group();
  if (urban) {
    const concrete = mat(0xb6aea2, { map: textures().concrete });
    part(g, geo.box, concrete, 2.3, 0.55, 1.9, 0, 0.75, 0).rotation.set(0.35, rand(-0.6, 0.6), rand(0.3, 0.55));
    part(g, geo.box, concrete, 1.6, 0.9, 1.4, -0.3, 0.45, 0.3).rotation.set(0.1, rand(0, 3), -0.2);
    for (let i = 0; i < 5; i++) {
      part(g, geo.cyl, mat(0x4a2a1a, { metalness: 0.7 }), 0.08, rand(0.9, 1.6), 0.08, rand(-0.9, 0.9), 1.4, rand(-0.5, 0.5))
        .rotation.set(rand(-0.8, 0.8), 0, rand(-0.8, 0.8));
    }
    for (let i = 0; i < 6; i++) part(g, geo.rock, concrete, 0.5, 0.35, 0.5, rand(-1.2, 1.2), 0.15, rand(-1, 1.1));
  } else {
    const stone = mat(0x8a6a56, { map: textures().ground, flatShading: true });
    part(g, geo.rock, stone, 2.5, 2.0, 2.5, 0, 0.85, 0).rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    part(g, geo.rock, stone, 1.2, 0.9, 1.2, 0.9, 0.3, 0.7).rotation.set(rand(0, 3), rand(0, 3), 0);
    part(g, geo.rock, stone, 0.7, 0.5, 0.7, -1, 0.2, 0.6);
  }
  shadows(g);
  return { mesh: g, hw: 1.2, hd: 1.2, h: 1.6 };
}

export function makeDrum() {
  const g = new THREE.Group();
  const paint = painted(0x8e1f14);
  const band = mat(0x1e1b1a, { metalness: 0.7, roughness: 0.4 });
  part(g, geo.cyl, paint, 1.25, 1.5, 1.25, 0, 0.75, 0);
  for (const y of [0.06, 0.5, 1.0, 1.46]) part(g, geo.cyl, band, 1.32, 0.09, 1.32, 0, y, 0);
  part(g, geo.box, glow(0xffa512, 1.6), 0.55, 0.3, 0.05, 0, 0.75, 0.63);
  part(g, geo.cyl, band, 0.22, 0.14, 0.22, 0.28, 1.56, 0);
  shadows(g);
  return { mesh: g, hw: 0.7, hd: 0.7, h: 1.5 };
}

function limb(parent, material, x, y, z, length, radius) {
  const joint = new THREE.Group();
  joint.position.set(x, y, z);
  part(joint, geo.capsule, material, radius * 2, length / 2, radius * 2, 0, -length / 2, 0);
  parent.add(joint);
  return joint;
}

// Every bolt-on piece of the zombie model, hidden until a zombie is given it.
const GEAR = ['hood', 'mask', 'lenses', 'bag', 'helmet', 'visor', 'pauldL', 'pauldR', 'plate', 'strap'];
const ARMOUR = ['pauldL', 'pauldR', 'strap', 'plate', 'helmet', 'visor'];

// What the walk cycle moves. Every zombie is hunched with its arms out to grab; only the timing and the stoop differ.
function walkRig(b, body) {
  return {
    body, hips: b.hips, chest: b.chest, head: b.head,
    legs: [b.thighL, b.thighR], shins: [b.shinL, b.shinR], arms: [b.armL, b.armR], fores: [b.foreL, b.foreR],
    phase: rand(0, 6), lurch: rand(0.85, 1.15), reach: rand(-0.12, 0.12),
  };
}

// kind: 'walker' (hoodie, tee, hi-vis or burnt), 'thrower' (gas mask and a bag of bricks).
export function makeHusk(kind = 'walker') {
  const made = model('zombie');
  if (!made || !zombieBody(0)) return makeStandInHusk();
  const g = new THREE.Group();
  const b = made.bones;
  const pieces = {};
  made.root.traverse(o => { if (o.isMesh) pieces[o.name.split('.')[0]] = o; });
  for (const name of GEAR) if (pieces[name]) pieces[name].visible = false;
  let palette = Math.floor(rand(0, 4));
  if (kind === 'thrower') {
    palette = pick([0, 2, 2]);
    for (const name of ['mask', 'lenses', 'bag']) pieces[name].visible = true;
  } else if (palette === 0) {
    pieces.hood.visible = Math.random() < 0.8;
  }
  pieces.body.geometry = zombieBody(palette);
  made.root.scale.setScalar(rand(1.02, 1.16));
  g.add(made.root);
  g.userData.walk = walkRig(b, made.root);
  g.userData.pieces = pieces;
  return { mesh: g, hw: 0.45, hd: 0.45, h: 1.8 };
}

// Riot helmet, scrap plates and a red visor, when the model has them.
function wearArmour(g) {
  const pieces = g.userData.pieces;
  for (const name of ['hood', 'mask', 'lenses', 'bag']) pieces[name].visible = false;
  for (const name of ARMOUR) pieces[name].visible = true;
}

// As shells are shot away the plates come off, outermost first. Returns how many came off this time.
export function shedArmour(g, hp, max) {
  const pieces = g.userData.pieces;
  if (!pieces) return 0;
  const want = Math.min(ARMOUR.length - 1, Math.round(((max - hp) / max) * ARMOUR.length));
  let off = 0;
  ARMOUR.forEach((name, i) => {
    if (i < want && pieces[name].visible) {
      pieces[name].visible = false;
      off++;
    }
  });
  return off;
}

// Plates bolted on over the rags.
export function addArmour(g) {
  if (g.userData.pieces) return wearArmour(g);
  const steel = mat(0x8a9096, { metalness: 0.85, roughness: 0.35 });
  const rust = mat(0x5a4a3c, { metalness: 0.6, roughness: 0.6 });
  part(g, geo.ball, steel, 0.5, 0.36, 0.52, 0, 1.78, 0.02);
  part(g, geo.box, glow(0xff3a20, 1.6), 0.3, 0.05, 0.05, 0, 1.72, 0.3);
  part(g, geo.box, steel, 0.72, 0.56, 0.36, 0, 1.22, 0.06);
  for (const x of [-0.47, 0.47]) part(g, geo.ball, steel, 0.3, 0.22, 0.3, x, 1.5, 0.02);
  part(g, geo.box, rust, 0.56, 0.12, 0.34, 0, 0.92, 0.04);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
}

const scorched = new Map();
function scorch(material) {
  if (!scorched.has(material)) {
    const c = material.clone();
    c.color.multiply(new THREE.Color(1, 0.5, 0.38));
    if (c.emissive) c.emissive.setRGB(0.22, 0.04, 0);
    scorched.set(material, c);
  }
  return scorched.get(material);
}

// The one that jumps on: starved, scorched and clawed, hands up and reaching.
export function makeLatcher() {
  const model_ = model('latcher');
  if (!model_) {
    const made = makeHusk();
    made.mesh.traverse(o => {
      if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(scorch) : scorch(o.material);
    });
    made.mesh.userData.walk.arms.forEach(a => { a.rotation.x = -2.3; });
    made.mesh.userData.walk.scorched = true;
    return { ...made, hw: 0.5, hd: 0.5 };
  }
  const g = new THREE.Group();
  const b = model_.bones;
  model_.root.scale.setScalar(rand(1.0, 1.1));
  g.add(model_.root);
  g.userData.walk = walkRig(b, model_.root);
  return { mesh: g, hw: 0.5, hd: 0.5, h: 2.1 };
}

function makeStandInHusk() {
  const g = new THREE.Group();
  const figure = new THREE.Group();
  const skin = mat(pick([0x8b8a6e, 0x9a8672, 0x76826a]), { roughness: 0.75 });
  const rags = painted(pick([0x3c414c, 0x4c3a30, 0x33382e, 0x54504a]), { metalness: 0, roughness: 0.95 });
  const blood = mat(0x3c0c08, { roughness: 0.5 });
  const legs = [-0.16, 0.16].map(x => limb(figure, rags, x, 0.86, 0, 0.84, 0.11));
  part(figure, geo.capsule, rags, 0.54, 0.34, 0.34, 0, 1.18, 0.03).rotation.x = 0.28;
  part(figure, geo.box, blood, 0.2, 0.24, 0.05, rand(-0.12, 0.12), 1.2, 0.24);
  const head = part(figure, geo.ball, skin, 0.34, 0.4, 0.36, 0.05, 1.68, 0.2);
  head.rotation.z = rand(-0.4, 0.4);
  for (const x of [-0.07, 0.09]) part(figure, geo.ball, glow(0xd8d8c0, 0.8), 0.045, 0.04, 0.04, x, 1.7, 0.37);
  const arms = [-0.36, 0.36].map(x => {
    const arm = limb(figure, skin, x, 1.45, 0.08, 0.7, 0.075);
    arm.rotation.x = rand(-1.6, -0.9);
    return arm;
  });
  g.add(figure);
  g.userData.walk = { legs, arms, phase: rand(0, 6) };
  shadows(g);
  return { mesh: g, hw: 0.45, hd: 0.45, h: 1.8 };
}

export function makeCoin() {
  const g = new THREE.Group();
  // A steady dull gold: shiny, mirror-like metal on a spinning disc sparkles and flickers, most of all in the dark.
  const gold = mat(0xd9a520, { metalness: 0.3, roughness: 0.55, emissive: 0x7a5000, emissiveIntensity: 0.7, envMapIntensity: 0.25 });
  part(g, geo.cyl, gold, 0.8, 0.12, 0.8).rotation.x = Math.PI / 2;
  part(g, geo.box, mat(0xe8d088, { emissive: 0x6a5010, roughness: 0.6, metalness: 0.2, envMapIntensity: 0.2 }), 0.1, 0.42, 0.18);
  return { mesh: g, hw: 0.6, hd: 0.6, h: 0.8 };
}

export function makeRepair() {
  const g = new THREE.Group();
  part(g, geo.box, painted(0xbab4a6), 1.1, 0.85, 0.8);
  part(g, geo.box, glow(0x28d050, 1.8), 0.6, 0.18, 0.84);
  part(g, geo.box, glow(0x28d050, 1.8), 0.18, 0.6, 0.84);
  return { mesh: g, hw: 0.8, hd: 0.8, h: 1.4 };
}

export function makeCrate() {
  const g = new THREE.Group();
  part(g, geo.box, painted(0x4c5a30), 1.3, 0.8, 0.9);
  part(g, geo.box, glow(0x28b0ff, 1.8), 1.34, 0.12, 0.94);
  for (const x of [-0.3, 0, 0.3]) part(g, geo.cyl, mat(0xc0a040, { metalness: 0.8, roughness: 0.3 }), 0.17, 0.46, 0.17, x, 0.6, 0);
  return { mesh: g, hw: 0.8, hd: 0.8, h: 1.4 };
}

// A slab of fallen road, rising away from the player.
export function makeRamp(width) {
  const g = new THREE.Group();
  const concrete = mat(0xa8a096, { map: textures().concrete });
  part(g, geo.box, concrete, width, 0.3, 5.2, 0, 0.55, 0).rotation.x = 0.24;
  for (let i = -2; i <= 2; i++) {
    part(g, geo.box, glow(0xd99210, 1.1), 0.3, 0.03, 1.2, i * (width / 5.5), 0.73, 0).rotation.x = 0.24;
  }
  part(g, geo.box, concrete, width * 0.9, 0.9, 0.4, 0, 0.45, -2.2);
  for (let i = 0; i < 6; i++) {
    part(g, geo.cyl, mat(0x4a2a1a, { metalness: 0.7 }), 0.08, 0.9, 0.08, rand(-width / 2, width / 2), 1.25, -2.5).rotation.x = -1.1;
  }
  shadows(g);
  return { mesh: g, hw: width / 2, hd: 2.4, h: 1.2 };
}

// A torn-open hole with fire below. The mesh's own geometry is listed for disposal.
export function makeGap(width, length) {
  const g = new THREE.Group();
  const outline = (scale) => {
    const shape = new THREE.Shape();
    const steps = 22;
    for (let i = 0; i < steps; i++) {
      const t = (i / steps) * Math.PI * 2;
      const c = Math.cos(t), s = Math.sin(t);
      const k = scale * rand(0.86, 1.14) / Math.max(Math.abs(c), Math.abs(s)) ** 0.8;
      const point = [c * k * width / 2, s * k * length / 2];
      if (i) shape.lineTo(...point); else shape.moveTo(...point);
    }
    const geometry = new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  };
  const layers = [[1.1, mat(0x1c1614), 0.015], [0.94, mat(0x030101, { roughness: 1, envMapIntensity: 0 }), 0.025], [0.55, glow(0xc82c00, 1.4), 0.035], [0.25, glow(0xff8a1a, 2.2), 0.045]];
  for (const [scale, material, y] of layers) {
    const mesh = new THREE.Mesh(outline(scale), material);
    mesh.position.y = y;
    mesh.receiveShadow = true;
    mesh.userData.own = true;
    g.add(mesh);
  }
  const concrete = mat(0x6a625c, { map: textures().concrete });
  const chunk = (x, z) => part(g, geo.box, concrete, rand(0.4, 1.0), rand(0.12, 0.35), rand(0.4, 1.0), x, 0.1, z)
    .rotation.set(rand(-0.5, 0.5), rand(0, 3), rand(-0.5, 0.5));
  for (let x = -width / 2; x <= width / 2; x += 1.2) {
    chunk(x, -length / 2);
    chunk(x, length / 2);
  }
  for (let z = -length / 2; z <= length / 2; z += 1.4) {
    chunk(-width / 2, z);
    chunk(width / 2, z);
  }
  return { mesh: g, hw: width / 2, hd: length / 2, h: 0 };
}

export function makeMeteor() {
  const g = new THREE.Group();
  part(g, geo.rock, mat(0x2a1208, { emissive: 0xff4a08, emissiveIntensity: 1.2, flatShading: true }), 2.2, 2.2, 2.2);
  fire(g, 0, 0, 0, 4.5);
  return g;
}

export function makeOverpass() {
  const g = new THREE.Group();
  const concrete = mat(0x8e867e, { map: textures().concrete });
  for (const x of [-8, 8]) part(g, geo.box, concrete, 2, 9, 2.4, x, 4.5, 0);
  part(g, geo.box, concrete, 7, 0.9, 3, -5.5, 8.6, 0).rotation.z = -0.12;
  part(g, geo.box, concrete, 4, 0.9, 3, 6.6, 8.4, 0).rotation.z = 0.3;
  for (let i = 0; i < 14; i++) {
    part(g, geo.cyl, mat(0x3a241a, { metalness: 0.7 }), 0.09, rand(1, 2.5), 0.09, rand(-3, 5), rand(6.8, 8), rand(-1, 1))
      .rotation.z = rand(-0.6, 0.6);
  }
  shadows(g);
  return g;
}

const concreteMat = () => mat(0x9c958a, { map: textures().concrete });

// A river of lava across the road, with ragged edges and a rim of cooled rock.
export function makeLava(width, length) {
  const g = new THREE.Group();
  const columns = Math.ceil(width * 2);
  const plane = new THREE.PlaneGeometry(width, length, columns, 1);
  const position = plane.attributes.position;
  const ragged = Array.from({ length: columns + 1 }, () => [rand(-0.55, 0.25), rand(-0.25, 0.55)]);
  for (let i = 0; i < position.count; i++) {
    const column = i % (columns + 1), near = i > columns;
    position.setY(i, position.getY(i) + ragged[column][near ? 0 : 1]);
  }
  const surface = new THREE.Mesh(plane, lavaMaterial);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.04;
  surface.userData.own = true;
  g.add(surface);
  const crust = mat(0x1c1210, { flatShading: true });
  for (let x = -width / 2; x <= width / 2; x += 0.55) {
    for (const z of [-length / 2, length / 2]) {
      part(g, geo.rock, crust, rand(0.35, 0.9), rand(0.12, 0.38), rand(0.35, 0.8), x, 0.04, z + rand(-0.4, 0.4)).rotation.set(rand(0, 3), rand(0, 3), 0);
    }
  }
  for (let i = 0; i < Math.max(1, width / 4); i++) fire(g, rand(-width / 2, width / 2), 0.5, rand(-length / 3, length / 3), rand(0.7, 1.4));
  return { mesh: g, hw: width / 2, hd: length / 2, h: 0 };
}

// The shell of a building lying across the road, with one way through.
export function makeBreach(holeX) {
  const g = new THREE.Group();
  const face = mat(0xffffff, { map: textures().dayFacades[0], roughness: 0.9 });
  const concrete = concreteMat();
  const hole = 2.9;
  const side = (from, to) => {
    if (to - from < 0.2) return;
    part(g, geo.box, face, to - from, 6.5, 2.2, (from + to) / 2, 3.25, 0);
    part(g, geo.box, concrete, to - from, 0.5, 2.6, (from + to) / 2, 6.6, 0).rotation.z = rand(-0.05, 0.05);
  };
  side(-9, holeX - hole / 2);
  side(holeX + hole / 2, 9);
  part(g, geo.box, concrete, hole + 1.2, 1.6, 2.4, holeX, 5.3, 0).rotation.z = rand(-0.12, 0.12);
  for (let i = 0; i < 16; i++) {
    const x = holeX + (Math.random() < 0.5 ? -1 : 1) * rand(hole / 2 - 0.1, hole / 2 + 0.5);
    part(g, geo.rock, concrete, rand(0.3, 0.8), rand(0.3, 0.9), rand(0.5, 1.2), x, rand(0.1, 4.5), rand(0.6, 1.3)).rotation.set(rand(0, 3), rand(0, 3), 0);
  }
  for (const x of [holeX - hole / 2, holeX + hole / 2]) part(g, geo.box, glow(0xd99210, 1), 0.14, 4.4, 0.06, x, 2.2, 1.16);
  shadows(g);
  return { mesh: g, hw: 9, hd: 1.1, h: 6.5, holeX };
}

// An elevated slab of highway: up a slope, along the top, and down again. Its origin is the middle.
export function makeDeck(length, height, width, slope = 12) {
  const g = new THREE.Group();
  const road = mat(0xffffff, { map: textures().asphalt, roughness: 0.85 });
  const concrete = concreteMat();
  const flat = length - slope * 2;
  part(g, geo.box, road, width, 0.3, flat, 0, height - 0.15, 0);
  for (const end of [1, -1]) {
    const ramp = part(g, geo.box, road, width, 0.3, Math.hypot(slope, height), 0, height / 2 - 0.15, end * (flat / 2 + slope / 2));
    ramp.rotation.x = end * Math.atan2(height, slope);
  }
  // Slim columns, so the road and what is coming stay visible between them.
  for (let z = -flat / 2; z <= flat / 2; z += 9) {
    for (const x of [-width * 0.36, width * 0.36]) part(g, geo.cyl, concrete, 0.45, height - 0.3, 0.45, x, (height - 0.3) / 2, z);
    part(g, geo.box, concrete, width, 0.35, 0.6, 0, height - 0.45, z);
  }
  for (const x of [-width / 2, width / 2]) part(g, geo.box, glow(0xd99210, 0.8), 0.14, 0.14, flat, x, height + 0.02, 0);
  shadows(g);
  return { mesh: g, hw: width / 2, hd: length / 2, h: height };
}

// A concrete snow gallery over one lane, as built on real mountain roads.
export function makeShed(length) {
  const g = new THREE.Group();
  const concrete = concreteMat();
  for (let z = -length / 2; z <= length / 2; z += 3.5) {
    for (const x of [-2.15, 2.15]) part(g, geo.box, concrete, 0.45, 5.8, 0.8, x, 2.9, z);
  }
  for (const x of [-2.15, 2.15]) part(g, geo.box, concrete, 0.35, 1.1, length, x, 0.55, 0);
  part(g, geo.box, concrete, 4.9, 0.55, length, 0, 6.05, 0);
  part(g, geo.box, mat(0xf0f5fa, { flatShading: true }), 4.9, 0.35, length - 1, 0, 6.5, 0);
  // Striped portal and lamps so the entrance is unmistakable.
  for (const z of [-length / 2, length / 2]) {
    for (let i = -4; i <= 4; i++) part(g, geo.box, glow(i % 2 ? 0xd99210 : 0x111111, 1), 0.52, 0.5, 0.12, i * 0.54, 5.55, z);
    for (const x of [-2.15, 2.15]) part(g, geo.box, glow(0xd99210, 1), 0.14, 4.5, 0.12, x, 2.4, z);
  }
  for (let z = -length / 2 + 3; z < length / 2; z += 7) part(g, geo.box, glow(0xffe8b0, 2.5), 0.9, 0.1, 0.4, 0, 5.72, z);
  shadows(g);
  return { mesh: g, hw: 2.4, hd: length / 2, h: 0 };
}

// The break between the two forks of a split road.
export function makeChannel(length, fill) {
  const g = new THREE.Group();
  const surface = fill === 'lava'
    ? lavaMaterial
    : fill === 'water' ? seaWater() : mat(0x050302, { roughness: 1, envMapIntensity: 0 });
  part(g, geo.box, surface, 2.2, 0.04, length, 0, 0.04, 0);
  const concrete = concreteMat();
  for (let z = -length / 2; z <= length / 2; z += 1.1) {
    for (const x of [-1.15, 1.15]) {
      part(g, geo.box, concrete, rand(0.3, 0.7), rand(0.1, 0.35), rand(0.6, 1.2), x + rand(-0.15, 0.15), 0.1, z)
        .rotation.set(rand(-0.4, 0.4), rand(-0.5, 0.5), rand(-0.4, 0.4));
    }
  }
  // A warning block where the road divides.
  part(g, geo.box, glow(0xd99210, 1), 1.6, 0.9, 0.4, 0, 0.45, length / 2 + 1);
  return { mesh: g, hw: 1.0, hd: length / 2, h: 0 };
}

export function makeSnowball() {
  const g = new THREE.Group();
  const ball = new THREE.Group();
  const snow = mat(0xe8eef6, { flatShading: true, roughness: 0.7 });
  part(ball, geo.rock, snow, 2.6, 2.6, 2.6);
  part(ball, geo.rock, snow, 2.3, 2.3, 2.3).rotation.set(1, 0.6, 0.3);
  ball.position.y = 1.2;
  g.add(ball);
  shadows(g);
  return { mesh: g, ball, hw: 1.2, hd: 1.2, h: 2.0 };
}

// Something heavy to throw: broken masonry, a fuel can or a block of ice.
export function makeThrown(kind) {
  const g = new THREE.Group();
  if (kind === 'ice') part(g, geo.rock, mat(0xbfe4f4, { roughness: 0.1, metalness: 0.3, flatShading: true }), 1.5, 1.2, 1.4);
  else if (kind === 'can') {
    part(g, geo.cyl, painted(0x9a2416), 0.75, 1.0, 0.75);
    part(g, geo.box, glow(0xffa512, 1.5), 0.2, 0.3, 0.8);
  } else {
    part(g, geo.rock, concreteMat(), 1.1, 0.9, 1.0);
    part(g, geo.box, mat(0x4a2a1a, { metalness: 0.7 }), 0.1, 1.5, 0.1).rotation.z = 0.7;
  }
  return g;
}

// A twisting funnel of dust: stacked rings that the game spins at different speeds.
export function makeTornado() {
  const g = new THREE.Group();
  const layers = [];
  for (let i = 0; i < 22; i++) {
    const t = i / 21;
    const radius = 1.0 + t * t * 7;
    const layer = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.12, radius * 0.9, 1.5, 12, 1, true),
      new THREE.MeshLambertMaterial({ color: 0x6a5a44, map: textures().smoke, transparent: true, opacity: 0.55 - t * 0.2, side: THREE.DoubleSide, depthWrite: false }),
    );
    layer.position.y = i * 1.15;
    layer.userData.own = true;
    g.add(layer);
    layers.push(layer);
    const chunk = part(g, geo.rock, mat(0x3a2e22), rand(0.2, 0.6), rand(0.2, 0.5), rand(0.2, 0.6), radius * 1.2, i * 1.15, 0);
    layer.userData.chunk = chunk;
  }
  return { mesh: g, layers };
}
