// Lamps, torches, windows: as many as you like, for the price of a few.
// Every PointLight costs every pixel, even when it is far away or off. So a handful of real lights is shared:
// they jump to the lamps that matter most right now, fading in and out. The rest still glow in the fog.
import * as THREE from 'three/webgpu';
import { clamp } from './env.js';
import { LAYER } from './lod.js';
import { Spring, Spring3 } from './motion.js';

export function createLamps(stage, { max = { low: 2, medium: 3, high: 4, ultra: 6 }[stage.quality], decay = 1.8 } = {}) {
  const lamps = [],
    here = new THREE.Vector3();
  const pool = Array.from({ length: max }, () => {
    const light = new THREE.PointLight(0xffffff, 0, 10, decay); // never hide a light: adding or removing one rebuilds every material
    stage.scene.add(light);
    return { light, lamp: null, k: 0 };
  });
  let T = 0;
  stage.onFrame((dt) => {
    T += dt;
    here.setFromMatrixPosition(stage.camera.matrixWorld);
    for (const l of lamps) {
      l.object?.getWorldPosition(l.position);
      const f = l.flicker * (0.09 * Math.sin(T * 11 + l.seed) * Math.sin(T * 7.3 + l.seed) + 0.06 * Math.sin(T * 23 + l.seed));
      l.intensity = l.power * (1 + f);
      l.score = (l.intensity * l.distance) / (1 + l.position.distanceToSquared(here) * 0.02);
    }
    const top = lamps
      .filter((l) => l.score > 0.02)
      .sort((a, b) => b.score - a.score)
      .slice(0, max);
    for (const p of pool) {
      const keep = p.lamp && top.includes(p.lamp);
      p.k = clamp(p.k + (keep ? dt : -dt) * 4);
      if (p.k === 0) {
        p.lamp = top.find((l) => !pool.some((o) => o.lamp === l)) || null;
        if (p.lamp) {
          p.light.color.copy(p.lamp.color);
          p.light.distance = p.lamp.distance;
        }
      }
      if (p.lamp) {
        p.light.position.copy(p.lamp.position);
        p.light.intensity = p.lamp.intensity * p.k;
      } else p.light.intensity = 0;
    }
  });
  return {
    lamps,
    pool,
    /**
     * position or object: where it hangs (an object is followed). power: brightness, change it any time.
     * flicker: 0 electric, 1 flame. glow: how much it lights up the air around it.
     */
    add({ position = new THREE.Vector3(), object = null, color = 0xffb066, power = 10, distance = 16, flicker = 0, glow = 1 } = {}) {
      const l = {
        position: position.clone(),
        object,
        color: new THREE.Color(color),
        power,
        intensity: power,
        distance,
        flicker,
        seed: lamps.length * 7.1,
        visible: true,
        score: 0,
        getWorldPosition: (v) => v.copy(l.position)
      };
      lamps.push(l);
      if (glow) stage.glow(l, glow);
      return l;
    }
  };
}

/**
 * The flashlight in the player's hand: a spot light with shadows and a visible beam. It hangs a little behind every turn of the head,
 * which is what makes it feel held instead of glued to the camera. Make it before warmup(); toggle() dims it, it is never removed.
 * Its light falls off slower than in nature: a face at arm's length does not burn out and the end of the corridor still gets some.
 * offset: right, up and forward from the eye.
 */
export function createTorch(
  stage,
  { color = 0xfff3e2, power = 18, distance = 28, angle = 0.44, beam = 1, offset = [0.24, -0.28, 0.05], shadow = 1024, on = true } = {}
) {
  const light = new THREE.SpotLight(color, 0, distance, angle, 0.7, 1.25),
    aim = new Spring3(new THREE.Vector3(0, 0, -1), 3.4, 0.75),
    level = new Spring(0, 6, 0.6),
    eye = new THREE.Vector3(),
    dir = new THREE.Vector3(),
    side = new THREE.Vector3(),
    up = new THREE.Vector3();
  light.castShadow = true;
  light.shadow.mapSize.set(shadow, shadow);
  light.shadow.camera.near = 0.2;
  light.shadow.bias = -0.0006;
  light.shadow.normalBias = 0.02;
  light.shadow.radius = 2;
  light.shadow.camera.layers.enable(LAYER.cascade); // people and trees throw their shadow from a simple mesh that lives there
  stage.scene.add(light, light.target);
  if (beam) stage.glow(light, beam, 1.2);
  let first = true;
  const torch = {
    light,
    on,
    power,
    /** 0..1: a failing battery, a loose contact. */
    contact: 1,
    toggle(v = !torch.on) {
      torch.on = v;
    }
  };
  stage.onFrame((dt) => {
    const cam = stage.camera;
    cam.updateMatrixWorld();
    cam.matrixWorld.extractBasis(side, up, dir);
    dir.negate();
    eye.setFromMatrixPosition(cam.matrixWorld);
    if (first) aim.jump(dir);
    first = false;
    const d = aim.to(dir, dt);
    light.position.copy(eye).addScaledVector(side, offset[0]).addScaledVector(up, offset[1]).addScaledVector(dir, offset[2]);
    light.target.position.copy(light.position).addScaledVector(d, 6);
    light.target.updateMatrixWorld();
    light.intensity = Math.max(0, level.to(torch.on ? torch.power * torch.contact : 0, dt));
  });
  return torch;
}
