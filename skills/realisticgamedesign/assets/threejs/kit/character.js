// People: a ready-made character with clothes to put on and take off, driven by animate.js, in as many copies and looks as
// you need. It also takes the place of capsules and box men in games that already work.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { createAnimator, findBones } from './animate.js';
import { rng } from './env.js';
import { LAYER, inside } from './lod.js';
import { clothMaterial, dressCharacter, eyeMaterial, hairMaterial, skinMaterial, steady } from './skin.js';

const PEOPLE = new URL('../models/traveller.glb', import.meta.url).href;

// --- The character that comes with the kit -------------------------------------------------------------------------
const PARTS = ['head', 'hand', 'hand_R', 'jacket', 'trousers', 'boot', 'boot_R', 'scarf', 'cap', 'pack', 'strap', 'strap_R']; // order of _part in the merged meshes
const LIGHTNESS = { jacket: 0.1, trousers: 0.074, scarf: 0.125, cap: 0.045, pack: 0.1, boot: 0.05, strap: 0.05 }; // of the painted cloth, so that a dye keeps its folds and dirt
const SKIN = new THREE.Color(0.545, 0.335, 0.235);
/** Starting points for skin; any colour works. */
export const SKIN_TONES = { fair: 0xd9a58a, light: 0xc38e6f, olive: 0xab7b57, tan: 0x8f5f3f, brown: 0x694129, dark: 0x422719 };
const HAIR = [0x2a1a10, 0x17100c, 0x4a2f1a, 0x6b4526, 0x8a6a42, 0x5c5650, 0x3a2216];
const CLOTH = [0x4b5636, 0x33424f, 0x6b4a32, 0x5a2f2a, 0x3c3a36, 0x7a6a4c, 0x2f4a44, 0x55465c];
/** A look for a passer-by. The same seed always gives the same person; people with neighbouring seeds differ clearly. */
export function randomLook(seed = 1) {
  const r = rng(seed * 131 + 7);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const next = (list, step) => list[(Math.abs(Math.round(seed)) * step) % list.length]; // chance alone puts three green jackets side by side
  const wear = { cap: r() < 0.35, scarf: r() < 0.4, pack: r() < 0.25, beard: r() < 0.55 };
  const colours = {
    jacket: next(CLOTH, 3),
    trousers: pick([0x3a3128, 0x2c3138, 0x4a4438, 0x37322c]),
    scarf: pick([0x7a2a22, 0x35506a, 0x8a6b2f, 0x3f5a3c]),
    cap: pick([0x2a3444, 0x3c2f26, 0x51302a, 0x2f3a30])
  };
  return {
    skin: next(Object.keys(SKIN_TONES), 5),
    hair: next(HAIR, 3),
    eyes: pick([0x6b4426, 0x3f5a6b, 0x55613a, 0x2f2018]),
    wear,
    colours,
    height: 1.64 + ((seed * 0.618) % 1) * 0.24,
    build: 0.94 + r() * 0.14,
    seed
  };
}

/**
 * Loads the character once; create() then makes as many people from it as you like.
 * url: another GLB with the same part names (built with scripts/blender_tools.py), or leave it out.
 */
export async function loadPeople(stage, { url = PEOPLE } = {}) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const source = (await loader.loadAsync(url)).scene;
  source.updateMatrixWorld(true);
  const kit = {};
  source.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    kit[m.name] ??=
      m.name === 'skin' ? skinMaterial(m) : m.name === 'hair' ? hairMaterial(m) : m.name === 'eye' ? eyeMaterial(m) : clothMaterial(m);
    o.material = kit[m.name];
    const part = o.geometry.attributes._part;
    if (part && m.name === 'outfit') o.geometry.setAttribute('dye', new THREE.BufferAttribute(new Float32Array(part.count * 4), 4));
  });
  const reach = { low: [7, 16], medium: [11, 26], high: [16, 38], ultra: [26, 60] }[stage.quality];
  const people = [];
  let made = 0;

  // The simple meshes for the distance hold all clothes in one piece. Whoever takes something off gets a copy without it.
  const cuts = new Map();
  const cut = (geometry, hidden) => {
    if (!hidden.length) return geometry;
    const id = geometry.uuid + hidden.join();
    if (!cuts.has(id)) {
      const part = geometry.attributes._part;
      const index = geometry.index;
      const keep = [];
      for (let i = 0; i < index.count; i += 3)
        if (!hidden.includes(Math.round(part.getX(index.getX(i))))) keep.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
      const g = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(geometry.attributes)) g.setAttribute(k, a);
      g.setIndex(keep);
      cuts.set(id, g);
    }
    return cuts.get(id);
  };
  const dyed = (geometry, dyes) => {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(geometry.attributes)) g.setAttribute(k, a);
    g.setIndex(geometry.index);
    const part = geometry.attributes._part;
    const a = new Float32Array(part.count * 4);
    for (let i = 0; i < part.count; i++) {
      const c = dyes[PARTS[Math.round(part.getX(i))].replace(/_R$/, '')];
      if (c) a.set([c.r, c.g, c.b, 1], i * 4);
    }
    g.setAttribute('dye', new THREE.BufferAttribute(a, 4));
    return g;
  };

  const kitchen = {
    source,
    materials: kit,
    people,
    /**
     * wear: which parts to show, for example { cap: false, pack: false }. colours: { jacket: 0x..., trousers, scarf, cap, pack, boot }.
     * skin: a name from SKIN_TONES or a colour; hair, eyes: colours. height in metres. head: 1 as in life, 1.1-1.3 drawn, the style
     * decides unless you do. heightAt(x, z): the ground.
     * drive: an object that your game moves; the character walks, turns, jumps and lands with it.
     */
    create({
      skin = null,
      hair = null,
      eyes = null,
      colours = {},
      wear = {},
      height = 1.78,
      build = 1,
      head = stage.look.head,
      heightAt = null,
      drive = null,
      offset = 0,
      front = 0,
      seed = ++made,
      auto = true,
      parent = stage.scene
    } = {}) {
      const object = new THREE.Group();
      object.name = 'character';
      const model = clone(source);
      model.scale.set((height / 1.78) * build, height / 1.78, (height / 1.78) * build);
      object.add(model);
      parent.add(object);
      const on = { cap: true, pack: true, scarf: true, beard: true, ...wear };
      const parts = {};
      const levels = [[], [], []];
      const casters = [];
      const base = new Map(); // full geometry of the merged meshes
      const dyes = Object.fromEntries(
        Object.entries(colours).map(([k, c]) => [k, new THREE.Color(c).multiplyScalar(1 / (LIGHTNESS[k] ?? 0.1))])
      );
      const tone = skin ? new THREE.Color(SKIN_TONES[skin] ?? skin) : null;
      if (tone) tone.setRGB(tone.r / SKIN.r, tone.g / SKIN.g, tone.b / SKIN.b);
      const skeletons = [];
      model.traverse((o) => {
        if (!o.isMesh) return;
        const same = skeletons.find((k) => k.boneInverses.every((m, i) => m.equals(o.skeleton.boneInverses[i]))); // one set of bones for all parts, not twenty
        if (same) o.bind(same, o.bindMatrix);
        else skeletons.push(o.skeleton);
        steady(o);
        const [, name, right, level] = o.name.match(/^(.*?)(_R)?(?:_LOD(\d))?$/);
        o.receiveShadow = true;
        o.castShadow = false;
        o.userData = { managed: true };
        if (tone) o.userData.skinTone = tone;
        if (hair) o.userData.hairTone = new THREE.Color(hair);
        if (eyes) o.userData.eyeTone = new THREE.Color(eyes).multiplyScalar(2.4);
        if (dyes[name]) Object.assign(o.userData, { dye: dyes[name], dyed: 1 });
        if (!level) return void levels[0].push((parts[name + (right ?? '')] = o));
        levels[+level].push(o);
        base.set(o, name === 'outfit' && Object.keys(dyes).length ? dyed(o.geometry, dyes) : o.geometry);
      });
      const shown = (name) => {
        if (name === 'hair') return !on.cap && on.hair !== false;
        if (name === 'hair_cap') return !!on.cap && on.hair !== false;
        if (/^strap/.test(name)) return on.pack;
        return on[name.replace(/_R$/, '')] !== false;
      };
      // Shadows come from the simplest mesh that still has the right outline
      for (const [i, from] of [
        [0, 1],
        [1, 2]
      ])
        for (const o of levels[from]) {
          const s = o.clone();
          s.castShadow = true;
          s.receiveShadow = false;
          s.layers.set(LAYER.cascade + i);
          if (i === 1) for (let k = 2; k < stage.cascades.length; k++) s.layers.enable(LAYER.cascade + k);
          o.parent.add(s);
          casters.push([s, o]);
        }
      const animator = createAnimator(model, { heightAt, seed });
      animator.bones.head.scale.setScalar(head);
      const place = new THREE.Vector3();
      const old = new THREE.Vector3(NaN);
      let level = -1;
      let turns = false;
      let firstYaw = null;
      let falling = 0;
      let late = 0;
      let seen = true;
      const show = (l) => {
        if (l === level) return;
        level = l;
        levels.forEach((set, i) =>
          set.forEach((o) => {
            o.visible = i === l && (i > 0 || shown(o.name));
          })
        );
      };
      const fit = () => {
        const hidden = PARTS.flatMap((n, i) => (shown(n) ? [] : [i]));
        for (const [o, g] of base) o.geometry = cut(g, hidden);
        for (const [s, o] of casters) s.geometry = o.geometry;
        level = -1;
      };
      fit();
      const follow = (dt) => {
        // walks where the game has put the old object
        drive.updateWorldMatrix(true, false);
        const e = drive.matrixWorld.elements;
        place.setFromMatrixPosition(drive.matrixWorld);
        place.y += offset;
        const dx = place.x - old.x || 0;
        const dz = place.z - old.z || 0;
        const vy = (place.y - old.y || 0) / Math.max(dt, 1e-3);
        const face = Math.atan2(e[8], e[10]);
        firstYaw ??= face;
        if (Math.abs(face - firstYaw) > 0.05) turns = true; // some games never turn their hero: then it looks where it goes
        let yaw = face + front;
        if (!turns) yaw = Math.hypot(dx, dz) > 0.2 * dt ? Math.atan2(dx, dz) : object.rotation.y;
        const by = yaw - object.rotation.y;
        object.rotation.y += Math.atan2(Math.sin(by), Math.cos(by)) * (1 - Math.exp(-dt * 13));
        object.position.copy(place);
        old.copy(place);
        const up = heightAt ? place.y - heightAt(place.x, place.z) > 0.14 : vy > 1.3 || vy < -1.8;
        if (up) falling = Math.max(falling, -vy);
        else if (!animator.grounded) {
          animator.land(falling);
          falling = 0;
        }
        animator.grounded = !up;
        let visible = true;
        for (let o = drive; o; o = o.parent) visible &&= o.visible;
        person.hidden = !visible;
      };
      const person = {
        object,
        model,
        parts,
        animator,
        height,
        hidden: false,
        get wear() {
          return on;
        },
        /** Put things on or take them off: { cap: false, scarf: true ... } */
        dress(change) {
          Object.assign(on, change);
          fit();
        },
        /** A point in the world, or null to look around by himself. */
        look(target) {
          animator.look = target;
        },
        wave(sec) {
          animator.wave(sec);
        },
        /** Puts an object into the right hand. Turn and move it until it sits well. */
        hold(item) {
          animator.bones.R.hand.add(item);
          return item;
        },
        /** Runs by itself before every frame unless auto is false. */
        update(dt) {
          if (drive) follow(dt);
          late += dt;
          if (stage.warming || late < (seen ? ([0, 0, 0.03][level] ?? 0) : 0.09)) return; // nobody counts the frames of a walker on the horizon
          object.updateMatrixWorld(true);
          animator.update(late);
          late = 0;
        },
        remove() {
          object.removeFromParent();
          people.splice(people.indexOf(person), 1);
        }
      };
      stage.onView((v) => {
        if (!object.parent) return;
        object.getWorldPosition(place);
        const d = Math.hypot(place.x - v.x, place.y + 1 - v.y, place.z - v.z) / stage.detail;
        object.visible = !person.hidden && d < 170;
        if (stage.warming) {
          levels.flat().forEach((o) => {
            o.visible = true;
          });
          level = -1;
          return;
        }
        seen = inside(v.planes, place.x, place.y + height * 0.5, place.z, height * 0.8);
        if (seen) show(d < reach[0] ? 0 : d < reach[1] ? 1 : 2);
        else if (level !== 3) {
          levels.flat().forEach((o) => {
            o.visible = false;
          });
          level = 3;
        }
      });
      person.auto = auto;
      people.push(person);
      return person;
    },
    /**
     * Puts a real person in the place of a capsule, a box man or another stand-in. The old object stays in the scene and
     * your game goes on moving it, only its body turns invisible; what it carries (gun, sword, torch) stays.
     * The size comes from the old body, and its colour goes to the jacket, so players still recognise each other.
     */
    takeOver(object, options = {}) {
      object.updateWorldMatrix(true, true);
      const box = new THREE.Box3();
      const one = new THREE.Box3();
      const body = [];
      let look = null;
      const at = new THREE.Vector3();
      const mid = object.getWorldPosition(new THREE.Vector3());
      object.traverse((o) => {
        if (!o.isMesh || ITEM.test(o.name)) return;
        body.push(o);
        box.union(one.setFromObject(o, true));
        if (FACE.test(o.name)) {
          o.getWorldPosition(at);
          if (Math.hypot(at.x - mid.x, at.z - mid.z) > 0.02) look = Math.atan2(at.x - mid.x, at.z - mid.z);
        }
      });
      const e = object.matrixWorld.elements;
      const front = look === null ? 0 : look - Math.atan2(e[8], e[10]);
      const colours = {};
      const big = body.reduce((a, b) => (volume(b) > volume(a) ? b : a), body[0]);
      const c = big?.material?.color;
      const hsl = {};
      if (c && c.getHSL(hsl).s > 0.12) colours.jacket = new THREE.Color().setHSL(hsl.h, Math.min(hsl.s, 0.55), Math.min(hsl.l, 0.16));
      for (const o of body) {
        // invisible through its material: things that hang on it stay visible, and rays still hit it
        const ghost = new THREE.MeshBasicNodeMaterial({ visible: false });
        if (o.material.color) ghost.color = o.material.color;
        o.material = ghost;
        o.castShadow = false;
        o.userData.managed = true;
      }
      return kitchen.create({ drive: object, offset: box.min.y - mid.y, height: box.max.y - box.min.y, front, colours, ...options });
    }
  };
  stage.onFrame((dt) => {
    for (const p of people) if (p.auto) p.update(dt);
  });
  return kitchen;
}
const ITEM = /gun|sword|weapon|rifle|pistol|torch|lantern|lamp|shield|axe|bow|staff|tool|silah|kılıç|tüfek|meşale|fener|kalkan|balta|asa/i;
const FACE = /eye|nose|visor|face|göz|burun|yüz/i;
const volume = (o) => {
  const s = new THREE.Box3().setFromObject(o, true).getSize(new THREE.Vector3());
  return s.x * s.y * s.z;
};
export { createAnimator, dressCharacter, findBones };
