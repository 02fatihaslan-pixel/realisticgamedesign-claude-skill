// Motion: springs, verlet (rope, cloth), two-bone IK, procedural steps, a walking camera and rigid bodies.
// Linear lerps and constant speed look artificial; real things have mass and lag behind.
import * as THREE from 'three/webgpu';
import { env, clamp, lerp, makeNoise } from './env.js';

/** Second-order spring. f: speed (Hz), z: damping (1 = no overshoot), r: first response (< 0 pulls back first). */
export class Spring {
  constructor(x = 0, f = 2, z = 0.7, r = 0) {
    this.y = x;
    this.v = 0;
    this.p = x;
    this.set(f, z, r);
  }
  set(f, z, r) {
    const w = 2 * Math.PI * f;
    this.k1 = z / (Math.PI * f);
    this.k2 = 1 / (w * w);
    this.k3 = (r * z) / w;
  }
  to(x, dt) {
    const n = Math.max(1, Math.ceil(dt / 0.008)),
      h = dt / n,
      dx = (x - this.p) / Math.max(dt, 1e-5);
    this.p = x;
    for (let i = 0; i < n; i++) {
      const k = Math.max(this.k2, (h * h) / 2 + (h * this.k1) / 2, h * this.k1);
      this.y += h * this.v;
      this.v += (h * (x + this.k3 * dx - this.y - this.k1 * this.v)) / k;
    }
    return this.y;
  }
}
export class Spring3 {
  constructor(v, f, z, r) {
    this.s = [v.x, v.y, v.z].map((q) => new Spring(q, f, z, r));
    this.value = v.clone();
  }
  to(v, dt) {
    return this.value.set(this.s[0].to(v.x, dt), this.s[1].to(v.y, dt), this.s[2].to(v.z, dt));
  }
  /** Skips the way: at v, and at rest. */
  jump(v) {
    this.s.forEach((s, i) => {
      s.y = s.p = v.getComponent(i);
      s.v = 0;
    });
    return this.value.copy(v);
  }
}

/** Verlet particles: the difference of positions is the velocity, links correct the position. Stable and cheap. */
export class Verlet {
  constructor(n) {
    this.p = new Float32Array(n * 3);
    this.q = new Float32Array(n * 3);
    this.w = new Float32Array(n).fill(1);
    this.links = [];
    this.gravity = -9.81;
    this.drag = 0.985;
    this.iterations = 6;
    this.acc = 0;
    this.t = 0;
    this.spheres = [];
    this.ground = null;
    this.windForce = 26;
  }
  place(i, x, y, z, fixed = false) {
    this.p.set([x, y, z], i * 3);
    this.q.set([x, y, z], i * 3);
    if (fixed) this.w[i] = 0;
  }
  link(a, b, k = 1) {
    const p = this.p;
    this.links.push([a, b, Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]), k]);
  }
  move(i, x, y, z) {
    this.p.set([x, y, z], i * 3);
  }
  step(h) {
    // runs 90 times a second for every particle: no arrays, no closures, nothing for the garbage collector
    const { p, q, w, links, spheres, ground } = this,
      n = w.length,
      W = env.windStrength.value * this.windForce,
      wx = env.wind.value.x,
      wz = env.wind.value.y,
      t = (this.t += h),
      hh = h * h,
      drag = this.drag;
    for (let i = 0, a = 0; i < n; i++, a += 3) {
      if (!w[i]) continue;
      const x = p[a],
        y = p[a + 1],
        z = p[a + 2],
        g = 0.55 + 0.45 * Math.sin(t * 1.7 + x * 0.9 + y * 0.6) + 0.3 * Math.sin(t * 6.1 + y * 3 + z * 2);
      p[a] += (x - q[a]) * drag + wx * W * g * hh;
      p[a + 1] += (y - q[a + 1]) * drag + (this.gravity + W * 0.12 * Math.sin(t * 4 + i)) * hh;
      p[a + 2] += (z - q[a + 2]) * drag + (wz * W * g + Math.sin(t * 5.3 + i * 0.7) * W * 0.18) * hh;
      q[a] = x;
      q[a + 1] = y;
      q[a + 2] = z;
    }
    for (let it = 0; it < this.iterations; it++) {
      for (let l = 0; l < links.length; l++) {
        const link = links[l],
          a = link[0],
          b = link[1],
          s = w[a] + w[b];
        if (!s) continue;
        const i = a * 3,
          j = b * 3,
          dx = p[j] - p[i],
          dy = p[j + 1] - p[i + 1],
          dz = p[j + 2] - p[i + 2],
          d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6,
          c = ((d - link[2]) / d / s) * link[3],
          ca = c * w[a],
          cb = c * w[b];
        p[i] += dx * ca;
        p[i + 1] += dy * ca;
        p[i + 2] += dz * ca;
        p[j] -= dx * cb;
        p[j + 1] -= dy * cb;
        p[j + 2] -= dz * cb;
      }
      if (!spheres.length && !ground) continue;
      for (let i = 0, a = 0; i < n; i++, a += 3) {
        if (!w[i]) continue;
        for (let k = 0; k < spheres.length; k++) {
          const s = spheres[k],
            dx = p[a] - s.x,
            dy = p[a + 1] - s.y,
            dz = p[a + 2] - s.z,
            d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < s.r) {
            const f = s.r / (d || 1e-6);
            p[a] = s.x + dx * f;
            p[a + 1] = s.y + dy * f;
            p[a + 2] = s.z + dz * f;
          }
        }
        if (ground) {
          const y = ground(p[a], p[a + 2]) + 0.02;
          if (p[a + 1] < y) {
            p[a + 1] = y;
            q[a] = lerp(q[a], p[a], 0.4);
            q[a + 2] = lerp(q[a + 2], p[a + 2], 0.4);
          }
        }
      }
    }
  }
  update(dt) {
    this.acc = Math.min(this.acc + dt, 0.08);
    while (this.acc >= 1 / 90) {
      this.step(1 / 90);
      this.acc -= 1 / 90;
    }
  }
}

/** Cloth: flag, awning, cape. Corners for which pin(u, v) is true stay fixed. */
export function createCloth({
  width = 2,
  height = 1.2,
  nx = 18,
  ny = 11,
  origin = new THREE.Vector3(),
  right = new THREE.Vector3(1, 0, 0),
  down = new THREE.Vector3(0, -1, 0),
  pin = (u) => u === 0,
  material
}) {
  const V = new Verlet((nx + 1) * (ny + 1)),
    id = (i, j) => j * (nx + 1) + i,
    v = new THREE.Vector3(),
    uv = [],
    I = [];
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      v.copy(origin)
        .addScaledVector(right, (i / nx) * width)
        .addScaledVector(down, (j / ny) * height);
      V.place(id(i, j), v.x, v.y, v.z, pin(i / nx, j / ny));
      uv.push(i / nx, 1 - j / ny);
    }
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      if (i < nx) V.link(id(i, j), id(i + 1, j));
      if (j < ny) V.link(id(i, j), id(i, j + 1));
      if (i < nx && j < ny) {
        V.link(id(i, j), id(i + 1, j + 1), 0.5);
        V.link(id(i + 1, j), id(i, j + 1), 0.5);
        I.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1));
      }
      if (i < nx - 1) V.link(id(i, j), id(i + 2, j), 0.25);
      if (j < ny - 1) V.link(id(i, j), id(i, j + 2), 0.25);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(V.p, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(I);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  material.side = THREE.DoubleSide;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    sim: V,
    update(dt) {
      V.update(dt);
      g.attributes.position.needsUpdate = true;
      g.computeVertexNormals();
    }
  };
}

/** Rope, chain, vine: hangs between a and b. */
export function createRope({ a, b, segments = 18, slack = 1.12, radius = 0.018, material }) {
  const V = new Verlet(segments + 1),
    v = new THREE.Vector3(),
    L = (a.distanceTo(b) * slack) / segments;
  V.windForce = 4;
  for (let i = 0; i <= segments; i++) {
    v.lerpVectors(a, b, i / segments);
    v.y -= Math.sin((i / segments) * Math.PI) * a.distanceTo(b) * Math.sqrt(Math.max(0, slack - 1)) * 0.6;
    V.place(i, v.x, v.y, v.z, i === 0 || i === segments);
  }
  for (let i = 0; i < segments; i++) {
    V.link(i, i + 1);
    V.links[V.links.length - 1][2] = L;
  }
  V.iterations = 14;
  const S = 6,
    g = new THREE.BufferGeometry(),
    P = new Float32Array((segments + 1) * S * 3),
    N = new Float32Array(P.length),
    I = [];
  for (let i = 0; i < segments; i++)
    for (let s = 0; s < S; s++) {
      const q = i * S + s,
        r = i * S + ((s + 1) % S);
      I.push(q, r, q + S, r, r + S, q + S);
    }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setIndex(I);
  const mesh = new THREE.Mesh(g, material);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const t = new THREE.Vector3(),
    x = new THREE.Vector3(),
    y = new THREE.Vector3();
  const skin = () => {
    for (let i = 0; i <= segments; i++) {
      const c = Math.max(0, i - 1) * 3,
        e = Math.min(segments, i + 1) * 3;
      t.set(V.p[e] - V.p[c], V.p[e + 1] - V.p[c + 1], V.p[e + 2] - V.p[c + 2]).normalize();
      x.set(t.z, 0, -t.x);
      if (x.lengthSq() < 1e-4) x.set(1, 0, 0);
      x.normalize();
      y.crossVectors(t, x);
      for (let s = 0; s < S; s++) {
        const k = (s / S) * 6.2832,
          k0 = Math.cos(k),
          k1 = Math.sin(k),
          o = (i * S + s) * 3;
        for (let d = 0; d < 3; d++) {
          const n = x.getComponent(d) * k0 + y.getComponent(d) * k1;
          N[o + d] = n;
          P[o + d] = V.p[i * 3 + d] + n * radius;
        }
      }
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
  };
  skin();
  return {
    mesh,
    sim: V,
    update(dt) {
      V.update(dt);
      skin();
    }
  };
}

/** Two-bone IK: finds the knee or elbow between hip/shoulder and target. pole: which way it bends. */
export function ik2(root, target, l1, l2, pole, out = new THREE.Vector3()) {
  const d = target.clone().sub(root),
    L = clamp(d.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999),
    a = (l1 * l1 - l2 * l2 + L * L) / (2 * L),
    h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  d.normalize();
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return out.copy(root).addScaledVector(d, a).addScaledVector(p, h);
}

/**
 * Procedural steps: a foot stays where it landed and moves in an arc once the body has moved on.
 * legs: [{ hip: Vector3, rest: Vector3 }] in body space. feet[i].pos is in world space.
 */
export function createGait({ legs, stride = 0.45, lift = 0.16, duration = 0.22, heightAt }) {
  const w = new THREE.Vector3(),
    feet = legs.map(() => ({ pos: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), t: 1 }));
  let ready = false;
  return {
    feet,
    update(body, velocity, dt) {
      legs.forEach((l, i) => {
        const f = feet[i];
        w.copy(l.rest)
          .applyMatrix4(body.matrixWorld)
          .addScaledVector(velocity, duration * 0.9);
        w.y = heightAt(w.x, w.z);
        if (!ready) {
          f.pos.copy(w);
          f.to.copy(w);
          return;
        }
        const mates = feet.every((o, j) => j === i || j % 2 === i % 2 || o.t >= 1); // diagonal legs take turns
        if (f.t >= 1 && mates && f.pos.distanceTo(w) > stride) {
          f.from.copy(f.pos);
          f.to.copy(w);
          f.t = 0;
        }
        if (f.t < 1) {
          f.t = Math.min(1, f.t + dt / duration);
          const e = f.t * f.t * (3 - 2 * f.t);
          f.pos.lerpVectors(f.from, f.to, e);
          f.pos.y += Math.sin(e * Math.PI) * lift;
        }
      });
      ready = true;
    }
  };
}

/**
 * First person walker: acceleration, head bob, a dip on landing, a wider view while running. Jumps forgive the
 * player: they still work a moment after leaving a ledge (coyote time) and a moment before touching the ground
 * (buffer), and a short press gives a short jump. onStep(speed, left) and onLand(speed) are the hooks for feel.js.
 */
export function createWalker(
  stage,
  { heightAt, eye = 1.68, walk = 2.6, run = 5.4, jump = 4.4, position = new THREE.Vector3(), yaw = 0, blocked = null }
) {
  const cam = stage.camera,
    pos = position.clone(),
    vel = new THREE.Vector3(),
    want = new THREE.Vector3(),
    stick = new THREE.Vector2(),
    key = new Set(),
    noise = makeNoise(3).noise;
  const dip = new Spring(0, 2.6, 0.55),
    roll = new Spring(0, 1.6, 0.8),
    fov = new Spring(cam.fov, 1.4, 1),
    wide = cam.fov;
  let pitch = 0,
    phase = 0,
    vy = 0,
    air = false,
    T = 0,
    y = heightAt(pos.x, pos.z),
    left = 0,
    pressed = 0;
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      if (!key.has('Space')) pressed = 0.13;
    }
    key.add(e.code);
  });
  addEventListener('keyup', (e) => key.delete(e.code));
  addEventListener('blur', () => key.clear());
  const down = (...codes) => (codes.some((c) => key.has(c)) ? 1 : 0);
  const me = {
    pos,
    vel,
    key,
    stick,
    onStep: null,
    onLand: null,
    frozen: false,
    get yaw() {
      return yaw;
    },
    set yaw(v) {
      yaw = v;
    },
    get pitch() {
      return pitch;
    },
    set pitch(v) {
      pitch = v;
    },
    get grounded() {
      return !air;
    },
    look(dx, dy, s = 0.0022) {
      yaw -= dx * s;
      pitch = clamp(pitch - dy * s, -1.35, 1.35);
    },
    jump() {
      pressed = 0.13;
    },
    update(dt) {
      T += dt;
      pressed -= dt;
      left = air ? left + dt : 0;
      const f = me.frozen ? 0 : down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown') - stick.y,
        s = me.frozen ? 0 : down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft') + stick.x;
      const fast = down('ShiftLeft', 'ShiftRight') || stick.length() > 0.95;
      want.set(-Math.sin(yaw) * f + Math.cos(yaw) * s, 0, -Math.cos(yaw) * f - Math.sin(yaw) * s);
      if (want.lengthSq() > 1) want.normalize();
      want.multiplyScalar(fast ? run : walk);
      const k = 1 - Math.exp(-dt * (air ? 1.8 : want.lengthSq() > 0.01 ? 8 : 11)); // starts and stops within a few frames, but never instantly
      vel.x += (want.x - vel.x) * k;
      vel.z += (want.z - vel.z) * k;
      if (pressed > 0 && left < 0.12 && vy <= 0 && !me.frozen) {
        vy = jump;
        air = true;
        left = 1;
        pressed = 0;
      }
      const nx = pos.x + vel.x * dt,
        nz = pos.z + vel.z * dt;
      if (!blocked || !blocked(nx, nz, pos)) {
        pos.x = nx;
        pos.z = nz;
      } else if (!blocked(nx, pos.z, pos)) pos.x = nx;
      else if (!blocked(pos.x, nz, pos)) pos.z = nz;
      else vel.multiplyScalar(0.2); // slide along walls
      const g = heightAt(pos.x, pos.z);
      if (air) {
        vy -= (vy <= 0 ? 17 : key.has('Space') ? 13 : 24) * dt; // falls faster than it rises; letting go of the key cuts the jump short
        y += vy * dt;
        if (y <= g) {
          y = g;
          air = false;
          dip.v -= Math.min(3, -vy * 0.35);
          me.onLand?.(-vy);
          vy = 0;
        }
      } else if (g < y - 0.7) {
        air = true;
        vy = 0;
      } else y += (g - y) * (1 - Math.exp(-dt * 14));
      const sp = Math.hypot(vel.x, vel.z),
        old = phase;
      phase += sp * dt * (sp > 3.6 ? 1.95 : 2.35);
      if (!air && Math.floor(old / Math.PI) !== Math.floor(phase / Math.PI)) me.onStep?.(sp, Math.floor(phase / Math.PI) % 2 === 0);
      const m = clamp(sp / run),
        moving = air || sp < 0.2 ? 0 : 1,
        bob = Math.abs(Math.sin(phase)) * lerp(0.012, 0.06, m) * moving,
        side = Math.cos(phase) * lerp(0.006, 0.03, m) * moving,
        breath = Math.sin(T * 1.5) * 0.006;
      pos.y = y;
      cam.position.set(
        pos.x + Math.cos(yaw) * side,
        y + eye + bob + breath + clamp(dip.to(0, dt), -0.35, 0.1),
        pos.z - Math.sin(yaw) * side
      );
      cam.rotation.set(
        pitch + noise(T * 0.35, 1) * 0.0035,
        yaw + noise(T * 0.3, 7) * 0.004,
        roll.to(-s * 0.012 * m + side * 0.12, dt),
        'YXZ'
      );
      cam.fov = fov.to(wide + (fast ? 6 * m : 0), dt);
      cam.updateProjectionMatrix();
      env.player.value.set(pos.x, y, pos.z);
    }
  };
  return me;
}

/**
 * Third person camera on a spring: it lags a little, looks ahead in the direction of travel and moves in front
 * of hills and walls instead of through them. solid(x, y, z) => true where the camera must not go.
 */
export function createChase(
  stage,
  {
    target,
    distance = 4.2,
    height = 1.7,
    side = 0.45,
    lead = 0.35,
    heightAt = null,
    solid = null,
    yaw = 0,
    pitch = -0.18,
    minPitch = -1.2,
    maxPitch = 0.75
  }
) {
  const cam = stage.camera,
    focus = new Spring3(target.position, 3.2, 0.85),
    ahead = new Spring3(new THREE.Vector3(), 1.1, 1),
    reach = new Spring(distance, 4, 1),
    last = target.position.clone(),
    v = new THREE.Vector3(),
    d = new THREE.Vector3(),
    o = new THREE.Vector3();
  return {
    get yaw() {
      return yaw;
    },
    set yaw(a) {
      yaw = a;
    },
    get pitch() {
      return pitch;
    },
    set pitch(a) {
      pitch = a;
    },
    set distance(m) {
      distance = m;
    },
    look(dx, dy, s = 0.0026) {
      yaw -= dx * s;
      pitch = clamp(pitch - dy * s, minPitch, maxPitch);
    },
    update(dt) {
      v.copy(target.position).sub(last).divideScalar(Math.max(dt, 1e-3));
      last.copy(target.position);
      if (v.length() > 60) {
        v.set(0, 0, 0); // teleported: the camera goes along at once
        focus.jump(target.position);
        stage.cut();
      }
      const p = focus.to(target.position, dt),
        a = ahead.to(v.multiplyScalar(lead), dt);
      o.set(p.x + a.x * 0.5 + Math.cos(yaw) * side, p.y + height, p.z + a.z * 0.5 - Math.sin(yaw) * side);
      d.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      let free = distance;
      for (let r = 0.4; r <= distance; r += 0.2) {
        const x = o.x + d.x * r,
          y = o.y + d.y * r,
          z = o.z + d.z * r;
        if ((heightAt && heightAt(x, z) + 0.25 > y) || solid?.(x, y, z)) {
          free = Math.max(0.5, r - 0.3);
          break;
        }
      }
      if (free < reach.y) {
        reach.y = free;
        reach.v = 0;
        reach.p = free;
      } // pull in at once, ease back out
      cam.position.copy(o).addScaledVector(d, reach.to(free, dt));
      cam.rotation.set(pitch, yaw, 0, 'YXZ');
      env.player.value.copy(target.position);
    }
  };
}

/** Rigid bodies with Rapier: fixed step plus interpolation (60 Hz physics, smooth on any display). */
export async function createPhysics({
  url = 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.21.0/dist/rapier.mjs',
  gravity = -9.81
} = {}) {
  const R = await import(url);
  await R.init();
  const world = new R.World({ x: 0, y: gravity, z: 0 }),
    items = [];
  let acc = 0;
  const H = 1 / 60;
  return {
    R,
    world,
    items,
    terrain(T, size = 160, n = 96) {
      const h = new Float32Array((n + 1) * (n + 1));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) h[i * (n + 1) + j] = T.heightAt((i / n - 0.5) * size, (j / n - 0.5) * size);
      return world.createCollider(R.ColliderDesc.heightfield(n, n, h, { x: size, y: 1, z: size }).setFriction(0.9));
    },
    /** shape: [w, h, d] box | number: ball radius | geometry: convex hull. density kg/m3: wood 600, stone 2600, steel 7800. */
    add(mesh, shape, { density = 600, friction = 0.7, bounce = 0.1, fixed = false } = {}) {
      const d = (
          fixed ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic().setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.15)
        )
          .setTranslation(mesh.position.x, mesh.position.y, mesh.position.z)
          .setRotation(mesh.quaternion),
        body = world.createRigidBody(d);
      const c = Array.isArray(shape)
        ? R.ColliderDesc.roundCuboid(shape[0] / 2 - 0.02, shape[1] / 2 - 0.02, shape[2] / 2 - 0.02, 0.02)
        : typeof shape === 'number'
          ? R.ColliderDesc.ball(shape)
          : R.ColliderDesc.convexHull(shape.attributes.position.array);
      world.createCollider(c.setDensity(density).setFriction(friction).setRestitution(bounce), body);
      const it = {
        mesh,
        body,
        p0: mesh.position.clone(),
        q0: mesh.quaternion.clone(),
        p1: mesh.position.clone(),
        q1: mesh.quaternion.clone()
      };
      items.push(it);
      return body;
    },
    update(dt) {
      acc = Math.min(acc + dt, 0.1);
      while (acc >= H) {
        for (const i of items) {
          i.p0.copy(i.p1);
          i.q0.copy(i.q1);
        }
        world.step();
        for (const i of items) {
          const t = i.body.translation(),
            o = i.body.rotation();
          i.p1.set(t.x, t.y, t.z);
          i.q1.set(o.x, o.y, o.z, o.w);
        }
        acc -= H;
      }
      const k = acc / H;
      for (const i of items) {
        i.mesh.position.lerpVectors(i.p0, i.p1, k);
        i.mesh.quaternion.slerpQuaternions(i.q0, i.q1, k);
      }
    }
  };
}
