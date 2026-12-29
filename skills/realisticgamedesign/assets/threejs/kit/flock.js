// Flock (boids): separation, alignment, cohesion. A spatial hash keeps hundreds of birds or fish at O(n).
import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, hash, instanceIndex, positionLocal, positionPrevious, sin, uniform } from 'three/tsl';
import { rng } from './env.js';

function birdGeometry() {
  // x: wingspan (the tips flap), z: forward
  const P = [
    0, 0, 0.34, 0.07, 0.02, 0.05, -0.07, 0.02, 0.05, 0, 0.02, -0.3, 0.5, 0.02, 0.06, 0.34, 0.02, -0.12, 1, 0, -0.1, -0.5, 0.02, 0.06, -0.34,
    0.02, -0.12, -1, 0, -0.1, 0.1, 0.01, -0.44, -0.1, 0.01, -0.44, 0, -0.06, 0.04
  ];
  const I = [0, 1, 2, 1, 3, 2, 1, 4, 5, 1, 5, 3, 4, 6, 5, 2, 8, 7, 2, 3, 8, 7, 8, 9, 3, 10, 11, 0, 12, 1, 0, 2, 12, 12, 3, 1, 12, 2, 3];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g;
}
function fishGeometry() {
  // z: forward; the body narrows to a flat, tall tail fin
  const g = new THREE.SphereGeometry(0.5, 10, 16);
  g.rotateX(Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      t = p.getZ(i) + 0.5,
      q = Math.hypot(x, y) || 1,
      k = Math.min(1, Math.max(0, (t - 0.12) / 0.43));
    const body = 0.17 * k * k * (3 - 2 * k) * Math.sqrt(Math.max(0, 1 - (Math.max(0, t - 0.55) / 0.45) ** 2)),
      fin = Math.max(0, 1 - t / 0.2);
    p.setX(i, (x / q) * (body * 0.6 + 0.008));
    p.setY(i, (y / q) * (body * 1.2 + fin * 0.19 + 0.008));
  }
  g.computeVertexNormals();
  return g;
}

export function createFlock(
  stage,
  {
    count = 120,
    kind = 'bird',
    size = 0.55,
    center = [0, 34, 0],
    range = [70, 14, 70],
    speed = 8,
    view = 7,
    near = 2.2,
    tint = 0x1c1d20,
    seed = 4,
    heightAt = null,
    clear = 9
  } = {}
) {
  const r = rng(seed),
    P = new Float32Array(count * 3),
    V = new Float32Array(count * 3),
    R = new Float32Array(count),
    C = new THREE.Vector3(...center);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) P[i * 3 + k] = center[k] + (r() - 0.5) * range[k] * 0.5;
    const a = r() * 0.8;
    V[i * 3] = Math.cos(a) * speed;
    V[i * 3 + 2] = Math.sin(a) * speed;
  }
  const m = new THREE.MeshStandardNodeMaterial({
      color: tint,
      roughness: kind === 'fish' ? 0.25 : 0.8,
      metalness: kind === 'fish' ? 0.5 : 0,
      side: THREE.DoubleSide
    }),
    beat = uniform(0);
  m.positionNode = Fn(() => {
    const p = positionLocal.toVar(),
      g = attribute('position', 'vec3'),
      ph = hash(instanceIndex).mul(6.28);
    if (kind === 'fish')
      p.x.addAssign(
        sin(beat.mul(1.4).add(ph).add(g.z.mul(5)))
          .mul(0.07 * size)
          .mul(g.z.oneMinus())
      );
    else
      p.y.addAssign(
        abs(g.x)
          .pow(1.4)
          .mul(
            sin(beat.add(ph).sub(abs(g.x).mul(0.9)))
              .mul(0.55)
              .add(0.1)
          )
          .mul(size)
      );
    positionPrevious.addAssign(p.sub(positionLocal)); // three.js knows where each bird was last frame; only the wing beat is added
    return p;
  })();
  const mesh = new THREE.InstancedMesh(kind === 'fish' ? fishGeometry() : birdGeometry(), m, count);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  stage.scene.add(mesh);
  const q = new THREE.Quaternion(),
    M = new THREE.Matrix4(),
    f = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0),
    x = new THREE.Vector3(),
    y = new THREE.Vector3(),
    s = new THREE.Vector3(size, size, size),
    o = new THREE.Vector3(),
    cells = new Map();
  let T = 0;
  return {
    mesh,
    center: C,
    positions: P,
    scare: new THREE.Vector3(0, -1e4, 0),
    update(dt) {
      dt = Math.min(dt, 0.05);
      T += dt;
      beat.value += dt * (kind === 'fish' ? 9 : 11);
      cells.clear();
      const h = view,
        key = (a, b, c) => (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
      for (let i = 0; i < count; i++) {
        const k = key(Math.floor(P[i * 3] / h), Math.floor(P[i * 3 + 1] / h), Math.floor(P[i * 3 + 2] / h));
        const c = cells.get(k);
        c ? c.push(i) : cells.set(k, [i]);
      }
      const tx = C.x + Math.sin(T * 0.11) * range[0] * 0.5,
        ty = C.y + Math.sin(T * 0.17) * range[1] * 0.4,
        tz = C.z + Math.cos(T * 0.13) * range[2] * 0.5;
      for (let i = 0; i < count; i++) {
        const a = i * 3,
          px = P[a],
          py = P[a + 1],
          pz = P[a + 2],
          cx = Math.floor(px / h),
          cy = Math.floor(py / h),
          cz = Math.floor(pz / h);
        let n = 0,
          ax = 0,
          ay = 0,
          az = 0,
          mx = 0,
          my = 0,
          mz = 0,
          sx = 0,
          sy = 0,
          sz = 0;
        for (let k = -1; k < 2; k++)
          for (let j = -1; j < 2; j++)
            for (let l = -1; l < 2; l++) {
              const c = cells.get(key(cx + k, cy + j, cz + l));
              if (!c) continue;
              for (const b of c) {
                if (b === i || n > 14) continue;
                const e = b * 3,
                  dx = P[e] - px,
                  dy = P[e + 1] - py,
                  dz = P[e + 2] - pz,
                  d = dx * dx + dy * dy + dz * dz;
                if (d > view * view) continue;
                n++;
                ax += V[e];
                ay += V[e + 1];
                az += V[e + 2];
                mx += dx;
                my += dy;
                mz += dz;
                if (d < near * near) {
                  const w = 1 / (d + 0.05);
                  sx -= dx * w;
                  sy -= dy * w;
                  sz -= dz * w;
                }
              }
            }
        let fx = (tx - px) * 0.045,
          fy = (ty - py) * 0.09,
          fz = (tz - pz) * 0.045;
        if (n) {
          fx += (ax / n - V[a]) * 0.9 + (mx / n) * 0.35 + sx * 5;
          fy += (ay / n - V[a + 1]) * 0.9 + (my / n) * 0.35 + sy * 5;
          fz += (az / n - V[a + 2]) * 0.9 + (mz / n) * 0.35 + sz * 5;
        }
        const ex = px - this.scare.x,
          ey = py - this.scare.y,
          ez = pz - this.scare.z,
          ed = ex * ex + ey * ey + ez * ez;
        if (ed < 180) {
          const w = 90 / (ed + 1);
          fx += ex * w;
          fy += Math.abs(ey) * w + 6;
          fz += ez * w;
        }
        if (heightAt) {
          const g = heightAt(px, pz) + clear;
          if (py < g) fy += (g - py) * 3;
        }
        V[a] += fx * dt;
        V[a + 1] += fy * dt;
        V[a + 2] += fz * dt;
        const L = Math.hypot(V[a], V[a + 1], V[a + 2]),
          t = Math.min(speed * 1.45, Math.max(speed * 0.7, L)) / L;
        V[a] *= t;
        V[a + 1] *= t;
        V[a + 2] *= t;
        P[a] += V[a] * dt;
        P[a + 1] += V[a + 1] * dt;
        P[a + 2] += V[a + 2] * dt;
        f.set(V[a], V[a + 1], V[a + 2]).normalize();
        const turn = (fx * f.z - fz * f.x) * 0.06;
        R[i] += (Math.max(-0.9, Math.min(0.9, turn)) - R[i]) * Math.min(1, dt * 3); // bank into the turn
        x.crossVectors(up, f).normalize();
        y.crossVectors(f, x);
        M.makeBasis(x, y, f);
        q.setFromRotationMatrix(M).multiply(Q.setFromAxisAngle(Z, -R[i]));
        o.set(P[a], P[a + 1], P[a + 2]);
        const far = kind === 'bird' ? Math.min(2.6, Math.max(1, o.distanceTo(stage.camera.position) / 75)) : 1; // thinner than a pixel they would flicker
        mesh.setMatrixAt(i, M.compose(o, q, s.setScalar(size * far)));
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}
const Q = new THREE.Quaternion(),
  Z = new THREE.Vector3(0, 0, 1);
