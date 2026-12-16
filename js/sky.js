// The sky for each place, the distant source of the disaster, and the weather.
import * as THREE from 'three';
import { textures } from './textures.js';
import { LOOKS } from './stages.js';

const rand = (a, b) => a + Math.random() * (b - a);

const vertexShader = `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const fragmentShader = `
  uniform vec3 top, horizon, glow;
  uniform float time, flash, shade, stars;
  varying vec3 vDir;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
    return v;
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(horizon, top, pow(h, 0.45));
    vec2 uv = d.xz / (h + 0.16);
    float big = fbm(uv * 1.2 + vec2(time * 0.025, time * 0.015));
    float fine = fbm(uv * 3.1 - vec2(time * 0.04, 0.0));
    float cloud = smoothstep(0.34, 0.72, big * 0.72 + fine * 0.34);
    col = mix(col, top * (shade + 0.12), cloud * 0.8);
    col += glow * exp(-h * 9.0) * (0.1 + 0.6 * fine) * (1.2 - shade);
    float s = max(dot(d, normalize(vec3(-0.32, 0.12, -1.0))), 0.0);
    col += glow * pow(s, 30.0) * 0.9 + glow * pow(s, 500.0) * 2.0 * (1.2 - cloud);
    // Stars show through the gaps in the cloud at night.
    vec3 cell = floor(d * 230.0);
    float grain = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    col += stars * step(0.9975, grain) * fract(grain * 571.0) * (1.0 - cloud) * smoothstep(0.02, 0.18, h) * vec3(1.3, 1.4, 1.6);
    col += flash * vec3(0.55, 0.6, 0.85) * (0.15 + cloud * 0.8);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function points(count, color, size, additive, spread) {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = rand(-spread, spread);
    positions[i * 3 + 1] = rand(0, 22);
    positions[i * 3 + 2] = rand(-70, 14);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color, size, map: textures().soft, transparent: true, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const cloud = new THREE.Points(geometry, material);
  cloud.frustumCulled = false;
  return cloud;
}

function rainfall(count) {
  const positions = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const x = rand(-28, 28), y = rand(0, 20), z = rand(-55, 14);
    positions.set([x, y, z, x + 0.12, y + 0.9, z - 0.15], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xbcd0dc, transparent: true, opacity: 0.45, depthWrite: false }));
  lines.frustumCulled = false;
  return lines;
}

function sprite(scene, map, color, additive, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map, color, opacity, transparent: true, depthWrite: false, fog: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  }));
  scene.add(s);
  return s;
}

export class Sky {
  constructor(scene, hemi, sun, onThunder) {
    this.scene = scene;
    this.hemi = hemi;
    this.sun = sun;
    this.onThunder = onThunder;
    const tex = textures();

    this.uniforms = {
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, glow: { value: new THREE.Color() },
      time: { value: 0 }, flash: { value: 0 }, shade: { value: 0.5 }, stars: { value: 0 },
    };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 20),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.BackSide, depthWrite: false }),
    );
    dome.renderOrder = -10;
    scene.add(dome);

    this.rings = {};
    for (const name of ['city', 'ridge', 'peaks']) {
      const map = tex[name].clone();
      map.repeat.set(3, 1);
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(430, 430, 110, 64, 1, true),
        new THREE.MeshBasicMaterial({ map, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false }),
      );
      ring.position.y = 40;
      ring.renderOrder = -9;
      scene.add(ring);
      this.rings[name] = ring;
    }

    this.columns = [];
    for (let i = 0; i < 4; i++) {
      const x = -300 + i * 190 + rand(-30, 30);
      for (let k = 0; k < 6; k++) {
        this.columns.push({ sprite: sprite(scene, tex.smoke, 0x2a2422, false), x, phase: k / 6, speed: rand(0.012, 0.02) });
      }
    }

    // What caused it all, seen far off: an erupting mountain or a mushroom cloud.
    this.cause = 'quake';
    const basic = () => new THREE.MeshBasicMaterial({ color: 0x3a302c, fog: false });
    this.volcano = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(16, 130, 130, 24, 1, true), basic());
    cone.position.y = 45;
    this.volcano.add(cone);
    this.crater = sprite(this.volcano, tex.soft, 0xff6a18, true);
    this.crater.position.set(0, 114, 6);
    this.crater.scale.set(80, 46, 1);
    this.plume = [];
    for (let k = 0; k < 9; k++) this.plume.push({ sprite: sprite(this.volcano, tex.smoke, 0x2c2624, false), phase: k / 9 });
    this.volcano.position.set(-105, -8, -415);

    this.mushroom = new THREE.Group();
    const cap = basic(), stem = basic();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(13, 24, 110, 18), stem);
    trunk.position.y = 50;
    this.mushroom.add(trunk);
    for (const [x, y, s] of [[0, 120, 46], [-34, 108, 27], [34, 108, 27], [0, 142, 30], [-20, 134, 24], [22, 132, 25], [0, 66, 20]]) {
      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), cap);
      ball.position.set(x, y, 0);
      ball.scale.set(s, s * (y === 66 ? 0.25 : 0.62), s * 0.6);
      this.mushroom.add(ball);
    }
    this.fireball = sprite(this.mushroom, tex.soft, 0xff8a30, true, 0.7);
    this.fireball.position.set(0, 108, 40);
    this.fireball.scale.set(105, 60, 1);
    this.mushroom.position.set(-115, -10, -420);
    this.causeMaterials = [cone.material, cap, stem];
    scene.add(this.volcano, this.mushroom);

    this.meteors = [];
    for (let i = 0; i < 9; i++) {
      const head = sprite(scene, tex.soft, 0xffd090, true);
      head.scale.setScalar(13);
      const trail = [];
      for (let k = 1; k <= 9; k++) {
        const s = sprite(scene, tex.soft, 0xff6418, true, 0.8 - k * 0.08);
        s.scale.setScalar(12 - k);
        trail.push(s);
      }
      this.meteors.push({ head, trail, v: new THREE.Vector3(), wait: rand(1, 8), active: false });
    }
    this.blast = sprite(scene, tex.soft, 0xffa040, true, 0);

    this.ash = points(1300, 0x8a8078, 0.13, false, 30);
    this.embers = points(240, 0xff7a20, 0.17, true, 22);
    this.snow = points(2200, 0xffffff, 0.2, false, 30);
    this.rain = rainfall(1100);
    scene.add(this.ash, this.embers, this.snow, this.rain);

    this.look = null;
    this.flash = 0;
    this.time = 0;
    this.snap('overcast');
  }

  setCause(cause) {
    this.cause = cause;
    this.away = 0;
  }

  // Jumps straight to a look, for menus and new runs.
  snap(name) {
    this.look = null;
    this.blend(name, 1);
  }

  blend(name, amount) {
    const s = LOOKS[name];
    const colors = ['top', 'horizon', 'glow', 'fog', 'skyLight', 'groundLight', 'sun'];
    const numbers = ['near', 'far', 'ambient', 'sunPower', 'tint', 'ash', 'embers', 'snow', 'rain', 'meteors', 'lightning', 'bloom', 'stars', 'distant'];
    const rings = Object.keys(this.rings);
    if (!this.look) {
      this.look = {};
      for (const k of colors) this.look[k] = new THREE.Color(s[k]);
      for (const k of numbers) this.look[k] = s[k];
      for (const k of rings) this.look[k] = s.skyline === k ? 1 : 0;
      this.target = new THREE.Color();
      return;
    }
    for (const k of colors) this.look[k].lerp(this.target.set(s[k]), amount);
    for (const k of numbers) this.look[k] += (s[k] - this.look[k]) * amount;
    for (const k of rings) this.look[k] += ((s.skyline === k ? 1 : 0) - this.look[k]) * amount;
  }

  update(dt, name, move) {
    this.time += dt;
    this.blend(name, Math.min(1, dt * 0.8));
    const look = this.look;

    this.flash = Math.max(0, this.flash - dt * 3.5);
    if (Math.random() < look.lightning * dt) {
      this.flash = 1;
      this.onThunder?.();
    }
    const flicker = this.flash * (0.6 + 0.4 * Math.sin(this.time * 70));

    this.uniforms.top.value.copy(look.top);
    this.uniforms.horizon.value.copy(look.horizon);
    this.uniforms.glow.value.copy(look.glow);
    this.uniforms.time.value = this.time;
    this.uniforms.flash.value = flicker;
    this.uniforms.shade.value = look.tint;
    this.uniforms.stars.value = look.stars;
    this.scene.fog.color.copy(look.fog);
    this.scene.fog.near = look.near;
    this.scene.fog.far = look.far;
    this.hemi.color.copy(look.skyLight);
    this.hemi.groundColor.copy(look.groundLight);
    this.hemi.intensity = look.ambient + flicker * 2.5;
    this.sun.color.copy(look.sun);
    this.sun.intensity = look.sunPower;

    for (const k of Object.keys(this.rings)) {
      const ring = this.rings[k];
      ring.material.opacity = look[k];
      ring.visible = look[k] > 0.02;
      ring.material.color.copy(look.fog).multiplyScalar(look.tint);
    }

    for (const c of this.columns) {
      const t = (c.phase + this.time * c.speed) % 1;
      c.sprite.position.set(c.x + t * t * 70, 6 + t * 120, -392);
      c.sprite.scale.setScalar(22 + t * 70);
      c.sprite.material.opacity = (0.2 + look.ash * 0.45) * Math.sin(Math.PI * Math.min(1, t * 1.05)) * look.distant;
    }

    // Far from the cause, or in the dark, it drops out of sight below the horizon.
    // And the further the road runs from it, the smaller it gets, until it sinks away behind the haze.
    this.away = (this.away ?? 0) + move;
    const gone = Math.min(1, this.away / 7000);
    this.volcano.visible = this.cause === 'volcano' && look.distant > 0.03 && gone < 1;
    this.mushroom.visible = this.cause === 'nuke' && look.distant > 0.03 && gone < 1;
    this.volcano.position.y = -8 - (1 - look.distant) * 260 - gone * 85;
    this.mushroom.position.y = -10 - (1 - look.distant) * 260 - gone * 85;
    this.volcano.position.x = -105 - gone * 160;
    this.mushroom.position.x = -115 - gone * 160;
    this.volcano.scale.setScalar(1 - gone * 0.6);
    this.mushroom.scale.setScalar(1 - gone * 0.6);
    for (const m of this.causeMaterials) m.color.copy(look.fog).multiplyScalar(look.tint * 0.75);
    if (this.volcano.visible) {
      this.crater.material.opacity = 0.75 + 0.25 * Math.sin(this.time * 3);
      for (const p of this.plume) {
        const t = (p.phase + this.time * 0.02) % 1;
        p.sprite.position.set(t * t * 110, 120 + t * 110, 2);
        p.sprite.scale.setScalar(34 + t * 110);
        p.sprite.material.opacity = 0.85 * Math.sin(Math.PI * Math.min(1, t * 0.95 + 0.04));
      }
    }

    this.updateMeteors(dt, look.meteors);
    this.updatePoints(this.ash, dt, move, -1.6, look.ash);
    this.updatePoints(this.embers, dt, move, 2.2, look.embers);
    this.updatePoints(this.snow, dt, move, -4, look.snow);
    this.updateRain(dt, move, look.rain);
  }

  // Under a roof: call after update, with 0 for open sky and 1 for deep inside.
  indoors(cover) {
    if (cover <= 0) return;
    const hemi = this.hemi;
    hemi.intensity += (1.1 - hemi.intensity) * cover;
    hemi.color.lerp(this.target.set(0xffd9a0), cover);
    hemi.groundColor.lerp(this.target.set(0x6a5238), cover);
    this.sun.intensity *= 1 - cover;
    this.scene.fog.color.lerp(this.target.set(0x120d08), cover);
    this.uniforms.flash.value *= 1 - cover;
    if (cover > 0.25) this.ash.visible = this.embers.visible = this.snow.visible = this.rain.visible = false;
  }

  updateMeteors(dt, rate) {
    this.blast.material.opacity = Math.max(0, this.blast.material.opacity - dt * 1.4);
    for (const m of this.meteors) {
      if (!m.active) {
        m.head.visible = false;
        for (const s of m.trail) s.visible = false;
        m.wait -= dt * rate;
        if (m.wait > 0) continue;
        m.active = true;
        m.head.visible = true;
        for (const s of m.trail) s.visible = true;
        m.head.position.set(rand(-260, 260), rand(150, 230), -rand(340, 420));
        m.v.set(rand(-60, 60), -rand(70, 110), 0);
      }
      m.head.position.addScaledVector(m.v, dt);
      m.trail.forEach((s, i) => s.position.copy(m.head.position).addScaledVector(m.v, -(i + 1) * 0.045));
      if (m.head.position.y < 6) {
        m.active = false;
        m.wait = rand(2, 7);
        this.blast.position.set(m.head.position.x, 10, m.head.position.z + 5);
        this.blast.scale.setScalar(rand(70, 120));
        this.blast.material.opacity = 0.45;
      }
    }
  }

  updatePoints(cloud, dt, move, rise, amount) {
    cloud.visible = amount > 0.02;
    if (!cloud.visible) return;
    const array = cloud.geometry.attributes.position.array;
    for (let i = 0; i < array.length; i += 3) {
      array[i] += Math.sin(this.time * 0.8 + i) * dt * 0.9 + dt * 0.6;
      array[i + 1] += rise * dt * (0.5 + ((i * 7) % 10) / 10);
      array[i + 2] += move * 0.85;
      if (array[i + 1] < 0) array[i + 1] += 22;
      if (array[i + 1] > 22) array[i + 1] -= 22;
      if (array[i + 2] > 14) array[i + 2] -= 84;
      if (array[i] > 30) array[i] -= 60;
    }
    cloud.geometry.attributes.position.needsUpdate = true;
    cloud.geometry.setDrawRange(0, Math.floor((array.length / 3) * Math.min(1, amount)));
  }

  updateRain(dt, move, amount) {
    this.rain.visible = amount > 0.02;
    if (!this.rain.visible) return;
    const array = this.rain.geometry.attributes.position.array;
    for (let i = 0; i < array.length; i += 6) {
      const fall = dt * 26, along = move * 0.85;
      array[i + 1] -= fall;
      array[i + 4] -= fall;
      array[i + 2] += along;
      array[i + 5] += along;
      if (array[i + 1] < 0) {
        array[i + 1] += 20;
        array[i + 4] += 20;
      }
      if (array[i + 2] > 14) {
        array[i + 2] -= 69;
        array[i + 5] -= 69;
      }
    }
    this.rain.geometry.attributes.position.needsUpdate = true;
    this.rain.geometry.setDrawRange(0, Math.floor((array.length / 3) * Math.min(1, amount) / 2) * 2);
  }
}
