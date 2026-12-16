// Smoke, fire, sparks and dust made from a pool of sprites.
import * as THREE from 'three';
import { textures } from './textures.js';

const rand = (a, b) => a + Math.random() * (b - a);

const KINDS = {
  smoke: { tex: 'smoke', color: 0x1c1816, add: false, from: 1.0, to: 4.2, life: 1.8, opacity: 0.6, rise: 2.4, gravity: 0 },
  haze:  { tex: 'smoke', color: 0x4a423c, add: false, from: 0.8, to: 2.6, life: 1.1, opacity: 0.45, rise: 1.0, gravity: 0 },
  fire:  { tex: 'soft',  color: 0xff6a14, add: true,  from: 1.5, to: 0.3, life: 0.5, opacity: 0.9, rise: 3.0, gravity: 0 },
  flash: { tex: 'soft',  color: 0xffb056, add: true,  from: 2.5, to: 8.0, life: 0.25, opacity: 1.0, rise: 0, gravity: 0 },
  spark: { tex: 'soft',  color: 0xffc060, add: true,  from: 0.35, to: 0.1, life: 0.6, opacity: 1.0, rise: 0, gravity: 24 },
  dust:  { tex: 'smoke', color: 0x8a7a68, add: false, from: 0.6, to: 2.4, life: 0.7, opacity: 0.5, rise: 0.6, gravity: 0 },
};

export class Effects {
  constructor(scene, size = 260) {
    const tex = textures();
    this.pool = [];
    this.next = 0;
    for (let i = 0; i < size; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.soft, transparent: true, depthWrite: false }));
      sprite.visible = false;
      scene.add(sprite);
      this.pool.push({ sprite, life: 0 });
    }
  }

  emit(name, x, y, z, { spread = 0, speed = 0, scale = 1, color, life } = {}) {
    const kind = KINDS[name];
    const p = this.pool[this.next];
    this.next = (this.next + 1) % this.pool.length;
    const m = p.sprite.material;
    m.map = textures()[kind.tex];
    m.color.set(color ?? kind.color);
    m.blending = kind.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.rotation = rand(0, 6.3);
    p.kind = kind;
    p.scale = scale;
    p.total = p.life = (life ?? kind.life) * rand(0.75, 1.25);
    p.vx = rand(-1, 1) * speed;
    p.vy = kind.rise + rand(-0.3, 1) * speed;
    p.vz = rand(-1, 1) * speed;
    p.sprite.position.set(x + rand(-1, 1) * spread, y + rand(-0.5, 0.5) * spread, z + rand(-1, 1) * spread);
    p.sprite.scale.setScalar(kind.from * scale);
    m.opacity = kind.opacity;
    p.sprite.visible = true;
  }

  update(dt, move) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const age = 1 - p.life / p.total;
      p.vy -= p.kind.gravity * dt;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt + move;
      p.sprite.scale.setScalar(THREE.MathUtils.lerp(p.kind.from, p.kind.to, age) * p.scale);
      p.sprite.material.opacity = p.kind.opacity * Math.min(1, (1 - age) * 1.8);
      if (p.sprite.position.z > 14) p.life = 0.001;
    }
  }

  clear() {
    for (const p of this.pool) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }
}
