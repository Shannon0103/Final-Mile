// A trailer that the game films itself. Open the game with ?trailer (add &record to save a video file).
// A shot list drives the real game: each shot visits a place, sets a disaster off and keeps the camera moving
// while an autopilot weaves the truck through whatever is on the road.
import * as THREE from 'three';
import * as R from './rules.js';
import { LANES } from './world.js';

const WIDTH = 1280, HEIGHT = 720;
const FADE_OUT = 0.28, FADE_IN = 0.4;

// place: where; cause: what ended the world; skip: how far into the place; event: a disaster to start (and when);
// cam: the camera move; levels: 'max' for a fully upgraded truck; shoot: fire at whatever is ahead.
const SHOTS = [
  { place: 'city', cause: 'nuke', cam: 'crane', seconds: 6.6, titles: [['THE WORLD ENDED.', 0.5, 3.1], ["THE ROAD DIDN'T.", 3.3, 6.4]] },
  { place: 'city', cause: 'nuke', cam: 'low', seconds: 4.6, skip: 500, shoot: true, pack: 0.45, titles: [['THE DEAD.', 0.4, 3.6]] },
  { place: 'quake', cause: 'volcano', cam: 'sideL', seconds: 5, skip: 300, event: 'collapse', at: 0.4, titles: [['EARTHQUAKES.', 0.4, 4.4]] },
  { place: 'flood', cause: 'nuke', cam: 'chase', seconds: 7, event: 'tsunami', at: 0.2, titles: [['TSUNAMIS.', 0.8, 4.2]] },
  { place: 'city', cause: 'nuke', cam: 'low', follow: 6, seconds: 5.4, skip: 800, event: 'rex', at: 0.2, titles: [['MONSTERS.', 0.6, 4]] },
  { place: 'frost', cause: 'volcano', cam: 'chase', seconds: 7, event: 'avalanche', at: 0.2, noShelter: true, titles: [['AVALANCHES.', 0.8, 4.4]] },
  { place: 'frost', cause: 'volcano', cam: 'low', follow: 6, seconds: 4.6, skip: 600, event: 'yeti', at: 0.2 },
  { place: 'eruption', cause: 'volcano', cam: 'high', seconds: 5, skip: 200, event: 'bombs', at: 0.4, titles: [['VOLCANOES.', 0.5, 4.2]] },
  { place: 'storm', cause: 'nuke', cam: 'low', follow: 11, seconds: 5, skip: 300, event: 'tornado', at: 0.2, titles: [['TORNADOES.', 0.7, 4.3]] },
  { place: 'quake', cause: 'nuke', cam: 'side', seconds: 6, skip: 900, levels: 'max', shoot: true, pack: 0.5, latcher: true, titles: [['UPGRADE. SURVIVE.', 0.5, 5.4]] },
  { place: 'blackout', cause: 'nuke', cam: 'low', seconds: 4.6, shoot: true, pack: 0.9, titles: [['THE DARK.', 0.6, 4]] },
  { place: 'starfall', cause: 'nuke', cam: 'chase', seconds: 4.6, event: 'starfall', at: 0.3, titles: [['AND THE SKY FALLS.', 0.5, 4.2]] },
  { place: 'bridge', cause: 'nuke', cam: 'orbit', seconds: 6.4, skip: 400, levels: 'max' },
  { end: true, seconds: 6 },
];

const BLOCKS = new Set(['wreck', 'drum', 'rock', 'crate', 'roller', 'gap', 'lava', 'breach', 'channel']);
const HOSTILE = new Set(['husk', 'thrower', 'latcher']);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

export function createTrailer(api) {
  const { world, truck, gfx, audio, camera } = api;
  const cinema = document.createElement('canvas');
  cinema.id = 'cinema';
  cinema.width = WIDTH;
  cinema.height = HEIGHT;
  document.body.append(cinema);
  const g = cinema.getContext('2d');
  const status = window.__trailer = { done: false, shot: -1, note: '' };

  let i = -1, shotT = 0, phase = 'in', fadeT = 0, started = false;
  let laneX = 0, laneTimer = 0, fireTimer = 0, packTimer = 0, eventDone = false;
  const slammed = new Set();
  let gaze = null, lastFrame = performance.now();
  let recorder = null, chunks = [], mime = '';

  const shot = () => SHOTS[i];

  function startRecording() {
    const stream = cinema.captureStream(60);
    const sound = audio.tap();
    if (sound) for (const track of sound.getAudioTracks()) stream.addTrack(track);
    mime = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(type => MediaRecorder.isTypeSupported(type)) ?? '';
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14e6, audioBitsPerSecond: 192e3 });
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
      status.note = `uploading ${(blob.size / 1e6).toFixed(1)} MB`;
      try {
        const reply = await fetch(`http://localhost:8318/trailer-raw.${ext}`, { method: 'POST', body: blob });
        status.note = `saved ${reply.status} (${ext}, ${(blob.size / 1e6).toFixed(1)} MB)`;
      } catch (error) {
        status.note = `upload failed: ${error}`;
      }
      status.done = true;
    };
    recorder.start(1000);
  }

  function begin() {
    i += 1;
    status.shot = i;
    if (i >= SHOTS.length) return finish();
    const s = shot();
    shotT = 0;
    eventDone = false;
    slammed.clear();
    audio.stage(Math.min(4, Math.floor(i / 3)));
    if (!s.end) {
      api.setLevels(s.levels === 'max');
      api.visit(s.place, s.cause, s.skip ?? 0);
      const run = api.run();
      run.jumps = run.ammo = 99;
      packTimer = 0.3;
    }
    phase = 'in';
  }

  function finish() {
    phase = 'done';
    audio.music(false);
    setTimeout(() => {
      if (recorder) recorder.stop();
      else status.done = true;
    }, 400);
  }

  // The lane with the most clear road in front of it.
  function pickLane() {
    const hostile = shot().shoot;
    let best = laneX, bestScore = -1;
    for (const lane of LANES) {
      let clear = 90, prey = 0;
      for (const e of world.entities) {
        if (!e.alive || e.z > 4 || e.z < -90 || Math.abs(e.x - lane) > e.hw + 1.7) continue;
        const d = -(e.z + (e.hd ?? 0));
        if (BLOCKS.has(e.type) && d > -2) clear = Math.min(clear, Math.max(d, 0));
        else if (HOSTILE.has(e.type) && d > 8) prey = Math.max(prey, 40 - Math.abs(d - 30));
      }
      const score = clear + (hostile && clear > 55 ? prey : 0) + (lane === laneX ? 12 : 0);
      if (score > bestScore) { bestScore = score; best = lane; }
    }
    return best;
  }

  function steer(dt) {
    if (phase === 'done' || !started) return 0;
    if (truck.latch) return Math.sign(Math.sin(shotT * 11)); // shake it off
    laneTimer -= dt;
    const active = world.setpieces.active;
    if (active && (active.laneX !== undefined || active.freeX !== undefined)) {
      laneX = active.laneX ?? active.freeX;
      // For a shot of the wave itself, stay out of the shelter and take it.
      if (shot().noShelter) laneX = LANES.reduce((far, l) => (Math.abs(l - laneX) > Math.abs(far - laneX) ? l : far), laneX);
    } else if (laneTimer <= 0) {
      laneTimer = 0.3;
      laneX = pickLane();
    }
    // Over a gap or a river of lava: jump.
    if (!truck.airborne) {
      for (const e of world.entities) {
        if (!e.alive || (e.type !== 'gap' && e.type !== 'lava')) continue;
        const d = -(e.z + (e.hd ?? 0));
        if (d > 3 && d < 13 && Math.abs(e.x - truck.x) < e.hw + 0.8) { api.jump(); break; }
      }
    }
    return clamp((laneX - truck.x) * 1.3, -1, 1);
  }

  function tick(dt) {
    if (!started || phase === 'done') return;
    shotT += dt;
    const s = shot();
    if (phase === 'out') {
      fadeT += dt;
      if (fadeT >= FADE_OUT) begin();
      return;
    }
    if (phase === 'in' && shotT >= FADE_IN) phase = 'play';
    if (shotT >= s.seconds && (phase === 'play' || phase === 'in')) {
      if (i === SHOTS.length - 1) return finish();
      phase = 'out';
      fadeT = 0;
      return;
    }
    if (s.end) return;
    const run = api.run();
    run.hp = run.maxHp;
    run.over = false;
    if (run.jumps < 50) run.jumps = 99;
    if (run.ammo < 50) run.ammo = 99;
    if (s.event && !eventDone && shotT >= (s.at ?? 0.3)) {
      eventDone = true;
      world.setpieces.start(s.event, api.speed(), truck, api.stage());
    }
    // A pack of the dead in the road, for something to shoot.
    if (s.pack && (packTimer -= dt) <= 0) {
      packTimer = s.pack;
      const lane = LANES[Math.floor(Math.random() * 3)];
      const armoured = s.levels === 'max' || i === 1 ? Math.random() < 0.4 : false;
      for (let k = 0; k < 3; k++) world.husk(lane + (Math.random() - 0.5) * 3.4, -85 - k * 5 - Math.random() * 6, 1500, armoured && k === 0);
      if (s.latcher && Math.random() < 0.5) world.spawn('latcher', lane + 2.5 * (Math.random() < 0.5 ? -1 : 1), -95);
    }
    if (s.shoot && (fireTimer -= dt) <= 0) {
      fireTimer = 0.2;
      if (world.entities.some(e => e.alive && HOSTILE.has(e.type) && e.z < -6 && e.z > -70 && Math.abs(e.x - truck.x) < 1.8)) api.shoot();
    }
  }

  // The camera: a move per shot, always looking at the truck's road.
  function frame(c) {
    const s = shot();
    if (!s || s.end) return;
    const t = shotT, u = ease(clamp(t / s.seconds, 0, 1));
    const x = truck.x, y = truck.y;
    const eye = new THREE.Vector3(), aim = new THREE.Vector3();
    let fov = 62;
    switch (s.cam) {
      case 'crane':
        eye.set(lerp(-11, x * 0.62, u), lerp(19, 4.6, u), lerp(21, 9.4, u));
        aim.set(x * 0.75, lerp(2.4, 1.9, u), -10);
        fov = lerp(52, 62, u);
        break;
      case 'side':
        eye.set(x + 8.2, 1.5 + Math.sin(t * 0.7) * 0.25, 2.2 - t * 0.25);
        aim.set(x - 0.4, 1.4, -3.5);
        fov = 50;
        break;
      case 'sideL':
        eye.set(x - 8.2, 1.7, 3 - t * 0.3);
        aim.set(x + 0.4, 1.5, -4);
        fov = 52;
        break;
      case 'low':
        eye.set(x * 0.6, 1.15 + u * 0.5, 6.4);
        aim.set(x * 0.7, 2.6, -22);
        fov = 76;
        break;
      case 'high':
        eye.set(x * 0.5 + 5, lerp(13, 7, u), 7);
        aim.set(x, 0.5, -17);
        fov = 62;
        break;
      case 'orbit': {
        const a = lerp(-1.05, 0.55, u);
        eye.set(x + Math.sin(a) * 9.8, 2.4 + u * 2.6, Math.cos(a) * 9.8);
        aim.set(x, 1.6, -4);
        fov = 54;
        break;
      }
      default:
        eye.set(x * 0.62, 4.4 + y * 0.8, 9.4);
        aim.set(x * 0.75, 1.9 + y * 0.65, -10);
        fov = 62;
    }
    // Some shots turn to keep the giant or the twister in view as it goes by.
    const now = performance.now();
    const k = 1 - Math.exp(-Math.min(0.1, (now - lastFrame) / 1000) * 7);
    lastFrame = now;
    const active = world.setpieces.active;
    const subject = active?.root?.position ?? active?.mesh?.position;
    if (s.follow && subject) aim.set(subject.x, s.follow, clamp(subject.z, -140, 16));
    if (!gaze || shotT < 0.05) gaze = aim.clone();
    gaze.lerp(aim, k);
    aim.copy(gaze);
    const s2 = world.shake * world.shake * 0.5;
    eye.x += (Math.random() - 0.5) * s2;
    eye.y += (Math.random() - 0.5) * s2;
    c.position.copy(eye);
    c.lookAt(aim);
    if (Math.abs(c.fov - fov) > 0.01) {
      c.fov = fov;
      c.updateProjectionMatrix();
    }
    return true;
  }

  // --- Drawing the finished picture: the 3D view with titles and fades on top. ---

  function slam(text, from, to, size, y, font = 'Oswald') {
    const t = shotT - from;
    if (t < 0 || shotT > to) return;
    if (!slammed.has(text)) {
      slammed.add(text);
      audio.sfx('boom');
    }
    const alpha = Math.min(1, t / 0.1, (to - shotT) / 0.35);
    const pop = 1 + 0.32 * Math.max(0, 1 - t / 0.2);
    const drift = 1 + t * 0.012;
    g.save();
    g.translate(WIDTH / 2, y);
    g.scale(pop * drift, pop * drift);
    g.globalAlpha = Math.max(0, alpha);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${size}px ${font}, Impact, sans-serif`;
    g.letterSpacing = `${Math.round(size * 0.07)}px`;
    g.shadowColor = 'rgba(0,0,0,0.9)';
    g.shadowBlur = 30;
    g.shadowOffsetY = 6;
    g.fillStyle = '#f4e6c8';
    g.fillText(text, 0, 0);
    g.shadowColor = 'rgba(255,120,30,0.75)';
    g.shadowBlur = 40;
    g.shadowOffsetY = 0;
    g.fillText(text, 0, 0);
    g.restore();
  }

  function endCard() {
    const t = shotT;
    g.fillStyle = '#050304';
    g.fillRect(0, 0, WIDTH, HEIGHT);
    const glow = g.createRadialGradient(WIDTH / 2, HEIGHT * 0.52, 20, WIDTH / 2, HEIGHT * 0.52, 520);
    glow.addColorStop(0, `rgba(255,110,30,${0.32 * clamp(t / 1.4, 0, 1)})`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, WIDTH, HEIGHT);
    if (t > 0.3 && !slammed.has('end')) {
      slammed.add('end');
      audio.sfx('boom');
      audio.sfx('stage');
    }
    const a = clamp((t - 0.3) / 0.25, 0, 1);
    const pop = 1 + 0.4 * Math.max(0, 1 - (t - 0.3) / 0.3);
    g.save();
    g.translate(WIDTH / 2, HEIGHT * 0.45);
    g.scale(pop, pop);
    g.globalAlpha = a;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 168px Orbitron, Impact, sans-serif';
    g.letterSpacing = '10px';
    const metal = g.createLinearGradient(0, -90, 0, 90);
    metal.addColorStop(0, '#ffe2a0');
    metal.addColorStop(0.5, '#f09a2a');
    metal.addColorStop(1, '#8a3a0c');
    g.shadowColor = 'rgba(255,100,20,0.8)';
    g.shadowBlur = 50;
    g.fillStyle = metal;
    g.fillText('FINAL', 0, -34);
    g.font = '700 92px Orbitron, Impact, sans-serif';
    g.letterSpacing = '34px';
    g.shadowBlur = 24;
    g.fillText('MILE', 0, 80);
    g.restore();
    const b = clamp((t - 1.6) / 0.7, 0, 1);
    g.save();
    g.globalAlpha = b;
    g.textAlign = 'center';
    g.font = '600 34px Oswald, sans-serif';
    g.letterSpacing = '9px';
    g.fillStyle = '#d8c8a8';
    g.fillText('BUILD THE TRUCK.  OUTRUN THE END.', WIDTH / 2, HEIGHT * 0.78);
    g.restore();
    const c = clamp((t - 3.4) / 0.8, 0, 1);
    g.save();
    g.globalAlpha = c * 0.85;
    g.textAlign = 'center';
    g.font = '400 24px Oswald, sans-serif';
    g.letterSpacing = '8px';
    g.fillStyle = '#9a8a70';
    g.fillText('A DISASTER DRIVING GAME FOR YOUR BROWSER', WIDTH / 2, HEIGHT * 0.88);
    g.restore();
  }

  function compose() {
    if (!started) return;
    const s = shot();
    if (!s) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, WIDTH, HEIGHT);
      return;
    }
    if (s.end) {
      endCard();
    } else {
      g.drawImage(gfx.renderer.domElement, 0, 0, WIDTH, HEIGHT);
      for (const [text, from, to] of s.titles ?? []) slam(text, from, to, text.length > 14 ? 96 : 128, HEIGHT * 0.36);
    }
    // Fades go through black, so the next place can be built unseen.
    let fade = 0;
    if (phase === 'out') fade = clamp(fadeT / FADE_OUT, 0, 1);
    else if (phase === 'in' || phase === 'play') fade = i === 0 || s.end ? clamp(1 - shotT / (i === 0 ? 0.9 : 0.5), 0, 1) : clamp(1 - shotT / FADE_IN, 0, 1);
    if (s.end) fade = Math.max(fade, clamp((shotT - (s.seconds - 0.9)) / 0.9, 0, 1));
    if (phase === 'done') fade = 1;
    if (fade > 0) {
      g.fillStyle = `rgba(0,0,0,${fade})`;
      g.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  return {
    start() {
      started = true;
      audio.music(true);
      if (api.record) startRecording();
      i = -1;
      begin();
    },
    steer,
    tick,
    camera: frame,
    compose,
  };
}
