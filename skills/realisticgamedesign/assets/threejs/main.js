// Starter scene: a river valley and a hero who walks, runs and jumps through it, seen from behind or through his own eyes.
// Build your game on top of this and delete the imports you do not use.
import * as THREE from 'three/webgpu';
import { createStage } from './kit/stage.js';
import { createTerrain } from './kit/terrain.js';
import { createInstances, scatter } from './kit/lod.js';
import { createGrass } from './kit/grass.js';
import { createForest } from './kit/tree.js';
import { createWater, flowMap } from './kit/water.js';
import { createRain } from './kit/weather.js';
import { createFlock } from './kit/flock.js';
import { createChase, createWalker } from './kit/motion.js';
import { loadPeople } from './kit/character.js';
import { surface } from './kit/materials.js';
import { rockGeometry } from './kit/sdf.js';
import { clamp, lerp, smooth } from './kit/env.js';

const $ = (id) => document.getElementById(id),
  q = new URLSearchParams(location.search);
// Give the browser a moment before every big step, so the bar moves and the page does not look frozen
const step = (text, k) => {
  $('text').textContent = text;
  $('bar').firstChild.style.width = k * 100 + '%';
  return new Promise((r) => setTimeout(r, 30));
};

try {
  await step('Building the sky', 0.08);
  const stage = await createStage({ parent: $('scene'), quality: q.get('quality') || 'auto', forceWebGL: q.has('gl') });

  await step('Raising mountains', 0.18);
  // 1. World: a curve carves the river bed, the valley floor opens around it, mountains rise in the distance
  const river = (z) => Math.sin(z * 0.012) * 34 + Math.sin(z * 0.031 + 1) * 8;
  const terrain = createTerrain(stage, {
    seed: 4,
    water: 0,
    snow: 92,
    height: 105,
    shape: (x, z, h, n) => {
      const d = Math.abs(x - river(z)),
        bed = smooth(3.5, 12, d);
      return lerp(lerp(-1.7, 1.5 + n.fbm(x * 0.022, z * 0.022, 4) * 2.2, bed), h + 3, smooth(14, 130, d));
    }
  });
  createWater(stage, terrain, {
    flow: flowMap(terrain, {
      dir: (x, z) => {
        const s = (river(z + 2) - river(z - 2)) / 4,
          L = Math.hypot(s, 1);
        return [(s / L) * 0.8, 0.8 / L];
      }
    })
  });

  await step('Growing trees', 0.45);
  // 2. Plants and rocks: in groups, following slope and water
  createGrass(stage, terrain);
  const bank = (x, z) => Math.abs(x - river(z));
  createForest(
    stage,
    scatter(terrain, {
      count: 150,
      seed: 6,
      radius: 190,
      gap: 4.5,
      minScale: 0.7,
      maxScale: 1.35,
      tilt: 0.06,
      sink: 0.12,
      ok: (x, y, z, n) => n.y > 0.84 && y > 0.9 && y < 60 && bank(x, z) > 11 && terrain.noise.fbm(x * 0.02, z * 0.02, 3) > -0.06
    }),
    {
      variants: [
        { shape: 'oak', height: 9.5, radius: 4.2, thickness: 0.25 },
        { shape: 'round', height: 11, radius: 3.6, thickness: 0.22 },
        { shape: 'column', height: 12, radius: 2.4, thickness: 0.2 }
      ]
    }
  );
  for (const s of [1, 2, 3]) {
    const fine = rockGeometry(s, { res: 22 }),
      plain = rockGeometry(s, { res: 9 }),
      stone = surface('rock', { scale: 2.6, moss: 0.36, geometry: fine });
    createInstances(
      stage,
      scatter(terrain, {
        count: 70,
        seed: 20 + s,
        radius: 120,
        minScale: 0.18,
        maxScale: 1.7,
        sink: 0.35,
        ok: (x, y, z, n, r) => n.y > 0.6 && y > -0.9 && (bank(x, z) < 10 || r() < 0.16)
      }),
      { lods: [{ parts: [[fine, stone]], until: 26 }, { parts: [[plain, stone]] }], far: 160, name: 'rock' + s }
    );
  }

  await step('Waking the birds', 0.68);
  // 3. Life
  const birds = createFlock(stage, { count: 90, center: [river(-60), 30, -60], heightAt: terrain.heightAt }),
    rain = createRain(stage, terrain);

  // 4. Player: createWalker() turns keys into movement and is the camera of the first person
  const start = new THREE.Vector3(river(46) + 11, 0, 46),
    player = createWalker(stage, {
      heightAt: terrain.heightAt,
      position: start,
      yaw: 0.32,
      walk: 1.9,
      blocked: (x, z) => terrain.heightAt(x, z) < -0.55 || Math.hypot(x, z) > 210
    });
  const el = stage.renderer.domElement;
  let drag = null;
  el.addEventListener('click', () => el.requestPointerLock?.()?.catch?.(() => {}));
  el.addEventListener('pointerdown', (e) => {
    drag = [e.clientX, e.clientY];
  });
  addEventListener('pointerup', () => {
    drag = null;
  });
  addEventListener('pointermove', (e) => {
    if (document.pointerLockElement === el) player.look(e.movementX, e.movementY);
    else if (drag) {
      player.look((e.clientX - drag[0]) * -1.6, (e.clientY - drag[1]) * -1.6);
      drag = [e.clientX, e.clientY];
    }
  });

  await step('Dressing the hero', 0.72);
  // 5. The hero. His colours, clothes and height are options of create(); references/characters.md has the list
  const people = await loadPeople(stage),
    hero = people.create({ heightAt: terrain.heightAt });
  hero.object.position.copy(player.pos);
  const chase = createChase(stage, { target: hero.object, distance: 3.4, heightAt: terrain.heightAt });
  let third = q.get('view') !== 'first',
    heading = player.yaw + Math.PI;
  player.onLand = (speed) => hero.animator.land(speed);
  const follow = (dt) => {
    const { x, z } = player.vel;
    if (Math.hypot(x, z) > 0.3) {
      const turn = Math.atan2(x, z) - heading; // he turns to where he goes, not at once but quickly
      heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-dt * 10));
    }
    hero.object.position.copy(player.pos);
    hero.object.rotation.y = heading;
    hero.animator.grounded = player.grounded;
    hero.hidden = !third;
    if (!third) return;
    chase.yaw = player.yaw;
    chase.pitch = clamp(player.pitch - 0.1, -1.2, 0.6);
    chase.update(dt);
  };
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyR') rain.set(rain.amount.target ? 0 : 1);
    if (e.code === 'KeyV') {
      third = !third;
      stage.cut();
    }
  });

  stage.setTime(+(q.get('time') || 16.9), { haze: 0.32, clouds: 0.42, fog: 0.34 });
  if (q.has('stats')) stage.overlay(true);

  const tick = (dt) => {
    player.update(dt);
    follow(dt);
    birds.update(dt);
    rain.update(dt);
  };
  if (q.has('capture'))
    window.__game = {
      stage,
      terrain,
      player,
      hero,
      birds,
      rain,
      river,
      tick: (dt) => {
        tick(dt);
        stage.render(dt);
      }
    }; // for scripts/capture.mjs
  else {
    await step('Setting the light', 0.8);
    tick(0);
    await stage.warmup();
    stage.run(tick);
  }
  $('scene').classList.add('ready');
  $('bar').remove();
  $('text').textContent = 'WASD walk, mouse look, Shift run, Space jump, V view, R rain, F3 speed';
  setTimeout(() => {
    $('info').style.opacity = 0;
  }, 7000);
} catch (e) {
  console.error(e);
  $('text').textContent = 'The scene could not start: ' + e.message;
}
