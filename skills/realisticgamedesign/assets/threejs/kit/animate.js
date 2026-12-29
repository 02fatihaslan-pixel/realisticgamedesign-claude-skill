// Procedural animation for any humanoid skeleton: idle, walk, run, jump, landing, sitting, waving, looking around and
// blinking, with feet that stay where they land and follow the ground. No clips needed. Bones are found by name
// (Mixamo, Unreal, VRM, Rigify and most others), so it also drives models that were rigged somewhere else.
import * as THREE from 'three/webgpu';
import { clamp, lerp, makeNoise, smooth } from './env.js';
import { Spring } from './motion.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V(1, 0, 0);
const Y = V(0, 1, 0);
const Z = V(0, 0, 1);

// --- Which bone is which? ------------------------------------------------------------------------------
const PARTS = [
  ['hips', /^(hips?|pelvis|root ?hips|c hips)$/],
  ['neck', /^(neck|neck ?0?1|c neck)$/],
  ['head', /^(head|c head)$/],
  ['eye', /^(eye|eyeball)$/],
  ['clavicle', /^(shoulder|clavicle|collar)$/],
  ['foreArm', /^(fore ?arm|lower ?arm|arm ?lower|elbow)$/],
  ['arm', /^(arm|upper ?arm|arm ?upper)$/],
  ['hand', /^(hand|wrist)$/],
  ['shin', /^(leg|lower ?leg|leg ?lower|calf|shin|knee)$/],
  ['thigh', /^(up ?leg|upper ?leg|leg ?upper|thigh)$/],
  ['foot', /^(foot|ankle)$/],
  ['toe', /^(toe ?base|toes?|ball)$/]
];

/** Finds the bones of a humanoid. Returns { hips, spine: [], neck, head, L: { thigh, shin ... }, R: { ... } } */
export function findBones(root) {
  const map = { spine: [], L: { fingers: [] }, R: { fingers: [] }, extra: {} };
  root.traverse((o) => {
    if (!o.isBone) return;
    let n = o.name
      .replace(/^.*[:|]/, '')
      .replace(/^(mixamorig\d*|DEF|ORG|J_Bip|Bip0?0?1|CC_Base|bn|jnt)[-_ ]*/i, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_\-.]+/g, ' ')
      .toLowerCase()
      .trim();
    let side = null;
    if (/(^|\s)(l|left)(\s|$)/.test(n)) side = 'L';
    else if (/(^|\s)(r|right)(\s|$)/.test(n)) side = 'R';
    n = n
      .replace(/(^|\s)(l|left|r|right)(?=\s|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (/^(spine|chest|upper ?chest|spine ?\d+|c spine|c chest|c upper chest)$/.test(n) && !side) return void map.spine.push(o);
    const part = PARTS.find(([, words]) => words.test(n))?.[0];
    if (!part) {
      if (side && /(index|middle|ring|pinky|little|thumb|finger)/.test(n))
        map[side].fingers.push({ bone: o, thumb: /thumb/.test(n), level: +(n.match(/\d+/)?.[0] ?? 1) });
      else map.extra[o.name] = o;
      return;
    }
    if (side) map[side][part] ??= o;
    else map[part] ??= o;
  });
  const need = ['thigh', 'shin', 'foot', 'arm', 'foreArm'];
  map.ok = !!(map.hips && map.head && need.every((k) => map.L[k] && map.R[k]));
  return map;
}

/** Turns a direction and a hint for "forward" into a rotation. */
function frame(dir, hint, out = new THREE.Quaternion()) {
  const y = dir.clone().normalize();
  const x = hint.clone().cross(y);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  x.normalize();
  const z = x.clone().cross(y);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/**
 * model: the object that holds the skeleton; it must look towards +z in its own space (glTF and Mixamo do).
 * heightAt(x, z): the ground in world space. The model's own position is the point on the ground below the hips.
 */
export function createAnimator(model, { heightAt = null, seed = 1, armSpread = 0.16, energy = 1 } = {}) {
  model.updateMatrixWorld(true);
  const B = findBones(model);
  if (!B.ok) throw new Error('No humanoid skeleton found in ' + (model.name || 'this model'));
  const noise = makeNoise(seed * 31 + 7).noise;
  const inv = model.matrixWorld.clone().invert();
  const scale = model.getWorldScale(V()).y;

  // Rest pose in the space of the model. Everything below is written as "how far from rest", so the way a rig orients
  // its bones does not matter.
  const rest = new Map();
  const order = [];
  model.traverse((o) => {
    if (!o.isBone) return;
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const p = V();
    const q = new THREE.Quaternion();
    m.decompose(p, q, V());
    rest.set(o, { p, q, local: o.position.clone(), turn: new THREE.Quaternion(), pos: V() });
    order.push(o);
  });
  const at = (b) => rest.get(b).p;
  const IDENTITY = new THREE.Quaternion();
  const parentTurn = (b) => rest.get(b.parent)?.turn ?? IDENTITY;
  const q1 = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const v1 = V();

  /** Sets a bone's rotation away from rest, as seen from the model. */
  const turnTo = (b, q) => rest.get(b).turn.copy(q);
  /** Adds a rotation (pitch, yaw, roll) on top of what the parent does. */
  const bend = (b, x, y, z) => turnTo(b, q1.copy(parentTurn(b)).multiply(q2.setFromEuler(new THREE.Euler(x, y, z, 'YXZ'))));
  const place = (b) => {
    // where the joint is now
    const r = rest.get(b);
    const up = rest.get(b.parent);
    if (up && !posed.has(b.parent)) {
      // a helper bone in between just follows its own parent
      place(b.parent);
      up.turn.copy(parentTurn(b.parent));
    }
    return up ? r.pos.copy(r.p).sub(up.p).applyQuaternion(up.turn).add(up.pos) : r.pos;
  };

  const side = {};
  for (const s of ['L', 'R']) {
    const b = B[s];
    const hip = at(b.thigh);
    const knee = at(b.shin);
    const ankle = at(b.foot);
    const toe = b.toe ? at(b.toe) : ankle.clone().add(V(0, -ankle.y * 0.7, 0.13));
    const shoulder = at(b.arm);
    const elbow = at(b.foreArm);
    const wrist = b.hand ? at(b.hand) : elbow.clone().add(elbow.clone().sub(shoulder));
    side[s] = {
      ...b,
      sign: Math.sign(hip.x) || (s === 'L' ? 1 : -1),
      hipRest: hip,
      l1: hip.distanceTo(knee),
      l2: knee.distanceTo(ankle),
      ankleHeight: ankle.y,
      ball: V(0, toe.y - ankle.y, toe.z - ankle.z),
      heel: V(0, -ankle.y, -0.35 * (toe.z - ankle.z)),
      thighQ: frame(knee.clone().sub(hip), Z).invert(),
      shinQ: frame(ankle.clone().sub(knee), Z).invert(),
      armQ: frame(elbow.clone().sub(shoulder), Z).invert(),
      foreQ: frame(wrist.clone().sub(elbow), Z).invert(),
      planted: true,
      pos: V(),
      yaw: 0,
      from: V(),
      fromYaw: 0,
      t: 1,
      lift: 0,
      pitch: 0,
      home: V(hip.x * 1.08, 0, 0)
    };
  }
  const legLength = side.L.l1 + side.L.l2;
  const hipHeight = at(B.hips).y;
  const root = V();
  const last = V();
  const vel = V();
  const now = V();
  const local = V();
  const home = V();
  const ahead = V();
  const speedUp = V();
  const face = new Spring(0, 3.2, 1);
  const drop = new Spring(0, 2.4, 0.5);
  const lean = new Spring(0, 1.6, 0.8);
  const bank = new Spring(0, 1.8, 0.9);
  const headYaw = new Spring(0, 1.7, 0.95);
  const headPitch = new Spring(0, 1.7, 0.95);
  const packs = Object.entries(B.extra)
    .filter(([n]) => /pack|bag|cape|cloak|tail|scarf|hair|pony/i.test(n))
    .map(([n, bone]) => ({
      bone,
      soft: /scarf|cape|cloak|tail|hair|pony/i.test(n),
      x: new Spring(0, /pack|bag/i.test(n) ? 3.6 : 1.7, 0.35),
      z: new Spring(0, /pack|bag/i.test(n) ? 3.6 : 1.5, 0.35)
    }));
  const morphs = [];
  model.traverse((o) => {
    if (o.morphTargetDictionary && 'blink' in o.morphTargetDictionary) morphs.push([o, o.morphTargetDictionary.blink]);
  });

  let T = seed * 7.3,
    phase = 0,
    move = 0,
    runK = 0,
    air = 0,
    started = false,
    blinkAt = 1 + (seed % 3),
    blink = 0,
    glance = [0, 0],
    glanceAt = 2,
    wave = 0,
    waveGoal = 0,
    sit = 0,
    bodyY = 0;
  const a = {
    bones: B,
    feet: side,
    state: { speed: 0, phase: 0, moving: 0 },
    /** What the character does: grounded, sit (0..1), look (world position or null). Change them any time. */
    grounded: true,
    sitting: false,
    look: null,
    onStep: null,
    wave(sec = 2.4) {
      waveGoal = sec;
    },
    /** Call it when the character lands, with the falling speed. */
    land(speed = 3) {
      drop.v -= Math.min(2.6, speed * 0.32);
    },
    teleport() {
      started = false;
    },

    update(dt) {
      dt = Math.min(dt, 0.05);
      if (dt <= 0) return;
      T += dt;
      model.getWorldPosition(root);
      const e = model.matrixWorld.elements;
      const yaw = Math.atan2(e[8], e[10]);
      if (!started || root.distanceTo(last) > 3) {
        last.copy(root);
        vel.set(0, 0, 0);
        face.y = face.p = yaw;
        started = true;
        for (const s of Object.values(side)) {
          s.pos.copy(s.home).multiplyScalar(scale).applyAxisAngle(Y, yaw).add(root);
          s.pos.y = ground(s.pos, root.y);
          s.yaw = yaw + s.sign * 0.12;
          s.planted = true;
          s.t = 1;
        }
      }
      now.copy(root).sub(last).divideScalar(dt);
      last.copy(root);
      const climb = now.y;
      now.y = 0;
      if (now.length() > 20) now.set(0, 0, 0);
      speedUp.copy(now).sub(vel).divideScalar(dt).clampLength(0, 14);
      vel.lerp(now, 1 - Math.exp(-dt * 14));
      const speed = vel.length() / scale;
      local.copy(vel).applyAxisAngle(Y, -yaw); // x: to the left, z: ahead
      const dir = speed > 0.05 ? local.clone().normalize() : Z.clone();
      a.state.speed = speed;

      const walking = speed > 0.12 && a.grounded && !a.sitting;
      move += ((walking ? smooth(0.05, 0.7, speed) : 0) - move) * (1 - Math.exp(-dt * 9));
      runK += (smooth(2.1, 3.4, speed) - runK) * (1 - Math.exp(-dt * 6));
      air += ((a.grounded ? 0 : 1) - air) * (1 - Math.exp(-dt * (a.grounded ? 16 : 10)));
      sit += ((a.sitting ? 1 : 0) - sit) * (1 - Math.exp(-dt * 5));
      a.state.moving = move;

      // --- Gait: a cycle is two steps. A foot on the ground does not move, the body travels over it ------------
      const tall = legLength / 0.86;
      const cycle = lerp(0.72 + 0.46 * speed, 1.25 + 0.44 * speed, runK) * tall;
      const duty = lerp(0.62, 0.36, runK);
      const freq = Math.max(speed / Math.max(cycle, 0.2), 0.75);
      if (walking) phase = (phase + freq * dt) % 1;
      a.state.phase = phase;
      let nearest = 0;
      for (const [k, s] of Object.entries(side)) {
        const p = (phase + (k === 'L' ? 0 : 0.5)) % 1;
        home.copy(s.home).multiplyScalar(scale).applyAxisAngle(Y, yaw).add(root);
        if (walking) {
          if (p < duty) {
            if (!s.planted) {
              s.planted = true;
              s.pos.y = ground(s.pos, root.y);
              a.onStep?.(s.pos, speed, k === 'L');
            }
            s.t = p / duty;
          } else {
            if (s.planted) {
              s.planted = false;
              s.from.copy(s.pos);
              s.fromYaw = s.yaw;
            }
            const t = (p - duty) / (1 - duty);
            const until = (1 - p) / freq;
            ahead.copy(home).addScaledVector(vel, until + (duty * lerp(0.5, 0.36, runK)) / freq); // a runner lands close to the body and pushes off far behind it
            const narrow = v1
              .set(-s.home.x * 0.45 * scale * lerp(0.7, 1, runK), 0, 0)
              .applyAxisAngle(Y, yaw)
              .multiplyScalar(Math.abs(dir.z)); // walking feet land almost in one line
            ahead.add(narrow);
            const k2 = smooth(0, 1, t);
            s.pos.lerpVectors(s.from, ahead, k2);
            s.pos.y = lerp(s.from.y, ground(ahead, root.y), k2);
            s.lift = Math.sin(Math.PI * Math.min(1, t * 1.08)) * lerp(0.075, 0.2, runK) * scale;
            s.yaw = turn(s.fromYaw, yaw + s.sign * 0.09, k2);
            s.t = t;
          }
        } else if (a.grounded) {
          // standing: take a small step when the foot is no longer where it belongs
          const off = Math.hypot(home.x - s.pos.x, home.z - s.pos.z) / scale;
          const twist = Math.abs(wrap(yaw + s.sign * 0.16 - s.yaw));
          const other = side[k === 'L' ? 'R' : 'L'];
          if (s.planted && other.planted && (off > 0.13 || twist > 0.6)) {
            s.planted = false;
            s.from.copy(s.pos);
            s.fromYaw = s.yaw;
            s.t = 0;
          }
          if (!s.planted) {
            s.t = Math.min(1, (s.t > 0.999 ? 0 : s.t) + dt / 0.3);
            const k2 = smooth(0, 1, s.t);
            s.pos.lerpVectors(s.from, home, k2);
            s.pos.y = lerp(s.from.y, ground(home, root.y), k2);
            s.lift = Math.sin(Math.PI * s.t) * 0.06 * scale;
            s.yaw = turn(s.fromYaw, yaw + s.sign * 0.16, k2);
            if (s.t >= 1) {
              s.planted = true;
              s.lift = 0;
              a.onStep?.(s.pos, 0.6, k === 'L');
            }
          }
        } else {
          s.pos.copy(home);
          s.pos.y = root.y;
          s.yaw = yaw + s.sign * 0.12;
          s.from.copy(s.pos);
          s.fromYaw = s.yaw;
          s.planted = false;
          s.t = 0;
        } // in the air the feet travel with the body
        if (s.planted) s.lift = 0;
        // Heel strikes first, then the sole, then the heel rises and the toes push off
        const strike = lerp(0.3, 0.06, runK);
        const push = lerp(-0.72, -0.95, runK);
        const want = !walking
          ? 0
          : s.planted
            ? s.t < 0.18
              ? strike * (1 - s.t / 0.18)
              : s.t > 0.55
                ? push * smooth(0.55, 1, s.t)
                : 0
            : lerp(
                push * (1 - smooth(0, 0.55, s.t)) - runK * 0.5 * Math.sin(Math.PI * Math.min(1, s.t * 1.3)),
                strike,
                smooth(0.5, 1, s.t)
              );
        s.pitch += (want * move * Math.sign(dir.z || 1) - s.pitch) * (1 - Math.exp(-dt * 26));
        nearest += s.pos.y * 0.5;
      }

      // --- Hips: they carry the walk ---------------------------------------------------------------------------
      const w = phase * Math.PI * 2;
      const breathe = Math.sin(T * 1.45);
      const idle = 1 - move;
      const amount = Math.min(1, speed / lerp(1.5, 4, runK)) * move * energy;
      const bob = lerp(-0.021 * Math.cos(2 * w), -0.042 * Math.cos(2 * w - 2.1), runK) * amount;
      const sway = lerp(0.026, 0.012, runK) * Math.sin(w) * amount + noise(T * 0.16, 3) * 0.022 * idle;
      const crouch = lerp(0.012, 0.055, runK) * amount + 0.004 * idle;
      lean.to(
        clamp(
          (local.z > 0 ? 1 : -1) * lerp(0.05, 0.27, runK) * amount +
            clamp(speedUp.dot(v1.set(0, 0, 1).applyAxisAngle(Y, yaw)) * 0.012, -0.12, 0.16) * move,
          -0.2,
          0.4
        ),
        dt
      );
      const turning = wrap(yaw - face.y) / Math.max(dt, 1e-3);
      face.y = yaw;
      bank.to(clamp(-turning * speed * 0.011, -0.22, 0.22), dt);
      drop.to(0, dt);
      const hips = rest.get(B.hips);
      const stand = nearest - root.y;
      bodyY += (clamp(stand, -0.45 * scale, 0.35 * scale) - bodyY) * (1 - Math.exp(-dt * 12)); // on a slope the hips follow the feet
      const base = V(sway, hipHeight - crouch + bob + clamp(drop.y, -0.32, 0.05) + (bodyY / scale) * (1 - air), 0);
      base.lerp(V(0, hipHeight - air * 0.02, 0), air).lerp(V(0, legLength * 0.52 + 0.1, -0.12), sit);
      hips.pos.copy(base);
      const pelvisYaw = -lerp(0.1, 0.15, runK) * Math.cos(w) * amount * Math.sign(dir.z || 1);
      const roll = lerp(0.055, 0.04, runK) * Math.sin(w) * amount + noise(T * 0.13, 9) * 0.03 * idle;
      turnTo(B.hips, q2.setFromEuler(new THREE.Euler(lean.y * 0.4 - air * 0.06 - sit * 0.12, pelvisYaw, roll + bank.y * 0.6, 'YXZ')));

      // --- Spine: turns against the hips, breathes, leans into acceleration ----------------------------------------
      const n = Math.max(1, B.spine.length);
      const chestYaw = (-pelvisYaw * 2.1 + noise(T * 0.11, 21) * 0.05 * idle) / n;
      B.spine.forEach((b, i) => {
        place(b);
        bend(
          b,
          (lean.y * 0.75 + breathe * 0.011 * (i ? 1 : 0) + sit * 0.16 + air * 0.08 - clamp(drop.y, -0.3, 0) * 0.9) / n,
          chestYaw,
          (-roll * 1.25 + bank.y * 0.25) / n
        );
      });

      // --- Head: stays level, looks where something happens -----------------------------------------------------------
      let wantYaw = 0;
      let wantPitch = 0;
      const chest = B.spine.at(-1) ?? B.hips;
      if (a.look) {
        const eye = place(B.head);
        const t = v1.copy(a.look).sub(root).applyAxisAngle(Y, -yaw).divideScalar(scale).sub(eye);
        wantYaw = Math.atan2(t.x, t.z);
        wantPitch = -Math.atan2(t.y - 0.1, Math.hypot(t.x, t.z));
        if (Math.abs(wantYaw) > 1.9) wantYaw = wantPitch = 0; // behind the back: do not twist the neck
      } else {
        glanceAt -= dt;
        if (glanceAt < 0) {
          glanceAt = 1.6 + Math.random() * 4;
          glance = Math.random() < 0.4 ? [0, 0] : [(Math.random() - 0.5) * 1.1, (Math.random() - 0.6) * 0.25];
        }
        wantYaw = glance[0] * (1 - 0.7 * move);
        wantPitch = glance[1] * (1 - 0.7 * move) + 0.03 * move;
      }
      headYaw.to(clamp(wantYaw, -1.25, 1.25), dt);
      headPitch.to(clamp(wantPitch, -0.6, 0.55), dt);
      const level = new THREE.Euler().setFromQuaternion(rest.get(chest).turn, 'YXZ');
      const share = B.neck ? 0.4 : 0;
      if (B.neck) {
        place(B.neck);
        bend(B.neck, headPitch.y * share - level.x * 0.35, headYaw.y * share - level.y * 0.4, -level.z * 0.4);
      }
      place(B.head);
      bend(
        B.head,
        headPitch.y * (1 - share) - level.x * 0.5 + breathe * 0.004,
        headYaw.y * (1 - share) - level.y * 0.5,
        -level.z * 0.5 + noise(T * 0.2, 40) * 0.02
      );
      for (const s of ['L', 'R'])
        if (B[s].eye) {
          place(B[s].eye);
          bend(B[s].eye, clamp(wantPitch - headPitch.y, -0.35, 0.35), clamp(wantYaw - headYaw.y, -0.5, 0.5) + noise(T * 2.3, 50) * 0.02, 0);
        } // the eyes arrive before the head

      // --- Arms -----------------------------------------------------------------------------------------------------
      wave += ((waveGoal > 0 ? 1 : 0) - wave) * (1 - Math.exp(-dt * 7));
      waveGoal -= dt;
      const trunk = rest.get(chest).turn;
      for (const [k, s] of Object.entries(side)) {
        if (s.clavicle) {
          place(s.clavicle);
          bend(s.clavicle, 0, 0, s.sign * (0.02 * breathe * idle + 0.1 * air + (k === 'R' ? 0.18 * wave : 0)));
        }
        const swing = (k === 'L' ? 1 : -1) * Math.cos(w) * amount; // opposite to the leg of the same side
        const back = lerp(0.42, 0.78, runK) * swing - 0.06 * idle + lean.y * 0.4;
        const flex = lerp(0.22 - 0.16 * swing, 1.55 - 0.28 * swing, runK * amount) + 0.12 * idle + noise(T * 0.17, s.sign * 5) * 0.04;
        const out = armSpread + 0.03 * idle + 0.55 * air - 0.05 * runK;
        const d = V(s.sign * Math.sin(out), -Math.cos(out) * Math.cos(back), -Math.cos(out) * Math.sin(back)).normalize();
        const inward = lerp(0.12, 0.42, runK);
        const f = V(-s.sign * inward * Math.sin(flex), -Math.cos(flex - back), Math.sin(flex - back)).normalize();
        if (sit > 0.01) {
          d.lerp(V(s.sign * 0.3, -0.86, 0.36), sit).normalize();
          f.lerp(V(-s.sign * 0.12, -0.46, 0.88), sit).normalize();
        }
        if (k === 'R' && wave > 0.01) {
          d.lerp(V(s.sign * 0.86, 0.22, 0.34), wave).normalize();
          f.lerp(V(s.sign * (0.2 + 0.42 * Math.sin(T * 9.5)), 0.95, 0.16), wave).normalize();
        }
        d.applyQuaternion(trunk);
        f.applyQuaternion(trunk);
        const hint = v1.set(0, 0, 1).applyQuaternion(trunk);
        place(s.arm);
        turnTo(s.arm, frame(d, hint).multiply(s.armQ));
        place(s.foreArm);
        turnTo(s.foreArm, frame(f, hint).multiply(s.foreQ));
        if (s.hand) {
          place(s.hand);
          bend(
            s.hand,
            0,
            0,
            s.sign * (0.06 + 0.1 * noise(T * 0.23, s.sign * 11) - (k === 'R' ? 0.25 * wave * Math.sin(T * 9.5 - 0.7) : 0))
          );
        }
        const curl = lerp(0.34, 0.85, runK * amount) * (k === 'R' ? 1 - wave : 1);
        for (const g of s.fingers) {
          place(g.bone);
          const palm = g.thumb ? 0.35 : 1;
          q2.setFromAxisAngle(palmAxis(s), -s.sign * curl * palm);
          turnTo(g.bone, q1.copy(parentTurn(g.bone)).multiply(q2));
        }
      }

      // --- Legs: two-bone IK down to feet that know the ground ------------------------------------------------------------
      for (const s of Object.values(side)) {
        place(s.thigh);
        const hip = rest.get(s.thigh).pos;
        const fy = wrap(s.yaw - yaw) * (1 - air) * (1 - sit);
        const slope = heightAt && s.planted ? tilt(s) : null;
        // The foot turns around the heel or the ball, so the part that carries weight never slides
        const q = q2.setFromEuler(new THREE.Euler(-s.pitch, fy, 0, 'YXZ'));
        const pivot = s.pitch > 0 ? s.heel : s.ball;
        const foot = v1.copy(s.pos).sub(root).applyAxisAngle(Y, -yaw).divideScalar(scale);
        foot.y += s.lift / scale + s.ankleHeight;
        foot.add(V().copy(pivot).applyAxisAngle(Y, fy)).sub(V().copy(pivot).applyQuaternion(q));
        if (air > 0.01)
          foot.lerp(
            V(
              s.home.x * 0.9,
              hip.y - legLength * lerp(0.8, 0.93, smooth(2, -4, climb)) + (s.sign > 0 ? 0.09 : 0),
              (s.sign > 0 ? 0.16 : -0.2) + dir.z * 0.04
            ),
            air
          );
        if (sit > 0.01) foot.lerp(V(s.home.x * 1.25, s.ankleHeight, legLength * 0.5), sit);
        const reach = foot.clone().sub(hip);
        const far = (s.l1 + s.l2) * 0.9985;
        let len = reach.length();
        if (len > far) {
          reach.multiplyScalar(far / len);
          len = far;
        }
        const bendAt = Math.acos(clamp((s.l1 * s.l1 + len * len - s.l2 * s.l2) / (2 * s.l1 * len), -1, 1));
        const forward = V(s.sign * 0.1 + Math.sin(fy) * 0.6, 0, 1).applyQuaternion(rest.get(B.hips).turn);
        const axis = forward.clone().cross(reach).normalize(); // the knee bends in the plane of leg and foot
        const thigh = reach.clone().normalize().applyAxisAngle(axis, -bendAt);
        const knee = hip.clone().addScaledVector(thigh, s.l1);
        const shin = hip.clone().add(reach).sub(knee).normalize();
        turnTo(s.thigh, frame(thigh, forward).multiply(s.thighQ));
        place(s.shin);
        turnTo(s.shin, frame(shin, forward).multiply(s.shinQ));
        const flat = q1.setFromEuler(new THREE.Euler(-s.pitch + air * 0.5, fy, 0, 'YXZ'));
        if (slope) flat.premultiply(slope);
        place(s.foot);
        turnTo(s.foot, flat);
        if (s.toe) {
          place(s.toe);
          bend(s.toe, s.pitch < 0 ? Math.max(s.pitch, -0.8) * (s.planted ? 1 : 0.35) : 0, 0, 0);
        }
      }

      // --- Things that hang on the body lag behind ---------------------------------------------------------------------------
      const push = speedUp.clone().applyAxisAngle(Y, -yaw);
      const shake = Math.cos(2 * w - 1.6) * lerp(0.5, 1.5, runK) * amount;
      for (const p of packs) {
        place(p.bone);
        const breeze = p.soft ? noise(T * 0.9, 70) * 0.12 + 0.05 : 0;
        p.x.to(clamp(push.z * 0.012 + local.z * (p.soft ? 0.055 : 0) + shake * (p.soft ? 0.05 : 0.022), -0.6, 0.7) + breeze, dt);
        p.z.to(clamp(push.x * -0.012 - turning * (p.soft ? 0.05 : 0.012), -0.5, 0.5), dt);
        bend(p.bone, p.x.y, 0, p.z.y);
      }

      // --- Write the pose: rotation relative to the parent ------------------------------------------------------------------------
      for (const b of order) {
        const r = rest.get(b);
        const up = rest.get(b.parent);
        if (!posed.has(b)) r.turn.copy(up ? up.turn : IDENTITY);
        if (up) b.quaternion.copy(q1.copy(up.turn).multiply(up.q).invert()).multiply(q2.copy(r.turn).multiply(r.q));
        else b.quaternion.copy(inverseParent(b)).multiply(q2.copy(r.turn).multiply(r.q));
      }
      if (rest.get(B.hips.parent))
        B.hips.position
          .copy(rest.get(B.hips).pos)
          .sub(rest.get(B.hips.parent).p)
          .applyQuaternion(q1.copy(rest.get(B.hips.parent).q).invert());
      else B.hips.position.copy(rest.get(B.hips).pos).applyMatrix4(hipsParent);

      blinkAt -= dt;
      if (blinkAt < 0) {
        blinkAt = Math.random() < 0.15 ? 0.18 : 1.8 + Math.random() * 4;
        blink = 1;
      }
      blink = Math.max(0, blink - dt / 0.16);
      for (const [o, i] of morphs) o.morphTargetInfluences[i] = Math.sin(Math.PI * blink);
    }
  };

  const wrap = (r) => Math.atan2(Math.sin(r), Math.cos(r));
  const turn = (from, to, k) => from + wrap(to - from) * k;
  const ground = (p, fallback) => (heightAt ? heightAt(p.x, p.z) : fallback);
  function tilt(s) {
    const d = 0.12 * scale;
    const p = s.pos;
    const yaw = Math.atan2(model.matrixWorld.elements[8], model.matrixWorld.elements[10]);
    const nx = heightAt(p.x - d, p.z) - heightAt(p.x + d, p.z);
    const nz = heightAt(p.x, p.z - d) - heightAt(p.x, p.z + d);
    const normal = V(nx, 2 * d, nz)
      .normalize()
      .applyAxisAngle(Y, -yaw);
    return new THREE.Quaternion().setFromUnitVectors(Y, normal);
  }
  const axes = new Map();
  function palmAxis(s) {
    // fingers curl around the line across the palm
    if (!axes.has(s)) axes.set(s, s.hand ? X.clone().lerp(Z, 0.9).normalize() : Z);
    return axes.get(s);
  }
  const hipsParent = new THREE.Matrix4().multiplyMatrices(inv, B.hips.parent.matrixWorld).invert();
  const parentRest = new Map();
  function inverseParent(b) {
    if (!parentRest.has(b)) {
      const q = new THREE.Quaternion();
      new THREE.Matrix4().multiplyMatrices(inv, b.parent.matrixWorld).decompose(V(), q, V());
      parentRest.set(b, q.invert());
    }
    return parentRest.get(b);
  }
  for (const b of order) inverseParent(b);
  const posed = new Set([B.hips, ...B.spine, B.neck, B.head, ...packs.map((p) => p.bone)].filter(Boolean));
  for (const s of Object.values(side))
    for (const k of ['clavicle', 'arm', 'foreArm', 'hand', 'thigh', 'shin', 'foot', 'toe', 'eye']) if (s[k]) posed.add(s[k]);
  for (const s of Object.values(side)) for (const g of s.fingers) posed.add(g.bone);
  return a;
}
