// Trees by space colonization: points of light are scattered through the crown, branches grow towards the
// nearest ones and use them up. Thickness follows the pipe model (Leonardo's rule).
import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraViewMatrix,
  color,
  dot,
  float,
  hash,
  instanceIndex,
  mix,
  normalLocal,
  normalMap,
  normalize,
  normalWorldGeometry,
  positionLocal,
  positionPrevious,
  sin,
  smoothstep,
  texture,
  uv,
  varying,
  vec2,
  vec3
} from 'three/tsl';
import { env, clamp, lerp, litSimple, rng, smooth } from './env.js';
import { FoliageMaterial, SurfaceMaterial, bakePBR, wetten } from './materials.js';
import { createInstances } from './lod.js';

const ENVELOPE = {
  // crown shape: t = height inside the crown (0-1) -> relative radius
  round: (t) => Math.sqrt(Math.max(0, 1 - (t * 2 - 0.9) ** 2 / 1.21)),
  oak: (t) => Math.sqrt(Math.max(0, 1 - (t * 1.7 - 0.55) ** 2 / 1.33)),
  cone: (t) => (1 - t) ** 0.85,
  column: (t) => Math.min(1, t * 6) * (1 - t) ** 0.35 * 0.8,
  flat: (t) => smooth(0.35, 0.8, t) * Math.sqrt(Math.max(0, 1.02 - t)) * 1.6
};

export function growTree({
  seed = 1,
  height = 9,
  clear = 0.26,
  radius = 3.4,
  shape = 'round',
  points = 1300,
  step = 0.25,
  thickness = 0.19,
  droop = 0.02,
  wander = 0.22,
  leafSize = 0.74,
  leafCount = 1500,
  bare = false
} = {}) {
  const r = rng(seed * 131 + 7),
    env2 = ENVELOPE[shape] || shape,
    y0 = height * clear,
    H = height - y0;
  const A = [];
  while (A.length < points) {
    const t = r(),
      a = r() * 6.2832,
      m = env2(t) * radius,
      d = Math.sqrt(r()) * m;
    if (d < m * 0.28 && r() < 0.55) continue;
    A.push({ x: Math.cos(a) * d, y: y0 + t * H, z: Math.sin(a) * d, n: 0, d: 1e9 });
  }
  const N = [{ x: 0, y: 0, z: 0, p: -1, dx: 0, dy: 1, dz: 0, kids: [] }];
  const add = (p, dx, dy, dz) => {
    const o = N[p],
      n = { x: o.x + dx * step, y: o.y + dy * step, z: o.z + dz * step, p, dx, dy, dz, kids: [] };
    o.kids.push(N.length);
    N.push(n);
    return N.length - 1;
  };
  let tip = 0,
    wx = 0,
    wz = 0;
  while (N[tip].y < y0 + H * 0.12) {
    wx = wx * 0.8 + (r() - 0.5) * wander;
    wz = wz * 0.8 + (r() - 0.5) * wander;
    const L = Math.hypot(wx, 1, wz);
    tip = add(tip, wx / L, 1 / L, wz / L);
  }
  const see = (i) => {
    const n = N[i];
    for (const a of A) {
      const d = (a.x - n.x) ** 2 + (a.y - n.y) ** 2 + (a.z - n.z) ** 2;
      if (d < a.d) {
        a.d = d;
        a.n = i;
      }
    }
  };
  for (let i = 0; i < N.length; i++) see(i);
  const kill = (step * 1.7) ** 2,
    reach = (Math.max(radius, H) * 0.75) ** 2;
  for (let it = 0; it < 160 && A.length && N.length < 5200; it++) {
    const pull = new Map();
    for (const a of A) {
      if (a.d > reach) continue;
      const n = N[a.n],
        l = 1 / Math.sqrt(a.d),
        q = pull.get(a.n) || [0, 0, 0];
      q[0] += (a.x - n.x) * l;
      q[1] += (a.y - n.y) * l;
      q[2] += (a.z - n.z) * l;
      pull.set(a.n, q);
    }
    if (!pull.size) break;
    const from = N.length;
    for (const [i, q] of pull) {
      const n = N[i],
        l = 1 / (Math.hypot(...q) || 1);
      if (n.kids.length > 3) continue;
      const x = q[0] * l * 0.8 + n.dx * 0.45 + (r() - 0.5) * wander,
        y = q[1] * l * 0.8 + n.dy * 0.45 + (r() - 0.5) * wander - droop * Math.hypot(n.x, n.z),
        z = q[2] * l * 0.8 + n.dz * 0.45 + (r() - 0.5) * wander;
      const k = 1 / Math.hypot(x, y, z);
      add(i, x * k, y * k, z * k);
    }
    for (let i = from; i < N.length; i++) see(i);
    for (let i = A.length - 1; i >= 0; i--)
      if (A[i].d < kill) {
        A[i] = A[A.length - 1];
        A.pop();
      }
  }
  // The exponent is chosen so that the outermost twigs end up about 9 mm thick (1.8-2.6 in nature)
  const tips = N.reduce((s, n) => s + (n.kids.length ? 0 : 1), 0),
    e = clamp(Math.log(tips + 1) / Math.log(thickness / 0.009), 1.65, 2.6);
  for (let i = N.length - 1; i >= 0; i--) {
    const n = N[i];
    n.w = n.kids.length ? n.kids.reduce((s, k) => s + N[k].w ** e, 0) ** (1 / e) : 1;
  }
  const k0 = thickness / N[0].w;
  for (const n of N) n.r = Math.max(0.006, n.w * k0 * (1 + 0.75 * Math.exp(-n.y / (thickness * 2.6)))); // root flare

  const wood = (minR, sides) => {
    const P = [],
      Q = [],
      U = [],
      I = [],
      v = new THREE.Vector3(),
      t = new THREE.Vector3(),
      b = new THREE.Vector3(),
      ref = new THREE.Vector3();
    const ring = (n, dir, rad, s, len, wrap) => {
      t.copy(dir).normalize();
      ref.set(Math.abs(t.y) > 0.9 ? 1 : 0, Math.abs(t.y) > 0.9 ? 0 : 1, 0);
      b.crossVectors(t, ref).normalize();
      v.crossVectors(t, b);
      const at = P.length / 3;
      for (let i = 0; i <= s; i++) {
        const a = (i / s) * 6.28318,
          c = Math.cos(a),
          z = Math.sin(a),
          x = b.x * c + v.x * z,
          y = b.y * c + v.y * z,
          w = b.z * c + v.z * z;
        P.push(n.x + x * rad, n.y + y * rad, n.z + w * rad);
        Q.push(x, y, w);
        U.push((i / s) * wrap, len);
      }
      return at;
    };
    const D = new THREE.Vector3(),
      stack = [[0, null]];
    while (stack.length) {
      const [first, base] = stack.pop();
      let i = first,
        len = 0;
      const wrap = Math.max(1, Math.round(N[i].r * (base === null ? 9 : 10))),
        s = N[i].r > 0.07 ? sides : N[i].r > 0.025 ? Math.max(4, sides - 3) : 3;
      let prev = -1;
      if (base !== null) {
        D.set(N[i].x - N[base].x, N[i].y - N[base].y, N[i].z - N[base].z);
        prev = ring(N[base], D, Math.min(N[base].r * 0.9, N[i].r * 1.25), s, 0, wrap);
      }
      while (i >= 0) {
        const n = N[i],
          kids = [...n.kids].sort((a, c) => N[c].r - N[a].r),
          next = kids[0] ?? -1;
        const o = next >= 0 ? N[next] : n;
        D.set(n.dx + (o.dx || 0), n.dy + (o.dy || 0), n.dz + (o.dz || 0));
        len += step / 1.1;
        const cur = ring(n, D, next < 0 ? n.r * 0.4 : n.r, s, len, wrap);
        if (prev >= 0) for (let q = 0; q < s; q++) I.push(prev + q, prev + q + 1, cur + q, prev + q + 1, cur + q + 1, cur + q);
        prev = cur;
        for (let q = 1; q < kids.length; q++) if (N[kids[q]].r >= minR) stack.push([kids[q], i]);
        i = next >= 0 && N[next].r >= minR ? next : -1;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Q, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(I);
    g.computeBoundingSphere();
    return g;
  };
  const twigs = N.filter((n) => n.w < 3 && n.y > y0 * 0.8),
    cy = y0 + H * 0.42;
  const leaves = (count, size) => {
    const P = [],
      Q = [],
      U = [],
      O = [],
      I = [],
      a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3(),
      o = new THREE.Vector3(),
      q = rng(seed + 5);
    for (let i = 0; i < count; i++) {
      const n = twigs[(i * 7919 + ((q() * twigs.length) | 0)) % twigs.length],
        s = size * lerp(0.65, 1.25, q());
      o.set(n.x / radius, (n.y - cy) / (H * 0.5), n.z / radius);
      const depth = clamp(o.length());
      o.normalize();
      a.set(q() - 0.5, q() - 0.5, q() - 0.5)
        .addScaledVector(o, 0.35)
        .normalize();
      b.set(q() - 0.5, q() - 0.5, q() - 0.5)
        .cross(a)
        .normalize();
      c.crossVectors(a, b);
      const x = n.x + n.dx * s * 0.3,
        y = n.y + n.dy * s * 0.3,
        z = n.z + n.dz * s * 0.3,
        k = P.length / 3,
        shade = lerp(0.22, 1, depth ** 1.5) * lerp(0.72, 1, clamp(o.y * 0.5 + 0.6)),
        tile = (q() * 4) | 0;
      for (const [u, w] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ]) {
        P.push(x + (b.x * u + c.x * w) * s * 0.5, y + (b.y * u + c.y * w) * s * 0.5, z + (b.z * u + c.z * w) * s * 0.5);
        const nx = o.x * 1.25 + (b.x * u + c.x * w) * 0.4,
          ny = o.y * 1.25 + 0.3 + (b.y * u + c.y * w) * 0.4,
          nz = o.z * 1.25 + (b.z * u + c.z * w) * 0.4,
          L = 1 / Math.hypot(nx, ny, nz);
        Q.push(nx * L, ny * L, nz * L);
        U.push(((tile % 2) + (u + 1) / 2) / 2, ((tile >> 1) + (w + 1) / 2) / 2);
        O.push(shade, q());
      }
      I.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Q, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setAttribute('leaf', new THREE.Float32BufferAttribute(O, 2));
    g.setIndex(I);
    g.computeBoundingSphere();
    return g;
  };
  const part = (minR, sides, count, size) => ({ wood: wood(minR, sides), leaves: bare ? null : leaves(count, size) });
  return {
    height,
    radius,
    nodes: N.length,
    near: part(0.0065, 9, leafCount, leafSize),
    mid: part(thickness * 0.075, 5, (leafCount * 0.5) | 0, leafSize * 1.36),
    far: part(thickness * 0.2, 4, (leafCount / 5) | 0, leafSize * 2.1)
  };
}

/** Atlas of four leaf clusters. kind: 'broad' | 'needle' | 'willow' */
export function leafTexture(kind = 'broad', seed = 3) {
  const S = 512,
    c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d'),
    r = rng(seed);
  const [lw, ll, count] = { broad: [0.34, 38, 30], needle: [0.055, 46, 130], willow: [0.16, 50, 34] }[kind];
  for (let t = 0; t < 4; t++) {
    const cx = (((t % 2) + 0.5) * S) / 2,
      cy = (((t >> 1) + 0.5) * S) / 2;
    x.save();
    x.beginPath();
    x.rect(cx - S / 4 + 3, cy - S / 4 + 3, S / 2 - 6, S / 2 - 6);
    x.clip();
    x.strokeStyle = 'rgb(96,78,58)';
    const tips = [];
    for (let b = 0; b < 5; b++) {
      let a = b * 1.2566 + r() * 0.7,
        px = cx,
        py = cy;
      x.lineWidth = 3;
      for (let s = 0; s < 6; s++) {
        x.beginPath();
        x.moveTo(px, py);
        a += (r() - 0.5) * 0.6;
        px += Math.cos(a) * 15;
        py += Math.sin(a) * 15;
        x.lineTo(px, py);
        x.stroke();
        x.lineWidth *= 0.8;
        tips.push([px, py, a]);
      }
    }
    for (let i = 0; i < count; i++) {
      const [px, py, a] = tips[i % tips.length],
        q = a + (i % 2 ? 1 : -1) * (0.35 + r() * 0.9),
        L = ll * (0.7 + r() * 0.55),
        w = L * lw,
        v = 150 + r() * 80;
      x.save();
      x.translate(px, py);
      x.rotate(q);
      const g = x.createLinearGradient(0, -w, 0, w);
      g.addColorStop(0, `rgb(${(v * 0.86) | 0},${v | 0},${(v * 0.7) | 0})`);
      g.addColorStop(0.5, `rgb(${v | 0},${Math.min(255, v * 1.12) | 0},${(v * 0.82) | 0})`);
      g.addColorStop(1, `rgb(${(v * 0.7) | 0},${(v * 0.84) | 0},${(v * 0.58) | 0})`);
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(0, 0);
      x.bezierCurveTo(L * 0.25, -w, L * 0.7, -w * 0.9, L, 0);
      x.bezierCurveTo(L * 0.7, w * 0.9, L * 0.25, w, 0, 0);
      x.fill();
      x.strokeStyle = 'rgba(225,232,190,.5)';
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(0, 0);
      x.lineTo(L * 0.92, 0);
      x.stroke();
      x.restore();
    }
    x.restore();
  }
  // Fill transparent pixels with leaf colour, or smaller mipmaps grow a dark halo
  const d = x.getImageData(0, 0, S, S);
  for (let i = 0; i < d.data.length; i += 4)
    if (d.data[i + 3] < 8) {
      d.data[i] = 140;
      d.data[i + 1] = 165;
      d.data[i + 2] = 110;
    }
  const T = new THREE.DataTexture(new Uint8Array(d.data.buffer), S, S);
  T.colorSpace = THREE.SRGBColorSpace;
  T.generateMipmaps = true;
  T.minFilter = THREE.LinearMipmapLinearFilter;
  T.magFilter = THREE.LinearFilter;
  T.anisotropy = 4;
  T.needsUpdate = true;
  return T;
}

const sway = (h, flutter) =>
  Fn(() => {
    const p = positionLocal.toVar(),
      y = attribute('position', 'vec3').y.div(h).clamp(0, 1.2),
      ph = dot(p.xz, vec2(0.13, 0.09));
    const g = sin(env.time.mul(0.9).sub(ph.mul(1.7)))
      .mul(0.6)
      .add(sin(env.time.mul(2.3).add(ph.mul(5))).mul(0.25))
      .add(0.55);
    const k = y
      .mul(y)
      .mul(env.windStrength)
      .mul(g)
      .mul(h * 0.028);
    p.x.addAssign(env.wind.x.mul(k));
    p.z.addAssign(env.wind.y.mul(k));
    if (flutter) {
      const l = attribute('leaf', 'vec2').y.mul(40);
      p.addAssign(
        vec3(sin(env.time.mul(5.1).add(l)), sin(env.time.mul(6.3).add(l.mul(1.7))), sin(env.time.mul(4.7).add(l.mul(2.3)))).mul(
          env.windStrength.mul(0.035).add(0.004)
        )
      );
    }
    positionPrevious.assign(p);
    return p;
  })();

/** detailed: normal map and moss for the trees nearby; otherwise a light material for those further away. */
export function barkMaterial(height, { seed = 11, tint = 0xffffff, detailed = true } = {}) {
  const s = bakePBR('bark', { seed }),
    q = uv().mul(vec2(0.5, 0.55)),
    y = attribute('position', 'vec3').y;
  const m = detailed ? new SurfaceMaterial() : new FoliageMaterial({ side: THREE.FrontSide }),
    c = texture(s.map, q);
  const moss = smoothstep(0.15, 0.6, normalLocal.x.mul(0.5).add(c.a.mul(0.5)).sub(y.mul(0.16)));
  const w = wetten(mix(c.rgb.mul(color(tint)), vec3(0.075, 0.095, 0.028), moss.mul(0.75)), float(0.94));
  m.albedoNode = w.rgb;
  m.positionNode = sway(height, false);
  m.aoNode = smoothstep(-0.3, 1.1, y).mul(0.6).add(0.4).mul(c.a.mul(0.5).add(0.6));
  if (detailed) {
    m.normalNode = normalMap(texture(s.normalMap, q));
    m.roughnessNode = w.rough;
  }
  m.userData.mirror = standIn(height, color(s.mean).mul(color(tint)), false);
  return m;
}

export function leafMaterial(height, { map = leafTexture(), leafColor = 0x66762f, variation = 0.5, autumn = 0 } = {}) {
  const m = new FoliageMaterial(),
    L = attribute('leaf', 'vec2'),
    id = varying(hash(instanceIndex.add(71))),
    t = texture(map, uv());
  const hue = mix(
    color(leafColor),
    mix(color(0xc98a1c), color(0xb0401a), id),
    float(autumn).mul(smoothstep(0.1, 0.9, L.y.mul(0.5).add(id.mul(0.7))))
  );
  const tone = hue.mul(1.5).mul(id.sub(0.5).mul(variation).add(1)).mul(L.y.mul(0.4).add(0.8)),
    c = tone.mul(t.rgb).toVar();
  m.albedoNode = c.mul(mix(float(1), float(0.72), env.wet));
  m.aoNode = L.x;
  m.glow = c
    .mul(vec3(1.2, 1.15, 0.55))
    .mul(L.x)
    .mul(1.35);
  m.gloss = mix(float(0.02), float(0.09), env.wet).mul(L.x);
  m.opacityNode = t.a;
  m.alphaTest = 0.42;
  m.maskShadowNode = t.a.greaterThan(0.42);
  m.normalNode = cameraViewMatrix.transformDirection(normalize(normalLocal));
  m.positionNode = sway(height, true);
  m.userData.mirror = standIn(height, hue.mul(0.62), true, map);
  return m;
}

/** Texture-free version for the water mirror. */
function standIn(height, tone, leafy, map) {
  const m = new THREE.MeshBasicNodeMaterial({ side: leafy ? THREE.DoubleSide : THREE.FrontSide }),
    L = leafy ? attribute('leaf', 'vec2').x : float(0.8);
  m.colorNode = litSimple(tone.mul(L), normalWorldGeometry.normalize(), float(0.8));
  m.positionNode = sway(height, false);
  if (leafy) {
    m.opacityNode = texture(map, uv()).a;
    m.alphaTest = 0.42;
  }
  return m;
}

/**
 * A forest: a few tree shapes, many copies. Detailed trees close by, simpler ones further away, and light
 * geometry for shadows and reflections. lod: [metres until detailed, metres until medium].
 */
export function createForest(
  stage,
  spots,
  {
    variants = [{}, {}, {}],
    lod = { low: [0, 12], medium: [10, 30], high: [16, 46], ultra: [24, 70] }[stage.quality],
    leaf = {},
    bark = {},
    needle = false
  } = {}
) {
  const trees = variants.map((v, i) => growTree({ seed: i * 17 + 3, ...v })),
    map = leafTexture(needle ? 'needle' : leaf.kind || 'broad');
  const sets = trees.map((T, vi) => {
    const fine = barkMaterial(T.height, bark),
      plain = barkMaterial(T.height, { ...bark, detailed: false }),
      green = leafMaterial(T.height, { map, ...leaf });
    const parts = (g, wood) => [[g.wood, wood], ...(g.leaves ? [[g.leaves, green]] : [])];
    const lods = [
      { parts: parts(T.near, fine), until: lod[0] },
      { parts: parts(T.mid, plain), until: lod[1] },
      { parts: parts(T.far, plain) }
    ].slice(lod[0] ? 0 : 1);
    return createInstances(
      stage,
      spots.filter((_, i) => i % trees.length === vi),
      { lods, shadow: parts(T.far, plain), shadowNear: parts(T.mid, plain), name: 'tree' + vi }
    );
  });
  return { trees, sets };
}
