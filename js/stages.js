// The route through the disaster: which places follow which, when night falls and what happens where.
// No 3D code here, so it can be tested with Node.
import { speedAt } from './rules.js';

const base = {
  top: 0x6f7780, horizon: 0xc3c4c0, glow: 0x8a8478, fog: 0xaaacaa, near: 75, far: 250,
  skyLight: 0xe4e8ee, groundLight: 0x6a625a, ambient: 1.9, sun: 0xfff0d8, sunPower: 1.8, tint: 0.62,
  ash: 0.25, embers: 0, snow: 0, rain: 0, meteors: 0, lightning: 0, bloom: 0.22, stars: 0, distant: 1,
};

// Sky, light and weather. Daylight is the norm; fire colours are saved for fire.
export const LOOKS = {
  overcast: { ...base, skyline: 'city', ground: 0x77716a },
  burning: {
    ...base, skyline: 'city', ground: 0x2e2a2a, top: 0x17121a, horizon: 0x6e3c2e, glow: 0xd9561a, fog: 0x4e332c,
    near: 55, far: 220, skyLight: 0xc4b0a8, groundLight: 0x35241e, ambient: 1.3, sun: 0xffa066, sunPower: 2.3,
    tint: 0.3, ash: 0.9, embers: 1, lightning: 0.02, bloom: 0.55,
  },
  quake: {
    ...base, skyline: 'city', ground: 0x8a735a, top: 0x857a6c, horizon: 0xd0bc98, glow: 0xa08a60, fog: 0xbba889,
    near: 60, sunPower: 1.9, ash: 0.6,
  },
  eruption: {
    ...base, skyline: 'ridge', ground: 0x2c2624, top: 0x2a2426, horizon: 0x8a6a58, glow: 0xc25a20, fog: 0x695248,
    near: 55, far: 225, ambient: 1.5, sun: 0xffc090, sunPower: 1.9, tint: 0.4, ash: 1, embers: 0.7, bloom: 0.45,
  },
  flood: {
    ...base, skyline: 'city', ground: 0x55564e, top: 0x46525e, horizon: 0x93a3ab, glow: 0x46586a, fog: 0x84959c,
    near: 55, far: 225, sun: 0xdbe8f4, sunPower: 1.3, rain: 1, lightning: 0.12, ash: 0, distant: 0,
  },
  frost: {
    ...base, skyline: 'peaks', ground: 0xe8eef4, top: 0x8496ac, horizon: 0xdbe4ec, glow: 0x8aa0b8, fog: 0xc8d3dd,
    near: 50, far: 225, groundLight: 0x9aa8ba, ambient: 1.8, sun: 0xeaf4ff, sunPower: 1.5, tint: 0.8, ash: 0, snow: 1, distant: 0,
  },
  // Open sea at the end of a long day: lilac overhead, peach on the horizon, the far shore lost in haze.
  bridge: {
    ...base, skyline: 'city', ground: 0x4a4a58, top: 0x6c5e86, horizon: 0xf0b08e, glow: 0xffa070, fog: 0xb89aa4,
    near: 60, far: 290, sun: 0xffc99a, sunPower: 1.4, tint: 0.55, ash: 0.35, distant: 1,
  },
  storm: {
    ...base, skyline: 'ridge', ground: 0x6e6a3e, top: 0x343a38, horizon: 0x9aa088, glow: 0x6a7048, fog: 0x8a9078,
    near: 60, far: 235, ambient: 1.7, sun: 0xf0ecc8, sunPower: 1.5, tint: 0.55, ash: 0.3, lightning: 0.22, distant: 0,
  },
  dusk: {
    ...base, skyline: 'ridge', ground: 0x4a3e3a, top: 0x252c48, horizon: 0xc07a58, glow: 0xd06a30, fog: 0x5e4c54,
    near: 55, far: 210, skyLight: 0xa898b0, groundLight: 0x302830, ambient: 1.1, sun: 0xff9a60, sunPower: 1.3,
    tint: 0.35, stars: 0.2, bloom: 0.35,
  },
  // No moon and no power: the headlights are all there is.
  blackout: {
    ...base, skyline: 'ridge', ground: 0x222222, top: 0x010205, horizon: 0x04060b, glow: 0x070b14, fog: 0x020306,
    near: 20, far: 130, skyLight: 0x2a3858, groundLight: 0x040508, ambient: 0.16, sun: 0x6070a0, sunPower: 0.06,
    tint: 0.15, ash: 0.1, stars: 0.5, bloom: 0.5, distant: 0,
  },
  starfall: {
    ...base, skyline: 'ridge', ground: 0x2a2c34, top: 0x050918, horizon: 0x1c2644, glow: 0x34426e, fog: 0x121a30,
    near: 45, far: 230, skyLight: 0x6a7cae, groundLight: 0x171820, ambient: 0.85, sun: 0x9ab0e0, sunPower: 0.8,
    tint: 0.25, ash: 0.1, stars: 1, meteors: 0.7, bloom: 0.5, distant: 0,
  },
};

// Places, the disasters that can happen there, and which places border them.
export const PLACES = {
  city:     { name: 'Downtown',      line: 'Get out of the city.',            scenery: 'city',     look: 'overcast', events: ['collapse', 'rex'],          next: ['storm', 'flood', 'quake', 'bridge'] },
  storm:    { name: 'Twister Plains', line: 'Open country. The sky is turning.', scenery: 'storm', look: 'storm',    events: ['tornado', 'wailer'],        next: ['city', 'frost'] },
  frost:    { name: 'Mountain Pass', line: 'Ice on the road. Watch the slopes.', scenery: 'frost', look: 'frost',    events: ['avalanche', 'yeti'],        next: ['storm', 'eruption'] },
  eruption: { name: 'Lava Fields',   line: 'Under the volcano.',               scenery: 'eruption', look: 'eruption', events: ['bombs'],                    next: ['frost', 'quake'] },
  quake:    { name: 'Fault Line',    line: 'The ground is splitting open.',    scenery: 'quake',    look: 'quake',    events: ['collapse', 'rex', 'wailer'], next: ['eruption', 'flood', 'city'] },
  flood:    { name: 'Drowned Coast', line: 'The sea is coming in.',            scenery: 'flood',    look: 'flood',    events: ['tsunami'],                  next: ['quake', 'city', 'bridge'] },
  bridge:   { name: 'Sea Link',      line: 'Miles of water either side.',      scenery: 'bridge',   look: 'bridge',   events: ['tsunami', 'wailer'],        next: ['flood', 'city', 'quake'] },
};

// How long each event lasts at most, in seconds.
export const EVENTS = { collapse: 13, rex: 10, yeti: 10, wailer: 12, tornado: 13, avalanche: 11, tsunami: 11, bombs: 12, starfall: 16 };

export const NIGHTS = {
  blackout: { name: 'Blackout', line: 'No power. No moon. Trust your headlights.' },
  starfall: { name: 'Meteor Shower', line: 'The sky is falling. Watch it.' },
};

// Night only settles over places with no light of their own.
export const NIGHT_PLACES = ['city', 'storm', 'quake'];

export const CAUSES = {
  volcano: 'Far off, the mountain is erupting.',
  nuke: 'The bomb fell. The city is burning.',
  quake: 'The big one hit at dawn.',
};

export const CITY_LENGTH = 1100;
export const LEG_LENGTH = 1900;
// The next place's scenery comes into view this far before its border.
export const SIGHT = 300;
// Every change of place happens inside a tunnel, this far either side of the border.
export const TUNNEL_HALF = 80;
const DUSK = 700;
const DAWN = 350;

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

// A walk across the map from the city, long enough for any run.
export function buildRoute(rng = Math.random) {
  const cause = pick(Object.keys(CAUSES), rng);
  const places = ['city'];
  while (places.length < 100) {
    const options = PLACES[places.at(-1)].next;
    const onward = options.filter(p => p !== places.at(-2));
    // Prefer places not seen lately, so the walk covers the whole map.
    const fresh = onward.filter(p => !places.slice(-4).includes(p));
    places.push(pick(fresh.length ? fresh : onward.length ? onward : options, rng));
  }

  let from = 0;
  let lastEvent = null;
  let lastNight = 0;
  let night = rng() < 0.5 ? 'blackout' : 'starfall';
  const legs = places.map((place, i) => {
    const length = i === 0 ? CITY_LENGTH : LEG_LENGTH;
    const leg = { place, look: PLACES[place].look, night: null, from, to: from + length, event: null, eventAt: from + (i === 0 ? 250 : 500) };
    if (i === 0 && cause === 'nuke') leg.look = 'burning';
    if (i - lastNight >= 2 && NIGHT_PLACES.includes(place)) {
      leg.night = night;
      leg.look = night;
      leg.event = night === 'starfall' ? 'starfall' : null;
      night = night === 'blackout' ? 'starfall' : 'blackout';
      lastNight = i + 1; // at least one full day stretch between nights
    } else {
      const options = PLACES[place].events;
      leg.event = pick(options.length > 1 ? options.filter(e => e !== lastEvent) : options, rng);
      lastEvent = leg.event;
    }
    from += length;
    return leg;
  });
  return { cause, legs };
}

export function legIndex(route, dist) {
  let i = 0;
  while (i + 1 < route.legs.length && dist >= route.legs[i].to) i += 1;
  return i;
}

export const legAt = (route, dist) => route.legs[legIndex(route, dist)];

// The tunnel covering a distance, or null. `before` and `after` widen it.
export function tunnelAt(route, dist, before = 0, after = 0) {
  const leg = legAt(route, dist);
  for (const border of [leg.from, leg.to]) {
    if (border > 0 && dist >= border - TUNNEL_HALF - before && dist <= border + TUNNEL_HALF + after) {
      return { from: border - TUNNEL_HALF, to: border + TUNNEL_HALF };
    }
  }
  return null;
}

// The sky at a distance: the sun sets before a night stretch and rises after it.
export function lookAt(route, dist) {
  const i = legIndex(route, dist);
  const leg = route.legs[i];
  if (!leg.night) {
    if (route.legs[i + 1]?.night && dist > leg.to - DUSK) return 'dusk';
    if (route.legs[i - 1]?.night && dist < leg.from + DAWN) return 'dusk';
  }
  return leg.look;
}

// Whether an event started now would be over before the next place comes into view.
export function fits(leg, dist, event) {
  return dist + EVENTS[event] * speedAt(dist + EVENTS[event] * speedAt(dist)) <= leg.to - SIGHT;
}
