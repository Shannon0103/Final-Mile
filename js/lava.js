// Molten rock: dark crust plates drifting on a glowing melt, shared by every pool and river.
import * as THREE from 'three';

const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 }, travel: { value: 0 } }]);

const vertexShader = `
  uniform float travel;
  varying vec2 vPos;
  #include <fog_pars_vertex>
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    // Measured from the ground, so the crust stays put as the road rolls past.
    vPos = vec2(world.x, world.z - travel);
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const fragmentShader = `
  uniform float time;
  varying vec2 vPos;
  #include <fog_pars_fragment>
  vec2 hash2(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i).x, hash2(i + vec2(1, 0)).x, f.x), mix(hash2(i + vec2(0, 1)).x, hash2(i + vec2(1, 1)).x, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.1 + 7.3; a *= 0.5; }
    return v;
  }
  // Distance to the two nearest cell centres: their difference is small along a seam.
  vec2 cells(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    float a = 8.0, b = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(x, y);
      vec2 o = hash2(i + g);
      o = 0.5 + 0.4 * sin(time * 0.35 + 6.283 * o);
      float d = length(g + o - f);
      if (d < a) { b = a; a = d; } else if (d < b) b = d;
    }
    return vec2(a, b);
  }
  // Height of the cooled crust: raised plates, sunken seams, a little grit on top.
  float crustHeight(vec2 p, vec2 warp) {
    vec2 c = cells(p * 1.25 + warp * 1.8);
    return smoothstep(0.0, 0.42, c.y - c.x) * 0.75 + fbm(p * 6.0) * 0.25;
  }
  // A black-body ramp: dull red, orange, yellow, then white where it is hottest.
  vec3 incandescent(float t) {
    t = clamp(t, 0.0, 1.4);
    return vec3(smoothstep(0.0, 0.45, t) * 1.8 + t * 0.7,
                smoothstep(0.25, 0.95, t) * 1.15 * t,
                smoothstep(0.85, 1.4, t) * 0.7);
  }
  void main() {
    // The flow drags and folds the pattern as it creeps along.
    vec2 p = vPos * 0.42 + vec2(0.0, time * 0.22);
    vec2 warp = vec2(fbm(p * 0.8 + time * 0.04), fbm(p * 0.8 + 5.2 - time * 0.05));
    vec2 c = cells(p * 1.25 + warp * 1.8);
    float seam = 1.0 - smoothstep(0.02, 0.2 + 0.16 * warp.y, c.y - c.x);
    float heat = fbm(p * 0.55 + warp * 2.2 - vec2(0.0, time * 0.1));
    float open = smoothstep(0.54, 0.7, heat);
    float molten = max(seam, open);

    // Light the crust as a lumpy solid: height gives it a surface, the glow from the seams warms its edges.
    float e = 0.04;
    float h0 = crustHeight(p, warp);
    vec2 grad = vec2(crustHeight(p + vec2(e, 0.0), warp) - h0, crustHeight(p + vec2(0.0, e), warp) - h0) / e;
    vec3 n = normalize(vec3(-grad.x * 0.35, 1.0, -grad.y * 0.35));
    float lit = clamp(dot(n, normalize(vec3(-0.35, 0.8, -0.45))), 0.0, 1.0);
    float grain = fbm(vPos * 3.0);
    vec3 rock = mix(vec3(0.012, 0.009, 0.008), vec3(0.085, 0.06, 0.05), grain) * (0.35 + lit * 1.1);
    // Heat bleeding through the crust: strongest next to a seam, fading as the plate cools.
    float near = 1.0 - smoothstep(0.0, 0.55, c.y - c.x);
    float glowing = pow(near, 2.2) * (0.55 + 0.45 * sin(time * 1.3 + heat * 9.0));
    rock += incandescent(glowing * 0.75) * 0.55;

    // The molten parts: darker, redder skin where it has cooled, white-hot where it wells up.
    float fresh = clamp(open * 0.8 + seam * 0.6 + (heat - 0.5) * 0.9, 0.0, 1.4);
    float flicker = 0.88 + 0.12 * sin(time * 2.2 + fbm(p * 3.0) * 12.0);
    vec3 melt = incandescent((0.38 + fresh * 0.8) * flicker);
    // Thin skin drifting over the melt.
    float skin = smoothstep(0.55, 0.8, fbm(p * 2.4 + warp * 2.0 + vec2(0.0, time * 0.3)));
    melt = mix(melt, melt * vec3(0.35, 0.18, 0.12), skin * 0.55);

    gl_FragColor = vec4(mix(rock, melt, smoothstep(0.1, 0.7, molten)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

export const lavaMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, fog: true });

export function flowLava(dt, move) {
  uniforms.time.value += dt;
  uniforms.travel.value += move;
}
