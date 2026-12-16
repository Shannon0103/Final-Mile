// Most sound is synthesised with WebAudio. Three things use free CC0 recordings (sounds/pack.js, credits in
// sounds/CREDITS.txt): the engine, the zombies and Siren Head's howl. They play until the recordings have loaded, or if they fail
// to, as synthesised versions.
export function createAudio() {
  let ctx = null, master, musicBus, engine, engineGain, noise;
  let muted = false, musicOn = false, nextNote = 0, beat = 0;
  const lastPlayed = {};
  let sfxBus, engineBus;
  const samples = {}; // name -> decoded one-shots
  const beds = {};    // name -> { src, gain } seamless loops that run all the time, silent until wanted
  const lastPick = {};

  // Loudness of each recording, how much its pitch wanders so repeats do not sound identical, and the least time between plays.
  const GAIN = { zombie: 0.55, siren: 0.85 };
  const WANDER = { zombie: 0.1, siren: 0 };
  const GAP = { zombie: 0.3, siren: 2 };
  const voices = new Set(); // recordings still playing, so a long one can be faded out when its event is over

  function setup() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(ctx.destination);
    musicBus = ctx.createGain();
    musicBus.gain.value = 0.35;
    musicBus.connect(master);
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    engineBus = ctx.createGain();
    engineBus.connect(master);

    engine = ctx.createOscillator();
    engine.type = 'sawtooth';
    engine.frequency.value = 50;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engine.connect(filter).connect(engineGain).connect(master);
    engine.start();

    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    loadSamples();
  }

  async function loadSamples() {
    try {
      const pack = (await import(`../sounds/pack.js`)).default;
      const decode = async url => ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
      for (const [name, list] of Object.entries(pack.shots)) samples[name] = await Promise.all(list.map(decode));
      for (const [name, loop] of Object.entries(pack.loops)) startBed(name, await decode(loop.url), loop.period);
    } catch (err) {
      console.warn('The sound files did not load, so the synthesised sounds stay.', err);
    }
  }

  // Each loop file holds its cycle twice, cross-faded so the end runs into the start. The game loops the middle of it,
  // so it is seamless whatever padding the mp3 decoder adds at either end.
  function startBed(name, buffer, period) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = period / 2;
    src.loopEnd = period * 1.5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(engineBus);
    src.start(0, period / 2 + Math.random() * period);
    beds[name] = { src, gain };
  }

  // One recording, picked at random (never the same twice running), played to its end. Nothing here ever stops it early.
  function play(name, at, opt) {
    const list = samples[name];
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === lastPick[name]) i = (i + 1) % list.length;
    lastPick[name] = i;
    const buffer = list[i];
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const wander = WANDER[name] ?? 0.05;
    src.playbackRate.value = (opt.rate ?? 1) * (1 + (Math.random() * 2 - 1) * wander);
    const gain = ctx.createGain();
    gain.gain.value = (GAIN[name] ?? 0.7) * (opt.gain ?? 1);
    let out = gain;
    src.connect(gain);
    if (opt.pan !== undefined && ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, opt.pan));
      gain.connect(pan);
      out = pan;
    }
    out.connect(sfxBus);
    src.start(at);
    const voice = {
      stop(fade = 0.5) {
        if (!voices.delete(voice)) return;
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + fade);
        try { src.stop(now + fade + 0.05); } catch { /* it had already ended */ }
      },
    };
    voices.add(voice);
    src.onended = () => voices.delete(voice);
    return voice;
  }

  function tone(freq, at, length, type = 'square', volume = 0.2, slideTo = 0, bus = master) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + length);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    osc.connect(gain).connect(bus);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  function hiss(at, length, volume, freq, bus = master) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    src.connect(filter).connect(gain).connect(bus);
    src.start(at, Math.random() * 0.4);
    src.stop(at + length + 0.02);
  }

  const sounds = {
    coin: t => { tone(988, t, 0.08, 'square', 0.1); tone(1319, t + 0.06, 0.14, 'square', 0.1); },
    pickup: t => [523, 659, 784].forEach((f, i) => tone(f, t + i * 0.06, 0.15, 'triangle', 0.25)),
    jump: t => tone(180, t, 0.28, 'triangle', 0.3, 620),
    shot: t => { tone(420, t, 0.18, 'sawtooth', 0.25, 60); hiss(t, 0.16, 0.35, 3000); },
    boom: t => { hiss(t, 0.6, 0.7, 900); tone(110, t, 0.45, 'sine', 0.5, 35); },
    hit: t => { hiss(t, 0.25, 0.5, 1800); tone(150, t, 0.2, 'square', 0.25, 50); },
    splat: t => { hiss(t, 0.12, 0.35, 700); tone(220, t, 0.1, 'sine', 0.25, 70); },
    thud: t => tone(90, t, 0.3, 'sine', 0.55, 30),
    // Run over: a wet squelch with a bubble on the end.
    squish: t => {
      hiss(t, 0.2, 0.5, 520);
      tone(170, t, 0.14, 'sine', 0.35, 55);
      tone(330, t + 0.03, 0.1, 'sine', 0.18, 120);
      tone(540, t + 0.09, 0.07, 'sine', 0.12, 900);
    },
    // A shell or a bumper on armour plate.
    clang: t => { tone(1240, t, 0.28, 'square', 0.16, 880); tone(1860, t, 0.22, 'triangle', 0.14); hiss(t, 0.05, 0.3, 5200); },
    growl: t => { tone(82, t, 0.55, 'sawtooth', 0.26, 48); tone(86, t, 0.55, 'square', 0.1, 50); hiss(t, 0.3, 0.2, 600); },
    shake: t => { hiss(t, 0.3, 0.4, 2400); tone(260, t, 0.3, 'triangle', 0.22, 940); },
    roar: t => { tone(95, t, 0.8, 'sawtooth', 0.35, 55); tone(101, t, 0.8, 'sawtooth', 0.3, 48); },
    alarm: t => [0, 0.25, 0.5].forEach(d => tone(740, t + d, 0.16, 'square', 0.18)),
    reward: t => [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.1, 0.25, 'square', 0.16)),
    click: t => tone(660, t, 0.05, 'square', 0.12),
    empty: t => tone(130, t, 0.1, 'square', 0.18),
    throw: t => hiss(t, 0.25, 0.3, 1200),
    // The Wailer: an air-raid howl that climbs and falls.
    // A sonic boom: a sharp crack, the thump behind it, and the rolling air.
    sonic: t => {
      hiss(t, 0.05, 0.9, 9000);
      tone(95, t, 0.55, 'sine', 0.7, 28);
      hiss(t + 0.03, 0.55, 0.5, 1400);
      tone(62, t + 0.04, 0.4, 'triangle', 0.35, 30);
    },
    wail: t => {
      tone(280, t, 0.9, 'sawtooth', 0.22, 720);
      tone(720, t + 0.9, 1.1, 'sawtooth', 0.22, 260);
      tone(284, t, 0.9, 'square', 0.1, 727);
      tone(727, t + 0.9, 1.1, 'square', 0.1, 263);
    },
    incoming: t => tone(1400, t, 1.8, 'sine', 0.12, 220),
    splash: t => { hiss(t, 0.7, 0.45, 2600); hiss(t + 0.05, 0.5, 0.35, 800); },
    rumble: t => { hiss(t, 1.8, 0.6, 180); tone(48, t, 1.6, 'sine', 0.5, 30); },
    thunder: t => { hiss(t, 1.6, 0.55, 380); tone(60, t, 1.2, 'sine', 0.45, 28); },
    stage: t => { tone(73.4, t, 1.6, 'sawtooth', 0.3); tone(110, t, 1.6, 'sawtooth', 0.2); hiss(t, 1.0, 0.4, 700); },
    over: t => [392, 330, 262, 196].forEach((f, i) => tone(f, t + i * 0.18, 0.3, 'sawtooth', 0.18)),
    // The ordinary dead groan; the synthesised version is the latcher's growl.
    zombie: t => sounds.growl(t),
    siren: t => sounds.wail(t),
  };

  // An original slow, heavy loop: war drums, a grinding bass and a mournful line.
  const BASS = [41.2, 0, 41.2, 41.2, 0, 41.2, 43.7, 0, 41.2, 0, 41.2, 41.2, 0, 49, 46.25, 43.7];
  const DRUMS = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0];
  const LAMENT = [329.6, 311.1, 246.9, 261.6, 329.6, 392, 370, 311.1];
  let stageIndex = 0;

  function scheduleMusic() {
    if (!ctx || !musicOn) return;
    const stepLength = 0.19 - stageIndex * 0.008;
    if (nextNote < ctx.currentTime) nextNote = ctx.currentTime + 0.05;
    while (nextNote < ctx.currentTime + 0.3) {
      const i = beat % 16;
      if (BASS[i]) {
        tone(BASS[i] * 2, nextNote, 0.22, 'sawtooth', 0.22, 0, musicBus);
        tone(BASS[i], nextNote, 0.3, 'triangle', 0.5, 0, musicBus);
      }
      if (DRUMS[i]) {
        tone(95, nextNote, 0.3, 'sine', 1.0, 32, musicBus);
        hiss(nextNote, 0.14, 0.3, 500, musicBus);
      }
      if (i === 4 || i === 12) hiss(nextNote, 0.2, 0.35, 2400, musicBus);
      if (beat % 16 === 0) {
        // A long, slightly detuned drone note that changes every bar.
        const note = LAMENT[Math.floor(beat / 16) % LAMENT.length];
        for (const detune of [0.997, 1.004]) tone(note * detune * 0.5, nextNote, stepLength * 15, 'sawtooth', 0.045, 0, musicBus);
        // A far-off siren over the city.
        if (stageIndex === 0 && Math.floor(beat / 16) % 4 === 2) tone(520, nextNote, 1.3, 'sine', 0.07, 880, musicBus);
      }
      nextNote += stepLength;
      beat += 1;
    }
  }
  setInterval(scheduleMusic, 100);

  return {
    // A stream of everything that is heard, for recording a trailer.
    tap() {
      if (!ctx) return null;
      const sink = ctx.createMediaStreamDestination();
      master.connect(sink);
      return sink.stream;
    },
    // For the test hook: which recordings have loaded.
    loaded() {
      return { shots: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.length])), beds: Object.keys(beds), state: ctx?.state };
    },
    // Browsers only allow sound after a key press or click.
    unlock() {
      if (!ctx) setup();
      ctx?.resume?.();
    },
    setMuted(value) {
      muted = value;
      if (master) master.gain.value = muted ? 0 : 0.6;
    },
    music(on) {
      musicOn = on;
    },
    stage(index) {
      stageIndex = Math.min(index, 4); // tempo stops climbing after the fifth leg
    },
    engine(speed, on) {
      if (!ctx) return;
      const now = ctx.currentTime;
      const real = beds.engine;
      // The recorded engine rises in pitch with the speed; the synthesised one only fills in until it has loaded.
      if (real) {
        real.src.playbackRate.setTargetAtTime(0.5 + speed * 0.0105, now, 0.12);
        real.gain.gain.setTargetAtTime(on ? 1 : 0, now, 0.15);
      }
      engine.frequency.setTargetAtTime(40 + speed * 1.8, now, 0.1);
      engineGain.gain.setTargetAtTime(on && !real ? 0.12 : 0, now, 0.1);
    },
    // Fades out anything long that is still playing (a howl, when the run ends or restarts).
    silence(fade = 0.4) {
      for (const voice of [...voices]) voice.stop(fade);
    },
    // Freezes or thaws everything, for pause.
    hold(on) {
      if (!ctx) return;
      if (on) ctx.suspend?.(); else ctx.resume?.();
    },
    sfx(name, opt = {}) {
      if (!ctx || muted) return;
      const now = ctx.currentTime;
      if (now - (lastPlayed[name] ?? -1) < (GAP[name] ?? 0.04)) return;
      if (samples[name]) {
        lastPlayed[name] = now;
        return play(name, now, opt);
      } else if (sounds[name]) {
        lastPlayed[name] = now;
        sounds[name](now);
      }
    },
  };
}
