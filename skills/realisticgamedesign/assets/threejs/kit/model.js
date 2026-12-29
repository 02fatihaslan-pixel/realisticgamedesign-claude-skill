// The workbench of a 3D artist, in the browser: quad meshes, UVs, baking from a detailed model to a light one, LODs,
// inspection (clay, wireframe, checker, maps) and export as GLB for Unity, Unreal, Godot or Blender.
import * as THREE from 'three/webgpu';
import {
  Fn,
  bitangentView,
  color,
  float,
  floor,
  mix,
  normalGeometry,
  normalView,
  step,
  tangentView,
  texture,
  uv,
  vec3,
  vec4
} from 'three/tsl';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { clamp } from './env.js';
import { meshSDF } from './sdf.js';

const { abs, ceil, floor: down, hypot, max, min, sqrt } = Math;
const breathe = () => new Promise((r) => setTimeout(r)); // lets the page draw a progress bar between two chunks of work

// --- Quads ------------------------------------------------------------------------------------------------
/**
 * A light, even, all-quad mesh of an SDF: the low-poly half of a bake. cell: length of a quad in metres.
 * relax: how often the points slide along the surface to even out the quads; edges and corners keep their place.
 */
export function quadMesh(f, { min: lo, max: hi, cell = 0.05, relax = 6 } = {}) {
  const g = meshSDF(f, { min: lo, max: hi, res: max(...hi.map((v, i) => v - lo[i])) / cell, aoRadius: cell * 4 });
  const P = g.attributes.position.array;
  const N = g.attributes.normal.array;
  const rim = outline(g);
  const near = Array.from({ length: P.length / 3 }, () => new Set());
  for (let e = 0; e < rim.length; e += 2) {
    near[rim[e]].add(rim[e + 1]);
    near[rim[e + 1]].add(rim[e]);
  }
  const e = cell * 0.35;
  const normal = (x, y, z) => {
    const a = f(x + e, y, z) - f(x - e, y, z),
      b = f(x, y + e, z) - f(x, y - e, z),
      c = f(x, y, z + e) - f(x, y, z - e),
      L = hypot(a, b, c) || 1;
    return [a / L, b / L, c / L];
  };
  for (let pass = 0; pass < relax; pass++) {
    const old = P.slice();
    for (let i = 0; i < near.length; i++) {
      if (!near[i].size) continue;
      let x = 0,
        y = 0,
        z = 0,
        bend = 1;
      for (const j of near[i]) {
        x += old[j * 3];
        y += old[j * 3 + 1];
        z += old[j * 3 + 2];
        bend = min(bend, N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2]);
      }
      const n = near[i].size;
      const k = 0.5 * clamp((bend - 0.2) / 0.7); // points on a sharp edge hold it
      const p = [
        old[i * 3] + (x / n - old[i * 3]) * k,
        old[i * 3 + 1] + (y / n - old[i * 3 + 1]) * k,
        old[i * 3 + 2] + (z / n - old[i * 3 + 2]) * k
      ];
      for (let s = 0; s < 2; s++) {
        const m = normal(...p),
          d = clamp(f(...p), -cell, cell);
        for (let a = 0; a < 3; a++) p[a] -= m[a] * d;
      }
      P.set(p, i * 3);
    }
    for (let i = 0; i < near.length; i++) N.set(normal(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), i * 3);
  }
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

const weld = (g) => {
  // vertices that share a place, however many UVs or normals they have
  const P = g.attributes.position,
    ids = new Map(),
    out = new Uint32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const k = `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`;
    if (!ids.has(k)) ids.set(k, ids.size);
    out[i] = ids.get(k);
  }
  return out;
};
const indexOf = (g) => g.index?.array ?? Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
const point = (a, i, out = new THREE.Vector3()) => out.fromBufferAttribute(a, i);

/**
 * Files only store triangles. This finds the quads they came from: two neighbours that lie almost in one plane and
 * share their longest side. Returns for every triangle the number of the edge that runs inside a quad, or -1 for a
 * triangle that stands alone.
 */
export function pairing(geometry) {
  const I = indexOf(geometry),
    n = I.length / 3,
    inner = new Int8Array(n).fill(-1),
    W = weld(geometry);
  if (geometry.userData.paired) {
    // made here: triangles 2n and 2n + 1 are one quad
    for (let t = 0; t < n; t += 2)
      for (let k = 0; k < 3; k++)
        for (let m = 0; m < 3; m++)
          if (W[I[t * 3 + k]] === W[I[t * 3 + 3 + ((m + 1) % 3)]] && W[I[t * 3 + ((k + 1) % 3)]] === W[I[t * 3 + 3 + m]]) {
            inner[t] = k;
            inner[t + 1] = m;
          }
    return inner;
  }
  const P = geometry.attributes.position,
    edges = new Map(),
    near = Array.from({ length: n }, () => []),
    v = [0, 1, 2, 3].map(() => new THREE.Vector3()),
    n1 = new THREE.Vector3(),
    n2 = new THREE.Vector3(),
    a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    pairs = [];
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const i = W[I[t * 3 + k]],
        j = W[I[t * 3 + ((k + 1) % 3)]],
        key = i < j ? i * 4294967296 + j : j * 4294967296 + i,
        other = edges.get(key);
      if (!other) {
        edges.set(key, [t, k]);
        continue;
      }
      const [s, m] = other;
      [I[s * 3 + ((m + 2) % 3)], I[s * 3 + m], I[t * 3 + ((k + 2) % 3)], I[s * 3 + ((m + 1) % 3)]].forEach((c, x) => point(P, c, v[x])); // tip, edge, tip, edge
      n1.crossVectors(a.subVectors(v[1], v[0]), b.subVectors(v[3], v[0])).normalize();
      n2.crossVectors(a.subVectors(v[3], v[2]), b.subVectors(v[1], v[2])).normalize();
      const flat = n1.dot(n2),
        diag = v[1].distanceTo(v[3]);
      let worst = 0,
        long = 0;
      for (let c = 0; c < 4; c++) {
        a.subVectors(v[(c + 1) % 4], v[c]);
        b.subVectors(v[(c + 3) % 4], v[c]);
        long = max(long, a.length());
        worst = max(worst, abs(a.normalize().dot(b.normalize())));
      }
      if (flat < 0.4 || worst > 0.985) continue;
      const pair = { s, t, m, k, cost: worst + (1 - flat) * 0.8 + max(0, long / diag - 0.9) * 1.6 };
      pairs.push(pair);
      near[s].push(pair);
      near[t].push(pair);
    }
  pairs.sort((x, y) => x.cost - y.cost);
  const mate = new Array(n).fill(null),
    join = (p) => {
      mate[p.s] = mate[p.t] = p;
    },
    over = (p, t) => (p.s === t ? p.t : p.s);
  for (const p of pairs) if (!mate[p.s] && !mate[p.t]) join(p);
  for (let t = 0; t < n; t++)
    if (!mate[t]) {
      // left over: a neighbouring quad gives up a half if that half finds another partner
      search: for (const p of near[t]) {
        const u = over(p, t);
        if (!mate[u]) {
          join(p);
          break;
        }
        const c = over(mate[u], u);
        for (const r of near[c])
          if (!mate[over(r, c)] && over(r, c) !== t) {
            join(p);
            join(r);
            break search;
          }
      }
    }
  for (let t = 0; t < n; t++) if (mate[t]) inner[t] = mate[t].s === t ? mate[t].m : mate[t].k;
  return inner;
}
/** The sides of all quads and loose triangles as pairs of vertex numbers; every triangle speaks of its own vertices, so UV seams stay apart. */
function outline(geometry) {
  const I = indexOf(geometry),
    inner = pairing(geometry),
    out = [];
  for (let t = 0; t < inner.length; t++) for (let k = 0; k < 3; k++) if (k !== inner[t]) out.push(I[t * 3 + k], I[t * 3 + ((k + 1) % 3)]);
  return out;
}

/** Lines along the quads, and along the cuts between UV islands: { edges, seams }, both BufferGeometry for LineSegments. */
export function wires(mesh) {
  const geometry = mesh.geometry ?? mesh,
    W = weld(geometry),
    P = geometry.attributes.position,
    N = geometry.attributes.normal,
    U = geometry.attributes.uv,
    lines = [],
    seams = [],
    seen = new Map(),
    spot = mesh.isMesh ? (i, v) => mesh.getVertexPosition(i, v) : (i, v) => point(P, i, v);
  const v = new THREE.Vector3(),
    box = new THREE.Box3(),
    rim = outline(geometry),
    at = Array.from({ length: P.count }, (_, i) => {
      spot(i, v);
      box.expandByPoint(v);
      return [v.x, v.y, v.z];
    }),
    lift = mesh.isSkinnedMesh ? 0 : box.getSize(v).length() * 0.0004;
  const put = (list, i) => list.push(at[i][0] + N.getX(i) * lift, at[i][1] + N.getY(i) * lift, at[i][2] + N.getZ(i) * lift);
  for (let e = 0; e < rim.length; e += 2) {
    const [i, j] = W[rim[e]] < W[rim[e + 1]] ? [rim[e], rim[e + 1]] : [rim[e + 1], rim[e]],
      key = W[i] * 4294967296 + W[j],
      first = seen.get(key);
    if (!first) {
      seen.set(key, { i, j, cut: false });
      continue;
    }
    if (!U) continue; // the same edge with other UVs on its other side: a cut
    const off = (x, y) => hypot(U.getX(x) - U.getX(y), U.getY(x) - U.getY(y));
    first.cut ||= off(first.i, i) + off(first.j, j) > 1e-4;
  }
  for (const { i, j, cut } of seen.values()) {
    put(cut ? seams : lines, i);
    put(cut ? seams : lines, j);
  }
  const make = (list) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
  return { edges: make(lines), seams: make(seams) };
}

// --- UVs -----------------------------------------------------------------------------------------------------
/** What the unwrapper needs to know about a mesh: welded points in world space, areas, normals and neighbours of every triangle. */
function facts(mesh) {
  const g = mesh.geometry,
    ids = indexOf(g),
    w = weld(g),
    inner = pairing(g),
    n = ids.length / 3,
    p = [0, 1, 2].map(() => new THREE.Vector3());
  const corner = Uint32Array.from(ids, (i) => w[i]),
    pos = new Float64Array((w.reduce((a, b) => max(a, b), 0) + 1) * 3),
    area = new Float64Array(n),
    normal = new Float64Array(n * 3), // as long as the triangle is large
    near = Array.from({ length: n }, () => []), // [neighbour, length of the common edge]
    mate = new Int32Array(n).fill(-1), // the other half of the quad
    edges = new Map();
  for (let t = 0; t < n; t++) {
    p.forEach((v, k) => {
      mesh.getVertexPosition(ids[t * 3 + k], v).applyMatrix4(mesh.matrixWorld);
      v.toArray(pos, corner[t * 3 + k] * 3);
    });
    const c = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).multiplyScalar(0.5);
    c.toArray(normal, t * 3);
    area[t] = max(c.length(), 1e-14);
    for (let k = 0; k < 3; k++) {
      const i = corner[t * 3 + k],
        j = corner[t * 3 + ((k + 1) % 3)],
        key = min(i, j) * 4294967 + max(i, j),
        o = edges.get(key);
      if (o === undefined) edges.set(key, [t, k]);
      else if (o[0] !== t) {
        const l = p[k].distanceTo(p[(k + 1) % 3]) + 1e-9;
        near[t].push([o[0], l]);
        near[o[0]].push([t, l]);
        if (inner[t] === k && inner[o[0]] === o[1]) {
          mate[t] = o[0];
          mate[o[0]] = t;
        }
      }
    }
  }
  return { n, corner, pos, area, normal, near, mate };
}

/**
 * Sorts triangles into islands. Neighbours are joined one pair after the other, always the pair that differs least along the
 * longest common border, so what is left over as cuts runs along hard edges, where nobody sees it.
 * bend: how far an island may curve. 0 flat only, 0.37 half a cylinder, 0.5 half a ball.
 */
function grow(F, faces, bend) {
  const at = new Map(faces.map((t, i) => [t, i])),
    n = faces.length,
    area = Float64Array.from(faces, (t) => F.area[t]),
    sum = faces.map((t) => [F.normal[t * 3], F.normal[t * 3 + 1], F.normal[t * 3 + 2]]),
    near = faces.map(() => new Map()),
    into = Int32Array.from({ length: n }, (_, i) => i),
    age = new Uint32Array(n),
    heap = []; // [cost, i, j, age of i, age of j], cheapest on top
  faces.forEach((t, i) => {
    for (const [o, l] of F.near[t]) if (at.has(o)) near[i].set(at.get(o), (near[i].get(at.get(o)) || 0) + l);
  });
  const curved = (i, j) => 1 - hypot(sum[i][0] + sum[j][0], sum[i][1] + sum[j][1], sum[i][2] + sum[j][2]) / (area[i] + area[j]);
  const push = (e) => {
    let k = heap.push(e) - 1;
    for (let up = (k - 1) >> 1; k > 0 && heap[up][0] > e[0]; up = (k - 1) >> 1) {
      heap[k] = heap[up];
      k = up;
    }
    heap[k] = e;
  };
  const pop = () => {
    const first = heap[0],
      e = heap.pop();
    if (heap.length) {
      let k = 0;
      for (let c = 1; c < heap.length; c = 2 * k + 1) {
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
        if (heap[c][0] >= e[0]) break;
        heap[k] = heap[c];
        k = c;
      }
      heap[k] = e;
    }
    return first;
  };
  const offer = (i, j) => {
    const a = area[i],
      b = area[j],
      d = [0, 1, 2].reduce((s, k) => s + (sum[i][k] / a - sum[j][k] / b) ** 2, 0);
    push([(((a * b) / (a + b)) * d) / near[i].get(j), i, j, age[i], age[j]]);
  };
  const join = (i, j) => {
    into[j] = i;
    area[i] += area[j];
    for (let k = 0; k < 3; k++) sum[i][k] += sum[j][k];
    age[i]++;
    for (const [k, l] of near[j]) {
      near[k].delete(j);
      if (k === i) continue;
      const both = (near[i].get(k) || 0) + l;
      near[i].set(k, both);
      near[k].set(i, both);
    }
    near[j].clear();
  };
  faces.forEach((t, i) => {
    const o = at.get(F.mate[t]);
    if (o > i) join(i, o); // the two halves of a quad stay together
  });
  for (let i = 0; i < n; i++) if (into[i] === i) for (const j of near[i].keys()) if (i < j) offer(i, j);
  while (heap.length) {
    const [, i, j, ai, aj] = pop();
    if (into[i] !== i || into[j] !== j || age[i] !== ai || age[j] !== aj || curved(i, j) > bend) continue;
    join(i, j);
    for (const k of near[i].keys()) offer(i, k);
  }
  const whole = F.whole ?? 0;
  for (let again = true; again;) {
    again = false; // crumbs go to the neighbour they touch most
    for (let i = 0; i < n; i++) {
      if (into[i] !== i || area[i] > whole * 0.002) continue;
      const [to] = [...near[i]].filter(([k]) => curved(i, k) < bend * 1.3).sort((a, b) => b[1] - a[1])[0] ?? [];
      if (to === undefined) continue;
      join(to, i);
      again = true;
    }
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) {
    let r = i;
    while (into[r] !== r) r = into[r];
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(faces[i]);
  }
  return [...groups.values()];
}

/**
 * Lays an island flat: first as seen from its front, then every triangle turns and pulls its corners until it has its true
 * shape and size again (as rigid as possible). Returns null if that leaves folds, overlaps or too much stretch.
 */
function spread(F, faces) {
  const at = new Map(),
    from = [],
    tri = Int32Array.from(
      faces.flatMap((t) => [0, 1, 2].map((k) => F.corner[t * 3 + k])),
      (v) => at.get(v) ?? (at.set(v, from.length), from.push(v) - 1)
    ),
    n = from.length,
    m = faces.length;
  const N = new THREE.Vector3(),
    p = new THREE.Vector3();
  for (const t of faces) N.add(p.fromArray(F.normal, t * 3));
  if (N.lengthSq() < 1e-24) return null;
  N.normalize();
  const U = new THREE.Vector3(...(abs(N.x) < 0.8 ? [1, 0, 0] : [0, 1, 0])).cross(N).normalize(),
    V = new THREE.Vector3().crossVectors(N, U),
    x = Float64Array.from(from, (v) => p.fromArray(F.pos, v * 3).dot(U)),
    y = Float64Array.from(from, (v) => p.fromArray(F.pos, v * 3).dot(V));
  // true shape of every triangle in its own plane, and how strongly each edge pulls
  const shape = new Float64Array(m * 6),
    pull = new Float64Array(m * 3),
    diag = new Float64Array(n),
    q = [0, 1, 2].map(() => new THREE.Vector3());
  let size = 0;
  for (let t = 0; t < m; t++) {
    q.forEach((v, k) => v.fromArray(F.pos, from[tri[t * 3 + k]] * 3));
    const e = q[1].clone().sub(q[0]),
      f = q[2].clone().sub(q[0]),
      l = max(e.length(), 1e-9),
      fx = f.dot(e) / l,
      fy = max(sqrt(max(f.lengthSq() - fx * fx, 0)), 1e-9);
    shape.set([0, 0, l, 0, fx, fy], t * 6);
    size += (l * fy) / 2;
    for (let k = 0; k < 3; k++) {
      const [i, j, o] = [k, (k + 1) % 3, (k + 2) % 3].map((c) => c * 2 + t * 6),
        ax = shape[i] - shape[o],
        ay = shape[i + 1] - shape[o + 1],
        bx = shape[j] - shape[o],
        by = shape[j + 1] - shape[o + 1];
      const w = clamp((ax * bx + ay * by) / max(abs(ax * by - ay * bx), 1e-12), 0.02, 20); // cotangent of the angle opposite the edge
      pull[t * 3 + k] = w;
      diag[tri[t * 3 + k]] += w;
      diag[tri[t * 3 + ((k + 1) % 3)]] += w;
    }
  }
  const flat = faces.every((t) => p.fromArray(F.normal, t * 3).dot(N) > F.area[t] * 0.99999);
  const times = (a, out) => {
    out.fill(0);
    for (let t = 0; t < m; t++)
      for (let k = 0; k < 3; k++) {
        const i = tri[t * 3 + k],
          j = tri[t * 3 + ((k + 1) % 3)],
          d = pull[t * 3 + k] * (a[i] - a[j]);
        out[i] += d;
        out[j] -= d;
      }
  };
  const solve = (a, b, steps) => {
    // conjugate gradients, starting from the last answer
    const r = new Float64Array(n),
      d = new Float64Array(n),
      Ad = new Float64Array(n);
    times(a, Ad);
    let rz = 0;
    for (let i = 0; i < n; i++) {
      r[i] = b[i] - Ad[i];
      d[i] = r[i] / diag[i];
      rz += r[i] * d[i];
    }
    const stop = rz * 1e-10;
    for (let s = 0; s < steps && rz > stop && rz > 1e-26; s++) {
      times(d, Ad);
      let dAd = 0;
      for (let i = 0; i < n; i++) dAd += d[i] * Ad[i];
      if (!(dAd > 0)) break;
      const al = rz / dAd;
      let next = 0;
      for (let i = 0; i < n; i++) {
        a[i] += al * d[i];
        r[i] -= al * Ad[i];
        next += (r[i] * r[i]) / diag[i];
      }
      for (let i = 0; i < n; i++) d[i] = r[i] / diag[i] + (next / rz) * d[i];
      rz = next;
    }
  };
  const bx = new Float64Array(n),
    by = new Float64Array(n);
  for (let round = 0; round < (flat ? 0 : 24); round++) {
    bx.fill(0);
    by.fill(0);
    for (let t = 0; t < m; t++) {
      let c = 0,
        s = 0;
      for (let k = 0; k < 3; k++) {
        const [i, j] = [tri[t * 3 + k], tri[t * 3 + ((k + 1) % 3)]],
          [a, b] = [t * 6 + k * 2, t * 6 + ((k + 1) % 3) * 2],
          [ex, ey] = [shape[a] - shape[b], shape[a + 1] - shape[b + 1]],
          [gx, gy] = [x[i] - x[j], y[i] - y[j]],
          w = pull[t * 3 + k];
        c += w * (gx * ex + gy * ey);
        s += w * (gy * ex - gx * ey);
      }
      const l = hypot(c, s) || 1;
      c /= l;
      s /= l;
      for (let k = 0; k < 3; k++) {
        const [i, j] = [tri[t * 3 + k], tri[t * 3 + ((k + 1) % 3)]],
          [a, b] = [t * 6 + k * 2, t * 6 + ((k + 1) % 3) * 2],
          [ex, ey] = [shape[a] - shape[b], shape[a + 1] - shape[b + 1]],
          w = pull[t * 3 + k],
          rx = w * (c * ex - s * ey),
          ry = w * (s * ex + c * ey);
        bx[i] += rx;
        by[i] += ry;
        bx[j] -= rx;
        by[j] -= ry;
      }
    }
    solve(x, bx, 60);
    solve(y, by, 60);
  }
  // good enough? No triangle on its back, hardly any stretch, and the border must not cross itself
  let bad = 0;
  const open = new Map();
  for (let t = 0; t < m; t++) {
    const [i, j, k] = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]],
      l = shape[t * 6 + 2],
      fx = shape[t * 6 + 4],
      fy = shape[t * 6 + 5];
    const ax = (x[j] - x[i]) / l,
      ay = (y[j] - y[i]) / l,
      cx = (x[k] - x[i] - ax * fx) / fy,
      cy = (y[k] - y[i] - ay * fx) / fy,
      det = ax * cy - ay * cx,
      E = ax * ax + ay * ay + cx * cx + cy * cy;
    if (!(det > 1e-4)) return null;
    const root = sqrt(max(E * E - 4 * det * det, 0)),
      wide = sqrt((E + root) / 2),
      narrow = det / wide;
    if (wide > 1.7 || narrow < 0.6) bad += (l * fy) / 2;
    for (const [a, b] of [
      [i, j],
      [j, k],
      [k, i]
    ]) {
      const key = min(a, b) * n + max(a, b);
      if (open.has(key)) open.delete(key);
      else open.set(key, [a, b]);
    }
  }
  if (bad > size * 0.04) return null;
  const rim = [...open.values()],
    side = (a, b, c) => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  for (let e = 0; e < rim.length; e++) {
    const [a, b] = rim[e],
      x0 = min(x[a], x[b]),
      x1 = max(x[a], x[b]),
      y0 = min(y[a], y[b]),
      y1 = max(y[a], y[b]);
    for (let f = e + 1; f < rim.length; f++) {
      const [c, d] = rim[f];
      if (a === c || a === d || b === c || b === d) continue;
      if (max(x[c], x[d]) < x0 || min(x[c], x[d]) > x1 || max(y[c], y[d]) < y0 || min(y[c], y[d]) > y1) continue;
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return null;
    }
  }
  const pts = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) pts.set([x[i], y[i]], i * 2);
  return { pts, rim: rim.flat(), area: size, at };
}

/** Points of a mesh that lie on a cut are doubled, so that every island has its own. */
function split(mesh, chart, count) {
  const g = mesh.geometry,
    ids = indexOf(g),
    from = [],
    index = new Uint32Array(ids.length),
    seen = new Map();
  for (let i = 0; i < ids.length; i++) {
    const key = ids[i] * count + chart[down(i / 3)];
    if (!seen.has(key)) seen.set(key, from.push(ids[i]) - 1);
    index[i] = seen.get(key);
  }
  const out = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(index, 1));
  for (const [name, a] of Object.entries(g.attributes)) {
    if (name === 'uv') continue;
    const b = new THREE.BufferAttribute(new (a.array ?? a.data.array).constructor(from.length * a.itemSize), a.itemSize, a.normalized);
    from.forEach((s, i) => {
      for (let k = 0; k < a.itemSize; k++) b.setComponent(i, k, a.getComponent(s, k));
    });
    out.setAttribute(name, b);
  }
  out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(from.length * 2), 2));
  for (const s of g.groups) out.addGroup(s.start, s.count, s.materialIndex);
  for (const [name, list] of Object.entries(g.morphAttributes))
    out.morphAttributes[name] = list.map((a) => {
      const b = new THREE.BufferAttribute(new Float32Array(from.length * a.itemSize), a.itemSize);
      from.forEach((s, i) => {
        for (let k = 0; k < a.itemSize; k++) b.setComponent(i, k, a.getComponent(s, k));
      });
      return b;
    });
  out.morphTargetsRelative = g.morphTargetsRelative;
  out.userData = { ...g.userData }; // faces keep their order, so quads stay quads
  return out;
}

/**
 * Lays islands into the square like stones into a wall: tall ones first, each as low as it fits, in the best of four
 * directions. Hollows are filled from above, so far more of the texture is used than with a box around every island.
 * parts: what spread() returned.
 */
function pack(parts, size, padding, wanted) {
  const G = min(size, 512),
    k = size / G,
    pad = (padding / 2 + 0.5) / k,
    reach = ceil(pad);
  let total = 0;
  for (const q of parts) {
    let best = 1e18;
    const turned = (a) => {
      const c = Math.cos(a),
        s = Math.sin(a),
        o = new Float64Array(q.pts.length),
        lo = [1e9, 1e9],
        hi = [-1e9, -1e9];
      for (let i = 0; i < o.length; i += 2) {
        o[i] = q.pts[i] * c - q.pts[i + 1] * s;
        o[i + 1] = q.pts[i] * s + q.pts[i + 1] * c;
        for (const x of [0, 1]) {
          lo[x] = min(lo[x], o[i + x]);
          hi[x] = max(hi[x], o[i + x]);
        }
      }
      return { o, lo, w: hi[0] - lo[0], h: hi[1] - lo[1] };
    };
    let use = 0;
    for (let d = 0; d < 90; d += 3) {
      const t = turned((d * Math.PI) / 180);
      if (t.w * t.h < best * 0.999) {
        best = t.w * t.h;
        use = d + (t.w > t.h ? 90 : 0);
      }
    }
    const t = turned((use * Math.PI) / 180);
    q.set = t.o.map((v, i) => v - t.lo[i % 2]);
    q.w = t.w;
    q.h = t.h;
    total += q.area;
  }
  const orders = [(q) => q.h, (q) => q.area, (q) => q.h + 3 * q.w].map((f) => [...parts].sort((a, b) => f(b) - f(a)));
  const spin = (q, r, i) => {
    const x = q.set[i * 2],
      y = q.set[i * 2 + 1];
    return r === 0 ? [x, y] : r === 1 ? [q.h - y, x] : r === 2 ? [q.w - x, q.h - y] : [y, q.w - x];
  };
  const profile = (q, r, d) => {
    // the outline from below and from above, one number per column, grown by the padding
    const W = (r % 2 ? q.h : q.w) * d,
      n = max(1, ceil(W)) + 2 * reach,
      lo = new Float32Array(n).fill(1e9),
      hi = new Float32Array(n).fill(-1e9);
    for (let e = 0; e < q.rim.length; e += 2) {
      let a = spin(q, r, q.rim[e]),
        b = spin(q, r, q.rim[e + 1]);
      if (a[0] > b[0]) [a, b] = [b, a];
      const ax = a[0] * d + reach,
        bx = b[0] * d + reach,
        slope = bx - ax > 1e-6 ? ((b[1] - a[1]) * d) / (bx - ax) : 0;
      for (let c = max(0, down(ax - pad)); c <= min(n - 1, down(bx + pad)); c++) {
        const y0 = a[1] * d + slope * (clamp(c - pad, ax, bx) - ax),
          y1 = slope ? a[1] * d + slope * (clamp(c + 1 + pad, ax, bx) - ax) : b[1] * d;
        lo[c] = min(lo[c], y0, y1);
        hi[c] = max(hi[c], y0, y1);
      }
    }
    for (let c = 0; c < n; c++) {
      if (hi[c] < -1e8) lo[c] = 1e6; // nothing in this column
      lo[c] -= pad;
      hi[c] += pad;
    }
    return { r, n, lo, hi };
  };
  const lay = (d, order = orders[0]) => {
    const top = new Float32Array(G).fill(0),
      spots = new Map();
    for (const q of order) {
      let best = null;
      for (let r = 0; r < 4; r++) {
        const f = profile(q, r, d);
        for (let x = 0; x + f.n <= G; x++) {
          let y = -1e9;
          for (let c = 0; c < f.n; c++) y = max(y, top[x + c] - f.lo[c]);
          let high = 0,
            waste = 0;
          for (let c = 0; c < f.n; c++)
            if (f.hi[c] > -1e8) {
              high = max(high, y + f.hi[c]);
              waste += y + f.lo[c] - top[x + c];
            }
          const cost = high + (waste / f.n) * 0.6;
          if (high <= G && (!best || cost < best.cost)) best = { cost, x, y, f };
        }
      }
      if (!best) return null;
      for (let c = 0; c < best.f.n; c++) if (best.f.hi[c] > -1e8) top[best.x + c] = max(top[best.x + c], best.y + best.f.hi[c]);
      spots.set(q, { r: best.f.r, x: best.x + reach, y: best.y });
    }
    return spots;
  };
  let low = 0,
    spots = wanted ? lay(wanted / k) : null;
  if (spots) low = wanted / k;
  else
    for (const order of orders) {
      let high = G / sqrt(total);
      if (low) {
        const s = lay(low * 1.012, order); // is this order any better?
        if (!s) continue;
        low *= 1.012;
        spots = s;
        high = min(high, low * 1.15);
      }
      while (high - low > high * 0.006) {
        const d = (low + high) / 2,
          s = lay(d, order);
        if (s) {
          low = d;
          spots = s;
        } else high = d;
      }
    }
  if (!spots) return null;
  for (const [q, s] of spots) q.uv = (i) => spin(q, s.r, i).map((v, a) => (v * low + (a ? s.y : s.x)) / G);
  return { density: low * k, use: (total * low * low) / (G * G) };
}

/**
 * Unwraps a mesh, or a group whose meshes share one texture, into `uv`, the way an artist does it: cuts along hard edges and
 * where the form turns away, islands laid flat with as little stretch as possible, the same number of pixels per metre
 * everywhere, tightly packed. size, padding: of the texture, in pixels. bend: 0.2 many small islands without distortion,
 * 0.37 fewer and larger ones, 0.45 the least seams. texelsPerUnit: a density of your own, for models that shall look equally
 * sharp; if it does not fit, the densest that does.
 */
export function unwrap(root, { size = 1024, padding = 4, texelsPerUnit = 0, bend = 0.37 } = {}) {
  root.updateWorldMatrix(true, true);
  const parts = [],
    jobs = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const F = facts(o),
      chart = new Int32Array(F.n),
      todo = [[Array.from({ length: F.n }, (_, t) => t), bend]],
      first = parts.length;
    F.whole = F.area.reduce((a, b) => a + b, 0);
    while (todo.length) {
      const [faces, b] = todo.pop();
      for (const f of b > 0.004 ? grow(F, faces, b) : faces.map((t) => [t])) {
        const q = spread(F, f);
        if (!q && f.length > 1) {
          todo.push([f, b * 0.62]); // does not lie flat: cut this piece once more
          continue;
        }
        if (!q) continue; // a triangle without area
        for (const t of f) chart[t] = parts.length - first;
        parts.push(q);
      }
    }
    // Single quads left over around bolts and corners: try whether a neighbour can take them and still lies flat
    const lists = new Map();
    chart.forEach((c, t) => lists.set(c, [...(lists.get(c) ?? []), t]));
    const small = [...lists.keys()]
      .filter((c) => parts[first + c]?.area < F.whole * 0.004)
      .sort((c, d) => parts[first + c].area - parts[first + d].area);
    for (const c of small) {
      const touch = new Map();
      for (const t of lists.get(c)) for (const [u, l] of F.near[t]) if (chart[u] !== c) touch.set(chart[u], (touch.get(chart[u]) || 0) + l);
      for (const [d] of [...touch].sort((x, y) => y[1] - x[1]).slice(0, 3)) {
        if (!parts[first + d]) continue;
        const both = [...lists.get(d), ...lists.get(c)],
          q = spread(F, both);
        if (!q) continue;
        parts[first + d] = q;
        parts[first + c] = null;
        for (const t of lists.get(c)) chart[t] = d;
        lists.set(d, both);
        lists.delete(c);
        break;
      }
    }
    jobs.push({ mesh: o, F, chart, first });
  });
  const all = parts.filter(Boolean),
    fit = pack(all, size, padding, texelsPerUnit);
  if (!fit) throw new Error('The UV islands do not fit: use a larger size or less padding');
  for (const { mesh, F, chart, first } of jobs) {
    const g = split(mesh, chart, parts.length - first + 1),
      ids = g.index.array;
    for (let i = 0; i < ids.length; i++) {
      const q = parts[first + chart[down(i / 3)]],
        k = q?.at.get(F.corner[i]);
      if (k !== undefined) g.attributes.uv.setXY(ids[i], ...q.uv(k));
    }
    mesh.geometry = g;
  }
  return { islands: all.length, texelsPerMetre: fit.density, use: fit.use };
}

// --- Finding the detailed surface ---------------------------------------------------------------------------------
/** A tree of boxes around the triangles of a mesh, so that a ray looks at a handful of them and not at all. */
function rayTree(geometry, matrix = null) {
  const I = indexOf(geometry),
    src = geometry.attributes.position,
    n = I.length / 3,
    P = new Float32Array(src.count * 3),
    p = new THREE.Vector3();
  for (let i = 0; i < src.count; i++) {
    point(src, i, p);
    if (matrix) p.applyMatrix4(matrix);
    P.set([p.x, p.y, p.z], i * 3);
  }
  const C = new Float32Array(n * 3),
    order = Uint32Array.from({ length: n }, (_, i) => i);
  for (let t = 0; t < n; t++)
    for (let a = 0; a < 3; a++) C[t * 3 + a] = (P[I[t * 3] * 3 + a] + P[I[t * 3 + 1] * 3 + a] + P[I[t * 3 + 2] * 3 + a]) / 3;
  const B = [],
    link = []; // boxes; link: [start, count] of a leaf or [-child, 0]
  const build = (from, to) => {
    const node = link.length / 2,
      lo = [1e9, 1e9, 1e9],
      hi = [-1e9, -1e9, -1e9],
      cl = [1e9, 1e9, 1e9],
      ch = [-1e9, -1e9, -1e9];
    for (let i = from; i < to; i++) {
      const t = order[i];
      for (let a = 0; a < 3; a++) {
        for (let k = 0; k < 3; k++) {
          const v = P[I[t * 3 + k] * 3 + a];
          if (v < lo[a]) lo[a] = v;
          if (v > hi[a]) hi[a] = v;
        }
        const c = C[t * 3 + a];
        if (c < cl[a]) cl[a] = c;
        if (c > ch[a]) ch[a] = c;
      }
    }
    B.push(...lo, ...hi);
    link.push(from, to - from);
    if (to - from <= 4) return node;
    const w = [0, 1, 2].map((a) => ch[a] - cl[a]),
      ax = w[0] > w[1] && w[0] > w[2] ? 0 : w[1] > w[2] ? 1 : 2,
      cut = (cl[ax] + ch[ax]) / 2;
    let i = from,
      j = to - 1;
    while (i <= j) {
      if (C[order[i] * 3 + ax] < cut) i++;
      else {
        const x = order[i];
        order[i] = order[j];
        order[j--] = x;
      }
    }
    if (i === from || i === to) {
      order.subarray(from, to).sort((x, y) => C[x * 3 + ax] - C[y * 3 + ax]);
      i = (from + to) >> 1;
    }
    build(from, i); // the first child follows its parent
    link[node * 2] = -build(i, to);
    link[node * 2 + 1] = 0;
    return node;
  };
  build(0, n);
  const box = new Float32Array(B),
    kids = new Int32Array(link),
    stack = new Int32Array(96),
    hit = { t: 0, face: -1, u: 0, v: 0 };
  /** Nearest triangle to distance `want` along the ray, within [0, far]. facing > 0: only surfaces that look against the ray. any: the first will do. */
  const cast = (ox, oy, oz, dx, dy, dz, far, { want = 0, facing = 0, any = false } = {}) => {
    const ix = 1 / (dx || 1e-12),
      iy = 1 / (dy || 1e-12),
      iz = 1 / (dz || 1e-12);
    let top = 0,
      best = 1e9;
    stack[top++] = 0;
    hit.face = -1;
    while (top) {
      const m = stack[--top],
        b = m * 6;
      const x0 = (box[b] - ox) * ix,
        x1 = (box[b + 3] - ox) * ix,
        y0 = (box[b + 1] - oy) * iy,
        y1 = (box[b + 4] - oy) * iy,
        z0 = (box[b + 2] - oz) * iz,
        z1 = (box[b + 5] - oz) * iz;
      const enter = max(min(x0, x1), min(y0, y1), min(z0, z1), 0),
        leave = min(max(x0, x1), max(y0, y1), max(z0, z1), far);
      if (enter > leave || enter - want > best) continue;
      const count = kids[m * 2 + 1];
      if (!count) {
        stack[top++] = -kids[m * 2];
        stack[top++] = m + 1;
        continue;
      }
      for (let i = kids[m * 2], e = i + count; i < e; i++) {
        const f = order[i] * 3,
          a = I[f] * 3,
          c = I[f + 1] * 3,
          d = I[f + 2] * 3;
        const e1x = P[c] - P[a],
          e1y = P[c + 1] - P[a + 1],
          e1z = P[c + 2] - P[a + 2],
          e2x = P[d] - P[a],
          e2y = P[d + 1] - P[a + 1],
          e2z = P[d + 2] - P[a + 2];
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x,
          det = e1x * px + e1y * py + e1z * pz;
        if (facing > 0 ? det < 1e-14 : abs(det) < 1e-14) continue;
        const k = 1 / det,
          tx = ox - P[a],
          ty = oy - P[a + 1],
          tz = oz - P[a + 2],
          u = (tx * px + ty * py + tz * pz) * k;
        if (u < -1e-5 || u > 1.00001) continue;
        const qx = ty * e1z - tz * e1y,
          qy = tz * e1x - tx * e1z,
          qz = tx * e1y - ty * e1x,
          v = (dx * qx + dy * qy + dz * qz) * k;
        if (v < -1e-5 || u + v > 1.00001) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * k;
        if (t < 0 || t > far || abs(t - want) >= best) continue;
        best = abs(t - want);
        hit.t = t;
        hit.face = order[i];
        hit.u = u;
        hit.v = v;
        if (any) return hit;
      }
    }
    return hit.face < 0 ? null : hit;
  };
  return { cast, P, I, count: n };
}

/** Gives a mesh `ao` (0..1) and `curv` (-1 cavity .. +1 edge) per vertex, as far as they are missing. */
export async function shade(geometry, { rays = 24, reach = null, progress = null } = {}) {
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const P = geometry.attributes.position,
    N = geometry.attributes.normal,
    n = P.count,
    I = indexOf(geometry);
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  if (!geometry.attributes.curv) {
    const W = weld(geometry),
      sum = new Float32Array(n),
      cnt = new Float32Array(n),
      a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      p = new THREE.Vector3(),
      q = new THREE.Vector3();
    for (let t = 0; t < I.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const i = I[t + k],
          j = I[t + ((k + 1) % 3)];
        point(P, i, p);
        point(P, j, q);
        point(N, i, a);
        point(N, j, b);
        const d = q.sub(p),
          L = d.length() || 1;
        const c = (b.sub(a).dot(d) / (L * L)) * geometry.boundingSphere.radius * 0.05;
        for (const x of [W[i], W[j]]) {
          sum[x] += c;
          cnt[x]++;
        }
      }
    geometry.setAttribute(
      'curv',
      new THREE.BufferAttribute(
        Float32Array.from({ length: n }, (_, i) => clamp(sum[W[i]] / (cnt[W[i]] || 1), -1, 1)),
        1
      )
    );
  }
  if (!geometry.attributes.ao) {
    const tree = rayTree(geometry),
      far = reach ?? geometry.boundingSphere.radius * 0.45,
      A = new Float32Array(n),
      dirs = Array.from({ length: rays }, (_, i) => {
        const r = sqrt((i + 0.5) / rays),
          t = i * 2.39996;
        return [Math.cos(t) * r, Math.sin(t) * r, sqrt(1 - r * r)];
      }); // more rays where they count more
    let clock = performance.now();
    for (let i = 0; i < n; i++) {
      const nx = N.getX(i),
        ny = N.getY(i),
        nz = N.getZ(i),
        s = abs(ny) > 0.9 ? [1, 0, 0] : [0, 1, 0],
        tx = s[1] * nz - s[2] * ny,
        ty = s[2] * nx - s[0] * nz,
        tz = s[0] * ny - s[1] * nx,
        l = 1 / hypot(tx, ty, tz),
        ax = tx * l,
        ay = ty * l,
        az = tz * l,
        bx = ny * az - nz * ay,
        by = nz * ax - nx * az,
        bz = nx * ay - ny * ax,
        o = far * 0.004;
      let open = 0;
      for (const [x, y, z] of dirs) {
        const h = tree.cast(
          P.getX(i) + nx * o,
          P.getY(i) + ny * o,
          P.getZ(i) + nz * o,
          ax * x + bx * y + nx * z,
          ay * x + by * y + ny * z,
          az * x + bz * y + nz * z,
          far,
          { any: true }
        );
        open += h ? min(1, h.t / far) ** 0.7 : 1;
      }
      A[i] = open / rays;
      if ((i & 255) === 0 && performance.now() - clock > 40) {
        progress?.(i / n);
        await breathe();
        clock = performance.now();
      }
    }
    geometry.setAttribute('ao', new THREE.BufferAttribute(A, 1));
  }
  return geometry;
}

// --- Baking ----------------------------------------------------------------------------------------------------------------
const pixelsOf = (map) => {
  const im = map?.image;
  if (!im) return null;
  if (im.data) return { data: im.data, w: im.width, h: im.height, flip: map.flipY };
  const c = new OffscreenCanvas(im.width, im.height),
    x = c.getContext('2d');
  x.drawImage(im, 0, 0);
  return { data: x.getImageData(0, 0, im.width, im.height).data, w: im.width, h: im.height, flip: map.flipY };
};
function sheet(data, size, srgb) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
/** Colours run out over the edge of the islands, or the mipmaps pull in the background and every seam shows. */
function pad(list, mask, size, steps) {
  let rim = [];
  for (let i = 0; i < mask.length; i++) if (!mask[i]) rim.push(i);
  for (let s = 0; s < steps; s++) {
    const next = [],
      fill = [];
    for (const i of rim) {
      const x = i % size,
        y = (i / size) | 0;
      let n = 0;
      const sum = list.map(() => [0, 0, 0]);
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          const u = x + a,
            v = y + b;
          if (u < 0 || v < 0 || u >= size || v >= size) continue;
          const j = v * size + u;
          if (!mask[j]) continue;
          n++;
          list.forEach((d, k) => {
            for (let c = 0; c < 3; c++) sum[k][c] += d[j * 4 + c];
          });
        }
      if (n) {
        fill.push(i);
        list.forEach((d, k) => {
          for (let c = 0; c < 3; c++) d[i * 4 + c] = sum[k][c] / n;
        });
      } else next.push(i);
    }
    for (const i of fill) mask[i] = 1;
    rim = next;
  }
}

/**
 * Writes the detail of `high` into textures of `low` (both meshes, or geometries in the same space). For every pixel a
 * ray runs from a shell around the light model to the detailed one.
 * cage: thickness of that shell in metres; too thin leaves holes, too thick catches a neighbour.
 * Returns { normal, ao, curvature, color?, misses, size }. The normal map fits three.js, Blender, Unity and Godot
 * (OpenGL style, green up); Unreal wants flipGreen: true.
 */
export async function bakeMaps(high, low, { size = 1024, cage = null, padding = null, flipGreen = false, progress = null } = {}) {
  const hg = high.geometry ?? high,
    lg = low.geometry ?? low;
  if (!lg.attributes.uv) throw new Error('The low mesh has no UVs yet: call unwrap() first');
  high.updateWorldMatrix?.(true, false);
  low.updateWorldMatrix?.(true, false);
  const space = high.matrixWorld && low.matrixWorld ? low.matrixWorld.clone().invert().multiply(high.matrixWorld) : null; // everything happens in the space of the low mesh
  await shade(hg, { progress: (k) => progress?.(k * 0.5) });
  const tree = rayTree(hg, space),
    HI = tree.I,
    HN = hg.attributes.normal,
    HA = hg.attributes.ao,
    HC = hg.attributes.curv,
    HK = hg.attributes.color,
    HU = hg.attributes.uv,
    hm = high.material,
    photo = pixelsOf(hm?.map),
    turn = space ? new THREE.Matrix3().getNormalMatrix(space) : null;
  const LP = lg.attributes.position,
    LN = lg.attributes.normal,
    LU = lg.attributes.uv,
    LT = lg.attributes.tangent,
    LI = indexOf(lg);
  if (!lg.boundingSphere) lg.computeBoundingSphere();
  const shell = cage ?? lg.boundingSphere.radius * 0.03,
    px = size * size,
    mask = new Uint8Array(px),
    nor = new Uint8Array(px * 4).fill(255),
    ao = new Uint8Array(px * 4).fill(255),
    cur = new Uint8Array(px * 4).fill(255),
    col = HK || photo ? new Uint8Array(px * 4).fill(255) : null;
  for (let i = 0; i < px; i++) {
    nor[i * 4] = nor[i * 4 + 1] = 128;
    cur[i * 4] = cur[i * 4 + 1] = cur[i * 4 + 2] = 128;
  }
  let misses = 0,
    all = 0,
    clock = performance.now();
  const p = [0, 1, 2].map(() => new THREE.Vector3()),
    n = [0, 1, 2].map(() => new THREE.Vector3()),
    t4 = [0, 1, 2].map(() => new THREE.Vector4()),
    N = new THREE.Vector3(),
    O = new THREE.Vector3(),
    T = new THREE.Vector3(),
    B = new THREE.Vector3(),
    H = new THREE.Vector3(),
    e1 = new THREE.Vector3(),
    e2 = new THREE.Vector3(),
    q1 = new THREE.Vector3(),
    q0 = new THREE.Vector3();
  for (let f = 0; f < LI.length; f += 3) {
    const u = [],
      v = [];
    for (let k = 0; k < 3; k++) {
      const i = LI[f + k];
      point(LP, i, p[k]);
      point(LN, i, n[k]);
      if (LT) t4[k].fromBufferAttribute(LT, i);
      u.push(LU.getX(i) * size);
      v.push(LU.getY(i) * size);
    }
    const area = (u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0]);
    if (abs(area) < 1e-9) continue;
    e1.subVectors(p[1], p[0]);
    e2.subVectors(p[2], p[0]);
    const s1 = u[1] - u[0],
      t1 = v[1] - v[0],
      s2 = u[2] - u[0],
      t2 = v[2] - v[0];
    for (let y = max(0, down(min(...v) - 0.5)); y <= min(size - 1, ceil(max(...v) + 0.5)); y++)
      for (let x = max(0, down(min(...u) - 0.5)); x <= min(size - 1, ceil(max(...u) + 0.5)); x++) {
        const X = x + 0.5,
          Y = y + 0.5,
          b1 = ((X - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (Y - v[0])) / area,
          b2 = ((u[1] - u[0]) * (Y - v[0]) - (X - u[0]) * (v[1] - v[0])) / area,
          b0 = 1 - b1 - b2;
        if (b0 < -1e-6 || b1 < -1e-6 || b2 < -1e-6) continue;
        O.set(0, 0, 0).addScaledVector(p[0], b0).addScaledVector(p[1], b1).addScaledVector(p[2], b2);
        N.set(0, 0, 0).addScaledVector(n[0], b0).addScaledVector(n[1], b1).addScaledVector(n[2], b2).normalize();
        const at = y * size + x;
        all++;
        const h = tree.cast(O.x + N.x * shell, O.y + N.y * shell, O.z + N.z * shell, -N.x, -N.y, -N.z, shell * 2.4, {
          want: shell,
          facing: 1
        });
        if (!h) {
          misses++;
          continue;
        }
        mask[at] = 1;
        const a = HI[h.face * 3],
          b = HI[h.face * 3 + 1],
          c = HI[h.face * 3 + 2],
          w = 1 - h.u - h.v,
          blend = (A, get) => A[get](a) * w + A[get](b) * h.u + A[get](c) * h.v;
        H.set(blend(HN, 'getX'), blend(HN, 'getY'), blend(HN, 'getZ'));
        if (turn) H.applyMatrix3(turn);
        H.normalize();
        if (LT) {
          T.set(
            t4[0].x * b0 + t4[1].x * b1 + t4[2].x * b2,
            t4[0].y * b0 + t4[1].y * b1 + t4[2].y * b2,
            t4[0].z * b0 + t4[1].z * b1 + t4[2].z * b2
          ).normalize();
          B.crossVectors(N, T).multiplyScalar(t4[0].w);
        } // MikkTSpace tangents, as other engines use them
        else {
          q1.crossVectors(e2, N);
          q0.crossVectors(N, e1);
          T.copy(q1).multiplyScalar(s1).addScaledVector(q0, s2);
          B.copy(q1).multiplyScalar(t1).addScaledVector(q0, t2);
          const k = Math.sign(area) / sqrt(max(T.lengthSq(), B.lengthSq()) || 1);
          T.multiplyScalar(k);
          B.multiplyScalar(k);
        } // the frame three.js derives by itself
        let nx = H.dot(T),
          ny = H.dot(B);
        const nz = max(H.dot(N), 0.02),
          L = hypot(nx, ny, nz);
        nx /= L;
        ny /= L;
        if (flipGreen) ny = -ny;
        nor[at * 4] = nx * 127.5 + 128;
        nor[at * 4 + 1] = ny * 127.5 + 128;
        nor[at * 4 + 2] = (nz / L) * 127.5 + 128;
        ao[at * 4] = ao[at * 4 + 1] = ao[at * 4 + 2] = blend(HA, 'getX') * 255;
        cur[at * 4] = cur[at * 4 + 1] = cur[at * 4 + 2] = blend(HC, 'getX') * 127.5 + 128;
        if (col) {
          let r = 1,
            g = 1,
            bl = 1;
          if (HK) {
            r = blend(HK, 'getX');
            g = blend(HK, 'getY');
            bl = blend(HK, 'getZ');
          }
          if (photo) {
            const U = blend(HU, 'getX'),
              V = blend(HU, 'getY'),
              j = (((((photo.flip ? 1 - V : V) % 1) + 1) % 1) * photo.h) | 0,
              i = ((((U % 1) + 1) % 1) * photo.w) | 0,
              z = (min(j, photo.h - 1) * photo.w + min(i, photo.w - 1)) * 4;
            r *= photo.data[z] / 255;
            g *= photo.data[z + 1] / 255;
            bl *= photo.data[z + 2] / 255;
          } else {
            const s = (k) => (k <= 0.0031308 ? k * 12.92 : 1.055 * k ** (1 / 2.4) - 0.055);
            r = s(r);
            g = s(g);
            bl = s(bl);
          }
          col[at * 4] = r * 255;
          col[at * 4 + 1] = g * 255;
          col[at * 4 + 2] = bl * 255;
        }
      }
    if ((f & 63) === 0 && performance.now() - clock > 40) {
      progress?.(0.5 + (f / LI.length) * 0.5);
      await breathe();
      clock = performance.now();
    }
  }
  pad([nor, ao, cur, ...(col ? [col] : [])], mask, size, padding ?? max(8, size >> 7));
  progress?.(1);
  return {
    normal: sheet(nor, size),
    ao: sheet(ao, size),
    curvature: sheet(cur, size),
    color: col ? sheet(col, size, true) : null,
    misses: all ? misses / all : 1,
    size
  };
}

/**
 * Turns any material of the kit, also a purely computed one, into ordinary textures by drawing the mesh spread out over
 * its UVs. Returns { map, normalMap, orm } ready for MeshStandardMaterial and for every other engine.
 */
export async function flatten(stage, mesh, { size = 1024 } = {}) {
  const { renderer } = stage,
    src = mesh.material,
    scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(),
    rt = new THREE.RenderTarget(size, size, { type: THREE.UnsignedByteType, depthBuffer: false }),
    copy = new THREE.Mesh(mesh.geometry),
    out = [];
  mesh.updateWorldMatrix(true, false);
  copy.matrixAutoUpdate = false;
  copy.matrix.copy(mesh.matrixWorld);
  copy.frustumCulled = false;
  for (const k of ['size', 'shift']) if (mesh.userData[k]) copy.userData[k] = new THREE.Vector3().copy(mesh.userData[k]); // the same chips and stains as on screen
  scene.add(copy);
  const rgb =
      src.albedoNode ??
      src.colorNode ??
      (src.map ? texture(src.map, uv()).rgb.mul(color(src.color ?? 0xffffff)) : color(src.color ?? 0xffffff)),
    rough = src.roughnessNode ?? float(src.roughness ?? 1),
    metal = src.metalnessNode ?? float(src.metalness ?? 0),
    occ = src.aoNode ?? float(1),
    n = (src.normalNode ?? normalView).toVar();
  const toSRGB = (c) =>
    mix(
      c.mul(12.92),
      c
        .pow(1 / 2.4)
        .mul(1.055)
        .sub(0.055),
      step(vec3(0.0031308), c)
    );
  const sheets = [
    Fn(() => vec4(toSRGB(vec3(rgb).clamp(0, 1)), 1))(),
    Fn(() => {
      const k = n.normalize();
      return vec4(vec3(k.dot(tangentView), k.dot(bitangentView), k.dot(normalView)).normalize().mul(0.5).add(0.5), 1);
    })(),
    vec4(occ, rough, metal, 1)
  ];
  const before = renderer.getRenderTarget(),
    tone = renderer.toneMapping,
    space = renderer.outputColorSpace,
    clear = renderer.getClearColor(new THREE.Color()),
    alpha = renderer.getClearAlpha();
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  for (const s of sheets) {
    const m = new THREE.NodeMaterial();
    m.vertexNode = vec4(uv().mul(2).sub(1), 0.5, 1);
    m.fragmentNode = s;
    m.side = THREE.DoubleSide;
    m.depthTest = m.depthWrite = false;
    copy.material = m;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, cam);
    const raw = new Uint8Array(await renderer.readRenderTargetPixelsAsync(rt, 0, 0, size, size)),
      row = raw.length / size,
      d = new Uint8Array(size * size * 4),
      flip = !renderer.backend.isWebGPUBackend; // WebGPU starts at the top left, UVs at the bottom left
    for (let y = 0; y < size; y++) d.set(raw.subarray(row * y, row * y + size * 4), (flip ? y : size - 1 - y) * size * 4);
    const mask = new Uint8Array(size * size);
    for (let i = 0; i < mask.length; i++) {
      mask[i] = d[i * 4 + 3] > 0 ? 1 : 0;
      d[i * 4 + 3] = 255;
    }
    pad([d], mask, size, max(6, size >> 7));
    out.push(d);
    m.dispose();
  }
  renderer.setRenderTarget(before);
  renderer.toneMapping = tone;
  renderer.outputColorSpace = space;
  renderer.setClearColor(clear, alpha);
  rt.dispose();
  return { map: sheet(out[0], size, true), normalMap: sheet(out[1], size), orm: sheet(out[2], size) };
}

// --- LODs, numbers, export ----------------------------------------------------------------------------------------------------
/** A lighter copy. UVs, normals and the outline are protected. ratio: share of the triangles to keep. */
export async function simplify(geometry, ratio = 0.4, { error = 0.02 } = {}) {
  await MeshoptSimplifier.ready;
  const P = geometry.attributes.position,
    N = geometry.attributes.normal,
    U = geometry.attributes.uv,
    pos = new Float32Array(P.count * 3),
    extra = new Float32Array(P.count * 5),
    I = Uint32Array.from(indexOf(geometry));
  for (let i = 0; i < P.count; i++) {
    pos.set([P.getX(i), P.getY(i), P.getZ(i)], i * 3);
    extra.set([N.getX(i), N.getY(i), N.getZ(i), U?.getX(i) ?? 0, U?.getY(i) ?? 0], i * 5);
  }
  const [index] = MeshoptSimplifier.simplifyWithAttributes(
    I,
    pos,
    3,
    extra,
    5,
    [0.5, 0.5, 0.5, 1, 1],
    null,
    down((I.length * ratio) / 3) * 3,
    error,
    ['LockBorder']
  );
  const g = new THREE.BufferGeometry(),
    slot = new Map(),
    order = [],
    idx = Array.from(index, (i) => {
      if (!slot.has(i)) {
        slot.set(i, order.length);
        order.push(i);
      }
      return slot.get(i);
    });
  for (const [name, a] of Object.entries(geometry.attributes)) {
    const o = new a.array.constructor(order.length * a.itemSize);
    order.forEach((i, k) => {
      for (let c = 0; c < a.itemSize; c++) o[k * a.itemSize + c] = a.array[i * a.itemSize + c];
    });
    g.setAttribute(name, new THREE.BufferAttribute(o, a.itemSize, a.normalized));
  }
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
const drawn = (o) => o.isMesh && o.visible && !o.userData.wire && (o.layers.mask & 1) === 1; // not a hidden LOD and not a mesh that only casts shadows
/**
 * The numbers an artist checks before handing over a model. size: of its textures. texelsPerCm is [least, most] over the
 * texture sets; stretched is the share of the surface whose texture is pulled more than twice as long one way as the other.
 */
export function report(root, size = 1024) {
  const out = { meshes: 0, triangles: 0, vertices: 0, quads: 0, islands: 0, texelsPerCm: [0, 0], uvUse: 0, stretched: 0 },
    G = 256,
    sets = new Map(),
    p = [0, 1, 2].map(() => new THREE.Vector3()),
    a = new THREE.Vector3(),
    b = new THREE.Vector3();
  let bad = 0,
    all = 0,
    faces = 0,
    quads = 0;
  root.updateMatrixWorld?.(true);
  root.traverse((o) => {
    if (!drawn(o)) return;
    const g = o.geometry,
      I = indexOf(g),
      U = g.attributes.uv,
      n = I.length / 3,
      pairs = pairing(g).filter((k) => k >= 0).length / 2,
      V = g.attributes.position.count;
    out.meshes++;
    out.triangles += n;
    out.vertices += V;
    quads += pairs;
    faces += n - pairs;
    if (!U || o.material.alphaTest || o.material.maskNode) return; // hair cards and leaves lie on top of each other on purpose
    if (!sets.has(o.material)) sets.set(o.material, { grid: new Uint8Array(G * G), world: 0, sheet: 0 });
    const set = sets.get(o.material),
      link = Uint32Array.from({ length: V }, (_, i) => i),
      find = (i) => {
        while (link[i] !== i) i = link[i] = link[link[i]];
        return i;
      };
    for (let t = 0; t < I.length; t += 3) {
      const [i, j, k] = [I[t], I[t + 1], I[t + 2]];
      [i, j, k].forEach((c, x) => o.getVertexPosition(c, p[x]).applyMatrix4(o.matrixWorld));
      const u = [i, j, k].map((c) => U.getX(c)),
        v = [i, j, k].map((c) => U.getY(c)),
        s1 = u[1] - u[0],
        t1 = v[1] - v[0],
        s2 = u[2] - u[0],
        t2 = v[2] - v[0],
        D = s1 * t2 - s2 * t1;
      a.subVectors(p[1], p[0]);
      b.subVectors(p[2], p[0]);
      const aa = a.dot(a),
        bb = b.dot(b),
        ab = a.dot(b),
        A = sqrt(max(aa * bb - ab * ab, 0)) / 2,
        E = t2 * t2 * aa - 2 * t1 * t2 * ab + t1 * t1 * bb,
        F = -(s2 * t2 * aa) + (s1 * t2 + s2 * t1) * ab - s1 * t1 * bb,
        H = s2 * s2 * aa - 2 * s1 * s2 * ab + s1 * s1 * bb,
        w = sqrt(max((E - H) ** 2 + 4 * F * F, 0)); // first fundamental form of the map from UV to surface
      if (E + H - w <= 0 || (E + H + w) / (E + H - w) > 4) bad += A;
      all += A;
      set.world += A;
      set.sheet += abs(D) / 2;
      link[find(j)] = find(i);
      link[find(k)] = find(i);
      const X = u.map((q) => q * G),
        Y = v.map((q) => q * G),
        DG = D * G * G;
      for (let y = max(0, down(min(...Y))); y <= min(G - 1, max(...Y)); y++)
        for (let x = max(0, down(min(...X))); x <= min(G - 1, max(...X)); x++) {
          const w1 = ((x + 0.5 - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (y + 0.5 - Y[0])) / DG,
            w2 = ((X[1] - X[0]) * (y + 0.5 - Y[0]) - (x + 0.5 - X[0]) * (Y[1] - Y[0])) / DG;
          if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) set.grid[y * G + x] = 1;
        }
    }
    const roots = new Set();
    for (const i of I) roots.add(find(i));
    out.islands += roots.size;
  });
  const dense = [...sets.values()].filter((s) => s.world).map((s) => +((sqrt(s.sheet / s.world) * size) / 100).toFixed(1)),
    used = [...sets.values()].map((s) => s.grid.reduce((x, y) => x + y, 0) / s.grid.length);
  out.quads = faces ? Math.round((quads / faces) * 100) : 0;
  out.stretched = +((bad / (all || 1)) * 100).toFixed(1);
  if (dense.length) {
    out.texelsPerCm = [min(...dense), max(...dense)];
    out.uvUse = Math.round((used.reduce((x, y) => x + y, 0) / used.length) * 100);
  }
  return out;
}
/** The exporter wants pictures it can draw, not bare numbers. */
function drawable(t) {
  if (!t?.image?.data) return t;
  const { data, width, height } = t.image,
    c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const out = new THREE.CanvasTexture(c);
  out.flipY = t.flipY;
  out.colorSpace = t.colorSpace;
  return out;
}

/** Downloads models as one GLB. Computed materials become textures first; meshes need UVs for that. */
export async function exportGLB(stage, root, name = 'model.glb', { size = 1024, download = true } = {}) {
  const copy = root.clone(true),
    jobs = [];
  copy.position.set(0, 0, 0);
  copy.updateMatrixWorld(true);
  copy.traverse((o) => {
    if (o.isMesh) jobs.push(o);
  });
  for (const o of jobs) {
    if (o.userData.wire) {
      o.removeFromParent();
      continue;
    }
    const f =
        o.geometry.attributes.uv && (o.material.albedoNode || o.material.colorNode || o.material.normalNode)
          ? await flatten(stage, o, { size })
          : null,
      m = o.material,
      orm = drawable(f?.orm);
    o.material = f
      ? new THREE.MeshStandardMaterial({
          map: drawable(f.map),
          normalMap: drawable(f.normalMap),
          roughnessMap: orm,
          metalnessMap: orm,
          aoMap: orm,
          roughness: 1,
          metalness: 1,
          name: m.name || o.name
        })
      : new THREE.MeshStandardMaterial({
          map: drawable(m.map),
          color: m.color,
          normalMap: drawable(m.normalMap),
          normalScale: m.normalScale,
          roughnessMap: drawable(m.roughnessMap),
          metalnessMap: drawable(m.metalnessMap),
          aoMap: drawable(m.aoMap),
          roughness: m.roughness ?? 1,
          metalness: m.metalness ?? 0,
          name: m.name || o.name
        });
    const g = (o.geometry = o.geometry.clone());
    for (const k of Object.keys(g.attributes))
      if (!/^(position|normal|uv|uv1|tangent|color|skinIndex|skinWeight)$/.test(k)) g.deleteAttribute(k);
    g.userData = {};
    o.userData = {};
  }
  const data = await new GLTFExporter().parseAsync(copy, { binary: true, onlyVisible: false });
  if (download) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  }
  return data;
}

// --- Looking at a model the way its maker does ------------------------------------------------------------------------------------
export const VIEWS = ['final', 'clay', 'wireframe', 'checker', 'normal', 'ao', 'curvature', 'roughness', 'albedo'];
/**
 * Shows the same model in different ways: view('wireframe'). maps: what bakeMaps returned, if anything; otherwise the
 * textures of the model itself are used. Wireframes of a skinned mesh are taken from the pose of that moment.
 */
export function createInspector(stage, root, { maps = null, size = 1024 } = {}) {
  const meshes = [],
    lines = new THREE.Group(),
    made = new Map(),
    flat = (node) => {
      const m = new THREE.MeshBasicNodeMaterial();
      m.colorNode = node;
      m.side = THREE.DoubleSide;
      return m;
    };
  root.traverse((o) => {
    if (drawn(o)) meshes.push([o, o.material]);
  });
  root.add(lines);
  const source = (m) => m.userData.source ?? m,
    tex = (t, ch) => (t ? (ch ? vec3(texture(t, uv())[ch]) : texture(t, uv()).rgb) : null),
    cut = (m, to) => {
      if (m.maskNode) to.maskNode = m.maskNode;
      return to;
    }; // cut-out hair stays cut out
  const tile = (n) => {
    const c = floor(uv().mul(n)),
      k = c.x.add(c.y).mod(2),
      big = floor(uv().mul(n / 8)),
      t = big.x.mul(0.37).add(big.y.mul(0.61)).fract();
    return mix(vec3(0.09), mix(vec3(0.75, 0.42, 0.2), vec3(0.2, 0.5, 0.72), t), k.mul(0.8).add(0.12));
  };
  const clay = (m, lit, detail) => {
    const c = new THREE.MeshStandardNodeMaterial({
        color: new THREE.Color(lit, lit * 0.97, lit * 0.93),
        roughness: 0.72,
        side: m.side,
        polygonOffset: !detail,
        polygonOffsetFactor: 1.5,
        polygonOffsetUnits: 2
      }),
      n = maps?.normal ?? source(m).normalMap;
    if (detail) {
      if (n) c.normalMap = n;
      else if (m.normalNode) c.normalNode = m.normalNode;
    }
    return c;
  };
  const skins = {
    final: (m) => m,
    clay: (m) => cut(m, clay(m, 0.36, true)),
    wireframe: (m) => cut(m, clay(m, 0.42, false)),
    checker: (m) => {
      const c = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
      c.colorNode = tile(64);
      return cut(m, c);
    },
    normal: (m) => cut(m, flat(tex(maps?.normal ?? source(m).normalMap) ?? normalGeometry.mul(0.5).add(0.5))),
    ao: (m) => cut(m, flat(tex(maps?.ao ?? source(m).aoMap, 'r') ?? vec3(m.aoNode ?? 1))),
    curvature: (m) => cut(m, flat(tex(maps?.curvature, 'r') ?? vec3(0.5))),
    roughness: (m) => cut(m, flat(vec3(m.roughnessNode ?? tex(m.roughnessMap, 'g') ?? m.roughness ?? 0.5))),
    albedo: (m) => cut(m, flat(vec3(m.albedoNode ?? m.colorNode ?? tex(m.map) ?? color(m.color ?? 0xffffff))))
  };
  return {
    view(mode) {
      for (const [o, m] of meshes) {
        const key = mode + m.uuid;
        if (!made.has(key)) made.set(key, skins[mode](m));
        o.material = made.get(key);
      }
      if (mode === 'wireframe' && (!lines.children.length || meshes.some(([o]) => o.isSkinnedMesh))) {
        for (const l of [...lines.children]) {
          l.geometry.dispose();
          l.removeFromParent();
        }
        root.updateMatrixWorld(true);
        for (const [o, m] of meshes)
          if (!m.maskNode) {
            const w = wires(o);
            for (const [g, c] of [
              [w.edges, 0x101316],
              [w.seams, 0xe8641b]
            ]) {
              const l = new THREE.LineSegments(g, new THREE.LineBasicNodeMaterial({ color: c }));
              l.userData.wire = true;
              l.frustumCulled = false;
              l.matrixAutoUpdate = false;
              l.matrix.copy(root.matrixWorld).invert().multiply(o.matrixWorld);
              lines.add(l);
            }
          }
      }
      lines.visible = mode === 'wireframe';
      stage.cut?.();
    },
    report: () => report(root, size),
    /** The texture sets of the model, as { name, material }. */
    sets: () => [
      ...new Map(
        meshes.filter(([, m]) => !m.maskNode && !m.alphaTest).map(([, m]) => [m, { name: m.name || 'material', material: m }])
      ).values()
    ],
    /** Draws the UV islands, over a map if you give one, on a 2D canvas. only: one material, for models with several texture sets. */
    sheet(canvas, map = null, only = null) {
      const c = canvas.getContext('2d'),
        S = canvas.width,
        flip = map ? map.flipY || !!map.image?.data : meshes.some(([, m]) => source(m).map?.flipY) || !!maps; // glTF counts v from the top
      c.fillStyle = '#191c20';
      c.fillRect(0, 0, S, S);
      if (map?.image) {
        let im = map.image;
        if (im.data) {
          const k = new OffscreenCanvas(im.width, im.height);
          k.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
          im = k;
        }
        c.save();
        if (map.image.data) {
          c.translate(0, S);
          c.scale(1, -1);
        }
        c.drawImage(im, 0, 0, S, S);
        c.restore();
      }
      c.lineWidth = S / 1100;
      c.strokeStyle = map ? '#ffffff80' : '#9fb4c8';
      c.beginPath();
      for (const [o, m] of meshes) {
        const U = o.geometry.attributes.uv;
        if (!U || m.maskNode || m.alphaTest || (only && m !== only)) continue;
        const e = outline(o.geometry);
        for (let k = 0; k < e.length; k += 2) {
          c.moveTo(U.getX(e[k]) * S, (flip ? 1 - U.getY(e[k]) : U.getY(e[k])) * S);
          c.lineTo(U.getX(e[k + 1]) * S, (flip ? 1 - U.getY(e[k + 1]) : U.getY(e[k + 1])) * S);
        }
      }
      c.stroke();
    }
  };
}
