// Five Lanterns: a small game made with the realisticgamedesign skill.
// Place: a river valley between mountains | Time: 16:40 until night | Hero: a stone lantern, a neighbour who comes along
// Verb: walk and light
import * as THREE from 'three/webgpu';
import { createStage } from 'kit/stage.js';
import { createTerrain } from 'kit/terrain.js';
import { createInstances, instances, scatter } from 'kit/lod.js';
import { createGrass } from 'kit/grass.js';
import { createForest } from 'kit/tree.js';
import { createWater, flowMap } from 'kit/water.js';
import { createRain } from 'kit/weather.js';
import { createFlock } from 'kit/flock.js';
import { createLamps } from 'kit/lights.js';
import { createFeel } from 'kit/feel.js';
import { Spring, createCloth, createRope, createWalker } from 'kit/motion.js';
import { createSound } from 'kit/sound.js';
import { loadPeople } from 'kit/character.js';
import { handLamp, stoneLantern } from 'kit/props.js';
import { surface } from 'kit/materials.js';
import * as S from 'kit/sdf.js';
import { clamp, lerp, rng, smooth } from 'kit/env.js';

const TEXT = {
  en: {
    title: 'Five Lanterns',
    keys: 'WASD to walk, mouse to look, Shift to run, Space to jump, E to light a lantern. F3 shows the speed.',
    touch: 'Drag on the left to walk, on the right to look.',
    steps: [
      'Building the sky.',
      'Raising the mountains.',
      'Building the bridge.',
      'Carving the stones.',
      'Growing the trees.',
      'Calling the neighbour.',
      'Setting the light. The first start can take a while.'
    ],
    ready: 'The sun is going down. Find the five stone lanterns in the valley and light them before dark. A neighbour comes along.',
    start: 'Start',
    stroll: 'Keep walking',
    light: 'Light',
    hint: 'E lights the lantern',
    hintTouch: 'Light the lantern',
    quality: 'Quality',
    auto: 'automatic',
    low: 'low',
    medium: 'medium',
    high: 'high',
    ultra: 'ultra',
    calm: 'Less camera shake',
    done: (m, s) => `All five lanterns are lit and the valley is ready for the night. It took you ${m} min ${s} s.`,
    more: 'You can stay a little longer.',
    chip: (n) =>
      `The browser runs this on ${n}, the chip built into the processor. If your computer also has a graphics card, choose it for the browser in the system's graphics settings.`,
    failed: (m) => `The scene could not start: ${m}. Update the browser or choose a lower quality.`
  },
  tr: {
    title: 'Beş Fener',
    keys: 'WASD ile yürü, fareyle bak, Shift ile koş, boşlukla zıpla, E ile feneri yak. F3 hızı gösterir.',
    touch: 'Sol yarıda sürükleyip yürü, sağ yarıda sürükleyip bak.',
    steps: [
      'Gökyüzü kuruluyor.',
      'Dağlar yükseliyor.',
      'Köprü kuruluyor.',
      'Taşlar yontuluyor.',
      'Ağaçlar büyüyor.',
      'Komşu çağrılıyor.',
      'Işık ayarlanıyor. İlk açılış biraz sürebilir.'
    ],
    ready: 'Güneş batıyor. Karanlık çökmeden vadideki beş taş feneri bul ve yak. Bir komşun da seninle geliyor.',
    start: 'Başla',
    stroll: 'Dolaş',
    light: 'Yak',
    hint: 'E ile feneri yak',
    hintTouch: 'Feneri yak',
    quality: 'Kalite',
    auto: 'otomatik',
    low: 'düşük',
    medium: 'orta',
    high: 'yüksek',
    ultra: 'en yüksek',
    calm: 'Kamera daha az sarsılsın',
    done: (m, s) => `Beş fener de yandı, vadi geceye hazır. Süren ${m} dakika ${s} saniye.`,
    more: 'Biraz daha dolaşabilirsin.',
    chip: (n) =>
      `Tarayıcı oyunu ${n} ile çiziyor; bu, işlemcinin içindeki yongadır. Bilgisayarında ayrıca ekran kartı varsa sistemin grafik ayarlarından tarayıcı için onu seç.`,
    failed: (m) => `Sahne açılamadı: ${m}. Tarayıcını güncelle ya da daha düşük bir kalite seç.`
  }
};
const q = new URLSearchParams(location.search),
  L = TEXT[q.get('lang') || (/^tr/i.test(navigator.language) ? 'tr' : 'en')] || TEXT.en;
const $ = (id) => document.getElementById(id),
  touch = matchMedia('(pointer: coarse)').matches,
  wanted = q.get('quality') || { low: 'low', medium: 'medium', high: 'high', ultra: 'ultra' }[location.hash.slice(1)] || 'auto';

document.documentElement.lang = L === TEXT.tr ? 'tr' : 'en';
document.title = L.title;
$('title').textContent = L.title;
$('keys').textContent = touch ? L.touch : L.keys;
$('start').textContent = L.start;
$('light').textContent = L.light;
$('calmText').textContent = L.calm;
$('quality').ariaLabel = L.quality;
for (const k of ['auto', 'low', 'medium', 'high', 'ultra']) $('quality').add(new Option(`${L.quality}: ${L[k]}`, k, false, k === wanted));
$('quality').onchange = (e) => {
  location.hash = e.target.value;
  location.reload();
};
const step = (i) => {
  $('status').textContent = L.steps[i];
  $('bar').firstChild.style.width = [6, 14, 32, 44, 56, 68, 82][i] + '%';
  return new Promise((r) => setTimeout(r, 30));
};

try {
  await step(0);
  const stage = await createStage({ parent: $('scene'), quality: wanted, forceWebGL: q.has('gl'), shafts: 0.6 }),
    { scene } = stage;
  const river = (z) => Math.sin(z * 0.012) * 34 + Math.sin(z * 0.031 + 1) * 8,
    bank = (x, z) => Math.abs(x - river(z));

  await step(1);
  // --- Valley -------------------------------------------------------------------------------------
  const land = createTerrain(stage, {
    seed: 4,
    water: 0,
    snow: 92,
    height: 105,
    shape: (x, z, h, n) => {
      const d = bank(x, z);
      return lerp(lerp(-1.7, 1.5 + n.fbm(x * 0.022, z * 0.022, 4) * 2.2, smooth(3.5, 12, d)), h + 3, smooth(14, 130, d));
    }
  });
  createWater(stage, land, {
    flow: flowMap(land, {
      dir: (x, z) => {
        const s = (river(z + 2) - river(z - 2)) / 4,
          l = Math.hypot(s, 1);
        return [(s / l) * 0.8, 0.8 / l];
      }
    })
  });
  createGrass(stage, land);

  await step(2);
  // --- Bridge: planks from an SDF, ropes from verlet integration --------------------------------------
  const BZ = 17,
    BX = river(BZ),
    span = 23,
    deck = (x) => 1.25 + (1 - ((x - BX) / (span / 2)) ** 2) * 0.75,
    onBridge = (x, z) => Math.abs(x - BX) < span / 2 && Math.abs(z - BZ) < 0.95;
  const solid = (m) => {
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      return m;
    },
    r = rng(9),
    at = (x, y, z, rx, ry, rz, sx = 1, sy = 1, sz = 1) => ({
      m: new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(sx, sy, sz)
      )
    });
  const plank = S.meshSDF(S.erode(S.box(0.27, 0.07, 2.1, 0.018), 0.006, 5), {
      min: [-0.17, -0.07, -1.1],
      max: [0.17, 0.07, 1.1],
      res: 40,
      aoRadius: 0.1
    }),
    wood = surface('wood', { scale: 1.3, geometry: plank, tint: 0xb9a48c }),
    planks = [];
  for (let x = BX - span / 2; x <= BX + span / 2; x += 0.31)
    planks.push(
      at(
        x,
        deck(x) - 0.04 + r() * 0.015,
        BZ + (r() - 0.5) * 0.07,
        (r() - 0.5) * 0.02,
        (r() - 0.5) * 0.05,
        Math.atan2(deck(x + 0.1) - deck(x - 0.1), 0.2),
        1,
        1,
        0.95 + r() * 0.08
      )
    );
  scene.add(instances(plank, wood, planks));
  const beam = S.meshSDF(S.erode(S.cylinder(0.1, 1, 0.02), 0.012, 4), { min: [-0.14, -0.53, -0.14], max: [0.14, 0.53, 0.14], res: 44 }),
    posts = [],
    ropes = [],
    tops = [],
    hemp = new THREE.MeshStandardMaterial({ color: 0x6d5a3e, roughness: 0.95 });
  for (const s of [-1, 1])
    for (let i = 0; i <= 4; i++) {
      const x = BX - span / 2 + 0.2 + (i * (span - 0.4)) / 4,
        z = BZ + s * 1.02,
        low = Math.min(land.heightAt(x, z) - 0.5, -0.4),
        high = deck(x) + 1.02;
      posts.push(at(x, (low + high) / 2, z, (r() - 0.5) * 0.05, r() * 6, (r() - 0.5) * 0.05, 0.8, high - low, 0.8));
      tops.push([s, new THREE.Vector3(x, high - 0.1, z)]);
    }
  scene.add(instances(beam, surface('wood', { scale: 1.1, geometry: beam, tint: 0x9c8a74 }), posts));
  for (let i = 0; i < tops.length - 1; i++)
    if (tops[i][0] === tops[i + 1][0]) {
      const h = createRope({ a: tops[i][1], b: tops[i + 1][1], segments: 14, slack: 1.05, radius: 0.02, material: hemp });
      scene.add(h.mesh);
      ropes.push(h);
    }
  for (const s of [-1, 1]) {
    const o = solid(new THREE.Mesh(beam, wood));
    o.position.set(BX, 1.06, BZ + s * 0.7);
    o.rotation.z = Math.PI / 2;
    o.scale.set(1.4, span * 0.98, 1.2);
  }

  await step(3);
  // --- Ruined gate and its flag -----------------------------------------------------------------------
  const G = [river(60) - 19, 60],
    column = (x) =>
      S.union(
        S.at(S.box(1, 0.4, 1, 0.06), x, 0.2, 0),
        S.at(S.cylinder(0.36, 3, 0.04), x, 1.85, 0),
        S.at(S.box(0.95, 0.32, 0.95, 0.07), x, 3.45, 0)
      );
  let arch = S.union(
    column(-1.75),
    column(1.75),
    S.intersect(S.at(S.rotX(S.torus(1.75, 0.38), Math.PI / 2), 0, 3.5, 0), S.plane(0, -1, 0, -3.45), 0.02)
  );
  arch = S.erode(S.cut(S.cut(arch, S.at(S.sphere(0.6), 2.25, 5.1, 0.35), 0.14), S.at(S.sphere(0.3), -1.45, 2.3, 0.4), 0.1), 0.036, 2.4, 8); // time took a few bites out of it
  const archG = S.meshSDF(arch, { min: [-2.6, -0.1, -0.75], max: [2.6, 5.8, 0.75], res: 100, aoRadius: 0.45 }),
    gate = solid(new THREE.Mesh(archG, surface('rock', { scale: 2.4, tint: 0xf0e2c6, moss: 0.3, geometry: archG, dirt: 0.8 })));
  gate.position.set(G[0], land.heightAt(...G) - 0.15, G[1]);
  gate.rotation.y = -0.5;
  gate.updateMatrixWorld();
  const flag = createCloth({
    width: 1.6,
    height: 2.1,
    nx: 14,
    ny: 18,
    origin: new THREE.Vector3(-0.8, 4.75, 0.1).applyMatrix4(gate.matrixWorld),
    right: new THREE.Vector3(1, 0, 0).transformDirection(gate.matrixWorld),
    pin: (u, v) => v === 0,
    material: new THREE.MeshStandardMaterial({ color: 0x8f2f1f, roughness: 0.85 })
  });
  flag.sim.windForce = 9;
  scene.add(flag.mesh);

  // --- Lanterns: carved stone, an emissive flame, a shared pool of real lights ---------------------------
  const carved = stoneLantern(),
    lanternG = S.meshSDF(carved.shape, { min: carved.min, max: carved.max, res: 76, aoRadius: 0.22 }),
    stone = surface('rock', { scale: 1.1, tint: 0xd8d0c2, moss: 0.3, geometry: lanternG });
  const places = [
      [river(31) + 13, 31],
      [river(-13) + 15, -13],
      [river(-55) + 21, -55],
      [river(-9) - 16, -9],
      [G[0] + 4.4, G[1] - 3.2]
    ],
    lamps = createLamps(stage);
  const lanterns = places.map(([x, z], i) => {
    const y = land.heightAt(x, z) - 0.03,
      body = solid(new THREE.Mesh(lanternG, stone));
    body.position.set(x, y, z);
    body.rotation.y = i * 1.3;
    const fire = new THREE.MeshStandardMaterial({ color: 0x120a04, emissive: 0xff8a2a, emissiveIntensity: 0, roughness: 0.6 }),
      flame = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 12).scale(1, 1.6, 1), fire);
    flame.position.set(x, y + 1.19, z);
    scene.add(flame);
    return {
      x,
      y,
      z,
      body,
      flame,
      fire,
      lit: false,
      power: new Spring(0, 1.1, 0.45),
      lamp: lamps.add({ position: new THREE.Vector3(x, y + 1.24, z), color: 0xff9440, power: 0, distance: 16, flicker: 1, glow: 1.3 })
    };
  });

  await step(4);
  // --- Forest, rocks, birds -------------------------------------------------------------------------------
  const clear = (x, z, d) =>
    Math.hypot(x - G[0], z - G[1]) > d + 2 &&
    !(Math.abs(x - BX) < span / 2 + d && Math.abs(z - BZ) < d) &&
    places.every((p) => Math.hypot(x - p[0], z - p[1]) > d);
  const trees = scatter(land, {
    count: 165,
    seed: 6,
    radius: 190,
    gap: 4.4,
    minScale: 0.7,
    maxScale: 1.35,
    tilt: 0.06,
    sink: 0.12,
    ok: (x, y, z, n) =>
      n.y > 0.84 &&
      y > 0.9 &&
      y < 60 &&
      bank(x, z) > 11 &&
      clear(x, z, 4.5) &&
      Math.hypot(x - river(46) - 11, z - 46) > 6 &&
      land.noise.fbm(x * 0.02, z * 0.02, 3) > -0.06
  });
  createForest(stage, trees, {
    variants: [
      { shape: 'oak', height: 9.5, radius: 4.2, thickness: 0.25 },
      { shape: 'round', height: 11, radius: 3.6, thickness: 0.22 },
      { shape: 'column', height: 12, radius: 2.4, thickness: 0.2 }
    ],
    leaf: { autumn: 0.16 }
  });
  for (const s of [1, 2, 3]) {
    const fine = S.rockGeometry(s, { res: 22 }),
      plain = S.rockGeometry(s, { res: 9 }),
      rock = surface('rock', { scale: 2.6, moss: 0.36, geometry: fine });
    createInstances(
      stage,
      scatter(land, {
        count: 70,
        seed: 20 + s,
        radius: 120,
        minScale: 0.18,
        maxScale: 1.7,
        sink: 0.35,
        ok: (x, y, z, n, k) => n.y > 0.6 && y > -0.9 && clear(x, z, 2.2) && (bank(x, z) < 10 || k() < 0.16)
      }),
      { lods: [{ parts: [[fine, rock]], until: 26 }, { parts: [[plain, rock]] }], far: 160, name: 'rock' + s }
    );
  }
  const birds = createFlock(stage, { count: 90, center: [river(-60), 30, -60], heightAt: land.heightAt }),
    rain = createRain(stage, land, { sky: 0.84 });

  // --- Player --------------------------------------------------------------------------------------------
  const ground = (x, z) => (onBridge(x, z) ? Math.max(deck(x), land.heightAt(x, z)) : land.heightAt(x, z));
  const blocked = (x, z) =>
    (!onBridge(x, z) && land.heightAt(x, z) < -0.5) ||
    Math.hypot(x, z) > 205 ||
    trees.some((a) => (a.x - x) ** 2 + (a.z - z) ** 2 < 0.3 * a.k) ||
    lanterns.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < 0.3);
  let pal = null; // the neighbour, further down
  const me = createWalker(stage, {
      heightAt: ground,
      position: new THREE.Vector3(river(46) + 11, 0, 46),
      yaw: 0.32,
      blocked: (x, z) =>
        blocked(x, z) ||
        (pal && Math.hypot(pal.pos.x - x, pal.pos.z - z) < Math.min(0.55, Math.hypot(pal.pos.x - me.pos.x, pal.pos.z - me.pos.z)))
    }),
    el = stage.renderer.domElement;
  const feel = createFeel(stage, { heightAt: ground }),
    what = () => (onBridge(me.pos.x, me.pos.z) ? 'wood' : me.pos.y < 0.06 ? 'water' : me.pos.y < 0.55 ? 'sand' : 'grass');
  let sound = null,
    playing = false,
    time = 0,
    hour = 16.7,
    goal = 16.7,
    due = 0,
    near = null;
  me.onStep = (speed, left) => feel.step(me.pos, { yaw: me.yaw, speed, surface: what(), left });
  me.onLand = (v) => {
    if (v > 2)
      feel.impact(me.pos, clamp(v / 16), {
        kind: what() === 'grass' ? 'leaves' : what() === 'water' ? 'splash' : 'dust',
        sfx: what() === 'water' ? 'splash' : 'thud'
      });
  };
  // --- The neighbour: follows the player, takes the bridge when the river lies between them, carries a lamp -------------
  await step(5);
  const people = await loadPeople(stage),
    friend = people.create({ heightAt: ground, colours: { jacket: 0x5d4a34, scarf: 0x96381f }, seed: 5 });
  const oilLamp = handLamp(),
    lampG = S.meshSDF(oilLamp.shape, { min: oilLamp.min, max: oilLamp.max, res: 60, aoRadius: 0.04 });
  const hand = new THREE.Group(),
    glass = new THREE.MeshStandardMaterial({ color: 0x1a0d04, emissive: 0xff9038, emissiveIntensity: 5, roughness: 0.4 }),
    wick = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12).scale(1, 1.7, 1), glass);
  hand.add(solid(new THREE.Mesh(lampG, surface('steel', { geometry: lampG, space: 'object', tint: 0x6b5a45, wear: 0.7 }))), wick);
  wick.position.set(...oilLamp.flame);
  scene.add(hand);
  const spot = new THREE.Object3D(); // the light itself sits a step ahead, or it would burn out his trousers
  scene.add(spot);
  const oil = lamps.add({ object: spot, color: 0xffb573, power: 0, distance: 10, flicker: 1, glow: 0.6 });
  pal = {
    pos: friend.object.position,
    path: [],
    speed: 0,
    yaw: 0.4,
    going: false,
    seen: 0,
    swing: [new Spring(0, 1.3, 0.12), new Spring(0, 1.3, 0.12)]
  };
  pal.pos.set(places[0][0] - 1.9, 0, places[0][1] + 1.2);
  pal.pos.y = ground(pal.pos.x, pal.pos.z);
  friend.animator.onStep = (p, speed, left) => {
    if (p.distanceToSquared(me.pos) < 150)
      feel.step(p, { yaw: pal.yaw + Math.PI, speed: speed * 0.5, surface: onBridge(p.x, p.z) ? 'wood' : 'grass', left });
  };
  const wrist = new THREE.Vector3(),
    was = new THREE.Vector3();
  stage.onFrame((dt) => {
    // the lamp hangs from the hand and swings; it is not nailed to it
    friend.animator.bones.R.hand.getWorldPosition(wrist);
    const k = dt > 0 ? 1 / dt : 0;
    for (const [i, a] of ['x', 'z'].entries()) pal.swing[i].to(clamp((was[a] - wrist[a]) * k * 0.05, -0.35, 0.35), dt);
    was.copy(wrist);
    hand.position.copy(wrist).y -= 0.09;
    hand.rotation.set(pal.swing[1].y, 0, -pal.swing[0].y);
    spot.position.set(hand.position.x + Math.sin(pal.yaw) * 0.42, hand.position.y + 0.1, hand.position.z + Math.cos(pal.yaw) * 0.42);
  });
  function follow(dt) {
    oil.power = 0.25 + 2.5 * smooth(17, 18.5, hour); // a small flame means nothing in sunlight
    const { pos, path } = pal,
      away = Math.hypot(me.pos.x - pos.x, me.pos.z - pos.z),
      side = (p) => Math.sign(p.x - river(p.z)),
      ends = [BX - span / 2 - 1.1, BX + span / 2 + 1.1];
    if (away > 34) {
      // lost him: he turns up again behind the player
      const x = me.pos.x + Math.sin(me.yaw) * 10,
        z = me.pos.z + Math.cos(me.yaw) * 10;
      if (!blocked(x, z) && side({ x, z }) === side(me.pos)) {
        pos.set(x, ground(x, z), z);
        path.length = 0;
        friend.animator.teleport();
        return;
      }
    }
    if (!path.length && side(pos) !== side(me.pos) && !onBridge(me.pos.x, me.pos.z))
      path.push(...(side(pos) < 0 ? ends : [...ends].reverse()).map((x) => [x, BZ]));
    if (path.length === 2 && side(pos) === side(me.pos)) path.length = 0;
    const [tx, tz] = path[0] || [me.pos.x, me.pos.z],
      d = Math.hypot(tx - pos.x, tz - pos.z);
    if (path.length && d < 0.7) path.shift();
    pal.going = path.length ? true : pal.going ? away > 2.7 : away > 4.3;
    const want = pal.going ? clamp(path.length ? 1.5 + away * 0.12 : (away - 2) * 0.95, 0.9, 5.2) : 0;
    pal.speed += (want - pal.speed) * (1 - Math.exp(-dt * 4));
    const face = pal.going ? Math.atan2(tx - pos.x, tz - pos.z) : Math.atan2(me.pos.x - pos.x, me.pos.z - pos.z);
    if (pal.going || away < 9) {
      const turn = face - pal.yaw;
      pal.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-dt * (pal.going ? 5 : 1.6)));
    }
    const step = pal.speed * dt;
    for (const bend of [0, 0.5, -0.5, 1, -1, 1.6, -1.6]) {
      // around trees and stones
      const x = pos.x + Math.sin(pal.yaw + bend) * step,
        z = pos.z + Math.cos(pal.yaw + bend) * step;
      if (blocked(x + Math.sin(pal.yaw + bend) * 0.4, z + Math.cos(pal.yaw + bend) * 0.4)) continue;
      pos.x = x;
      pos.z = z;
      pal.yaw += bend * Math.min(1, dt * 6);
      break;
    }
    pos.y = ground(pos.x, pos.z);
    friend.object.rotation.y = pal.yaw;
    pal.seen -= dt;
    if (pal.seen < 0) friend.look(away < 10 ? stage.camera.position : null);
  }

  $('calm').checked = feel.comfort < 1;
  $('calm').onchange = (e) => {
    feel.comfort = e.target.checked ? 0.2 : 1;
  };
  stage.setTime(hour, { haze: 0.32, clouds: 0.42, fog: 0.34 });

  function light() {
    if (!playing || !near || near.lit) return;
    near.lit = true;
    const n = lanterns.filter((f) => f.lit).length,
      p = near.flame.position,
      dot = $('dots').children[n - 1];
    dot.className = 'lit';
    feel.pop(dot, 1.8);
    feel.burst(p, 'ember', { scale: 1.6 });
    feel.burst(p, 'spark', { scale: 0.7 });
    feel.burst(p, 'smoke', { scale: 0.4 });
    feel.punch(-2.5);
    feel.shake(0.22);
    feel.rumble(0.5, 140);
    sound?.play('ignite', { volume: 0.9, position: p, camera: stage.camera });
    goal = [16.7, 17.2, 17.65, 18, 18.4, 19.1][n];
    friend.look(p);
    pal.seen = 2.2;
    if (n % 2) friend.wave(2.4);
    if (n === 3) rain.set(0.85);
    if (n === 5) {
      rain.set(0);
      feel.slowMotion(0.35, 1.4);
      setTimeout(() => friend.wave(5), 1500);
      setTimeout(finish, 5200);
    }
  }
  function finish() {
    playing = false;
    document.exitPointerLock?.();
    $('status').textContent = L.done(Math.floor(time / 60), Math.floor(time % 60));
    $('keys').textContent = L.more;
    $('start').textContent = L.stroll;
    $('menu').hidden = false;
    requestAnimationFrame(() => {
      $('menu').style.opacity = 1;
    });
  }
  const lock = () => {
    if (!touch)
      try {
        el.requestPointerLock?.()?.catch?.(() => {});
      } catch {
        /* some frames forbid it: dragging works too */
      }
  };
  $('start').onclick = () => {
    playing = true;
    setTimeout(() => friend.wave(2.6), 900);
    if (!sound)
      try {
        sound = createSound();
        feel.sound = sound;
      } catch {
        sound = null;
      }
    sound?.context.resume?.();
    $('menu').style.opacity = 0;
    setTimeout(() => {
      $('menu').hidden = true;
    }, 700);
    $('hud').classList.add('on');
    $('stick').classList.add('on');
    lock();
  };
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyE') light();
  });
  $('light').onclick = light;
  let looking = null,
    walking = null;
  el.addEventListener('pointerdown', (e) => {
    if (!playing) return;
    if (touch && e.clientX < innerWidth / 2) walking = { id: e.pointerId, x: e.clientX, y: e.clientY };
    else {
      looking = { id: e.pointerId, x: e.clientX, y: e.clientY };
      lock();
    }
  });
  addEventListener('pointermove', (e) => {
    if (!playing) return;
    if (document.pointerLockElement === el) {
      me.look(e.movementX, e.movementY);
      return;
    }
    if (walking?.id === e.pointerId) {
      const x = clamp((e.clientX - walking.x) / 52, -1, 1),
        y = clamp((e.clientY - walking.y) / 52, -1, 1);
      me.stick.set(x, y);
      $('stick').firstChild.style.transform = `translate(${x * 38}px,${y * 38}px)`;
    } else if (looking?.id === e.pointerId) {
      me.look(e.clientX - looking.x, e.clientY - looking.y, touch ? 0.0052 : 0.0036);
      looking.x = e.clientX;
      looking.y = e.clientY;
    }
  });
  addEventListener('pointerup', (e) => {
    if (walking?.id === e.pointerId) {
      walking = null;
      me.stick.set(0, 0);
      $('stick').firstChild.style.transform = '';
    }
    if (looking?.id === e.pointerId) looking = null;
  });

  // --- Every frame ------------------------------------------------------------------------------------------
  function tick(dt) {
    follow(playing ? dt : 0);
    if (playing) {
      time += dt;
      me.update(dt);
    } else {
      stage.camera.position.set(me.pos.x, ground(me.pos.x, me.pos.z) + 1.68, me.pos.z);
      stage.camera.rotation.set(me.pitch, me.yaw + Math.sin(performance.now() / 9000) * 0.03, 0, 'YXZ');
    }
    if (Math.abs(goal - hour) > 0.002) {
      // the day follows the player's progress
      hour += Math.sign(goal - hour) * Math.min(Math.abs(goal - hour), dt * 0.035);
      due -= dt;
      if (due <= 0) {
        due = 0.25;
        stage.setTime(hour);
      }
    }
    let best = 1e9,
      next = null;
    near = null;
    for (const f of lanterns) {
      const d = Math.hypot(f.x - me.pos.x, f.z - me.pos.z);
      if (!f.lit && d < best) {
        best = d;
        next = f;
      }
      if (!f.lit && d < 2.6) near = f;
      const k = Math.max(0, f.power.to(f.lit ? 1 : 0, dt)),
        t = f.lamp.power ? f.lamp.intensity / f.lamp.power : 1;
      f.lamp.power = 10 * k;
      f.fire.emissiveIntensity = 9 * k * t;
      f.flame.scale.set(0.9 + 0.1 * t, 0.55 + 0.5 * k * t, 0.9 + 0.1 * t);
      if (f.lit && Math.random() < dt * 1.5 && d < 25) feel.burst(f.flame.position, 'ember', { scale: 0.1 });
    }
    $('hint').textContent = touch ? L.hintTouch : L.hint;
    $('hint').classList.toggle('on', playing && !!near);
    $('light').style.display = touch && playing && near ? 'block' : 'none';
    $('arrow').style.display = next ? '' : 'none';
    $('far').textContent = next ? `${Math.round(best)} m` : '';
    if (next) $('arrow').style.transform = `rotate(${Math.atan2(next.x - me.pos.x, -(next.z - me.pos.z)) + me.yaw}rad)`;
    if ((me.pos.x - BX) ** 2 + (me.pos.z - BZ) ** 2 < 2500) for (const h of ropes) h.update(dt);
    if ((me.pos.x - G[0]) ** 2 + (me.pos.z - G[1]) ** 2 < 6400) flag.update(dt); // nobody sees them move from further away
    birds.scare.set(me.pos.x, me.pos.y, me.pos.z);
    birds.update(dt);
    rain.update(dt);
    sound?.update(dt, { near: Math.max(0, bank(me.pos.x, me.pos.z) - 7), rainAmount: rain.amount.value });
  }

  if (q.has('capture'))
    window.__game = {
      stage,
      land,
      me,
      lanterns,
      rain,
      birds,
      feel,
      flag,
      ropes,
      lamps,
      pal,
      friend,
      light,
      river,
      G,
      BX,
      BZ,
      places,
      step: tick,
      tick: (dt) => {
        tick(dt);
        stage.render(dt);
      },
      play() {
        playing = true;
        $('menu').hidden = true;
        $('hud').classList.add('on');
      },
      go(x, z, yaw, pitch = 0) {
        me.pos.set(x, 0, z);
        me.yaw = yaw;
        me.pitch = pitch;
        for (let i = 0; i < 40; i++) me.update(1 / 30);
      },
      time(h, o) {
        hour = goal = h;
        stage.setTime(h, o);
      }
    };
  else {
    await step(6);
    tick(0);
    await stage.warmup();
    if (q.has('stats')) stage.overlay(true);
    stage.run(tick);
  }
  $('scene').classList.add('ready');
  $('bar').remove();
  $('row').hidden = false;
  $('status').textContent = L.ready;
  $('start').disabled = false;
  if (stage.gpu.integrated && !touch) $('keys').textContent += ' ' + L.chip(stage.gpu.name);
} catch (e) {
  console.error(e);
  $('status').textContent = L.failed(e.message);
}
