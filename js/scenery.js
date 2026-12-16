// Builds one 20-unit stretch of road and its surroundings for the place the route has reached.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { geo, mat, glow, part, fire, makeWreck } from './entities.js';
import { textures } from './textures.js';
import { lavaMaterial } from './lava.js';
import { seaWater, floodWater } from './water.js';
import { model } from './models.js';
import { LOOKS } from './stages.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];
const chance = p => Math.random() < p;

export const SEG_LENGTH = 20;

// A lumpy boulder: an icosahedron pushed about, the same push for shared corners.
function craggy(detail, roughness, seed) {
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 9 + seed) * Math.sin(v.y * 11 + seed * 2) * Math.sin(v.z * 10 + seed * 3)
      + 0.5 * Math.sin(v.x * 23 + seed * 5) * Math.sin(v.z * 19 + v.y * 17 + seed);
    v.multiplyScalar(1 + n * roughness);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// A mountain whose upper and flatter faces are a second material, for snow.
function mountain(seed) {
  const source = craggy(3, 0.3, seed);
  const p = source.attributes.position, uv = source.attributes.uv;
  const bare = [], snowy = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    // Stretch the upper half into a peak.
    for (let k = 0; k < 3; k++) {
      const v = a.fromBufferAttribute(p, i + k);
      if (v.y > 0) v.y *= 1 + Math.max(0, 0.45 - Math.hypot(v.x, v.z)) * 2.2;
      p.setXYZ(i + k, v.x, v.y, v.z);
    }
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    const height = (a.y + b.y + c.y) / 3;
    (height > 0.34 || (n.y > 0.62 && height > 0.06) ? snowy : bare).push(i);
  }
  const order = [...bare, ...snowy];
  const positions = [], uvs = [];
  for (const i of order) {
    for (let k = 0; k < 3; k++) {
      positions.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k));
      uvs.push(uv.getX(i + k), uv.getY(i + k));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  g.addGroup(0, bare.length * 3, 0);
  g.addGroup(bare.length * 3, snowy.length * 3, 1);
  return g;
}

let shared = null;
function assets() {
  if (shared) return shared;
  const tex = textures();
  const tiled = (map, x, y) => {
    const t = map.clone();
    t.repeat.set(x, y);
    t.needsUpdate = true;
    return t;
  };
  const standard = options => new THREE.MeshStandardMaterial({ roughness: 0.92, ...options });
  const relief = new THREE.Vector2(0.8, 0.8);
  const road = standard({ map: tex.asphalt, normalMap: tex.asphaltNormal, color: 0xc8c4c0, roughness: 0.78 });
  const wetRoad = standard({ map: tex.asphalt, normalMap: tex.asphaltNormal, color: 0x9aa4a8, roughness: 0.3, metalness: 0.25 });
  const ice = standard({ map: tex.asphalt, normalMap: tex.asphaltNormal, color: 0xcfe2f4, roughness: 0.22, metalness: 0.25 });
  const concrete = standard({ map: tex.concrete, normalMap: tex.concreteNormal, normalScale: relief });
  const sidewalk = standard({ map: tiled(tex.concrete, 1, 5), normalMap: tiled(tex.concreteNormal, 1, 5), color: 0xb4ada4 });
  const grounds = new Map();
  const ground = color => {
    if (!grounds.has(color)) {
      grounds.set(color, standard({ map: tiled(tex.ground, 5, 2), normalMap: tiled(tex.groundNormal, 5, 2), color, roughness: 1 }));
    }
    return grounds.get(color);
  };
  const face = (b, extra) => standard({
    map: b.map, normalMap: b.normalMap, roughnessMap: b.roughnessMap, roughness: 1, metalness: b.metalness, ...extra,
  });
  const day = tex.blocks.map(b => face(b));
  const lit = tex.blocks.map(b => face(b, { emissiveMap: b.emissiveMap, emissive: 0xffffff, emissiveIntensity: 1.6 }));
  const shop = standard({ map: tex.shopfront, roughness: 0.75 });
  const roof = standard({ color: 0x4a443e, map: tex.concrete });
  const water = seaWater();
  const muddy = floodWater();
  const stone = (color, extra) => standard({ color, map: tex.concrete, normalMap: tex.concreteNormal, flatShading: true, ...extra });
  const rocks = [1, 2, 3, 4].map(seed => craggy(2, 0.28, seed));
  const peaks = [5, 6, 7].map(mountain);
  // Lava rivers wander, but their banks meet exactly where one stretch joins the next.
  const meander = [-1, 1].map(() => ({ p: rand(0, 6), q: rand(0, 6) }));
  shared = {
    road, wetRoad, ice, concrete, sidewalk, ground, day, lit, shop, roof, water, muddy, rocks, peaks, meander,
    tunnel: standard({ color: 0x8d887e, map: tiled(tex.concrete, 5, 2), normalMap: tiled(tex.concreteNormal, 5, 2) }),
    vault: standard({ color: 0x77726a, map: tex.concrete, side: THREE.BackSide }),
    tiles: standard({ color: 0xb6b2a2, roughness: 0.35 }),
    basalt: stone(0x32241f), granite: stone(0x6c727c), rubble: stone(0x8c857c), snow: standard({ color: 0xeef3f8, roughness: 0.75 }),
  };
  return shared;
}

// The water moves on its own clock (see water.js); nothing else here needs a push.
export function animateScenery() {}

function solid(mesh, cast = true) {
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  return mesh;
}

const box = (group, material, w, h, d, x, y, z, cast = true) => solid(part(group, geo.box, material, w, h, d, x, y, z), cast);

// A box whose wall texture stays the same size however big the building is.
function walls(w, h, d, tileW = 10, tileH = 21.7) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const slide = Math.floor(rand(0, 4)) / 4;
  const scale = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const [su, sv] = scale[Math.floor(i / 4)];
    uv.setXY(i, uv.getX(i) * su / tileW + slide, uv.getY(i) * sv / tileH);
  }
  return g;
}

function owned(group, geometry, material, x, y, z, cast = true) {
  const mesh = solid(new THREE.Mesh(geometry, material), cast);
  mesh.userData.own = true;
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

function rock(group, material, sx, sy, sz, x, y, z, cast = true) {
  const m = solid(part(group, pick(assets().rocks), material, sx, sy, sz, x, y, z), cast);
  m.rotation.set(rand(-0.3, 0.3), rand(0, 6), rand(-0.3, 0.3));
  return m;
}

function rubble(group, x, z, size, count = 5) {
  const a = assets();
  for (let i = 0; i < count; i++) {
    const s = size * rand(0.3, 1);
    if (chance(0.5)) rock(group, a.rubble, s, s * rand(0.4, 0.8), s, x + rand(-size, size), s * 0.15, z + rand(-size, size));
    else {
      box(group, a.concrete, s * rand(0.8, 1.6), s * rand(0.15, 0.35), s * rand(0.5, 1.2), x + rand(-size, size), s * 0.2, z + rand(-size, size))
        .rotation.set(rand(-0.5, 0.5), rand(0, 3), rand(-0.5, 0.5));
    }
  }
}

function rebar(group, x, y, z, count = 4) {
  const rusty = mat(0x4a362a, { metalness: 0.6 });
  for (let i = 0; i < count; i++) {
    part(group, geo.cyl, rusty, 0.07, rand(0.8, 2.2), 0.07, x + rand(-1.5, 1.5), y + 0.5, z + rand(-1.5, 1.5))
      .rotation.set(rand(-0.7, 0.7), 0, rand(-0.7, 0.7));
  }
}

// Whatever sits on a roof that is still standing.
function rooftop(block, w, h, depth) {
  const a = assets();
  for (const [sx, sz, px, pz] of [[w + 0.3, 0.3, 0, depth / 2], [w + 0.3, 0.3, 0, -depth / 2], [0.3, depth, w / 2, 0], [0.3, depth, -w / 2, 0]]) {
    box(block, a.concrete, sx, 0.8, sz, px, h + 0.4, pz);
  }
  const metal = mat(0x8c8e8a, { metalness: 0.6, roughness: 0.45 });
  for (let i = 0; i < 3; i++) box(block, metal, rand(0.8, 1.6), rand(0.5, 1), rand(0.8, 1.6), rand(-w / 3, w / 3), h + 0.45, rand(-depth / 3, depth / 3));
  if (chance(0.35)) {
    const x = rand(-w / 4, w / 4), z = rand(-depth / 4, depth / 4), wood = mat(0x5c4632);
    for (const [dx, dz] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) box(block, metal, 0.14, 2.2, 0.14, x + dx, h + 1.1, z + dz);
    solid(part(block, geo.cyl, wood, 2.6, 2.4, 2.6, x, h + 3.4, z));
    solid(part(block, geo.cone, wood, 2.9, 0.9, 2.9, x, h + 5.0, z));
  }
  if (chance(0.5)) part(block, geo.cyl, metal, 0.08, rand(2, 5), 0.08, rand(-w / 3, w / 3), h + 2, rand(-depth / 3, depth / 3));
}

// A roof that has come in: standing stubs of wall, bare floor slabs and reinforcement.
function broken(block, face, w, h, depth) {
  const a = assets();
  for (let i = 0; i < 5; i++) {
    const sx = rand(1, 2.8), sy = rand(0.8, 4.5), edge = chance(0.5);
    const x = edge ? pick([-1, 1]) * (w / 2 - 0.2) : rand(-w / 2 + 1, w / 2 - 1);
    const z = edge ? rand(-depth / 2 + 1.5, depth / 2 - 1.5) : pick([-1, 1]) * (depth / 2 - 0.2);
    owned(block, walls(edge ? 0.4 : sx, sy, edge ? sx : 0.4), face, x, h + sy / 2, z);
  }
  box(block, a.concrete, w * rand(0.5, 0.9), 0.3, depth * rand(0.4, 0.8), rand(-1, 1), h + rand(0.2, 1.4), rand(-1, 1))
    .rotation.set(rand(-0.25, 0.25), 0, rand(-0.25, 0.25));
  rubble(block, rand(-w / 4, w / 4), 0, 1.4, 5);
  for (const m of block.children.slice(-5)) m.position.y += h;
  rebar(block, 0, h, 0, 9);
}

function balconies(block, side, w, h, depth) {
  const a = assets();
  const iron = mat(0x2a2826, { metalness: 0.6, roughness: 0.5 });
  const x = -side * (w / 2 + 0.55);
  const z = rand(-depth / 4, depth / 4);
  for (let y = 7.1; y < h - 2; y += 3.1) {
    if (chance(0.15)) continue;
    const slab = box(block, a.concrete, 1.2, 0.2, 3.4, x, y, z);
    if (chance(0.1)) slab.rotation.z = side * 0.4;
    box(block, iron, 0.07, 0.08, 3.4, x - side * 0.55, y + 1, z, false);
    for (let dz = -1.6; dz <= 1.6; dz += 0.4) box(block, iron, 0.05, 0.95, 0.05, x - side * 0.55, y + 0.55, z + dz, false);
  }
}

function fireEscape(block, side, w, h, depth) {
  const iron = mat(0x3a2a22, { metalness: 0.6, roughness: 0.55 });
  const x = -side * (w / 2 + 0.6);
  const z = rand(-depth / 4, depth / 4);
  for (let y = 4.4, k = 0; y < h - 2; y += 3.1, k++) {
    box(block, iron, 1.2, 0.08, 4, x, y, z, false);
    box(block, iron, 0.06, 0.06, 4, x - side * 0.55, y + 0.95, z, false);
    for (const dz of [-1.95, 0, 1.95]) box(block, iron, 0.06, 0.95, 0.06, x - side * 0.55, y + 0.47, z + dz, false);
    box(block, iron, 0.6, 0.08, 4.1, x, y + 1.55, z, false).rotation.x = (k % 2 ? 1 : -1) * 0.72;
  }
}

function building(group, side, z, depth, minH, maxH, burning, lean = 0.14) {
  const a = assets();
  const w = rand(6.5, 9.5), h = rand(minH, maxH), x = side * (rand(11, 12.8) + w / 2);
  const block = new THREE.Group();
  block.position.set(x, 0, z);
  const style = Math.floor(rand(0, a.day.length));
  const face = (burning ? a.lit : a.day)[style];
  const ground = Math.min(4, h * 0.6);
  owned(block, walls(w, ground, depth, 10, ground), [a.shop, a.shop, a.roof, a.roof, a.shop, a.shop], 0, ground / 2, 0);
  owned(block, walls(w, h - ground, depth), [face, face, a.roof, a.roof, face, face], 0, ground + (h - ground) / 2, 0);
  box(block, a.concrete, w + 0.5, 0.35, depth + 0.3, 0, ground, 0);
  // Pilasters catch the light and give the front some depth.
  for (const dz of [-depth / 2 + 0.2, depth / 2 - 0.2]) box(block, a.concrete, 0.3, h, 0.45, -side * (w / 2 + 0.1), h / 2, dz);
  if (chance(0.5)) broken(block, face, w, h, depth);
  else {
    box(block, a.concrete, w + 0.6, 0.45, depth + 0.4, 0, h, 0);
    rooftop(block, w, h, depth);
  }
  if (h > 10 && style !== 2) {
    if (chance(0.3)) balconies(block, side, w, h, depth);
    else if (chance(0.25)) fireEscape(block, side, w, h, depth);
  }
  if (chance(lean)) block.rotation.z = side * rand(0.04, 0.15);
  group.add(block);
  if (chance(burning ? 0.22 : 0.04)) fire(group, x - side * (w / 2 + 0.2), rand(2, h * 0.7), z + rand(-3, 3), rand(1.6, 2.8));
  if (burning && chance(0.15)) fire(group, x, h + 1, z, rand(3, 5));
}

// Towers further back, so the gaps between the front row are never just sky.
function backRow(group, side, burning, count = 2, lean = 0.1) {
  const a = assets();
  for (let i = 0; i < count; i++) {
    const w = rand(7, 13), h = rand(14, 44), d = rand(7, 12);
    const face = pick(burning ? a.lit : a.day);
    const tower = owned(group, walls(w, h, d), [face, face, a.roof, a.roof, face, face], side * rand(26, 54), h / 2 - 0.5, rand(-8, 8), false);
    if (chance(lean)) tower.rotation.z = side * rand(0.05, 0.2);
  }
}

// Open concrete floors, like a multi-storey car park.
function carPark(group, side, burning) {
  const a = assets();
  const x = side * 15.5;
  for (let floor = 1; floor <= 4; floor++) {
    box(group, a.concrete, 9, 0.5, 18, x, floor * 3, 0).rotation.z = floor === 4 ? side * 0.08 : 0;
    box(group, a.concrete, 0.3, 0.9, 18, x - side * 4.4, floor * 3 + 0.6, 0);
    for (let i = 0; i < 2; i++) if (chance(0.6)) parkedCar(group, x - side * rand(-1, 2.5), rand(-7, 7), false, floor * 3 + 0.25);
  }
  for (const z of [-8, 0, 8]) for (const dx of [-4, 4]) box(group, a.concrete, 0.6, 12, 0.6, x + dx, 6, z);
  if (burning) fire(group, x - side * 3, 4, rand(-5, 5), 2.4);
}

function parkedCar(group, x, z, burning, y = 0) {
  const car = makeWreck().mesh;
  car.position.set(x, y, z);
  car.rotation.set(0, rand(-0.5, 0.5), chance(0.1) ? rand(1.3, 3.1) : rand(-0.05, 0.05));
  if (Math.abs(car.rotation.z) > 1) car.position.y += 1.3;
  group.add(car);
  if (chance(burning ? 0.3 : 0.06)) fire(group, x, y + 1.2, z, rand(1.2, 2));
}

function lampPost(group, side, z, broken = 0.25) {
  const p = new THREE.Group();
  p.position.set(side * 8.1, 0, z);
  const metal = mat(0x8a8a86, { metalness: 0.7, roughness: 0.45 });
  solid(part(p, geo.cyl, metal, 0.2, 6.6, 0.2, 0, 3.3, 0));
  solid(part(p, geo.cyl, metal, 0.34, 0.5, 0.34, 0, 0.25, 0));
  part(p, geo.box, metal, 2.0, 0.12, 0.12, -side * 0.95, 6.55, 0);
  part(p, geo.box, mat(0xd8d4c8, { roughness: 0.3 }), 0.7, 0.2, 0.34, -side * 1.95, 6.45, 0);
  p.rotation.z = chance(broken) ? side * rand(0.2, 0.7) : rand(-0.03, 0.03);
  group.add(p);
}

// Bins, hydrants, benches and blown litter along the pavement.
function streetClutter(group, side) {
  const red = mat(0x8a2a1c, { metalness: 0.3 }), green = mat(0x2e4434, { metalness: 0.3 }), paper = mat(0xc8c2b4);
  if (chance(0.3)) {
    const z = rand(-9, 9);
    solid(part(group, geo.cyl, red, 0.34, 0.7, 0.34, side * 7.3, 0.5, z));
    solid(part(group, geo.ball, red, 0.36, 0.3, 0.36, side * 7.3, 0.9, z));
  }
  if (chance(0.5)) {
    const bin = solid(part(group, geo.cyl, green, 0.7, 1.1, 0.7, side * rand(8.4, 9.8), 0.65, rand(-9, 9)));
    if (chance(0.4)) {
      bin.rotation.z = Math.PI / 2;
      bin.position.y = 0.45;
    }
  }
  if (chance(0.2)) {
    const z = rand(-7, 7), wood = mat(0x6a5038);
    box(group, wood, 0.5, 0.08, 2, side * 9.8, 0.65, z);
    box(group, wood, 0.08, 0.5, 2, side * 10.05, 1.0, z);
  }
  for (let i = 0; i < 8; i++) {
    part(group, geo.box, paper, rand(0.15, 0.45), 0.02, rand(0.15, 0.4), side * rand(6.7, 10), 0.16, rand(-10, 10)).rotation.y = rand(0, 3);
  }
}

// A leafless tree: a trunk that keeps forking.
function bareTree(group, x, z, height, colour = 0x3a2c22) {
  const wood = mat(colour, { roughness: 1 });
  const branch = (from, direction, length, radius, depth) => {
    const to = from.clone().addScaledVector(direction, length);
    const mesh = part(group, geo.cyl, wood, radius * 2, length, radius * 2);
    mesh.position.copy(from).lerp(to, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    if (depth === 0) solid(mesh);
    if (depth < 2) {
      for (let i = 0; i < 3; i++) {
        const next = direction.clone().add(new THREE.Vector3(rand(-0.9, 0.9), rand(0, 0.6), rand(-0.9, 0.9))).normalize();
        branch(from.clone().addScaledVector(direction, length * rand(0.6, 1)), next, length * 0.66, radius * 0.55, depth + 1);
      }
    }
  };
  branch(new THREE.Vector3(x, 0, z), new THREE.Vector3(rand(-0.1, 0.1), 1, rand(-0.1, 0.1)).normalize(), height * 0.55, 0.2, 0);
}

function pine(group, x, z, h, cast = true) {
  const needles = mat(0x223a33, { flatShading: true }), snow = mat(0xdfe8ee, { flatShading: true });
  part(group, geo.cyl, mat(0x3a2a20), 0.4, h * 0.3, 0.4, x, h * 0.15, z);
  for (let i = 0; i < 4; i++) {
    const s = h * (0.44 - i * 0.085), y = h * (0.3 + i * 0.18);
    solid(part(group, geo.cone, needles, s, h * 0.3, s, x, y, z), cast).rotation.y = rand(0, 3);
    part(group, geo.cone, snow, s * 0.66, h * 0.12, s * 0.66, x, y + h * 0.1, z).rotation.y = rand(0, 3);
  }
}

const wireMaterial = new THREE.LineBasicMaterial({ color: 0x2a2624 });

function wire(group, x1, y1, z1, x2, y2, z2) {
  const a = new THREE.Vector3(x1, y1, z1), b = new THREE.Vector3(x2, y2, z2);
  const mid = a.clone().lerp(b, 0.5);
  mid.y -= rand(1, 2.5);
  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(12)), wireMaterial);
  line.userData.own = true;
  group.add(line);
}

function farmhouse(group, x, z, side) {
  const wall = mat(pick([0x8a3a2a, 0xb8b0a0, 0x6a7a82]), { map: textures().grime });
  const tin = mat(0x4a4038, { metalness: 0.5, roughness: 0.55 }), dark = mat(0x141210), trim = mat(0xd4ccbc);
  box(group, wall, 7, 4, 8, x, 2, z);
  for (const lean of [-1, 1]) box(group, tin, 4.6, 0.16, 8.8, x + lean * 1.9, 5.1, z).rotation.z = -lean * 0.62;
  solid(part(group, geo.cone, wall, 7.6, 2.2, 7.6, x, 4.9, z)).rotation.y = Math.PI / 4;
  const front = x - side * 3.56;
  for (const dz of [-2.4, 2.4]) {
    box(group, trim, 0.08, 1.5, 1.3, front, 2.3, z + dz, false);
    box(group, dark, 0.1, 1.2, 1.0, front - side * 0.02, 2.3, z + dz, false);
  }
  box(group, dark, 0.1, 2.3, 1.1, front, 1.15, z, false);
  box(group, tin, 2, 0.12, 8, front - side, 3.2, z);
  for (const dz of [-3.6, 0.9, -0.9, 3.6]) box(group, trim, 0.14, 3.2, 0.14, front - side * 1.8, 1.6, z + dz);
}

function silo(group, x, z) {
  const tin = mat(0x9aa0a0, { metalness: 0.6, roughness: 0.4, map: textures().grime });
  solid(part(group, geo.cyl, tin, 4, 10, 4, x, 5, z));
  solid(part(group, geo.ball, tin, 4, 2.6, 4, x, 10, z));
  for (let y = 1.5; y < 10; y += 2) part(group, geo.cyl, mat(0x50504c, { metalness: 0.7 }), 4.08, 0.12, 4.08, x, y, z);
}

function windPump(group, x, z) {
  const steel = mat(0x8a8c88, { metalness: 0.7, roughness: 0.4 });
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = solid(part(group, geo.cyl, steel, 0.16, 10.2, 0.16, x + dx * 0.55, 5, z + dz * 0.55));
    leg.rotation.set(-dz * 0.1, 0, dx * 0.1);
  }
  for (let y = 2; y < 9; y += 2.4) {
    const w = 2.2 - y * 0.18;
    box(group, steel, w, 0.08, w, x, y, z, false);
  }
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    box(group, steel, 0.5, 2, 0.08, x + Math.cos(a) * 1.3, 10.4 + Math.sin(a) * 1.3, z + 0.6).rotation.z = a - Math.PI / 2;
  }
  box(group, steel, 0.1, 0.9, 1.8, x, 10.4, z - 1);
}

// A strip of molten rock running along one side of the road.
function lavaRiver(group, side, near, far) {
  const a = assets();
  const { p, q } = a.meander[side < 0 ? 0 : 1];
  const steps = 16;
  const wander = (z, phase) => Math.sin((z / SEG_LENGTH) * Math.PI * 2 + phase) * 1.0 + Math.sin((z / SEG_LENGTH) * Math.PI * 4 + phase * 2) * 0.5;
  const positions = [], edges = [];
  for (let i = 0; i <= steps; i++) {
    const z = -SEG_LENGTH / 2 + (i / steps) * SEG_LENGTH;
    edges.push([side * (near + wander(z, p)), side * (far + wander(z, q)), z]);
  }
  for (let i = 0; i < steps; i++) {
    const [a0, b0, z0] = edges[i], [a1, b1, z1] = edges[i + 1];
    const quad = [[a0, z0], [a1, z1], [b0, z0], [b0, z0], [a1, z1], [b1, z1]];
    if (side < 0) quad.reverse();
    for (const [x, z] of quad) positions.push(x, -0.05, z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  g.computeVertexNormals();
  owned(group, g, lavaMaterial, 0, 0, 0, false);
  // Cooled rock heaped along both banks.
  for (const [x0, x1, z] of edges) {
    for (const x of [x0, x1]) {
      rock(group, a.basalt, rand(0.8, 2), rand(0.35, 1), rand(0.9, 2), x + rand(-0.3, 0.3), 0, z + rand(-0.5, 0.5));
    }
  }
}

// A square-section beam between two points.
function beam(group, material, from, to, w, d) {
  const length = from.distanceTo(to);
  const mesh = solid(part(group, geo.box, material, w, length, d, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2));
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  return mesh;
}

// Every stay cable of one tower in a single draw call.
const CABLE = new THREE.CylinderGeometry(0.07, 0.07, 1, 5);
function stayFan(group, material, pairs) {
  const up = new THREE.Vector3(0, 1, 0);
  const parts = pairs.map(([from, to]) => {
    const g = CABLE.clone();
    const m = new THREE.Matrix4().compose(
      from.clone().add(to).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(up, to.clone().sub(from).normalize()),
      new THREE.Vector3(1, from.distanceTo(to), 1),
    );
    return g.applyMatrix4(m);
  });
  owned(group, mergeGeometries(parts), material, 0, 0, 0, false);
}

// A cable-stayed pylon: two legs rising from the sea either side of the road, leaning in to meet above it
// as one mast, with a fan of stays running down to the deck on both sides.
function bridgeTower(group, a) {
  const stone = mat(0xe8dfcd, { roughness: 0.5, metalness: 0.1, emissive: 0x2c2216 });
  const stays = mat(0xf0ebe0, { roughness: 0.35, metalness: 0.4, emissive: 0x3a3226 });
  const sea = -6.8, knee = 25, top = 60;
  for (const side of [-1, 1]) {
    // the pile cap in the water, then the leg
    box(group, a.concrete, 5.5, 3.2, 7.5, side * 9.6, sea + 0.3, 0, false);
    beam(group, stone, new THREE.Vector3(side * 9.6, sea + 1, 0), new THREE.Vector3(side * 1.15, knee, 0), 1.7, 2.6);
  }
  // a cross-beam below the deck tying the legs
  box(group, a.concrete, 19.6, 1.1, 2.4, 0, -2.2, 0, false);
  // the mast, narrowing towards the top, with a beacon
  beam(group, stone, new THREE.Vector3(0, knee - 1.5, 0), new THREE.Vector3(0, 44, 0), 2.1, 2.7);
  beam(group, stone, new THREE.Vector3(0, 44, 0), new THREE.Vector3(0, top, 0), 1.5, 2.1);
  part(group, geo.box, glow(0xff3a20, 3), 0.5, 0.5, 0.5, 0, top + 0.4, 0);
  const pairs = [];
  for (const side of [-1, 1]) {
    for (const way of [-1, 1]) {
      for (let i = 0; i < 15; i++) {
        const from = new THREE.Vector3(side * 0.95, 33.5 + i * 1.75, way * 0.2);
        const to = new THREE.Vector3(side * 7.0, 0.9, way * (6 + i * 4.3));
        pairs.push([from, to]);
      }
    }
  }
  stayFan(group, stays, pairs);
}

// A ship that never made it out of the bay, listing in the water.
function wreckedShip(group, side) {
  const made = model('ship');
  if (!made) return;
  const keep = pick(['container', 'tanker']);
  made.root.traverse(o => { if (o.name === 'container' || o.name === 'tanker') o.visible = o.name === keep; });
  const ship = new THREE.Group();
  ship.add(made.root);
  ship.position.set(side * rand(30, 90), -6.8 - rand(0.2, 1.1), rand(-6, 6));
  ship.rotation.set(rand(-0.06, 0.06), rand(-0.5, 0.5) + (chance(0.5) ? Math.PI : 0), rand(-0.2, 0.2));
  ship.traverse(o => { if (o.isMesh) solid(o, false); });
  group.add(ship);
}

let sinceTower = 99;

const BUILD = {
  // A long sea crossing: a concrete deck with the sea far below, glowing edge lights and cable-stayed pylons.
  *bridge(group, a) {
    const steel = mat(0x8a8a86, { metalness: 0.7, roughness: 0.45 });
    // One sheet of sea under everything, so the deck seems to carry on over it.
    part(group, geo.box, a.water, 420, 0.1, SEG_LENGTH, 0, -6.8, 0);
    box(group, a.concrete, 15.4, 1.5, SEG_LENGTH, 0, -1.25, 0, false);
    // The box girder under the deck, narrower and darker.
    box(group, mat(0x6a665e, { roughness: 0.9 }), 9.5, 1.1, SEG_LENGTH, 0, -2.5, 0, false);
    // A dark expansion joint where one span meets the next.
    box(group, mat(0x3a3c3e, { roughness: 0.9 }), 13, 0.03, 0.12, 0, 0.01, SEG_LENGTH / 2, false);
    const tower = ++sinceTower > 9 && chance(0.5);
    if (tower) sinceTower = 0;
    for (const side of [-1, 1]) {
      box(group, a.concrete, 0.7, 1.3, SEG_LENGTH, side * 6.9, 0.3, 0);
      box(group, a.sidewalk, 0.95, 0.16, SEG_LENGTH, side * 6.9, 1.02, 0, false);
      // The warm edge light that runs the length of every real sea bridge.
      part(group, geo.box, glow(0xffc27a, 1.6), 0.1, 0.08, SEG_LENGTH, side * 6.62, 0.98, 0);
      // Lamps leaning in over the carriageway, a few knocked askew.
      if (!tower && chance(0.7)) {
        const lamp = new THREE.Group();
        lamp.position.set(side * 6.9, 0.95, rand(-8, 8));
        solid(part(lamp, geo.cyl, steel, 0.2, 6.6, 0.2, 0, 3.3, 0));
        part(lamp, geo.box, steel, 2.4, 0.12, 0.12, -side * 1.1, 6.55, 0);
        part(lamp, geo.box, glow(0xffd9a0, 2), 0.8, 0.2, 0.36, -side * 2.2, 6.45, 0);
        lamp.rotation.z = chance(0.15) ? side * rand(0.2, 0.5) : rand(-0.02, 0.02);
        group.add(lamp);
      }
      yield;
      if (chance(0.1)) wreckedShip(group, side);
      // Spray and litter caught against the barrier.
      if (chance(0.3)) rubble(group, side * rand(5.6, 6.2), rand(-8, 8), 0.8, 4);
    }
    // Twin piers under the girder, with a cap beam, on most spans.
    if (!tower && chance(0.55)) {
      box(group, a.concrete, 9.5, 0.9, 1.9, 0, -3.5, 0, false);
      for (const x of [-3, 3]) box(group, a.concrete, 1.5, 4.0, 1.7, x, -5.0, 0, false);
    }
    if (tower) bridgeTower(group, a);
  },

  *city(group, a, look) {
    const burning = look === 'burning';
    for (const side of [-1, 1]) {
      box(group, a.sidewalk, 3.6, 0.35, SEG_LENGTH, side * 8.4, -0.04, 0, false);
      box(group, a.concrete, 0.3, 0.42, SEG_LENGTH, side * 6.65, 0, 0, false);
      if (chance(0.12)) carPark(group, side, burning);
      else {
        building(group, side, -5, 9.6, 10, 28, burning);
        yield;
        building(group, side, 5, 9.6, 10, 28, burning);
      }
      yield;
      backRow(group, side, burning);
      yield;
      if (chance(0.7)) parkedCar(group, side * rand(7.8, 8.8), rand(-8, 8), burning);
      if (chance(0.6)) bareTree(group, side * 9.6, rand(-9, 9), rand(4.5, 7));
      if (chance(0.55)) rubble(group, side * rand(9.4, 11), rand(-8, 8), 1.5, 9);
      if (chance(0.55)) lampPost(group, side, rand(-8, 8));
      streetClutter(group, side);
      yield;
    }
    if (chance(0.25)) wire(group, -8.5, 6.2, rand(-9, 9), 8.5, 5.4, rand(-9, 9));
  },

  *quake(group, a) {
    for (const side of [-1, 1]) {
      box(group, a.sidewalk, 3.2, 0.35, SEG_LENGTH, side * 8.3, rand(-0.1, 0.25), 0, false).rotation.z = rand(-0.08, 0.08);
      for (const z of [-5, 5]) {
        if (chance(0.62)) building(group, side, z, 9, 6, 20, false, 0.7);
        else {
          rubble(group, side * rand(12, 16), z, 4, 18);
          // Floors pancaked on top of one another.
          const x = side * rand(13, 16);
          for (let i = 0; i < 4; i++) {
            box(group, a.concrete, rand(6, 8), 0.45, rand(6, 8), x + rand(-0.8, 0.8), 0.4 + i * 0.85, z + rand(-0.8, 0.8))
              .rotation.set(rand(-0.16, 0.16), rand(-0.3, 0.3), rand(-0.16, 0.16));
          }
          rebar(group, x, 3.4, z, 8);
        }
        yield;
      }
      backRow(group, side, false, 2, 0.6);
      yield;
      // Fissures running away into the ground.
      for (let i = 0; i < 3; i++) {
        box(group, mat(0x0c0806, { roughness: 1, envMapIntensity: 0 }), rand(0.4, 1.4), 0.03, rand(5, 12), side * rand(10, 26), -0.07, rand(-8, 8), false)
          .rotation.y = rand(-1.2, 1.2);
      }
      if (chance(0.6)) lampPost(group, side, rand(-8, 8), 0.9);
      if (chance(0.4)) bareTree(group, side * rand(9, 14), rand(-9, 9), rand(3, 6));
      if (chance(0.3)) parkedCar(group, side * rand(8, 10), rand(-8, 8), false);
      // Slabs of road heaved up on end.
      for (let i = 0; i < 2; i++) {
        if (chance(0.6)) box(group, a.road, rand(2, 4), 0.4, rand(3, 5), side * rand(8, 20), 0.8, rand(-8, 8)).rotation.set(rand(-0.6, 0.6), rand(0, 3), rand(-0.6, 0.6));
      }
      streetClutter(group, side);
      yield;
    }
  },

  *eruption(group, a) {
    for (const side of [-1, 1]) {
      lavaRiver(group, side, 9.6, 15.5);
      yield;
      for (let i = 0; i < 7; i++) rock(group, a.basalt, rand(0.5, 1.8), rand(0.3, 1), rand(0.5, 1.8), side * rand(6.8, 8.2), 0, rand(-10, 10));
      for (let i = 0; i < 6; i++) {
        const s = rand(1.5, 5);
        rock(group, a.basalt, s, s * rand(0.4, 1.1), s, side * rand(19, 32), s * 0.15, rand(-10, 10));
      }
      // Glowing cracks splitting the ash plain.
      for (let i = 0; i < 3; i++) {
        const x = side * rand(18, 34), z = rand(-9, 9), turn = rand(-1.3, 1.3);
        const crack = part(group, geo.box, lavaMaterial, rand(0.2, 0.6), 0.04, rand(3, 9), x, -0.06, z);
        crack.rotation.y = turn;
      }
      // Cinder cones and ridges walling in the horizon.
      const height = rand(9, 22);
      rock(group, a.basalt, rand(18, 28), height, rand(18, 26), side * rand(42, 56), height * 0.12, rand(-6, 6), false);
      for (let i = 0; i < 2; i++) bareTree(group, side * rand(17, 26), rand(-9, 9), rand(3, 6), 0x0e0a08);
      if (chance(0.3)) building(group, side, rand(-4, 4), 8, 5, 11, false, 0.5);
      if (chance(0.35)) fire(group, side * rand(8, 9), 0.6, rand(-8, 8), rand(1, 2));
      yield;
    }
  },

  *flood(group, a) {
    const rail = mat(0x8a8a84, { metalness: 0.7, roughness: 0.4 });
    const tiles = [mat(0x7a3a2a, { flatShading: true }), mat(0x4a4e56, { flatShading: true }), mat(0x5a4a38, { flatShading: true })];
    for (const side of [-1, 1]) {
      part(group, geo.box, a.muddy, 90, 0.1, SEG_LENGTH, side * 51.6, -0.75, 0);
      box(group, a.concrete, 0.5, 1.4, SEG_LENGTH, side * 6.8, -0.6, 0, false);
      for (let z = -9; z <= 9; z += 3) if (chance(0.85)) box(group, rail, 0.14, 0.9, 0.14, side * 6.7, 0.5, z, false);
      box(group, rail, 0.1, 0.12, SEG_LENGTH, side * 6.7, 0.95, 0, false);
      box(group, rail, 0.06, 0.08, SEG_LENGTH, side * 6.7, 0.55, 0, false);
      // Houses drowned to the eaves, thinning out into the bay.
      for (let i = 0; i < 4; i++) {
        const far = i < 2 ? rand(12, 26) : rand(28, 60);
        const x = side * far, z = rand(-9, 9), h = rand(2, i < 2 ? 6 : 14), w = rand(4, 7), d = rand(3.5, 6);
        const face = pick(a.day);
        const house = owned(group, walls(w, h, d), [face, face, a.roof, a.roof, face, face], x, h / 2 - 1.4, z, i < 2);
        house.rotation.y = rand(-0.3, 0.3);
        if (h < 8) {
          const top = solid(part(group, geo.cone, pick(tiles), Math.hypot(w, d), 2.2, Math.hypot(w, d), x, h - 0.4, z), i < 2);
          top.rotation.y = Math.PI / 4 + house.rotation.y;
        }
      }
      yield;
      for (let i = 0; i < 9; i++) {
        box(group, mat(pick([0x6a5038, 0x4a3828, 0x8a8478])), rand(0.3, 2.4), rand(0.15, 0.5), rand(0.3, 1.4), side * rand(8, 22), -0.68, rand(-9, 9), false)
          .rotation.y = rand(0, 3);
      }
      if (chance(0.35)) {
        const car = makeWreck().mesh;
        car.position.set(side * rand(8.5, 11), rand(-1.6, -1), rand(-8, 8));
        car.rotation.set(rand(-0.2, 0.2), rand(0, 3), rand(-0.3, 0.3));
        group.add(car);
      }
      if (chance(0.45)) bareTree(group, side * rand(9, 18), rand(-9, 9), rand(3, 6));
      if (chance(0.25)) {
        const pole = new THREE.Group();
        solid(part(pole, geo.cyl, rail, 0.2, 5, 0.2, 0, 1.5, 0));
        part(pole, geo.box, rail, 1.6, 0.12, 0.12, -side * 0.7, 3.95, 0);
        pole.position.set(side * rand(9, 13), -0.6, rand(-8, 8));
        pole.rotation.z = side * rand(0.1, 0.5);
        group.add(pole);
      }
      yield;
    }
  },

  *frost(group, a) {
    const post = mat(0xd8641e), band = mat(0x1a1614);
    for (const side of [-1, 1]) {
      // Banked snow thrown up along the verge.
      for (let z = -10; z < 10; z += 2) rock(group, a.snow, rand(1.4, 2.6), rand(0.6, 1.3), rand(2.4, 3.6), side * rand(7, 7.7), 0, z, false);
      for (const z of [-5, 5]) {
        box(group, post, 0.12, 2, 0.12, side * 6.3, 1, z);
        box(group, band, 0.14, 0.4, 0.14, side * 6.3, 1.7, z, false);
      }
      for (let i = 0; i < 9; i++) pine(group, side * rand(9, 24), rand(-10, 10), rand(4, 9), i < 4);
      yield;
      for (let i = 0; i < 8; i++) pine(group, side * rand(24, 34), rand(-10, 10), rand(6, 11), false);
      for (let i = 0; i < 3; i++) {
        const s = rand(1, 4);
        rock(group, a.granite, s, s * rand(0.5, 1), s, side * rand(10, 26), s * 0.15, rand(-10, 10));
      }
      if (chance(0.3)) bareTree(group, side * rand(8.5, 12), rand(-9, 9), rand(3, 5), 0x4a4a52);
      // Valley walls: one peak overlaps the next so the pass has no gaps.
      const materials = [a.granite, a.snow];
      for (const [near, far, low, high] of [[34, 44, 16, 30], [56, 68, 30, 46]]) {
        const h = rand(low, high);
        const peak = solid(part(group, pick(a.peaks), materials, rand(24, 34), h, rand(24, 32), side * rand(near, far), h * 0.12, rand(-5, 5)), false);
        peak.rotation.y = rand(0, 6);
      }
      yield;
    }
  },

  *storm(group, a) {
    const wood = mat(0x6a5034), grass = mat(0x665630, { flatShading: true }), wheat = mat(0x8a7430, { flatShading: true }), soil = mat(0x2c2018);
    for (const side of [-1, 1]) {
      for (let z = -9; z <= 9; z += 3) box(group, wood, 0.18, rand(0.6, 1.3), 0.18, side * 7.4, 0.5, z, false).rotation.z = rand(-0.3, 0.3);
      box(group, wood, 0.08, 0.1, SEG_LENGTH, side * 7.4, 0.8, 0, false);
      for (let i = 0; i < 30; i++) part(group, geo.cone, grass, rand(0.3, 0.7), rand(0.3, 0.8), rand(0.3, 0.7), side * rand(7.6, 11), 0.15, rand(-10, 10));
      // Ploughed rows of crop running to the edge of sight.
      for (let x = 12; x < 40; x += 2.2) {
        box(group, soil, 0.9, 0.08, SEG_LENGTH, side * x, -0.06, 0, false);
        for (let z = -9.5; z < 10; z += 1.6) {
          part(group, geo.cone, wheat, 0.9, rand(0.5, 1.1), 1.4, side * (x + rand(-0.15, 0.15)), 0.25, z);
        }
      }
      yield;
      const kind = Math.random();
      if (kind < 0.2) farmhouse(group, side * rand(16, 24), rand(-4, 4), side);
      else if (kind < 0.32) windPump(group, side * rand(14, 24), rand(-5, 5));
      else if (kind < 0.42) silo(group, side * rand(18, 28), rand(-5, 5));
      else if (kind < 0.6) {
        const straw = mat(0x9a7e34, { flatShading: true });
        for (let i = 0; i < 4; i++) solid(part(group, geo.cyl, straw, 1.8, 1.4, 1.8, side * rand(12, 30), 0.85, rand(-9, 9))).rotation.set(0, rand(0, 3), Math.PI / 2);
      }
      for (let i = 0; i < 3; i++) bareTree(group, side * rand(42, 50), rand(-9, 9), rand(5, 9));
      if (chance(0.3)) bareTree(group, side * rand(9, 11), rand(-9, 9), rand(3, 6));
      rock(group, mat(0x3c3c28, { flatShading: true }), rand(28, 40), rand(7, 14), rand(24, 32), side * rand(62, 74), 0, rand(-5, 5), false);
      lampPost(group, side, 0, 0.2);
      wire(group, side * 8.1, 6.4, 0, side * 8.1, 6.4, -SEG_LENGTH);
      yield;
    }
  },
};

// Fuses everything that shares a material into one mesh, so detail costs very little to draw.
function* bake(group) {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert();
  const buckets = new Map();
  const matrix = new THREE.Matrix4();
  const doomed = [];
  let work = 0;
  const add = (material, cast, geometry) => {
    const key = material.uuid + cast;
    if (!buckets.has(key)) buckets.set(key, { material, cast, list: [] });
    buckets.get(key).list.push(geometry);
  };
  const meshes = [];
  group.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const o of meshes) {
    if (++work % 30 === 0) yield;
    doomed.push(o);
    const flat = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(flat.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'color') flat.deleteAttribute(name);
    }
    flat.applyMatrix4(matrix.multiplyMatrices(inverse, o.matrixWorld));
    if (!Array.isArray(o.material)) {
      flat.clearGroups();
      add(o.material, o.castShadow, flat);
      continue;
    }
    // Split a many-sided box into one piece per material.
    for (const { start, count, materialIndex } of o.geometry.groups) {
      const piece = new THREE.BufferGeometry();
      for (const [name, attribute] of Object.entries(flat.attributes)) {
        const size = attribute.itemSize;
        piece.setAttribute(name, new THREE.BufferAttribute(attribute.array.slice(start * size, (start + count) * size), size));
      }
      add(o.material[materialIndex], o.castShadow, piece);
    }
    flat.dispose();
  }
  for (const o of doomed) {
    o.parent.remove(o);
    if (o.userData.own) o.geometry.dispose();
  }
  yield;
  for (const { material, cast, list } of buckets.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(list), material);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.userData.own = true;
    group.add(mesh);
    for (const g of list) g.dispose();
    yield;
  }
}

// Height of the tunnel's arched roof: walls to 5, then an ellipse.
const VAULT = { radius: 7.8, rise: 0.8, spring: 5 };

// The concrete face of the mouth, with the hill it is bored through piled behind and above.
function portal(group, a, snowy) {
  const { radius, rise, spring } = VAULT;
  const face = new THREE.Shape([new THREE.Vector2(-40, -1), new THREE.Vector2(40, -1), new THREE.Vector2(40, 22), new THREE.Vector2(-40, 22)]);
  const hole = new THREE.Path();
  hole.moveTo(-radius, -0.9);
  hole.lineTo(-radius, spring);
  hole.absellipse(0, spring, radius, radius * rise, Math.PI, 0, true);
  hole.lineTo(radius, -0.9);
  face.holes.push(hole);
  const slab = new THREE.ExtrudeGeometry(face, { depth: 1.6, bevelEnabled: false, curveSegments: 20 });
  const uv = slab.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.16, uv.getY(i) * 0.16);
  owned(group, slab, a.concrete, 0, 0, 7.4);

  // A painted rim, lit so the mouth reads from far off.
  const rim = new THREE.TorusGeometry(radius + 0.25, 0.22, 6, 36, Math.PI);
  owned(group, rim, glow(0xd99210, 1.2), 0, spring, 9.15, false).scale.y = rise;
  for (const x of [-radius - 0.25, radius + 0.25]) box(group, glow(0xd99210, 1.2), 0.44, spring + 0.5, 0.2, x, spring / 2 - 0.25, 9.1, false);
  for (let x = -7.2; x <= 7.2; x += 1.2) box(group, glow(Math.round(x / 1.2) % 2 ? 0x111111 : 0xd99210, 1), 1.2, 0.9, 0.2, x, 13, 9.1, false);
  for (const x of [-12, -26, 12, 26]) box(group, a.concrete, 1.6, 22, 1, x, 10, 9.2);
  box(group, a.concrete, 82, 1.2, 3, 0, 22.4, 8);

  const rockFace = [a.granite, snowy ? a.snow : a.basalt];
  const hill = (x, y, w, h) => {
    const peak = owned(group, pick(a.peaks).clone(), rockFace, x, y, -14, false);
    peak.scale.set(w, h, 30);
    peak.rotation.y = rand(-0.25, 0.25);
  };
  // Kept high over the road so nothing pokes through into the tunnel.
  for (const x of [-22, 0, 22]) hill(x + rand(-3, 3), rand(36, 40), rand(38, 46), rand(34, 42));
  for (const x of [-46, 46]) hill(x, 8, rand(40, 48), rand(52, 62));
  for (const x of [-80, 80]) hill(x, 6, rand(52, 64), rand(48, 60));
}

// One stretch of tunnel, used to hide the change from one place to the next.
function* tunnelSteps(group, { entry, exit, snowy, sea }) {
  const a = assets();
  const { radius, rise, spring } = VAULT;
  box(group, a.road, 13, 0.5, SEG_LENGTH, 0, -0.25, 0, false);
  if (sea) {
    // The tunnel is bored through a rocky headland standing in the water: sea all round, solid rock under the road.
    part(group, geo.box, a.water, 420, 0.1, SEG_LENGTH, 0, -6.8, 0);
    for (const side of [-1, 1]) box(group, a.granite, 70, 7.4, SEG_LENGTH, side * (radius + 0.8 + 35), -3.8, 0, false);
    box(group, a.granite, 2 * radius + 1.6, 7.0, SEG_LENGTH, 0, -3.8, 0, false);
  }
  const pipe = mat(0x3a3c3e, { metalness: 0.6 }), lamp = glow(0xffc870, 2.6), stripe = glow(0xd99210, 0.9);
  for (const side of [-1, 1]) {
    box(group, a.concrete, 1.8, 0.5, SEG_LENGTH, side * 7.3, -0.25, 0, false);
    box(group, a.concrete, 0.3, 0.4, SEG_LENGTH, side * 6.6, 0.05, 0, false);
    box(group, a.tunnel, 0.8, spring + 0.4, SEG_LENGTH, side * (radius + 0.4), spring / 2 - 0.1, 0);
    box(group, a.tiles, 0.12, 2, SEG_LENGTH, side * (radius - 0.02), 1.2, 0, false);
    box(group, stripe, 0.14, 0.14, SEG_LENGTH, side * (radius - 0.06), 2.35, 0, false);
    for (const y of [3.4, 3.75]) box(group, pipe, 0.16, 0.16, SEG_LENGTH, side * (radius - 0.1), y, 0, false);
    for (let z = -6.7; z <= 7; z += 6.7) box(group, lamp, 0.55, 0.14, 2, side * 4.9, spring + radius * rise * 0.77, z, false);
    if (chance(0.3)) box(group, glow(0x3cff8a, 1.6), 0.1, 0.5, 0.9, side * (radius - 0.08), 2.9, rand(-8, 8), false);
  }
  const vault = new THREE.CylinderGeometry(radius, radius, SEG_LENGTH, 28, 1, true, Math.PI / 2, Math.PI);
  vault.rotateX(Math.PI / 2);
  const uv = vault.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 5);
  owned(group, vault, a.vault, 0, spring, 0).scale.y = rise;
  for (const z of [-5, 5]) {
    const rib = new THREE.TorusGeometry(radius - 0.1, 0.2, 5, 30, Math.PI);
    owned(group, rib, a.concrete, 0, spring, z, false).scale.y = rise;
    for (const side of [-1, 1]) box(group, a.concrete, 0.35, spring, 0.4, side * (radius - 0.1), spring / 2, z, false);
  }
  yield;
  if (entry) portal(group, a, snowy);
  yield;
  if (exit) {
    const rim = new THREE.TorusGeometry(radius - 0.1, 0.4, 6, 36, Math.PI);
    owned(group, rim, a.concrete, 0, spring, -9.6, false).scale.y = rise;
  }
  yield* bake(group);
}

function* placeSteps(group, leg, place) {
  const a = assets();
  const kind = place.scenery;
  const look = LOOKS[leg.look];
  const surface = kind === 'frost' ? a.ice : kind === 'flood' || kind === 'storm' ? a.wetRoad : a.road;
  box(group, surface, 13, 0.5, SEG_LENGTH, 0, -0.25, 0, false);
  if (kind !== 'flood' && kind !== 'bridge') {
    for (const side of [-1, 1]) box(group, a.ground(look.ground), 76, 0.5, SEG_LENGTH, side * 44.5, -0.34, 0, false);
  }
  // Loose debris along the road edges.
  for (let i = 0; i < 6; i++) {
    const s = rand(0.12, 0.4);
    rock(group, a.rubble, s, s * 0.5, s, pick([-1, 1]) * rand(5.9, 6.4), s * 0.12, rand(-10, 10), false);
  }
  yield;
  yield* BUILD[kind](group, a, leg.look);
  yield* bake(group);
}

// --- Rebuilding a stretch happens a little at a time, out of sight, so no frame is held up. ---

const jobs = [];
const retired = [];

// Builds into a spare group, then swaps it in; the old pieces are thrown away later.
function* swapIn(group, steps) {
  const fresh = new THREE.Group();
  fresh.userData.fires = [];
  yield* steps(fresh);
  retired.push(...group.children);
  group.clear();
  group.userData.fires = fresh.userData.fires;
  for (const o of [...fresh.children]) group.add(o);
}

function discard(object) {
  object.traverse(o => { if (o.userData.own && o.geometry) o.geometry.dispose(); });
}

function runNow(group, steps) {
  const job = jobs.findIndex(j => j.group === group);
  if (job >= 0) jobs.splice(job, 1);
  for (const _ of swapIn(group, steps));
  group.visible = true;
  for (const o of retired.splice(0)) discard(o);
}

function enqueue(group, steps) {
  const job = jobs.findIndex(j => j.group === group);
  if (job >= 0) jobs.splice(job, 1);
  // Hidden until ready: it is rebuilt at the far end of the road, in the fog.
  group.visible = false;
  jobs.push({ group, steps: swapIn(group, steps) });
}

export const decorate = (group, leg, place) => runNow(group, fresh => placeSteps(fresh, leg, place));
export const decorateTunnel = (group, options) => runNow(group, fresh => tunnelSteps(fresh, options));
export const queueDecorate = (group, leg, place) => enqueue(group, fresh => placeSteps(fresh, leg, place));
export const queueTunnel = (group, options) => enqueue(group, fresh => tunnelSteps(fresh, options));

// Called every frame: a couple of milliseconds of building, whatever is waiting.
export function pumpScenery(budget = 2.2) {
  const start = performance.now();
  let steps = 0;
  while (jobs.length && (steps === 0 || performance.now() - start < budget)) {
    steps += 1;
    if (jobs[0].steps.next().done) {
      jobs[0].group.visible = true;
      jobs.shift();
    }
  }
  for (let i = 0; i < 3 && retired.length; i++) discard(retired.pop());
}

export function cancelScenery() {
  for (const job of jobs.splice(0)) job.group.visible = true;
}
