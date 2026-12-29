// Second starter, for rooms, tunnels and cellars: no sky, no sun, only lamps you can see and a flashlight.
// Build your interior on top of this and delete what you do not use.
// Place: an abandoned metro platform | Light: a flashlight, two lamps that still live | Hero: the man under the flickering lamp
// Verb: walk to the exit
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createStage } from 'kit/stage.js';
import { surface } from 'kit/materials.js';
import { instances } from 'kit/lod.js';
import { roundedBox, roundedCylinder, sweep } from 'kit/upgrade.js';
import { rockGeometry } from 'kit/sdf.js';
import { createLamps, createTorch } from 'kit/lights.js';
import { createRope, createWalker } from 'kit/motion.js';
import { createFeel } from 'kit/feel.js';
import { createSound } from 'kit/sound.js';
import { loadPeople } from 'kit/character.js';
import { rng } from 'kit/env.js';

const TEXT = {
  en: {
    title: 'Last Stop',
    intro: 'The power went out and the last train is gone. The only way out is at the far end of the platform.',
    keys: 'WASD walk, mouse look, Shift hurry, F flashlight. Headphones help.',
    start: 'Go',
    end: 'You are out. When you look back, the platform is empty.',
    failed: (m) => `The scene could not start: ${m}`
  },
  tr: {
    title: 'Son Durak',
    intro: 'Elektrik kesildi, son tren de gitti. Tek çıkış peronun öbür ucunda.',
    keys: 'WASD yürü, fare bak, Shift acele et, F fener. Kulaklık takarsan daha iyi.',
    start: 'Yürü',
    end: 'Dışarıdasın. Dönüp baktığında peron bomboş.',
    failed: (m) => `Sahne açılamadı: ${m}`
  }
};
const q = new URLSearchParams(location.search);
const L = TEXT[q.get('lang') || (/^tr/i.test(navigator.language) ? 'tr' : 'en')] || TEXT.en;
const $ = (id) => document.getElementById(id);
document.title = $('title').textContent = L.title;
$('intro').textContent = L.intro;
$('keys').textContent = L.keys;
$('start').textContent = L.start;

try {
  const stage = await createStage({
    parent: $('scene'),
    quality: q.get('quality') || 'auto',
    forceWebGL: q.has('gl'),
    fov: 62,
    shafts: 0,
    bloom: 0.14
  });
  stage.indoors({ level: 0.045, ambient: 0xa9bccb, floor: 0x6b6256, fog: 0.42, wet: 0.5, exposure: 1.2 });
  const { scene } = stage;
  const r = rng(12);
  const FAR = -43; // the platform runs from z = 3 to here
  const LENGTH = 46;
  const MID = 3 - LENGTH / 2;

  // --- Shell: one outline drawn once and pulled along the platform -----------------------------------------------
  const add = (geometry, material, x = 0, y = 0, z = 0, turn = 0) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.rotation.y = turn;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  const arc = Array.from({ length: 33 }, (_, i) => {
    const a = (i / 32) * Math.PI;
    return [-2.1 + 5.3 * Math.cos(a), 2.3 + 2.2 * Math.sin(a)];
  });
  const tile = surface('tiles', { scale: 0.95, tint: 0xd9d6c6, dirt: 0.9 });
  const concrete = surface('concrete', { scale: 2.6, tint: 0xb9b4a8 });
  const steel = surface('metal', { scale: 1.1, tint: 0x9a968e });
  add(sweep([[3.2, 0], [3.2, 2.3]], 3, FAR), tile); // prettier-ignore
  add(sweep(arc, 3, FAR), surface('plaster', { scale: 3.4, tint: 0x8f8a7c }));
  add(sweep([[-7.4, 2.3], [-7.4, -1.15]], 3, FAR), surface('concrete', { scale: 3, tint: 0x8d8a82, dirt: 1 })); // prettier-ignore
  for (const [x, y] of [
    [3.14, 2.3],
    [-7.34, 2.3]
  ])
    add(roundedBox(0.16, 0.13, LENGTH, 0.02, 2), concrete, x, y, MID);

  // --- Platform and track ------------------------------------------------------------------------------------------
  add(roundedBox(6.4, 0.3, LENGTH, 0.04, 1.2), surface('tiles', { scale: 2.6, tint: 0x8b8578, rough: 1.25 }), 0, -0.15, MID);
  add(roundedBox(0.42, 0.014, LENGTH, 0.005, 1), surface('paint', { scale: 1.4, tint: 0xa9812a }), -2.72, 0.002, MID);
  add(roundedBox(0.2, 0.9, LENGTH, 0.02, 1.5), concrete, -3.02, -0.72, MID);
  add(roundedBox(4.5, 0.1, LENGTH, 0.01, 1), surface('asphalt', { scale: 1.1, tint: 0x9b9286, rough: 1.2 }), -5.3, -1.17, MID);
  const flat = (x, y, z, turn = 0, k = 1) => ({
    m: new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, turn, 0)),
      new THREE.Vector3(k, k, k)
    )
  });
  const each = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  scene.add(
    instances(
      roundedBox(2.5, 0.15, 0.24, 0.02),
      surface('wood', { scale: 1, tint: 0x5d5044 }),
      each(70, (i) => flat(-5.25, -1.07, 2.7 - i * 0.655, (r() - 0.5) * 0.03))
    )
  );
  const rail = mergeGeometries([
    roundedBox(0.14, 0.02, LENGTH, 0.004, 2).translate(0, 0, 0),
    roundedBox(0.022, 0.12, LENGTH, 0.004, 2).translate(0, 0.065, 0),
    roundedBox(0.07, 0.036, LENGTH, 0.01, 2).translate(0, 0.138, 0)
  ]);
  for (const x of [-5.967, -4.533]) add(rail, steel, x, -0.985, MID);

  // --- Columns, pipes, benches, frames, crumbs ------------------------------------------------------------------------
  const columns = each(6, (i) => -4 - i * 6.6);
  scene.add(instances(roundedBox(0.6, 4.7, 0.6, 0.035, 0.5), tile, columns.map((z) => flat(-1.7, 2.35, z)))); // prettier-ignore
  scene.add(instances(roundedBox(0.74, 0.18, 0.74, 0.03, 0.4), concrete, columns.map((z) => flat(-1.7, 0.09, z)))); // prettier-ignore
  const pipe = (radius) => roundedCylinder(radius, radius, LENGTH, { r: 0.01, sides: 20, cell: 2 }).rotateX(Math.PI / 2);
  add(pipe(0.07), steel, 3.06, 2.72, MID);
  add(pipe(0.035), steel, 3.02, 2.92, MID);
  scene.add(instances(roundedBox(0.05, 0.36, 0.06, 0.01), steel, each(19, (i) => flat(3.14, 2.8, 1.8 - i * 2.4)))); // prettier-ignore
  const plank = roundedBox(1.7, 0.035, 0.115, 0.008).rotateY(Math.PI / 2);
  const leg = roundedBox(0.44, 0.42, 0.05, 0.01);
  const benches = [-9.5, -22.5, -34];
  scene.add(instances(plank, surface('wood', { scale: 0.9, tint: 0x8a6a48, grain: 'z' }), benches.flatMap((z) => each(4, (k) => flat(2.55 + k * 0.125, 0.45, z))))); // prettier-ignore
  scene.add(instances(leg, steel, benches.flatMap((z) => [flat(2.74, 0.21, z - 0.6), flat(2.74, 0.21, z + 0.6)]))); // prettier-ignore
  const paper = surface('plaster', { scale: 1.7, tint: 0x8a7f63, dirt: 1 });
  const frame = mergeGeometries([
    roundedBox(0.06, 0.08, 2.9, 0.012).translate(0, 0.84, 0),
    roundedBox(0.06, 0.08, 2.9, 0.012).translate(0, -0.84, 0),
    roundedBox(0.06, 1.76, 0.08, 0.012).translate(0, 0, 1.41),
    roundedBox(0.06, 1.76, 0.08, 0.012).translate(0, 0, -1.41)
  ]);
  for (const z of [-7.3, -20.5, -33.7]) {
    add(frame, steel, -7.33, 1.05, z);
    add(roundedBox(0.02, 1.66, 2.8, 0.004), paper, -7.38, 1.05, z);
  }
  scene.add(
    instances(
      rockGeometry(3, { res: 14 }),
      concrete,
      each(120, () => {
        const wall = r() < 0.7;
        return flat(wall ? 3.05 - r() ** 2 * 1.1 : -2 + r() * 4, 0.01, 2 - r() * 43, r() * 6, 0.02 + r() ** 3 * 0.11);
      })
    )
  );
  const cable = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.6 });
  const cables = [
    [-3.4, -14, 0.3, -16.8],
    [-0.6, -27, 1.6, -29.2],
    [-4.2, -30, -1.2, -31.5]
  ].map(([x0, z0, x1, z1]) => {
    const y = (x) => 2.3 + 2.2 * Math.sqrt(1 - ((x + 2.1) / 5.3) ** 2) - 0.02;
    const rope = createRope({
      a: new THREE.Vector3(x0, y(x0), z0),
      b: new THREE.Vector3(x1, y(x1), z1),
      segments: 18,
      slack: 1.32,
      radius: 0.011,
      material: cable
    });
    rope.mesh.castShadow = true;
    scene.add(rope.mesh);
    return rope;
  });

  // --- End walls and the stairs ------------------------------------------------------------------------------------------
  add(roundedBox(10.8, 6, 0.2, 0.02, 1), surface('metal', { scale: 1.6, tint: 0x6f6b64 }), -2.1, 1.7, 3.1);
  add(roundedBox(3.8, 6, 0.4, 0.03, 0.6), tile, -1.3, 1.85, FAR - 0.2); // left of the opening
  add(roundedBox(0.8, 6, 0.4, 0.03, 0.6), tile, 3, 1.85, FAR - 0.2);
  add(roundedBox(2, 3, 0.4, 0.03, 0.6), tile, 1.6, 3.95, FAR - 0.2);
  add(roundedBox(4.4, 6.4, 0.4, 0.03, 1), concrete, -5.3, 1.7, FAR - 0.2);
  const STEP = [0.17, 0.3];
  scene.add(instances(roundedBox(2.2, 0.2, 0.36, 0.015), concrete, each(16, (i) => flat(1.6, 0.07 + i * STEP[0], FAR - 0.6 - i * STEP[1])))); // prettier-ignore
  for (const x of [0.5, 2.7]) add(roundedBox(0.2, 6.5, 6, 0.02, 0.8), tile, x, 2, FAR - 3.2);
  add(roundedBox(2.4, 0.2, 6.4, 0.02, 1), concrete, 1.6, 4.6, FAR - 3.2).rotation.x = 0.35;

  // --- Light: two lamps still live, the others are dead ---------------------------------------------------------------------
  const lamps = createLamps(stage);
  const box = roundedBox(0.19, 0.075, 1.4, 0.012);
  const rod = roundedCylinder(0.006, 0.006, 1.5, { r: 0.001, sides: 8 });
  const tube = new THREE.CapsuleGeometry(0.02, 1.2, 6, 16).rotateX(Math.PI / 2);
  const lights = [1, 0, 0.7, 0, 0.7, 0].map((life, i) => {
    const z = -3.2 - i * 7;
    add(box, steel, 0.9, 3, z);
    for (const k of [-0.5, 0.5]) add(rod, steel, 0.9, 3.75, z + k);
    const glass = new THREE.MeshStandardMaterial({ color: 0x8d9290, emissive: 0xd8f2e6, emissiveIntensity: 0, roughness: 0.3 });
    add(tube, glass, 0.9, 2.94, z).castShadow = false;
    const lamp = lamps.add({ position: new THREE.Vector3(0.9, 2.75, z), color: 0xd4f0e2, power: 0, distance: 9.5, glow: 0.5 });
    return { life, z, glass, lamp, k: life, next: 1 + r() * 2 };
  });
  const exit = lamps.add({
    position: new THREE.Vector3(1.6, 3.3, FAR - 2.6),
    color: 0xffd9a6,
    power: 7,
    distance: 11,
    flicker: 0,
    glow: 1
  });
  const torch = createTorch(stage);

  // --- The man ------------------------------------------------------------------------------------------------------------
  const people = await loadPeople(stage);
  const man = people.create({
    skin: 'fair',
    colours: { jacket: 0x17191d, trousers: 0x121316, cap: 0x0d0e10 },
    wear: { pack: false, scarf: false },
    height: 1.86,
    heightAt: () => 0,
    seed: 9
  });
  man.object.position.set(0.35, 0, -17.6);
  man.object.rotation.y = Math.PI * 0.86;

  // --- Player ---------------------------------------------------------------------------------------------------------------
  const inGap = (x) => x > 0.95 && x < 2.25;
  const me = createWalker(stage, {
    heightAt: (x, z) => (z < FAR - 0.4 ? Math.min(16, (FAR - 0.4 - z) / STEP[1]) * STEP[0] : 0),
    position: new THREE.Vector3(0.6, 0, 1.6),
    walk: 1.55,
    run: 3.3,
    blocked: (x, z) =>
      x > 2.2 ||
      x < -2.85 ||
      z > 2.3 ||
      (z < FAR + 0.5 && !inGap(x)) ||
      columns.some((c) => Math.abs(x + 1.7) < 0.6 && Math.abs(z - c) < 0.6)
  });
  const feel = createFeel(stage, { heightAt: () => 0 });
  let sound = null;
  me.onStep = (speed, left) => feel.step(me.pos, { yaw: me.yaw, speed, surface: 'stone', left });

  // --- What happens ------------------------------------------------------------------------------------------------------------
  let playing = false;
  let act = 0; // 0 he stands under the lamp, 1 he stands at the exit, 2 he is gone, 3 outside
  let dark = 0; // seconds of darkness left
  let then = null;
  let drip = 3;
  const blackout = (seconds, next) => {
    dark = seconds;
    then = next;
    sound?.play('crack', { volume: 0.9 });
    sound?.play('boom', { volume: 0.5 });
    feel.shake(0.18);
  };
  function tick(dt) {
    if (playing) me.update(dt);
    else {
      stage.camera.position.set(me.pos.x, 1.62, me.pos.z);
      stage.camera.rotation.set(-0.02, me.yaw + Math.sin(performance.now() / 5000) * 0.05, 0, 'YXZ');
    }
    if (dark > 0) {
      dark -= dt;
      if (dark <= 0) {
        then?.();
        sound?.play('click', { volume: 1 });
      }
    }
    for (const l of lights) {
      l.next -= dt;
      if (l.life && l.life < 1 && l.next < 0) {
        // a tube that tries to start: short flashes, then a pause
        l.k = l.k > 0.3 ? 0.04 + r() * 0.2 : 0.55 + r() * 0.45;
        l.next = l.k > 0.3 ? 0.04 + r() ** 3 * 2.4 : 0.03 + r() ** 4 * 0.9;
        if (l.k > 0.3) sound?.play('click', { volume: 0.35, position: l.lamp.position, camera: stage.camera });
      }
      const k = dark > 0 ? 0 : l.life && l.k;
      l.lamp.power = 6 * k;
      l.glass.emissiveIntensity = 7 * k;
    }
    exit.power = dark > 0 ? 0 : act === 2 ? 11 : 7;
    torch.contact = dark > 0 ? (dark > 0.9 ? 0 : r() < 0.3 ? 0.5 : 0) : 1;
    const away = Math.hypot(me.pos.x - man.object.position.x, me.pos.z - man.object.position.z);
    man.look(act < 2 && away < 15 ? stage.camera.position : null);
    if (playing && act === 0 && away < 8.5) {
      act = 0.5;
      blackout(1.7, () => {
        act = 1;
        man.object.position.set(1.45, 0, FAR + 1.1);
        man.object.rotation.y = 0;
        man.animator.teleport();
      });
      man.hidden = false;
    } else if (playing && act === 1 && away < 10) {
      act = 1.5;
      blackout(2.2, () => {
        act = 2;
        man.hidden = true;
      });
    } else if (playing && act === 2 && me.pos.z < FAR - 2.4) {
      act = 3;
      playing = false;
      document.exitPointerLock?.();
      $('intro').textContent = L.end;
      $('keys').textContent = $('start').textContent = '';
      $('menu').hidden = $('start').hidden = false;
      $('start').hidden = true;
      $('menu').style.background = '#ffe9c8';
      $('menu').style.color = '#241c12';
    }
    drip -= dt;
    if (drip < 0) {
      drip = 1.5 + r() * 5;
      const at = new THREE.Vector3(-6 + r() * 8, 0, me.pos.z - 14 + r() * 20);
      sound?.play('clink', { volume: 0.12, position: at, camera: stage.camera });
    }
    for (const c of cables) c.update(dt);
    sound?.update(dt, {});
  }

  // --- Input -----------------------------------------------------------------------------------------------------------------------
  const el = stage.renderer.domElement;
  const lock = () => {
    try {
      el.requestPointerLock?.()?.catch?.(() => {});
    } catch {
      /* some frames forbid it: dragging works too */
    }
  };
  $('start').onclick = () => {
    playing = true;
    $('menu').hidden = true;
    try {
      sound ??= createSound();
      feel.sound = sound;
      sound.context.resume?.();
    } catch {
      sound = null;
    }
    lock();
  };
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    drag = [e.clientX, e.clientY];
    if (playing) lock();
  });
  addEventListener('pointerup', () => (drag = null));
  addEventListener('pointermove', (e) => {
    if (!playing) return;
    if (document.pointerLockElement === el) me.look(e.movementX, e.movementY);
    else if (drag) {
      me.look((e.clientX - drag[0]) * -1.6, (e.clientY - drag[1]) * -1.6);
      drag = [e.clientX, e.clientY];
    }
  });
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || !playing) return;
    torch.toggle();
    sound?.play('click', { volume: 0.8 });
  });

  if (q.has('capture'))
    window.__game = {
      stage,
      me,
      man,
      torch,
      lights,
      exit,
      step: tick,
      get act() {
        return act;
      },
      set act(v) {
        act = v;
        dark = 0;
      },
      play() {
        playing = true;
        $('menu').hidden = true;
      },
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
  $('scene').classList.add('ready');
  $('start').disabled = false;
} catch (e) {
  console.error(e);
  $('intro').textContent = L.failed(e.message);
}
