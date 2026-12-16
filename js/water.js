// Open water: rolling swell, ripples, a bright sky reflection at grazing angles, sun glitter and foam on the crests.
// Every sheet shares one clock, so the sea stays continuous from one stretch of road to the next.
import * as THREE from 'three';

const clock = { time: { value: 0 }, travel: { value: 0 } };

const vertexShader = `
  uniform float travel;
  uniform float anchor;
  varying vec3 vWorld;
  varying vec3 vGround;
  varying vec3 vNormalW;
  #include <fog_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    // Measured from the ground, so the waves stay put as the road rolls past.
    vWorld = world.xyz;
    // A sea is pinned to the ground, so it slips past as the road rolls on; a wave that is itself moving
    // (the tsunami) carries its surface with it instead.
    vGround = mix(world.xyz - modelMatrix[3].xyz, vec3(world.x, world.y, world.z - travel), anchor);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const fragmentShader = `
  uniform float time;
  uniform vec3 deep;
  uniform vec3 shallow;
  uniform vec3 sunColor;
  uniform vec3 sunDir;
  uniform float choppy;
  uniform float foamAmount;
  uniform vec3 rush;
  varying vec3 vWorld;
  varying vec3 vGround;
  varying vec3 vNormalW;
  #include <fog_pars_fragment>

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float ripples(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.07 + vec3(3.1, 1.7, 5.3); a *= 0.5; }
    return v;
  }
  // The swell: a few long waves running in different directions. Returns the height and its slope.
  vec3 swell(vec2 p, float t) {
    vec3 s = vec3(0.0);
    vec4 w0 = vec4(0.18, 0.05, 0.55, 1.0);
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      vec2 d = normalize(vec2(cos(fi * 1.9 + 0.4), sin(fi * 1.9 + 0.4) * 0.8 + 0.5));
      float k = 0.22 + fi * 0.31;
      float a = (0.34 / (1.0 + fi * 1.4));
      float ph = dot(d, p) * k + t * (0.7 + fi * 0.28);
      s.x += a * sin(ph);
      s.yz += d * a * k * cos(ph);
    }
    return s;
  }
  void main() {
    vec3 N0 = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vWorld);
    // "rush" streams the surface along as well, for water that is pouring or breaking.
    vec3 g = vGround + rush * time;
    vec3 sw = swell(g.xz, time);
    vec3 q = g * 1.6 + vec3(0.0, time * 0.25, time * 0.35);
    float e = 0.07;
    float r0 = ripples(q), rx = ripples(q + vec3(e, 0, 0)), rz = ripples(q + vec3(0, 0, e));
    // Slopes fade with distance so the far sea does not shimmer into noise.
    float dist = length(cameraPosition - vWorld);
    float calm = 1.0 / (1.0 + dist * 0.012);
    vec2 slope = (sw.yz * 0.9 + vec2(rx - r0, rz - r0) / e * 0.11 * choppy) * mix(0.35, 1.0, calm);
    // Tilt the surface normal by the slope; this works for flat sheets and for the curling face of a wave alike.
    vec3 up = N0;
    vec3 T1 = normalize(cross(up, abs(up.y) > 0.9 ? vec3(0, 0, 1) : vec3(0, 1, 0)));
    vec3 T2 = cross(up, T1);
    vec3 N = normalize(up - T1 * slope.x - T2 * slope.y);
    if (dot(N, V) < 0.0) N = reflect(N, V);

    float cosine = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosine, 5.0);
    fresnel = clamp(fresnel * 1.15 + 0.03, 0.0, 1.0);

    // What the surface mirrors: the haze at the horizon, a darker sky overhead.
    vec3 R = reflect(-V, N);
    vec3 horizon = fogColor;
    vec3 zenith = fogColor * 0.55 + vec3(0.012, 0.022, 0.04);
    vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.65, R.y));
    // Dark distant towers and ships on the horizon darken the reflection a little near the edge.
    sky *= 0.88 + 0.2 * noise(vec3(R.xz * 6.0, 1.0));

    // Body colour: lighter where a crest lets light through, deeper in the troughs.
    float crest = clamp(sw.x * 1.4 + 0.5, 0.0, 1.0);
    vec3 body = mix(deep, shallow, crest * 0.8 + 0.2 * r0);
    body = mix(body, shallow * 1.4, pow(1.0 - cosine, 2.0) * 0.25);

    vec3 col = mix(body, sky, fresnel);

    // Sun glitter on the facets.
    vec3 L = normalize(sunDir);
    float spec = pow(max(dot(R, L), 0.0), 220.0) * 1.8 + pow(max(dot(R, L), 0.0), 24.0) * 0.12;
    col += sunColor * spec * (0.4 + 0.6 * calm);

    // Foam streaks on the tallest crests and in the rough.
    float whitecap = smoothstep(0.62, 0.95, sw.x * 1.2 + 0.45 + (r0 - 0.5) * 0.5) * foamAmount;
    float lace = smoothstep(0.45, 0.8, ripples(q * 1.7 + vec3(5.0)));
    col = mix(col, vec3(0.82, 0.88, 0.9) * (0.55 + 0.45 * lace), whitecap * lace * 0.85);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export function makeWater({ deep, shallow, sun = [1.0, 0.82, 0.6], sunDir = [0.1, 0.25, -0.95], choppy = 1.0, foam = 0.6, anchor = 1, rush = [0, 0, 0] }) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    deep: { value: new THREE.Color(deep) },
    shallow: { value: new THREE.Color(shallow) },
    sunColor: { value: new THREE.Color(...sun) },
    sunDir: { value: new THREE.Vector3(...sunDir) },
    choppy: { value: choppy },
    foamAmount: { value: foam },
    anchor: { value: anchor },
    rush: { value: new THREE.Vector3(...rush) },
  }]);
  uniforms.time = clock.time;
  uniforms.travel = clock.travel;
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, fog: true });
}

// The open sea and its flat stretches: grey-blue, with a long swell.
let sea = null;
export const seaWater = () => (sea ??= makeWater({ deep: 0x071a24, shallow: 0x1f5560, choppy: 1.0, foam: 0.55 }));
// Flood water: a murkier, browner sheet that has been over the streets.
let flood = null;
export const floodWater = () => (flood ??= makeWater({ deep: 0x16160d, shallow: 0x4a4a2c, sun: [0.9, 0.78, 0.55], choppy: 0.8, foam: 0.35 }));
// A wall of sea hurled at the road: dark, steep and lathered.
let surge = null;
export const surgeWater = () => {
  if (!surge) {
    surge = makeWater({ deep: 0x04141c, shallow: 0x1c5662, choppy: 2.2, foam: 1.2, anchor: 0, rush: [0, -4, 13] });
    surge.side = THREE.DoubleSide;
  }
  return surge;
};

export function flowWater(dt, move) {
  clock.time.value += dt;
  clock.travel.value += move;
}
