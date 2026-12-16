// The creatures modelled in Blender (see tools/blender/creatures.py).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const loaded = {};
const glowing = [];
const palettes = [];

// How bright every glowing eye, lens and visor burns: low by day, fierce in the dark.
export function setGlow(k) {
  for (const g of glowing) g.material.emissiveIntensity = g.base * k;
}

// The zombie body in each of its four clothing colour sets (hoodie, tee, hi-vis, burnt).
export const zombieBody = index => palettes[index] ?? null;

const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer;

// The game starts at once; anything not loaded yet uses a simple stand-in.
export function loadModels() {
  const loader = new GLTFLoader();
  return Promise.all(['trex', 'yeti', 'zombie', 'latcher', 'wailer', 'car', 'ship'].map(name => import(`../models/${name}.js`)
    .then(file => loader.parseAsync(bytes(file.default), ''))
    .then(gltf => {
      gltf.scene.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        if (name !== 'zombie' && name !== 'latcher' && name !== 'car') o.frustumCulled = false;
        if (o.material.emissiveIntensity > 0 && o.material.emissive.getHex() && !glowing.some(g => g.material === o.material)) {
          glowing.push({ material: o.material, base: o.material.emissiveIntensity });
        }
        o.material.envMapIntensity = name === 'car' ? 1 : 0.6;
        // Ships sit in haze far from any lamp: lift them a little so they read as ships, not black slabs.
        if (name === 'ship') {
          // Lit from behind and far from any lamp they come out black, so give them a share of their own colour as light.
          o.material.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
              '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * 0.55;');
          };
          o.material.customProgramCacheKey = () => 'ship-glow';
        }
      });
      loaded[name] = gltf.scene;
      if (name === 'zombie') {
        // Each clothing colour set becomes its own geometry, so a zombie only has to swap which one it wears.
        const body = gltf.scene.getObjectByName('body');
        for (let i = 0; i < 4; i++) {
          const g = body.geometry.clone();
          if (i > 0) g.setAttribute('color', body.geometry.getAttribute('color_' + i));
          g.userData.own = false;
          palettes.push(g);
        }
      }
    })
    .catch(error => console.warn(`Model ${name} did not load`, error))));
}

// A fresh posable copy and its bones by name, or null if it is not loaded.
export function model(name) {
  if (!loaded[name]) return null;
  const root = clone(loaded[name]);
  const bones = {};
  root.traverse(o => { if (o.isBone) bones[o.name] = o; });
  return { root, bones };
}
