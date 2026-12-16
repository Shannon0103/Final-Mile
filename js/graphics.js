// Renderer, lights, shadows and the film-style finishing passes.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const Grade = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, hurt: { value: 0 } },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time, hurt;
    varying vec2 vUv;
    void main() {
      vec2 off = vUv - 0.5;
      float edge = dot(off, off);
      vec2 shift = off * (0.002 + hurt * 0.012) * edge * 4.0;
      vec3 c = vec3(texture2D(tDiffuse, vUv + shift).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - shift).b);
      float grey = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(grey), c, 0.86);
      c = (c - 0.5) * 1.08 + 0.5;
      c *= 1.0 - edge * 0.55;
      c = mix(c, vec3(0.45, 0.02, 0.0), hurt * edge * 1.6);
      c += (fract(sin(dot(vUv * (time + 1.0), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.055;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// A dim overcast reflection so paint, metal and water are not dead flat.
function environment(renderer, strength = 1) {
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(10, 24, 16);
  const position = geometry.attributes.position;
  const colors = [];
  const ground = new THREE.Color(0x1c1a18), horizon = new THREE.Color(0x9a9a98), sky = new THREE.Color(0x56606c);
  for (let i = 0; i < position.count; i++) {
    const h = position.getY(i) / 10;
    const c = h < 0 ? horizon.clone().lerp(ground, Math.min(1, -h * 4)) : horizon.clone().lerp(sky, Math.min(1, h * 2.5));
    colors.push(c.r * strength, c.g * strength, c.b * strength);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(scene).texture;
  pmrem.dispose();
  return map;
}

// The trailer is filmed at a fixed 1280 x 720, whatever the window is like.
const FILMING = new URLSearchParams(location.search).has('trailer');

export function createGraphics(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x4e332c, 55, 215);
  const daylight = environment(renderer), nightlight = environment(renderer, 0.08);
  scene.environment = daylight;
  const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 1000);

  const hemi = new THREE.HemisphereLight(0xc4b0a8, 0x35241e, 1.25);
  const sun = new THREE.DirectionalLight(0xffa066, 2.3);
  sun.position.set(-14, 22, -4);
  sun.target.position.set(0, 0, -20);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 45, bottom: -40, near: 1, far: 90 });
  // A soft fill from behind the camera keeps the truck and hazards readable.
  const fill = new THREE.DirectionalLight(0xbfd0e8, 0.75);
  fill.position.set(5, 7, 14);
  scene.add(hemi, sun, sun.target, fill);

  const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.4, 0.45, 0.85);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(Grade);
  composer.addPass(grade);

  let high = true;
  // Drops the picture's sharpness a notch when the machine cannot keep up, so it stays smooth.
  let scale = 1, average = 16, last = performance.now(), slow = 0;
  function resize() {
    const w = FILMING ? 1280 : window.innerWidth, h = FILMING ? 720 : window.innerHeight;
    const ratio = FILMING ? 1 : (high ? Math.min(window.devicePixelRatio, 1.5) : 1) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(ratio);
    composer.setSize(w, h);
    camera.aspect = w / h;
    // Keep the whole road in view on narrow windows.
    camera.fov = camera.aspect < 1.3 ? Math.min(90, 62 * (1.3 / camera.aspect) ** 0.6) : 62;
    camera.updateProjectionMatrix();
  }

  return {
    renderer, scene, camera, hemi, sun, resize,
    // With the power out there is nothing left to light the world but the headlights.
    setDarkness(d) {
      fill.intensity = 0.75 * (1 - 0.88 * d);
      scene.environment = d > 0.55 ? nightlight : daylight;
    },
    setBloom(strength) {
      bloom.strength = strength;
    },
    setQuality(value) {
      high = value;
      renderer.shadowMap.enabled = high;
      sun.castShadow = high;
      scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
      resize();
    },
    render(time, hurt) {
      const now = performance.now(), gap = now - last;
      last = now;
      if (gap < 200 && !FILMING) {
        average += (gap - average) * 0.06;
        slow = average > 24 ? slow + gap : 0;
        if (slow > 1800 && scale > 0.6) {
          scale = Math.max(0.6, scale - 0.15);
          slow = 0;
          resize();
        }
      }
      if (high) {
        grade.uniforms.time.value = time % 10;
        grade.uniforms.hurt.value = hurt;
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    },
  };
}
