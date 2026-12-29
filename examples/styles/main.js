// One village, seven looks. The scene is the same every time; only createStage({ style }) differs.
// The panel on the right (F4) shows every setting. "Copy settings" gives the line for your own game or for the chat with the AI.
import * as THREE from 'three/webgpu';
import { createStage } from 'kit/stage.js';
import { clearing, enrich, roundedCylinder } from 'kit/upgrade.js';
import { createTerrain } from 'kit/terrain.js';
import { createGrass } from 'kit/grass.js';
import { createLamps } from 'kit/lights.js';
import { loadPeople } from 'kit/character.js';
import { createPanel, styleFromURL } from 'kit/panel.js';
import { lerp, smooth } from 'kit/env.js';
import { buildVillage } from '../before-after/village.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const eye = new THREE.Vector3(-0.6, 2.1, 10.5);
const look = new THREE.Vector3(0.6, 2.1, -5);

try {
  const stage = await createStage({
    parent: $('scene'),
    quality: q.get('quality') || 'auto',
    forceWebGL: q.has('gl'),
    style: styleFromURL()
  });
  const people = await loadPeople(stage);
  const village = buildVillage();
  stage.scene.add(village);
  const villager = village.getObjectByName('villager');
  const man = people.takeOver(villager, { wear: { pack: false, cap: false } });
  enrich(village, stage, { floorY: 0 });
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

  // --- Lamps: the street lamp and the windows after sunset, and tubes in two colours for the neon style --------------------
  const lamps = createLamps(stage);
  const lit = [];
  const at = (o, x = 0, y = 0, z = 0) => o.localToWorld(new THREE.Vector3(x, y, z));
  lit.push([lamps.add({ position: at(village.getObjectByName('lamp')), color: 0xffa040, power: 0, distance: 12, glow: 1.2 }), 5]);
  const panes = [];
  village.traverse((o) => {
    if (o.name === 'window') panes.push(o);
  });
  const glass = new THREE.MeshStandardMaterial({ color: 0x2b2a24, emissive: 0xffb055, emissiveIntensity: 0, roughness: 0.25 });
  const day = panes.map((o) => o.material);
  const spare = new THREE.Mesh(panes[0].geometry, glass); // never seen, but warmup() compiles the lit window with it
  spare.visible = false;
  stage.scene.add(spare);
  for (const o of panes.filter((_, i) => i % 2 === 0))
    lit.push([lamps.add({ position: at(o, 0, 0, 0.9), color: 0xffab5c, power: 0, distance: 8, glow: 0.35 }), 3]);
  if (stage.look.base === 'neon') {
    const tall = roundedCylinder(0.035, 0.035, 2, { r: 0.03, sides: 14 });
    const wide = (w) => roundedCylinder(0.03, 0.03, w, { r: 0.025, sides: 14 }).rotateZ(Math.PI / 2);
    // House by house: place, turn, width, depth, colour under the eaves, colour of the sign beside the door
    for (const [x, z, turn, w, d, first, second] of [
      [-6, -6, 0.35, 6, 5, 0x24d6ff, 0xff2f9e],
      [6.5, -8, -0.4, 5, 4.6, 0xff2f9e, 0x24d6ff],
      [1, -16, 0.05, 7, 5, 0xffb52e, 0x24d6ff]
    ]) {
      const house = new THREE.Group();
      house.position.set(x, 0, z);
      house.rotation.y = turn;
      stage.scene.add(house);
      house.updateMatrixWorld();
      for (const [color, geometry, lx, y] of [
        [first, wide(w - 1), 0, 2.84],
        [second, tall, -0.05, 1.5]
      ]) {
        const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 6 }));
        m.position.set(lx, y, d / 2 + 0.24);
        house.add(m);
        lamps.add({ position: house.localToWorld(new THREE.Vector3(lx, y - 0.2, d / 2 + 1.1)), color, power: 7, distance: 11, glow: 0.7 });
      }
    }
  }
  const switchOn = () => {
    const { hour } = stage.look;
    const on = Math.min(1, smooth(17.4, 18.6, hour) + smooth(7.5, 6, hour));
    for (const [lamp, power] of lit) lamp.power = power * on;
    glass.emissiveIntensity = 1.7 * on;
    panes.forEach((o, i) => {
      o.material = on > 0.05 && i % 2 === 0 ? glass : day[i];
    });
  };
  stage.onLight(switchOn);
  stage.setTime();
  switchOn();

  let time = 0;
  const tick = (dt) => {
    time += dt;
    const a = (time * 1.15) / 2.7;
    villager.position.set(0.2 + Math.sin(a) * 2.7, 0, -1.5 + Math.cos(a) * 2.7);
    villager.rotation.y = a + Math.PI / 2;
    stage.camera.position.copy(eye);
    stage.camera.position.x += Math.sin(time * 0.12) * 1.4;
    stage.camera.lookAt(look);
  };
  const panel = createPanel(stage, { open: !q.has('capture') && innerWidth > 700 });
  if (q.has('capture'))
    window.__game = {
      stage,
      man,
      eye,
      look,
      panel,
      tick: (dt) => {
        tick(dt);
        stage.render(dt);
      }
    }; // for scripts/capture.mjs
  else {
    tick(0);
    await stage.warmup();
    stage.run(tick);
  }
  $('text').remove();
} catch (e) {
  console.error(e);
  $('text').textContent = 'The scene could not start: ' + e.message;
}
