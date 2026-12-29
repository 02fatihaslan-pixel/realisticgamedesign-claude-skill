// The same scene twice. Left: as written, with the plain renderer. Right: the same objects on the stage of this kit.
// ?scene=village (own ground, path and lamp) or ?scene=platformer (one call: adopt)
import * as THREE from 'three/webgpu';
import { createStage } from 'kit/stage.js';
import { adopt, clearing, enrich } from 'kit/upgrade.js';
import { createTerrain } from 'kit/terrain.js';
import { createGrass } from 'kit/grass.js';
import { createLamps } from 'kit/lights.js';
import { loadPeople } from 'kit/character.js';
import { lerp, smooth } from 'kit/env.js';
import { buildVillage } from './village.js';
import { buildPlatformer } from './platformer.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const name = q.get('scene') === 'platformer' ? 'platformer' : 'village';
const VIEW = {
  village: { eye: [-0.6, 2.1, 10.5], look: [0.6, 2.1, -5], tag: 'enrich()' },
  platformer: { eye: [2.4, 2.9, 7.2], look: [0.4, 1.7, -4], tag: 'adopt()' }
}[name];
const eye = new THREE.Vector3(...VIEW.eye);
const look = new THREE.Vector3(...VIEW.look);

// --- Before: the usual starting point ---------------------------------------------------------------
function plainVillage() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), new THREE.MeshStandardMaterial({ color: 0x5a9a3c }));
  lawn.rotation.x = -Math.PI / 2;
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(12, 18, 8);
  scene.add(buildVillage(), lawn, new THREE.AmbientLight(0xffffff, 1.2), sun);
  return scene;
}
const plain = new THREE.WebGPURenderer({ antialias: true, forceWebGL: q.has('gl') });
const old = name === 'village' ? plainVillage() : buildPlatformer();
const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 500);
await plain.init();
$('before').append(plain.domElement);

// --- After -------------------------------------------------------------------------------------------
const stage = await createStage({ parent: $('after'), quality: q.get('quality') || 'auto', forceWebGL: q.has('gl'), fov: 52 });
const people = await loadPeople(stage);
let info;
if (name === 'platformer') {
  info = adopt(stage, buildPlatformer(), { people }); // everything: objects, hero, ground, grass, hills behind
} else {
  const village = buildVillage();
  stage.scene.add(village);
  people.takeOver(village.getObjectByName('villager'), { wear: { pack: false, cap: false } });
  info = enrich(village, stage, { floorY: 0 });
  // Real ground, level where the houses stand, with a path, rising into hills behind
  const path = (x, z) => smooth(0.9, 2.1, Math.abs(x - Math.sin(z * 0.22) * 1.6)) * smooth(1.6, 3.4, Math.hypot(x - 0.2, z + 1.5));
  const free = clearing(village, { size: 80 });
  const away = (x, z) => Math.hypot(x, z + 6);
  const terrain = createTerrain(stage, {
    seed: 9,
    size: 400,
    height: 70,
    snow: 88,
    grassMask: (x, z) => path(x, z) * free(x, z),
    keep: (x, z) => 1 - smooth(20, 40, away(x, z)),
    shape: (x, z, h, n) => lerp(n.fbm(x * 0.05, z * 0.05, 3) * 0.05 - 0.02, h * 0.8 + 2, smooth(26, 120, away(x, z)))
  });
  createGrass(stage, terrain, { height: 0.34 });
  const lamp = village.getObjectByName('lamp').getWorldPosition(new THREE.Vector3());
  createLamps(stage).add({ position: lamp, color: 0xffa040, power: 5, distance: 12, glow: 1.2 });
}
const air = { haze: 0.35, clouds: 0.38, fog: 0.34 };
if (q.has('time')) stage.setTime(+q.get('time'), air);
else stage.set({ elevation: 23, azimuth: 56, ...air });
console.info('upgraded', info.meshes, 'meshes,', info.before, '>', info.after, 'triangles', info.kinds);

// --- The game: it moves the old figure, in both scenes the same way, and knows nothing about the new one -----------
const actors = [old, stage.scene].map((s) => s.getObjectByName(name === 'village' ? 'villager' : 'player'));
function play(t) {
  const [cx, cz, r, speed] = name === 'village' ? [0.2, -1.5, 2.7, 1.15] : [1.5, 0.3, 2.3, 3.4];
  const a = (t * speed) / r;
  const jump = name === 'village' ? 0 : Math.max(0, 1 - ((t % 4.2) / 0.38 - 1) ** 2) * 0.75;
  for (const o of actors) {
    o.position.set(cx + Math.sin(a) * r, jump, cz + Math.cos(a) * r);
    o.rotation.y = a + Math.PI / 2;
  }
}

// --- Both pictures share one camera path ---------------------------------------------------------------
let time = 0,
  width = 0,
  height = 0;
function tick(dt) {
  time += dt;
  play(time);
  for (const c of [camera, stage.camera]) {
    c.position.copy(eye);
    c.position.x += Math.sin(time * 0.12) * 1.4;
    c.lookAt(look);
  }
  if (width !== innerWidth || height !== innerHeight) {
    width = innerWidth;
    height = innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    plain.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    plain.setSize(width, height);
  }
  plain.render(old, camera);
}

$('ta').textContent = 'After ' + VIEW.tag;
$('scene').value = name;
$('scene').onchange = (e) => {
  q.set('scene', e.target.value);
  location.search = q;
};
$('cut').oninput = (e) => document.documentElement.style.setProperty('--cut', e.target.value + '%');
if (q.has('capture')) {
  window.__game = {
    stage,
    info,
    eye,
    look,
    tick: (dt) => {
      tick(dt);
      stage.render(dt);
    }
  }; // for scripts/capture.mjs
} else {
  tick(0);
  await stage.warmup();
  stage.run(tick);
}
$('text').remove();
