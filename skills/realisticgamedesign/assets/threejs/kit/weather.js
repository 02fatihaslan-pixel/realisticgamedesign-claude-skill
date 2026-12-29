// Rain: streaks falling in a box around the camera plus rings where they land. When it starts, the sky closes, the
// wind picks up and env.wet rises, so ground, stone, leaves and water all look wet at the same time.
import * as THREE from 'three/webgpu';
import {
  Fn,
  cross,
  float,
  fract,
  hash,
  instanceIndex,
  mod,
  normalize,
  positionPrevious,
  smoothstep,
  attribute,
  varying,
  vec2,
  vec3
} from 'three/tsl';
import { env, clamp, lerp } from './env.js';

export function createRain(
  stage,
  terrain = null,
  {
    count = stage.quality === 'low' ? 3500 : 11000,
    box = 34,
    tall = 18,
    speed = 19,
    length = 0.75,
    width = 0.0075,
    splashes = stage.quality === 'low' ? 250 : 900,
    sky = 0.92
  } = {}
) {
  let dry = null,
    cover = 0,
    shown = 0;
  const amount = { value: 0, target: 0 },
    U = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const r = (k) => hash(instanceIndex.add(k * 100003 + 17)),
    a = varying(float(), 'rA');
  U.positionNode = Fn(() => {
    const p = attribute('position', 'vec3'),
      v = normalize(vec3(env.wind.x.mul(env.windStrength).mul(0.42), -1, env.wind.y.mul(env.windStrength).mul(0.42)));
    const fall = env.time.mul(speed).mul(r(4).mul(0.35).add(0.85)),
      home = vec3(r(1).mul(box), r(2).mul(tall), r(3).mul(box)).add(v.mul(fall));
    const q = mod(home.sub(env.center), vec3(box, tall, box))
        .sub(vec3(box / 2, tall / 2, box / 2))
        .add(env.center)
        .toVar(),
      to = env.center.sub(q),
      d = to.length();
    const side = normalize(cross(v, to)),
      o = q.add(v.mul(p.y.mul(-length))).add(side.mul(p.x.mul(width).mul(d.mul(0.05).add(0.8))));
    a.assign(
      smoothstep(0.6, 2.2, d)
        .mul(smoothstep(box * 0.5, box * 0.3, d))
        .mul(p.y.oneMinus().mul(0.8).add(0.2))
    );
    positionPrevious.assign(o);
    return o;
  })();
  U.colorNode = env.skyColor.mul(1.5).add(env.sunColor.mul(0.12)).add(0.015);
  U.opacityNode = a.mul(0.3);
  const drops = new THREE.Mesh(quad, U);
  drops.frustumCulled = false;
  drops.count = count;
  drops.visible = false;
  drops.renderOrder = 5;
  drops.name = 'rain';
  stage.scene.add(drops);
  let rings = null;
  if (terrain) {
    const M = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }),
      uvv = varying(vec2(), 'rU'),
      life = varying(float(), 'rL'),
      S = 20;
    M.positionNode = Fn(() => {
      const p = attribute('position', 'vec3'),
        t = env.time.mul(2.6).add(r(9)),
        n = t.floor(),
        l = fract(t),
        j = (k) => hash(instanceIndex.add(n.toUint().mul(7919)).add(k * 5003));
      const xz = env.center.xz.add(vec2(j(1), j(2)).sub(0.5).mul(S)),
        f = terrain.fieldAt(xz),
        y = terrain.water === null ? f.x : f.x.max(terrain.water),
        k = l.mul(0.1).add(0.015);
      uvv.assign(vec2(p.x, p.y.mul(2).sub(1)));
      life.assign(l);
      const o = vec3(xz.x.add(p.x.mul(k)), y.add(0.025), xz.y.add(p.y.mul(2).sub(1).mul(k)));
      positionPrevious.assign(o);
      return o;
    })();
    const d = uvv.length();
    M.colorNode = env.skyColor.mul(2).add(env.sunColor.mul(0.15));
    M.opacityNode = smoothstep(0.55, 0.8, d)
      .mul(smoothstep(1, 0.85, d))
      .mul(life.oneMinus())
      .mul(0.55);
    M.side = THREE.DoubleSide;
    rings = new THREE.Mesh(quad, M);
    rings.count = splashes;
    rings.frustumCulled = false;
    rings.visible = false;
    rings.name = 'rain-rings';
    stage.scene.add(rings);
  }
  return {
    /** v: 0-1. The ground gets wet slowly and dries even more slowly. sky (an option above): cloud cover while it rains, null leaves the sky alone. */
    set(v) {
      amount.target = clamp(v);
      if (v > 0 && !dry) dry = { clouds: stage.state.clouds, fog: stage.state.fog, wind: env.windStrength.value };
      return this;
    },
    update(dt) {
      amount.value += (amount.target - amount.value) * Math.min(1, dt * 0.8);
      const v = amount.value,
        on = v > 0.01;
      drops.visible = on;
      drops.count = Math.max(1, (count * v) | 0);
      if (rings) {
        rings.visible = on;
        rings.count = Math.max(1, (splashes * v) | 0);
      }
      if (sky !== null && dry) {
        cover += (Math.min(1, amount.target * 1.4) - cover) * (1 - Math.exp(-dt * 0.7));
        if (Math.abs(cover - shown) > 0.004) {
          shown = cover;
          env.windStrength.value = lerp(dry.wind, Math.max(dry.wind, 0.75), cover);
          stage.set({ clouds: lerp(dry.clouds, Math.max(dry.clouds, sky), cover), fog: lerp(dry.fog, Math.max(dry.fog, 0.5), cover) });
        }
        if (!amount.target && cover < 0.004) {
          dry = null;
          cover = shown = 0;
        }
      }
      env.wet.value += (amount.target - env.wet.value) * Math.min(1, dt * (amount.target > env.wet.value ? 0.25 : 0.05));
    },
    amount,
    drops,
    rings
  };
}
