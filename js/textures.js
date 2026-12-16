// Every texture is painted on a canvas when the game starts; there are no image files.
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);

function canvas(width, height, draw) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  draw(c.getContext('2d'), width, height);
  return c;
}

function texture(source, repeat = true) {
  const t = new THREE.CanvasTexture(source);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function speckle(g, w, h, count, shades, size = 2) {
  for (let i = 0; i < count; i++) {
    g.fillStyle = shades[(Math.random() * shades.length) | 0];
    g.fillRect(Math.random() * w, Math.random() * h, rand(1, size), rand(1, size));
  }
}

function blotches(g, w, h, count, color, minR, maxR) {
  for (let i = 0; i < count; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = rand(minR, maxR);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${color},${rand(0.25, 0.6)})`);
    grad.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function crack(g, x, y, steps, reach, width, color) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x, y);
  let angle = rand(0, Math.PI * 2);
  for (let i = 0; i < steps; i++) {
    angle += rand(-0.9, 0.9);
    x += Math.cos(angle) * reach;
    y += Math.sin(angle) * reach;
    g.lineTo(x, y);
  }
  g.stroke();
}

// 13 units wide by 20 long, with worn lane markings painted in.
function asphalt() {
  return texture(canvas(512, 1024, (g, w, h) => {
    g.fillStyle = '#4a4747';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 26000, ['#3a3838', '#57544f', '#646058', '#2f2d2e'], 3);
    blotches(g, w, h, 26, '20,18,18', 20, 110);
    blotches(g, w, h, 14, '150,135,115', 20, 90);
    const u = x => ((x + 6.5) / 13) * w;
    g.fillStyle = 'rgba(196,150,52,0.85)';
    for (const x of [-6.05, 6.05]) g.fillRect(u(x) - 4, 0, 8, h);
    g.fillStyle = 'rgba(200,196,184,0.78)';
    for (const x of [-2, 2]) for (let k = 0; k < 4; k++) g.fillRect(u(x) - 4, k * (h / 4) + 40, 8, 110);
    speckle(g, w, h, 5000, ['#4a4747', '#3f3d3d'], 4);
    for (let i = 0; i < 22; i++) crack(g, rand(0, w), rand(0, h), 14, rand(6, 16), rand(1, 2.5), 'rgba(12,10,10,0.8)');
  }));
}

function ground() {
  return texture(canvas(512, 512, (g, w, h) => {
    g.fillStyle = '#b8b0a8';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 9000, ['#8a8078', '#d8d0c4', '#6a605a'], 6);
    blotches(g, w, h, 70, '50,40,35', 10, 80);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgb(${rand(70, 170)},${rand(65, 150)},${rand(60, 135)})`;
      g.fillRect(rand(0, w), rand(0, h), rand(2, 12), rand(2, 9));
    }
    for (let i = 0; i < 14; i++) crack(g, rand(0, w), rand(0, h), 10, 14, 2, 'rgba(30,20,18,0.6)');
  }));
}

function concrete() {
  return texture(canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#b4aea6';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 5000, ['#938d85', '#cbc5bb', '#7d776f']);
    blotches(g, w, h, 18, '45,38,32', 14, 60);
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(40,32,26,${rand(0.1, 0.3)})`;
      g.fillRect(rand(0, w), rand(0, h * 0.5), rand(2, 7), rand(40, 160));
    }
    for (let i = 0; i < 6; i++) crack(g, rand(0, w), rand(0, h), 12, 9, 1.5, 'rgba(30,24,20,0.7)');
  }));
}

// Multiplied by a material colour to give paint chips, rust and soot.
function grime() {
  return texture(canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#e6e2dc';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 2600, ['#b0a498', '#fbf8f2', '#8a7a6c']);
    blotches(g, w, h, 30, '120,62,26', 6, 34);
    blotches(g, w, h, 18, '30,22,18', 8, 46);
    for (let i = 0; i < 45; i++) {
      g.strokeStyle = `rgba(${rand(50, 110)},${rand(30, 60)},20,0.5)`;
      g.lineWidth = rand(1, 2);
      const x = rand(0, w), y = rand(0, h);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + rand(-4, 4), y + rand(6, 34));
      g.stroke();
    }
  }));
}

// Turns painted height (light is raised) into a normal map, so flat walls catch the light.
function relief(source, strength) {
  const w = source.width, h = source.height;
  const height = source.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h, g => {
    const image = g.createImageData(w, h);
    const at = (x, y) => height[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
        const length = Math.hypot(dx, dy, 1), i = (y * w + x) * 4;
        image.data[i] = (dx / length) * 127 + 128;
        image.data[i + 1] = (-dy / length) * 127 + 128;
        image.data[i + 2] = (1 / length) * 127 + 128;
        image.data[i + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
  });
  const t = new THREE.CanvasTexture(out);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// One tile of wall, 10 units wide and 21.7 tall: four bays across and seven floors up.
const BAYS = 4, FLOORS = 7;

function block(style) {
  const W = 512, H = 1024, bay = W / BAYS, floor = H / FLOORS;
  const make = fill => canvas(W, H, g => { g.fillStyle = fill; g.fillRect(0, 0, W, H); });
  const colour = make(style.wall), height = make('#808080'), rough = make('#e6e6e6'), glow = make('#000');
  const c = colour.getContext('2d'), z = height.getContext('2d'), r = rough.getContext('2d'), e = glow.getContext('2d');
  const rect = (ctx, fill, x, y, w, h) => { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); };

  speckle(c, W, H, 9000, ['rgba(0,0,0,0.16)', 'rgba(255,255,255,0.10)'], 3);
  if (style.brick) {
    for (let y = 0, row = 0; y < H; y += 9, row++) {
      for (let x = -(row % 2) * 11; x < W; x += 22) {
        rect(c, `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,215,180'},${rand(0.03, 0.2)})`, x, y, 20, 8);
        rect(c, 'rgba(205,190,170,0.35)', x + 20, y, 2, 9);
        rect(z, '#6a6a6a', x + 20, y, 2, 9);
      }
      rect(c, 'rgba(205,190,170,0.3)', 0, y + 8, W, 1.5);
      rect(z, '#6a6a6a', 0, y + 8, W, 1.5);
    }
  }
  if (style.panels) {
    for (let x = 0; x <= W; x += bay) { rect(c, 'rgba(20,16,14,0.55)', x - 2, 0, 4, H); rect(z, '#404040', x - 3, 0, 6, H); }
    for (let y = 0; y <= H; y += floor) { rect(c, 'rgba(20,16,14,0.55)', 0, y - 2, W, 4); rect(z, '#404040', 0, y - 3, W, 6); }
  }
  blotches(c, W, H, 34, '40,32,24', 20, 130);
  blotches(c, W, H, 10, '190,175,150', 20, 80);

  for (let row = 0; row < FLOORS; row++) {
    for (let col = 0; col < BAYS; col++) {
      const w = bay * style.wide, h = floor * style.tall;
      const x = col * bay + (bay - w) / 2, y = row * floor + (floor - h) * 0.45;
      // Surround, then the opening set back into the wall.
      rect(c, style.frame, x - 6, y - 7, w + 12, h + 12);
      rect(z, '#a8a8a8', x - 6, y - 7, w + 12, h + 12);
      rect(z, '#303030', x, y, w, h);
      const state = Math.random();
      const glass = c.createLinearGradient(x, y, x + w * 0.6, y + h);
      glass.addColorStop(0, '#8fa2b0');
      glass.addColorStop(0.4, '#3d4b56');
      glass.addColorStop(1, '#141a20');
      rect(c, state < 0.34 ? '#0b0a0c' : glass, x, y, w, h);
      rect(r, state < 0.34 ? '#e0e0e0' : '#262626', x, y, w, h);
      if (state < 0.34) {
        // Smashed: a few teeth of glass left in the frame.
        c.fillStyle = 'rgba(150,170,182,0.55)';
        for (let i = 0; i < 4; i++) {
          const bx = x + rand(0, w - 14), top = Math.random() < 0.5;
          c.beginPath();
          c.moveTo(bx, top ? y : y + h);
          c.lineTo(bx + rand(8, 18), top ? y : y + h);
          c.lineTo(bx + rand(2, 12), top ? y + rand(8, 30) : y + h - rand(8, 30));
          c.fill();
        }
      } else if (state > 0.9) {
        for (let i = 0; i < 4; i++) {
          const py = y + 4 + i * (h / 4);
          rect(c, `rgb(${rand(95, 135)},${rand(70, 95)},${rand(45, 60)})`, x - 3, py, w + 6, h / 5);
          rect(z, '#909090', x - 3, py, w + 6, h / 5);
          rect(r, '#d8d8d8', x - 3, py, w + 6, h / 5);
        }
      } else if (Math.random() < 0.4) {
        rect(c, `rgba(${rand(120, 190)},${rand(100, 160)},${rand(80, 130)},0.55)`, x, y, w, h * rand(0.25, 0.7));
      }
      // Glazing bars, sill and the streak of dirt under it.
      rect(c, style.frame, x + w / 2 - 2, y, 4, h);
      rect(c, style.frame, x, y + h * 0.34, w, 3);
      rect(z, '#8a8a8a', x + w / 2 - 2, y, 4, h);
      rect(c, style.sill, x - 9, y + h + 5, w + 18, 8);
      rect(z, '#e0e0e0', x - 9, y + h + 5, w + 18, 8);
      rect(c, 'rgba(0,0,0,0.35)', x - 8, y + h + 13, w + 16, 4);
      for (let i = 0; i < 3; i++) rect(c, `rgba(35,28,20,${rand(0.12, 0.3)})`, x + rand(0, w), y + h + 14, rand(2, 7), rand(12, 60));
      if (state < 0.09) {
        const flame = e.createLinearGradient(0, y, 0, y + h);
        flame.addColorStop(0, '#5a1400');
        flame.addColorStop(1, '#ffa132');
        rect(e, flame, x, y, w, h);
        const soot = c.createLinearGradient(0, y, 0, y - floor * 0.6);
        soot.addColorStop(0, 'rgba(8,5,4,0.85)');
        soot.addColorStop(1, 'rgba(8,5,4,0)');
        rect(c, soot, x - 8, y - floor * 0.6, w + 16, floor * 0.6);
      }
      if (style.units && Math.random() < 0.22) {
        rect(c, '#b6b4ae', x + w * 0.55, y + h * 0.7, 34, 24);
        rect(z, '#f0f0f0', x + w * 0.55, y + h * 0.7, 34, 24);
        for (let i = 0; i < 4; i++) rect(c, 'rgba(0,0,0,0.45)', x + w * 0.55 + 3, y + h * 0.7 + 4 + i * 5, 28, 2);
      }
    }
    // The ledge between floors.
    rect(c, style.sill, 0, (row + 1) * floor - 10, W, 7);
    rect(z, '#d0d0d0', 0, (row + 1) * floor - 10, W, 7);
  }
  // Drain pipes, cracks and a shell hole or two.
  for (const x of [8, W / 2 - 4]) {
    if (Math.random() < 0.5) continue;
    rect(c, '#4a443e', x, 0, 9, H);
    rect(z, '#f4f4f4', x, 0, 9, H);
  }
  for (let i = 0; i < 12; i++) {
    const x = rand(0, W), y = rand(0, H), steps = 16;
    crack(c, x, y, steps, 12, rand(1, 3), 'rgba(18,12,10,0.75)');
  }
  for (let i = 0; i < 2; i++) {
    const x = rand(40, W - 40), y = rand(40, H - 60);
    const points = Array.from({ length: 11 }, (_, a) => {
      const t = (a / 11) * Math.PI * 2, k = rand(16, 50);
      return [x + Math.cos(t) * k, y + Math.sin(t) * k];
    });
    for (const [ctx, fill, grow] of [[c, '#6a4434', 1.35], [c, '#100c0b', 1], [z, '#101010', 1], [r, '#e8e8e8', 1]]) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      for (const [px, py] of points) ctx.lineTo(x + (px - x) * grow, y + (py - y) * grow);
      ctx.fill();
    }
  }

  const roughness = new THREE.CanvasTexture(rough);
  roughness.wrapS = roughness.wrapT = THREE.RepeatWrapping;
  return { map: texture(colour), normalMap: relief(height, 3.2), roughnessMap: roughness, emissiveMap: texture(glow), metalness: style.metal ?? 0 };
}

const STYLES = [
  { wall: '#8f4f3c', brick: true, frame: '#c9bca6', sill: '#b8ab94', wide: 0.52, tall: 0.62 },
  { wall: '#aaa59b', panels: true, units: true, frame: '#5c5a56', sill: '#8b877f', wide: 0.72, tall: 0.55 },
  { wall: '#3d4a52', frame: '#7d8890', sill: '#5d666e', wide: 0.9, tall: 0.86, metal: 0.35 },
  { wall: '#c2a878', units: true, frame: '#6d5c48', sill: '#d8ccb0', wide: 0.46, tall: 0.6 },
  { wall: '#7a3a30', brick: true, units: true, frame: '#3f3833', sill: '#9a9188', wide: 0.6, tall: 0.58 },
  { wall: '#d4cec2', panels: true, frame: '#6e7478', sill: '#b4b0a8', wide: 0.6, tall: 0.66 },
];

// Ground floor: roller shutters, broken shop windows and faded signs. 10 units wide, 4 tall.
function shopfront() {
  const W = 512, H = 256;
  const colour = canvas(W, H, (g, w, h) => {
    g.fillStyle = '#6d665c';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 4000, ['rgba(0,0,0,0.2)', 'rgba(255,255,255,0.1)']);
    const names = ['DINER', 'PHARMACY', 'HARDWARE', 'MARKET', 'BAKERY', 'PAWN'];
    for (let i = 0; i < 2; i++) {
      const x = i * w / 2 + 14, width = w / 2 - 28;
      g.fillStyle = ['#7a2f24', '#22505a', '#6a5a22', '#38424c'][(Math.random() * 4) | 0];
      g.fillRect(x, 18, width, 50);
      g.fillStyle = 'rgba(232,224,204,0.8)';
      g.font = 'bold 34px Oswald, Impact, sans-serif';
      g.textAlign = 'center';
      g.fillText(names[(Math.random() * names.length) | 0], x + width / 2, 55, width - 16);
      if (Math.random() < 0.55) {
        g.fillStyle = '#8c8a86';
        g.fillRect(x, 80, width, h - 90);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        for (let y = 80; y < h - 12; y += 11) g.fillRect(x, y, width, 3);
        g.strokeStyle = ['#c8402c', '#2c8a78', '#d8b030'][(Math.random() * 3) | 0];
        g.lineWidth = 7;
        g.beginPath();
        g.moveTo(x + 20, rand(130, 210));
        for (let k = 1; k < 7; k++) g.quadraticCurveTo(x + rand(20, width), rand(110, 220), x + k * (width / 7), rand(130, 210));
        g.stroke();
      } else {
        g.fillStyle = '#100e0f';
        g.fillRect(x, 80, width, h - 90);
        g.fillStyle = 'rgba(150,175,190,0.5)';
        for (let k = 0; k < 9; k++) {
          const bx = x + rand(0, width - 30);
          g.beginPath();
          g.moveTo(bx, h - 10);
          g.lineTo(bx + rand(12, 34), h - 10);
          g.lineTo(bx + rand(0, 24), h - rand(20, 100));
          g.fill();
        }
        g.fillStyle = '#2c2824';
        g.fillRect(x + width / 2 - 3, 80, 6, h - 90);
      }
    }
    blotches(g, w, h, 16, '24,18,12', 14, 70);
  });
  return texture(colour);
}

function skyline(ridge) {
  return texture(canvas(2048, 256, (g, w, h) => {
    g.fillStyle = '#fff';
    if (ridge) {
      g.beginPath();
      g.moveTo(0, h);
      let y = h * 0.7;
      for (let x = 0; x <= w; x += 16) {
        y = Math.min(h * 0.85, Math.max(h * 0.35, y + rand(-14, 14)));
        g.lineTo(x, x > w - 80 ? h * 0.7 : y);
      }
      g.lineTo(w, h);
      g.fill();
    } else {
      for (let x = 0; x < w; x += rand(14, 42)) {
        const bw = rand(20, 56), bh = rand(34, 190);
        g.fillRect(x, h - bh, bw, bh);
        for (let i = 0; i < 4; i++) g.fillRect(x + rand(0, bw - 6), h - bh - rand(4, 22), rand(2, 9), 24);
        g.globalCompositeOperation = 'destination-out';
        g.beginPath();
        g.moveTo(x + rand(0, bw), h - bh - 2);
        g.lineTo(x + bw + 2, h - bh - 2);
        g.lineTo(x + bw + 2, h - bh + rand(8, 40));
        g.fill();
        g.globalCompositeOperation = 'source-over';
      }
    }
    g.fillRect(0, h - 26, w, 26);
  }));
}

function soft() {
  return texture(canvas(128, 128, g => {
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.6)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }), false);
}

function smoke() {
  return texture(canvas(128, 128, g => {
    for (let i = 0; i < 38; i++) {
      const x = 64 + rand(-30, 30), y = 64 + rand(-30, 30), r = rand(12, 30);
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.34)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }), false);
}

function lava() {
  return texture(canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#ff6a00';
    g.fillRect(0, 0, w, h);
    blotches(g, w, h, 60, '255,215,80', 8, 34);
    blotches(g, w, h, 30, '190,30,0', 8, 30);
    // Dark plates of crust floating on the melt.
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = rand(8, 24);
      for (const dx of [-w, 0, w]) {
        g.fillStyle = `rgba(${rand(20, 50)},${rand(8, 18)},6,0.93)`;
        g.beginPath();
        for (let a = 0; a < 7; a++) {
          const t = (a / 7) * Math.PI * 2, k = r * (0.7 + ((a * 37 + i) % 5) / 10);
          g.lineTo(x + dx + Math.cos(t) * k, y + Math.sin(t) * k);
        }
        g.fill();
      }
    }
  }));
}

function water() {
  return texture(canvas(256, 256, (g, w, h) => {
    g.fillStyle = '#4f7078';
    g.fillRect(0, 0, w, h);
    blotches(g, w, h, 60, '30,50,60', 10, 40);
    for (let i = 0; i < 260; i++) {
      g.strokeStyle = `rgba(215,232,236,${rand(0.08, 0.4)})`;
      g.lineWidth = rand(1, 3);
      const x = rand(0, w), y = rand(0, h);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + rand(6, 16), y - rand(2, 7), x + rand(18, 34), y);
      g.stroke();
    }
  }));
}

function peaks() {
  return texture(canvas(2048, 256, (g, w, h) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(0, h);
    g.lineTo(0, h * 0.7);
    for (let x = 0; x < w - 120; x += rand(50, 130)) {
      g.lineTo(x, rand(h * 0.55, h * 0.8));
      g.lineTo(x + rand(20, 60), rand(h * 0.08, h * 0.4));
    }
    g.lineTo(w, h * 0.7);
    g.lineTo(w, h);
    g.fill();
  }));
}

let cache = null;
export function textures() {
  cache ??= build();
  return cache;
}

function build() {
  const blocks = STYLES.map(block);
  const set = {
    blocks,
    shopfront: shopfront(),
    asphalt: asphalt(),
    ground: ground(),
    concrete: concrete(),
    grime: grime(),
    facades: blocks.map(b => ({ map: b.map, emissiveMap: b.emissiveMap })),
    dayFacades: blocks.map(b => b.map),
    lava: lava(),
    water: water(),
    peaks: peaks(),
    city: skyline(false),
    ridge: skyline(true),
    soft: soft(),
    smoke: smoke(),
  };
  set.asphaltNormal = relief(set.asphalt.image, 1.4);
  set.groundNormal = relief(set.ground.image, 2.2);
  set.concreteNormal = relief(set.concrete.image, 1.8);
  return set;
}
