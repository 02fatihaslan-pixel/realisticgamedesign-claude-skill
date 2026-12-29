// Modelling with signed distance fields. Instead of stacking boxes and cylinders, blend shapes, carve them,
// wear them down with noise, then turn the result into a mesh. Edges come out rounded; AO and curvature are free.
import * as THREE from 'three/webgpu';
import { clamp, makeNoise, rng } from './env.js';

const { abs, cos, hypot, max, min, sin, sqrt } = Math;

// --- Shapes: (x, y, z) => distance, negative inside ----------------------------------------
export const sphere = (r) => (x, y, z) => sqrt(x * x + y * y + z * z) - r;
export const box =
  (w, h, d, r = 0.04) =>
  (x, y, z) => {
    // full size, not half; r = radius of the rounded edge
    const a = abs(x) - w / 2 + r,
      b = abs(y) - h / 2 + r,
      c = abs(z) - d / 2 + r;
    return sqrt(max(a, 0) ** 2 + max(b, 0) ** 2 + max(c, 0) ** 2) + min(max(a, b, c), 0) - r;
  };
export const ellipsoid = (a, b, c) => (x, y, z) => {
  const k = hypot(x / a, y / b, z / c),
    l = hypot(x / a / a, y / b / b, z / c / c);
  return l < 1e-6 ? -min(a, b, c) : (k * (k - 1)) / l;
};
export const capsule =
  (ax, ay, az, bx, by, bz, r, r2 = r) =>
  (x, y, z) => {
    // a limb: its ends may differ in thickness
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az,
      t = clamp(((x - ax) * ux + (y - ay) * uy + (z - az) * uz) / (ux * ux + uy * uy + uz * uz));
    return hypot(x - ax - ux * t, y - ay - uy * t, z - az - uz * t) - (r + (r2 - r) * t);
  };
export const cylinder =
  (r, h, e = 0.03) =>
  (x, y, z) => {
    const a = hypot(x, z) - r + e,
      b = abs(y) - h / 2 + e;
    return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - e;
  };
export const cone =
  (r1, r2, h, e = 0.02) =>
  (x, y, z) => {
    const q = hypot(x, z),
      t = clamp(y / h + 0.5),
      r = r1 + (r2 - r1) * t,
      s = (r1 - r2) / h,
      a = (q - r + e) / sqrt(1 + s * s),
      b = abs(y) - h / 2 + e;
    return min(max(a, b), 0) + hypot(max(a, 0), max(b, 0)) - e;
  };
export const torus = (R, r) => (x, y, z) => hypot(hypot(x, z) - R, y) - r;
export const plane = (nx, ny, nz, d) => (x, y, z) => x * nx + y * ny + z * nz - d;

// --- Operations ----------------------------------------------------------------------------
export const union =
  (...f) =>
  (x, y, z) => {
    let d = 1e9;
    for (const g of f) d = min(d, g(x, y, z));
    return d;
  };
export const smooth =
  (k, ...f) =>
  (x, y, z) => {
    let d = f[0](x, y, z);
    for (let i = 1; i < f.length; i++) {
      const b = f[i](x, y, z),
        h = max(k - abs(d - b), 0) / k;
      d = min(d, b) - h * h * k * 0.25;
    }
    return d;
  };
export const cut =
  (a, b, k = 0.03) =>
  (x, y, z) => {
    const d = a(x, y, z),
      e = -b(x, y, z),
      h = max(k - abs(d - e), 0) / k;
    return max(d, e) + h * h * k * 0.25;
  };
export const intersect = (a, b, k = 0.03) => cut(a, (x, y, z) => -b(x, y, z), k);
export const at =
  (f, tx, ty = 0, tz = 0) =>
  (x, y, z) =>
    f(x - tx, y - ty, z - tz);
export const scale = (f, s) => (x, y, z) => f(x / s, y / s, z / s) * s;
export const rotY = (f, a) => {
  const c = cos(a),
    s = sin(a);
  return (x, y, z) => f(c * x - s * z, y, s * x + c * z);
};
export const rotX = (f, a) => {
  const c = cos(a),
    s = sin(a);
  return (x, y, z) => f(x, c * y + s * z, -s * y + c * z);
};
export const rotZ = (f, a) => {
  const c = cos(a),
    s = sin(a);
  return (x, y, z) => f(c * x + s * y, -s * x + c * y, z);
};
export const mirrorX = (f) => (x, y, z) => f(abs(x), y, z);
export const around = (f, n, r) => (x, y, z) => {
  // n copies around the Y axis
  const s = (Math.PI * 2) / n,
    a = Math.atan2(z, x),
    k = a - s * Math.round(a / s),
    q = hypot(x, z);
  return f(q * cos(k) - r, y, q * sin(k));
};
export const twist = (f, k) => (x, y, z) => {
  const c = cos(k * y),
    s = sin(k * y);
  return f(c * x - s * z, y, s * x + c * z);
};
/** Speed: far away from a ball around the shape its exact distance does not matter. Wrap small parts (bolts, handles) in it. */
export const bound = (f, cx, cy, cz, r) => (x, y, z) => {
  const d = hypot(x - cx, y - cy, z - cz) - r;
  return d > r * 0.6 ? d : f(x, y, z);
};
export const shell = (f, t) => (x, y, z) => abs(f(x, y, z)) - t / 2;
/** Wears the surface down with noise. A perfect surface looks fake. */
export const erode = (f, amount = 0.03, freq = 2, seed = 3) => {
  const n = makeNoise(seed);
  return (x, y, z) => {
    const d = f(x, y, z);
    if (d > amount * 6 || d < -amount * 6) return d;
    return (
      d +
      amount *
        (n.fbm(x * freq + z * freq * 0.71, y * freq - z * freq * 0.53, 4) * 1.6 + n.noise(z * freq * 1.3 + 9, x * freq + y * 0.9) * 0.6)
    );
  };
};

/**
 * Turns an SDF into a mesh (surface nets). res: cells along the longest side.
 * Output: position, normal, ao (0-1), curv (-1 cavity, +1 outer edge). surface() uses the last two for dirt and wear.
 */
export function meshSDF(f, { min: lo, max: hi, res = 64, aoRadius = 0.35, curv = null } = {}) {
  const size = [0, 1, 2].map((i) => hi[i] - lo[i]),
    h = max(...size) / res;
  const [nx, ny, nz] = size.map((s) => Math.ceil(s / h) + 1),
    V = new Float32Array(nx * ny * nz).fill(1e3);
  const id = (i, j, k) => i + nx * (j + ny * k),
    B = 8,
    half = B * h * 0.5,
    reach = half * 1.7321 * 1.6 + h;
  for (let k = 0; k < nz; k += B)
    for (let j = 0; j < ny; j += B)
      for (let i = 0; i < nx; i += B) {
        const c = f(lo[0] + i * h + half, lo[1] + j * h + half, lo[2] + k * h + half),
          far = abs(c) > reach; // skip empty blocks
        for (let r = k; r < min(k + B, nz); r++)
          for (let q = j; q < min(j + B, ny); q++)
            for (let p = i; p < min(i + B, nx); p++) V[id(p, q, r)] = far ? c : f(lo[0] + p * h, lo[1] + q * h, lo[2] + r * h);
      }
  const slot = new Int32Array(V.length).fill(-1),
    pos = [],
    idx = [];
  const E = [
      [0, 1],
      [2, 3],
      [4, 5],
      [6, 7],
      [0, 2],
      [1, 3],
      [4, 6],
      [5, 7],
      [0, 4],
      [1, 5],
      [2, 6],
      [3, 7]
    ],
    v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let m = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = V[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))];
          if (v[c] < 0) m |= 1 << c;
        }
        if (m === 0 || m === 255) continue;
        let x = 0,
          y = 0,
          z = 0,
          n = 0;
        for (const [a, b] of E)
          if (((m >> a) & 1) !== ((m >> b) & 1)) {
            const t = v[a] / (v[a] - v[b]);
            x += (a & 1) + ((b & 1) - (a & 1)) * t;
            y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
            z += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
            n++;
          }
        slot[id(i, j, k)] = pos.length / 3;
        pos.push(lo[0] + (i + x / n) * h, lo[1] + (j + y / n) * h, lo[2] + (k + z / n) * h);
      }
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = V[id(i, j, k)] < 0;
        if (s !== V[id(i + 1, j, k)] < 0)
          quad(slot[id(i, j - 1, k - 1)], slot[id(i, j, k - 1)], slot[id(i, j, k)], slot[id(i, j - 1, k)], !s);
        if (s !== V[id(i, j + 1, k)] < 0)
          quad(slot[id(i - 1, j, k - 1)], slot[id(i - 1, j, k)], slot[id(i, j, k)], slot[id(i, j, k - 1)], !s);
        if (s !== V[id(i, j, k + 1)] < 0)
          quad(slot[id(i - 1, j - 1, k)], slot[id(i, j - 1, k)], slot[id(i, j, k)], slot[id(i - 1, j, k)], !s);
      }
  const n = pos.length / 3,
    P = new Float32Array(pos),
    N = new Float32Array(n * 3),
    A = new Float32Array(n),
    C = new Float32Array(n),
    e = h * 0.6,
    ce = curv || h * 1.6;
  for (let i = 0; i < n; i++) {
    let x = P[i * 3],
      y = P[i * 3 + 1],
      z = P[i * 3 + 2],
      gx,
      gy,
      gz;
    for (let s = 0; s < 2; s++) {
      gx = f(x + e, y, z) - f(x - e, y, z);
      gy = f(x, y + e, z) - f(x, y - e, z);
      gz = f(x, y, z + e) - f(x, y, z - e);
      const L = 1 / (hypot(gx, gy, gz) || 1);
      gx *= L;
      gy *= L;
      gz *= L;
      if (s === 0) {
        const d = clamp(f(x, y, z), -h, h) * 0.9;
        x -= gx * d;
        y -= gy * d;
        z -= gz * d;
      } // settle on the surface
    }
    P.set([x, y, z], i * 3);
    N.set([gx, gy, gz], i * 3);
    let o = 0,
      w = 1;
    for (let s = 1; s < 6; s++) {
      const d = (aoRadius * s) / 5;
      o += max(0, d - f(x + gx * d, y + gy * d, z + gz * d)) * w;
      w *= 0.72;
    }
    A[i] = clamp(1 - (o / aoRadius) * 1.05, 0.08, 1);
    const lap = f(x + ce, y, z) + f(x - ce, y, z) + f(x, y + ce, z) + f(x, y - ce, z) + f(x, y, z + ce) + f(x, y, z - ce) - 6 * f(x, y, z);
    C[i] = clamp((lap / ce) * 0.55, -1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.userData.paired = true; // triangles 2n and 2n + 1 are one quad
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('ao', new THREE.BufferAttribute(A, 1));
  g.setAttribute('curv', new THREE.BufferAttribute(C, 1));
  g.setIndex(n > 65535 ? new THREE.BufferAttribute(new Uint32Array(idx), 1) : new THREE.BufferAttribute(new Uint16Array(idx), 1));
  g.computeBoundingSphere();
  return g;
}

/** A rock: a sphere cut by random planes and worn down. Make three or four and scatter them with createInstances. */
export function rockGeometry(seed = 1, { radius = 1, res = 44, cuts = 9, squash = 0.72 } = {}) {
  const r = rng(seed * 7919),
    planes = [];
  for (let i = 0; i < cuts; i++) {
    const a = r() * 6.283,
      y = r() * 1.7 - 0.7,
      q = sqrt(max(0, 1 - y * y)),
      L = hypot(cos(a) * q, y, sin(a) * q);
    planes.push([(cos(a) * q) / L, y / L, (sin(a) * q) / L, radius * (0.55 + r() * 0.33)]);
  }
  let f = ellipsoid(radius * (0.9 + r() * 0.3), radius, radius * (0.8 + r() * 0.35));
  for (const p of planes) f = intersect(f, plane(...p), 0.09 * radius);
  f = erode(f, 0.07 * radius, 1.5 / radius, seed + 5);
  const g = meshSDF((x, y, z) => f(x, y / squash, z) * squash, {
    min: [-1.35, -1.1, -1.35].map((v) => v * radius),
    max: [1.35, 1.1, 1.35].map((v) => v * radius),
    res,
    aoRadius: 0.3 * radius
  });
  return g;
}
