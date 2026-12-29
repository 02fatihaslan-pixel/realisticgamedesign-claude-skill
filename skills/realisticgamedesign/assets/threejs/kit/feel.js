// Game feel: the answer a player gets for every action. One event should reach the eyes, the ears and the hands
// within a tenth of a second: a shake, a tiny freeze, dust, a sound, a rumble. Small amounts, always at once.
import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp as tclamp,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  positionPrevious,
  positionWorld,
  smoothstep,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import { clamp, env, makeNoise, noiseAt } from './env.js';
import { Spring } from './motion.js';

/** kind: [colour, count, size, life, speed, spread, gravity, drag, growth, glow] */
// prettier-ignore
const KINDS = {
  dust:   { color: 0x9a8566, count: 26, size: 0.075, life: 1.1, speed: 2, up: 0.55, gravity: 0.3, drag: 3, grow: 4, glow: 0 },
  smoke:  { color: 0x6d6a66, count: 10, size: 0.3, life: 2.4, speed: 0.7, up: 1.1, gravity: 0.5, drag: 1.4, grow: 3.4, glow: 0 },
  splash: { color: 0xcfe0e6, count: 22, size: 0.045, life: 0.7, speed: 2.6, up: 1.7, gravity: -9.8, drag: 0.3, grow: 0.8, glow: 0 },
  chips:  { color: 0x8a7458, count: 16, size: 0.035, life: 0.8, speed: 3.4, up: 1.2, gravity: -9.8, drag: 0.5, grow: 1, glow: 0 },
  leaves: { color: 0x7c8a35, count: 14, size: 0.07, life: 2.2, speed: 1.4, up: 1.2, gravity: -0.8, drag: 1.6, grow: 1, glow: 0 },
  spark:  { color: 0xffb255, count: 18, size: 0.018, life: 0.55, speed: 5, up: 1.6, gravity: -9.8, drag: 0.8, grow: 0.4, glow: 14, stretch: 1 },
  ember:  { color: 0xff8a35, count: 12, size: 0.014, life: 1.9, speed: 0.6, up: 1.5, gravity: 0.7, drag: 0.9, grow: 0.5, glow: 9 },
  magic:  { color: 0x8fd0ff, count: 20, size: 0.03, life: 1.1, speed: 1.6, up: 1, gravity: 0.4, drag: 2.2, grow: 0.3, glow: 7 }
};

/** One draw call for every particle in the game. Motion is worked out on the GPU; the CPU only writes births. */
function createParticles(stage, limit) {
  const g = new THREE.PlaneGeometry(2, 2),
    at = {};
  let head = 0;
  for (const k of ['pA', 'pB', 'pC', 'pD']) {
    at[k] = new THREE.InstancedBufferAttribute(new Float32Array(limit * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(k, at[k]);
  }
  at.pA.array.fill(-1e6);
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide
  });
  const A = attribute('pA', 'vec4'),
    B = attribute('pB', 'vec4'),
    C = attribute('pC', 'vec4'),
    D = attribute('pD', 'vec4');
  const vUV = varying(vec2(), 'pU'),
    vC = varying(vec4(), 'pV'),
    vS = varying(vec2(), 'pW');
  m.positionNode = Fn(() => {
    // A: birth place + time, B: velocity + life, C: colour + size, D: gravity, drag, growth, glow (negative: stretched)
    const age = env.time.sub(A.w).toVar(),
      k = age.div(B.w).toVar(),
      alive = float(k.greaterThanEqual(0).and(k.lessThan(1))),
      drag = max(D.y, 0.01);
    const fade = exp(age.mul(drag).negate()),
      p = A.xyz
        .add(B.xyz.mul(fade.oneMinus().div(drag)))
        .add(vec3(0, D.x.mul(0.5).mul(age).mul(age), 0))
        .add(
          vec3(env.wind.x, 0, env.wind.y)
            .mul(env.windStrength)
            .mul(age)
            .mul(tclamp(D.x.add(1), 0, 1))
            .mul(0.5)
        )
        .toVar();
    const q = attribute('position', 'vec3'),
      size = C.w.mul(mix(1, D.z, k)).mul(alive),
      right = cameraWorldMatrix.element(0).xyz,
      up = cameraWorldMatrix.element(1).xyz;
    const v = B.xyz.mul(fade).add(vec3(0, D.x.mul(age), 0)),
      vs = cameraViewMatrix.transformDirection(v.add(1e-4)).xy,
      dir = normalize(vs.add(1e-4)),
      long = D.w.lessThan(0);
    const off = mix(
      right.mul(q.x).add(up.mul(q.y)),
      right.mul(dir.x.mul(q.y).mul(7).sub(dir.y.mul(q.x))).add(up.mul(dir.y.mul(q.y).mul(7).add(dir.x.mul(q.x)))),
      float(long)
    );
    vUV.assign(q.xy);
    vS.assign(vec2(k, D.w.abs()));
    vC.assign(vec4(C.rgb, A.x.add(A.z).mul(3.7)));
    const o = p.add(off.mul(size)).toVar();
    positionPrevious.assign(o);
    return o;
  })();
  m.colorNode = Fn(() => {
    const r = length(vUV),
      puff = noiseAt(vUV.mul(0.05).add(vC.w)).r.mul(0.5).add(0.75),
      k = vS.x,
      hot = vS.y;
    const a = smoothstep(1, 0.15, r)
      .mul(puff)
      .mul(k.oneMinus())
      .mul(smoothstep(0, 0.08, k))
      .mul(0.26)
      .toVar();
    const lit = vC.rgb.mul(env.skyColor.add(env.sunColor.mul(0.16).mul(stage.farShadow(positionWorld)))),
      fire = vC.rgb.mul(hot).mul(k.oneMinus());
    return vec4(mix(lit.mul(a), fire.mul(smoothstep(1, 0.2, r)), hot.greaterThan(0).select(1, 0)), hot.greaterThan(0).select(0, a));
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.count = limit;
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.name = 'particles';
  mesh.userData.noMirror = true;
  stage.scene.add(mesh);
  const c = new THREE.Color(),
    R = Math.random;
  return {
    mesh,
    /** kind: one of KINDS or your own numbers; dir: where it is thrown; scale: overall strength. */
    burst(p, kind = 'dust', { dir = null, scale = 1, color = null } = {}) {
      const K = typeof kind === 'string' ? KINDS[kind] : { ...KINDS.dust, ...kind },
        n = Math.max(1, Math.round(K.count * scale));
      c.set(color ?? K.color);
      for (let i = 0; i < n; i++) {
        const o = head * 4,
          a = R() * 6.283,
          s = K.speed * (0.35 + R()) * (0.6 + 0.4 * scale),
          tone = 0.8 + R() * 0.4;
        head = (head + 1) % limit;
        at.pA.array.set([p.x + (R() - 0.5) * 0.15, p.y + R() * 0.05, p.z + (R() - 0.5) * 0.15, env.time.value + R() * 0.04], o);
        at.pB.array.set(
          [
            Math.cos(a) * s + (dir ? dir.x * K.speed * 1.5 : 0),
            K.up * s * R() + (dir ? dir.y * K.speed * 1.5 : 0),
            Math.sin(a) * s + (dir ? dir.z * K.speed * 1.5 : 0),
            K.life * (0.6 + R() * 0.7)
          ],
          o
        );
        at.pC.array.set([c.r * tone, c.g * tone, c.b * tone, K.size * (0.6 + R() * 0.8)], o);
        at.pD.array.set([K.gravity, K.drag, K.grow, K.stretch ? -K.glow : K.glow], o);
      }
      for (const k in at) at[k].needsUpdate = true;
    }
  };
}

/** Footprints, scorch marks, puddles of light: soft marks that lie on the ground and fade. */
function createMarks(stage, heightAt, limit = 48) {
  const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    A = new THREE.InstancedBufferAttribute(new Float32Array(limit * 4), 4),
    B = new THREE.InstancedBufferAttribute(new Float32Array(limit * 4), 4);
  let head = 0;
  A.array.fill(-1e6);
  g.setAttribute('mA', A);
  g.setAttribute('mB', B);
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    a = attribute('mA', 'vec4'),
    b = attribute('mB', 'vec4'),
    vP = varying(vec2(), 'mP'),
    vA = varying(float(), 'mV');
  m.positionNode = Fn(() => {
    // a: place + birth, b: direction x/z scaled to length, width, seconds until it is gone
    const q = attribute('position', 'vec3'),
      f = b.xy,
      side = vec2(f.y, f.x.negate())
        .div(max(length(f), 1e-4))
        .mul(b.z),
      age = env.time.sub(a.w);
    vP.assign(q.xz.mul(2));
    vA.assign(tclamp(age.div(b.w).oneMinus(), 0, 1).mul(smoothstep(0, 0.05, age)));
    const o = a.xyz.add(vec3(f.x.mul(q.z).add(side.x.mul(q.x)), 0.012, f.y.mul(q.z).add(side.y.mul(q.x)))).toVar();
    positionPrevious.assign(o);
    return o;
  })();
  const sole = smoothstep(1, 0.6, length(vec2(vP.x.mul(1.1), vP.y.sub(0.42).mul(1.75)))).max(
    smoothstep(1, 0.6, length(vec2(vP.x.mul(1.3), vP.y.add(0.55).mul(2.3))))
  );
  m.colorNode = vec3(0.03, 0.022, 0.015);
  m.opacityNode = sole.mul(vA).mul(0.55);
  const mesh = new THREE.Mesh(g, m);
  mesh.count = limit;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.name = 'marks';
  mesh.userData.noMirror = true;
  stage.scene.add(mesh);
  return {
    mesh,
    step(x, z, yaw, { length: L = 0.3, width: W = 0.11, life = 14 } = {}) {
      const o = head * 4;
      head = (head + 1) % limit;
      A.array.set([x, heightAt(x, z), z, env.time.value], o);
      B.array.set([-Math.sin(yaw) * L, -Math.cos(yaw) * L, W, life], o);
      A.needsUpdate = B.needsUpdate = true;
    }
  };
}

/**
 * sound: what createSound() returned (or null). comfort 0..1 scales every camera effect; offer it in the settings,
 * some players get sick from shaking. It follows the system setting "reduce motion" by default.
 */
export function createFeel(
  stage,
  {
    sound = null,
    heightAt = () => 0,
    particles = stage.quality === 'low' ? 240 : 600,
    comfort = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.2 : 1
  } = {}
) {
  const cam = stage.camera,
    n = makeNoise(41),
    parts = createParticles(stage, particles),
    marks = createMarks(stage, heightAt);
  const kick = { x: new Spring(0, 5, 0.42), y: new Spring(0, 5, 0.42), z: new Spring(0, 4.5, 0.5) },
    zoom = new Spring(0, 3.4, 0.55),
    soft = [],
    p0 = new THREE.Vector3(),
    q0 = new THREE.Quaternion(),
    e = new THREE.Euler();
  let trauma = 0,
    T = 0,
    last = performance.now(),
    freeze = 0,
    slow = null,
    base = 0,
    veil = null,
    drawn = false;

  stage.onFrame(() => {
    const now = performance.now(),
      dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    T += dt; // real time: effects keep moving while the game is frozen
    trauma = Math.max(0, trauma - dt * 1.5);
    const s = trauma * trauma * comfort;
    p0.copy(cam.position);
    q0.copy(cam.quaternion);
    base = cam.fov;
    drawn = true;
    e.set(
      (n.noise(T * 17, 1) * 0.05 + 0) * s + kick.x.to(0, dt) * comfort,
      n.noise(T * 17, 7) * 0.05 * s + kick.y.to(0, dt) * comfort,
      n.noise(T * 14, 13) * 0.07 * s + kick.z.to(0, dt) * comfort
    );
    cam.quaternion.multiply(new THREE.Quaternion().setFromEuler(e));
    cam.position.x += n.noise(T * 15, 23) * 0.09 * s;
    cam.position.y += n.noise(T * 15, 31) * 0.09 * s;
    const z = zoom.to(0, dt) * comfort;
    if (Math.abs(z) > 0.01) {
      cam.fov = base + z;
      cam.updateProjectionMatrix();
    }
    for (let i = soft.length - 1; i >= 0; i--) {
      const o = soft[i],
        k = o.s.to(0, dt);
      o.object.scale.set(o.base.x * (1 - k * 0.5), o.base.y * (1 + k), o.base.z * (1 - k * 0.5));
      if (Math.abs(k) + Math.abs(o.s.v) < 0.002) {
        o.object.scale.copy(o.base);
        soft.splice(i, 1);
      }
    }
    freeze = Math.max(0, freeze - dt);
    if (slow && (slow.t -= dt) <= 0) slow = null;
    stage.timeScale = freeze > 0 ? 0.02 : slow ? slow.scale + (1 - slow.scale) * clamp(1 - slow.t / 0.3) : 1;
  });
  stage.onAfter(() => {
    if (!drawn) return;
    cam.position.copy(p0);
    cam.quaternion.copy(q0);
    if (cam.fov !== base) {
      cam.fov = base;
      cam.updateProjectionMatrix();
    }
  }); // the game never sees the shake

  const feel = {
    particles: parts,
    marks,
    get comfort() {
      return comfort;
    },
    set comfort(v) {
      comfort = v;
    },
    /** Browsers allow sound only after a click, so it is usually set later: feel.sound = createSound(). */
    get sound() {
      return sound;
    },
    set sound(v) {
      sound = v;
    },
    /** 0.2 a footstep of a giant, 0.5 an explosion nearby, 1 the end of the world. Adds up, fades by itself. */
    shake(v = 0.4) {
      trauma = clamp(trauma + v * stage.look.feel.shake);
    },
    /** Knocks the view back like recoil: degrees up, sideways and tilted. */
    recoil(up = 1.5, side = 0, tilt = 0) {
      const k = Math.PI / 180;
      kick.x.v += up * k * 26;
      kick.y.v += side * k * 26;
      kick.z.v += tilt * k * 24;
    },
    /** Widens (+) or narrows (-) the view for a moment. */
    punch(deg = 4) {
      zoom.v += deg * 18;
    },
    /** Freezes the world for a few hundredths of a second. 0.04 light hit, 0.09 heavy hit. */
    hitStop(sec = 0.05) {
      freeze = Math.max(freeze, sec * stage.look.feel.stop);
    },
    slowMotion(scale = 0.3, sec = 0.6) {
      slow = { scale, t: sec };
    },
    /** Squash and stretch: amount < 0 squashes (landing), > 0 stretches (jump). */
    squash(object, amount = -0.3) {
      let o = soft.find((k) => k.object === object);
      if (!o) soft.push((o = { object, base: object.scale.clone(), s: new Spring(0, 5.5, 0.3) }));
      o.s.y = clamp(amount * stage.look.feel.squash, -0.7, 0.7);
      o.s.v = 0;
    },
    burst: (p, kind, o) => parts.burst(p, kind, o),
    rumble(strong = 0.5, ms = 90) {
      for (const g of navigator.getGamepads?.() || [])
        g?.vibrationActuator
          ?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.7 })
          .catch?.(() => {});
      if (matchMedia('(pointer: coarse)').matches) navigator.vibrate?.(ms * 0.4);
    },
    /** Coloured veil at the edges of the screen: red for damage, white for a flash, black for a faint. */
    flash(color = '#a01010', strength = 0.6, sec = 0.5) {
      if (!veil) {
        veil = document.createElement('div');
        veil.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;z-index:4';
        document.body.append(veil);
      }
      veil.style.background = `radial-gradient(ellipse at center,transparent 35%,${color} 115%)`;
      veil.animate([{ opacity: strength }, { opacity: 0 }], { duration: sec * 1000, easing: 'ease-out' });
    },
    /** Makes a piece of UI jump: score, icon, button. */
    pop(el, size = 1.25) {
      el.animate(
        [
          { transform: 'scale(1)' },
          { transform: `scale(${size})`, offset: 0.25 },
          { transform: 'scale(.96)', offset: 0.6 },
          { transform: 'scale(1)' }
        ],
        { duration: 320, easing: 'ease-out' }
      );
    },
    /** The whole answer to a hit in one call. power 0..1; kind: particle kind; sfx: sound name. */
    impact(p, power = 0.5, { kind = 'dust', dir = null, sfx = 'thud' } = {}) {
      const near = clamp(1.3 - p.distanceTo(cam.position) / 26);
      feel.shake(power * 0.75 * near);
      if (power > 0.25) feel.hitStop(0.025 + power * 0.06);
      parts.burst(p, kind, { dir, scale: 0.6 + power * 1.4 });
      feel.rumble(power * near, 60 + power * 120);
      sound?.play?.(sfx, { volume: (0.3 + power * 0.7) * near, position: p, camera: cam });
    },
    /** A footstep with everything that belongs to it. surface: grass, sand, wood, stone, water, snow. */
    step(p, { yaw = 0, speed = 2.6, surface = 'grass', left = false } = {}) {
      sound?.step?.(surface, speed);
      const s = (left ? -1 : 1) * 0.1,
        x = p.x + Math.cos(yaw) * s,
        z = p.z - Math.sin(yaw) * s;
      if (surface === 'sand' || surface === 'snow' || surface === 'mud') marks.step(x, z, yaw);
      if (surface === 'water') parts.burst(new THREE.Vector3(x, p.y + 0.02, z), 'splash', { scale: speed / 5 });
      else if (speed > 3.5 && surface !== 'wood' && env.wet.value < 0.3)
        parts.burst(new THREE.Vector3(x, p.y + 0.03, z), surface === 'grass' ? 'leaves' : 'dust', { scale: 0.3 });
    }
  };
  return feel;
}
