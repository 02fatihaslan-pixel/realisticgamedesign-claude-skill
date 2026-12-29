// Terrain: ridged multifractal mountains, domain warping and droplet erosion. The mesh is dense around the
// centre and sparse towards the horizon, so the edge of the world never shows.
import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  attribute,
  cameraViewMatrix,
  clamp as tclamp,
  color,
  dFdx,
  dFdy,
  float,
  floor,
  ivec2,
  max,
  mix,
  normalWorldGeometry,
  positionWorld,
  property,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3
} from 'three/tsl';
import { clamp, env, lerp, litSimple, makeNoise, noiseAt, rng, skewed, smooth } from './env.js';
import { SurfaceMaterial, bakePBR, project, wetten } from './materials.js';

export { instances, scatter } from './lod.js';

export const meadow = {
  lush: uniform(new THREE.Color(0.084, 0.12, 0.026)),
  dry: uniform(new THREE.Color(0.235, 0.19, 0.072)),
  dryness: uniform(0.35)
};
/** One source for the colour of grass: distant ground and nearby blades get the same tone, so the seam is invisible. */
export const meadowColor = (xz, level = null) => {
  const t = noiseAt(xz.mul(0.021 / 8), level),
    n = t.r.add(t.g.mul(0.5));
  return mix(meadow.lush, meadow.dry, smoothstep(-0.5, 0.75, n.add(meadow.dryness.mul(1.6).sub(0.75)))).mul(n.mul(0.22).add(1));
};

/**
 * shape(x, z, h, noise) => height lets you carve a river or flatten a village; water: level of lakes and rivers.
 * grassMask(x, z, y, normal) => 0..1 keeps grass off roads and floors; false means no grass anywhere.
 * keep(x, z) => 0..1 protects a building plot or a road: erosion does not touch it, so it stays exactly as shaped.
 */
export function createTerrain(
  stage,
  {
    seed = 1,
    size = stage.worldSize,
    segments = 384,
    extent = 2600,
    detail = 380,
    height = 90,
    hills = 9,
    water = null,
    snow = 1e6,
    erosion = 70000,
    shape = null,
    keep = null,
    grassMask = null,
    rockTint = 0xffffff,
    soil = 'soil',
    shore = 'sand'
  } = {}
) {
  const n = makeNoise(seed),
    N = segments + 1,
    cell = size / segments,
    half = size / 2,
    wl = water === null ? -1e6 : water;

  // --- Height ---------------------------------------------------------------------------------
  const base = (x, z) => {
    const wx = x + n.fbm(x * 0.0021, z * 0.0021, 3) * 150,
      wz = z + n.fbm(x * 0.0021 + 40, z * 0.0021 - 9, 3) * 150;
    const far = smooth(size * 0.16, size * 0.62, Math.hypot(x, z)),
      m = n.ridged(wx * 0.0023, wz * 0.0023, 7);
    const h = n.fbm(x * 0.0075, z * 0.0075, 5) * hills + n.fbm(x * 0.05, z * 0.05, 3) * 0.7 + m ** 1.35 * height * (0.12 + 1.5 * far);
    return shape ? shape(x, z, h, n) : h;
  };
  const G = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) G[j * N + i] = base(i * cell - half, j * cell - half);
  if (erosion) {
    const before = G.slice();
    erode(G, N, cell, erosion, seed, wl);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const e = Math.min(i, j, N - 1 - i, N - 1 - j) / N,
          k = j * N + i;
        G[k] = lerp(before[k], G[k], smooth(0, 0.09, e) * (keep ? 1 - keep(i * cell - half, j * cell - half) : 1));
      }
  }
  const CN = 161,
    cs = (extent * 2) / (CN - 1),
    C = new Float32Array(CN * CN);
  for (let j = 0; j < CN; j++) for (let i = 0; i < CN; i++) C[j * CN + i] = base(i * cs - extent, j * cs - extent);
  const grid = (A, M, s, h, x, z) => {
    const u = clamp((x + h) / s, 0, M - 1.001),
      v = clamp((z + h) / s, 0, M - 1.001),
      i = u | 0,
      j = v | 0,
      a = u - i,
      b = v - j,
      k = j * M + i;
    return lerp(lerp(A[k], A[k + 1], a), lerp(A[k + M], A[k + M + 1], a), b);
  };
  const within = (x, z) => Math.abs(x) < half - cell && Math.abs(z) < half - cell;
  const heightAt = (x, z) => (within(x, z) ? grid(G, N, cell, half, x, z) : grid(C, CN, cs, extent, x, z));
  const normalAt = (x, z, e = cell, out = new THREE.Vector3()) =>
    out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();

  // --- Mesh: one vertex grid, cut into chunks so the part behind the player is skipped ------------
  const D = detail + 1,
    pos = new Float32Array(D * D * 3),
    nor = new Float32Array(D * D * 3),
    cav = new Float32Array(D * D),
    line = new Float32Array(D),
    a = 0.16;
  for (let i = 0; i < D; i++) {
    const t = (i / detail) * 2 - 1;
    line[i] = Math.sign(t) * extent * (a * Math.abs(t) + (1 - a) * Math.abs(t) ** 4);
  }
  const exact = (x, z) => (within(x, z) ? grid(G, N, cell, half, x, z) : base(x, z)),
    Y = new Float32Array(D * D),
    v = new THREE.Vector3();
  for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) Y[j * D + i] = exact(line[i], line[j]);
  for (let j = 0; j < D; j++)
    for (let i = 0; i < D; i++) {
      const k = j * D + i,
        x = line[i],
        z = line[j],
        y = Y[k],
        i0 = Math.max(0, i - 1),
        i1 = Math.min(detail, i + 1),
        j0 = Math.max(0, j - 1),
        j1 = Math.min(detail, j + 1);
      v.set(
        -(Y[j * D + i1] - Y[j * D + i0]) / (line[i1] - line[i0]),
        1,
        -(Y[j1 * D + i] - Y[j0 * D + i]) / (line[j1] - line[j0])
      ).normalize();
      pos.set([x, y, z], k * 3);
      nor.set([v.x, v.y, v.z], k * 3);
      const r = Math.max(7, (line[i1] - line[i0]) * 1.4);
      let s = 0;
      for (let q = 0; q < 6; q++) s += heightAt(x + Math.cos(q * 1.047) * r, z + Math.sin(q * 1.047) * r);
      cav[k] = clamp(1 - ((s / 6 - y) / r) * 1.5, 0.35, 1);
    }

  // --- For the GPU: height, normal and grass density in one texture ------------------------------
  const data = new Float32Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = i * cell - half,
        z = j * cell - half,
        k = j * N + i,
        y = G[k];
      normalAt(x, z, cell, v);
      let m =
        smooth(0.8, 0.9, v.y) *
        smooth(wl + 0.22, wl + 0.7, y + n.noise(x * 0.2, z * 0.2) * 0.3) *
        (1 - smooth(snow - 14, snow - 4, y)) *
        lerp(0.55, 1, smooth(-0.35, 0.1, n.fbm(x * 0.045, z * 0.045, 3)));
      m = grassMask === false ? 0 : smooth(0.1, 0.62, m) * (grassMask ? grassMask(x, z, y, v) : 1);
      data.set([y, v.x, v.z, m], k * 4);
    }
  const field = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.FloatType);
  field.needsUpdate = true;
  /** vec4(height, normal.x, normal.z, grass density). Bilinear by hand: not every device can filter float textures. */
  const fieldAt = Fn(([xz]) => {
    const p = xz.div(cell).add(half / cell),
      i = floor(p),
      f = p.sub(i),
      L = (x, y) => texture(field).load(ivec2(tclamp(i.add(vec2(x, y)), 0, N - 1)));
    return mix(mix(L(0, 0), L(1, 0), f.x), mix(L(0, 1), L(1, 1), f.x), f.y);
  });

  // --- Material: layers by slope and height, blended along the texture's own relief ----------------
  // Each layer is sampled only where it shows. A flat meadow never pays for the cliff texture.
  const rock = bakePBR('rock', { seed: seed + 3 }),
    dirt = bakePBR(soil, { seed: seed + 5 }),
    beach = bakePBR(shore, { seed: seed + 6 });
  const mat = new SurfaceMaterial({ name: 'terrain' }),
    oN = property('vec3', 'landN'),
    oR = property('float', 'landR'),
    oA = property('float', 'landA');
  mat.name = 'terrain';
  mat.albedoNode = Fn(() => {
    const P = positionWorld,
      Ng = normalWorldGeometry.normalize().toVar(),
      dist = P.sub(env.center).length().toVar(),
      gx = dFdx(P).toVar(),
      gy = dFdy(P).toVar();
    const q = noiseAt(skewed(P).mul(0.035 / 8)),
      macro = q.b.add(q.a.mul(0.5)).toVar(),
      f4 = fieldAt(P.xz).toVar();
    const tap = (t, k) => texture(t, P.xz.div(k)).grad(gx.xz.div(k), gy.xz.div(k));
    const blend = (k, h, w = 0.16) => smoothstep(float(0.5).sub(w), float(0.5).add(w), k.add(h.sub(0.5).mul(0.55)));
    const tilt = (t) => vec3(Ng.x.add(t.x.mul(2).sub(1).mul(env.relief)), Ng.y, Ng.z.add(t.y.mul(2).sub(1).mul(env.relief))).normalize();
    const tone = (t, set) => mix(color(set.mean), t.rgb, env.texture).max(0);

    // Ground: small pattern nearby, a larger one further away so that no grid shows up
    const c = vec3(0).toVar(),
      h = float(0.5).toVar(),
      r = float(0.92).toVar(),
      nn = Ng.toVar(),
      away = smoothstep(14, 60, dist).toVar();
    If(away.lessThan(0.999), () => {
      const t = tap(dirt.map, 2.6);
      c.assign(tone(t, dirt));
      h.assign(t.a);
      nn.assign(tilt(tap(dirt.normalMap, 2.6)));
    });
    If(away.greaterThan(0.001), () => {
      const t = tap(dirt.map, 23);
      c.assign(mix(c, tone(t, dirt), away));
      h.assign(mix(h, t.a, away));
    });
    r.assign(h.mul(-0.12).add(0.97));
    nn.assign(mix(nn, Ng, away.mul(0.8)).normalize());
    const outside = smoothstep(half * 0.9, half * 0.98, max(P.x.abs(), P.z.abs()));
    const grows =
      grassMask === false ? float(0) : mix(f4.w, smoothstep(0.8, 0.92, Ng.y).mul(smoothstep(snow - 4, snow - 20, P.y)), outside);
    const grassK = blend(grows.mul(0.95), h.oneMinus().mul(0.4).add(0.3), 0.3).toVar();
    // Seen from afar a meadow shows sunlit tips, not the shaded ground between the blades
    const tips = smoothstep(18, 70, dist);
    c.assign(mix(c, meadowColor(P.xz).mul(mix(vec3(h.mul(0.3).add(0.72)), vec3(1.5, 1.4, 1.02), tips)), grassK));
    r.assign(mix(r, float(0.96), grassK));

    const shoreK = smoothstep(wl + 0.75, wl + 0.3, P.y.add(macro.mul(0.3))).toVar();
    If(shoreK.greaterThan(0.002), () => {
      const t = tap(beach.map, 3.4);
      c.assign(mix(c, tone(t, beach), shoreK));
      r.assign(mix(r, t.a.mul(-0.12).add(0.97), shoreK));
      nn.assign(mix(nn, tilt(tap(beach.normalMap, 3.4)), shoreK));
    });

    const ao = attribute('cavity', 'float').toVar(),
      slope = smoothstep(0.86, 0.62, Ng.y.add(macro.mul(0.05))).toVar();
    If(slope.greaterThan(0.002), () => {
      const rc = vec3(0).toVar(),
        rh = float(0.5).toVar(),
        rn = Ng.toVar(),
        ra = float(1).toVar(),
        far = smoothstep(34, 130, dist).toVar();
      If(far.lessThan(0.999), () => {
        const s = project(rock, P, Ng, 6.5, { orm: false, grad: [gx, gy] });
        rc.assign(s.rgb);
        rh.assign(s.h);
        rn.assign(s.n);
        ra.assign(s.ao);
      });
      If(far.greaterThan(0.001), () => {
        const s = project(rock, P, Ng, 74, { orm: false, bump: 0.6, grad: [gx, gy] });
        rc.assign(mix(rc, mix(s.rgb, color(rock.mean), 0.45).mul(s.h.mul(0.4).add(0.82)), far));
        rh.assign(mix(rh, s.h, far));
        rn.assign(mix(rn, s.n, far.mul(0.9)).normalize());
      });
      const k = blend(slope, rh).toVar();
      c.assign(mix(c, rc.mul(color(rockTint)).mul(macro.mul(0.42).add(1)), k));
      r.assign(mix(r, rh.mul(-0.16).add(0.94), k));
      nn.assign(mix(nn, rn, k));
      ao.mulAssign(mix(float(1), ra, k));
    });

    if (snow < 1e5) {
      const k = smoothstep(snow - 9, snow + 9, P.y.add(macro.mul(12))).mul(smoothstep(0.58, 0.78, Ng.y));
      c.assign(mix(c, vec3(0.78, 0.82, 0.88), k));
      r.assign(mix(r, float(0.62), k));
      nn.assign(mix(nn, Ng, k.mul(0.8)));
    }
    if (water !== null) {
      const k = smoothstep(wl + 0.42, wl + 0.05, P.y.add(macro.mul(0.1)));
      c.mulAssign(mix(float(1), float(0.5), k));
      r.assign(mix(r, float(0.28), k));
    } // the edge of the water is always damp
    const puddle = smoothstep(0.975, 0.995, Ng.y)
      .mul(smoothstep(0.12, 0.42, noiseAt(P.xz.mul(0.33 / 37)).a.sub(h.sub(0.5).mul(0.5))))
      .mul(grassK.oneMinus().mul(0.8).add(0.2))
      .toVar();
    const w = wetten(c, r, float(1), puddle);
    oR.assign(w.rough);
    oA.assign(ao);
    oN.assign(mix(nn, Ng, puddle.mul(env.wet)).normalize());
    return w.rgb;
  })();
  mat.ink = 0;
  mat.roughnessNode = oR;
  mat.metalnessNode = float(0);
  mat.aoNode = oA;
  mat.normalNode = cameraViewMatrix.transformDirection(oN);

  // The water mirror gets a stand-in: same colours, no textures
  const simple = new THREE.MeshBasicNodeMaterial();
  simple.colorNode = Fn(() => {
    const P = positionWorld,
      Ng = normalWorldGeometry.normalize(),
      q = noiseAt(skewed(P).mul(0.035 / 8)),
      macro = q.b.add(q.a.mul(0.5)),
      fine = noiseAt(skewed(P).mul(1 / 74)).b;
    const grass = smoothstep(0.8, 0.92, Ng.y)
      .mul(smoothstep(snow - 4, snow - 20, P.y))
      .mul(smoothstep(wl + 0.4, wl + 0.8, P.y))
      .mul(grassMask === false ? 0 : 1);
    let c = mix(color(dirt.mean), meadowColor(P.xz).mul(vec3(1.4, 1.3, 1)), grass);
    c = mix(c, color(beach.mean).mul(0.75), smoothstep(wl + 0.75, wl + 0.3, P.y));
    c = mix(
      c,
      color(rock.mean)
        .mul(color(rockTint))
        .mul(macro.mul(0.4).add(fine.mul(0.5)).add(1)),
      smoothstep(0.86, 0.66, Ng.y)
    );
    c = mix(c, vec3(0.78, 0.82, 0.88), smoothstep(snow - 9, snow + 9, P.y.add(macro.mul(12))).mul(smoothstep(0.58, 0.78, Ng.y)));
    return litSimple(c, Ng, stage.farShadow(P));
  })();
  mat.userData.mirror = simple;

  const mesh = new THREE.Group(),
    parts = 8,
    step = Math.ceil(detail / parts),
    shared = {
      position: new THREE.BufferAttribute(pos, 3),
      normal: new THREE.BufferAttribute(nor, 3),
      cavity: new THREE.BufferAttribute(cav, 1)
    };
  mesh.name = 'terrain';
  for (let pj = 0; pj < parts; pj++)
    for (let pi = 0; pi < parts; pi++) {
      const idx = [],
        b = new THREE.Box3();
      for (let j = pj * step; j < Math.min(detail, (pj + 1) * step); j++)
        for (let i = pi * step; i < Math.min(detail, (pi + 1) * step); i++) {
          const k = j * D + i;
          idx.push(...((i + j) & 1 ? [k, k + D, k + 1, k + 1, k + D, k + D + 1] : [k, k + D, k + D + 1, k, k + D + 1, k + 1]));
          for (const q of [k, k + D + 1]) b.expandByPoint(v.fromArray(pos, q * 3));
        }
      const g = new THREE.BufferGeometry();
      for (const key in shared) g.setAttribute(key, shared[key]);
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
      b.expandByScalar(1);
      g.boundingBox = b;
      g.boundingSphere = b.getBoundingSphere(new THREE.Sphere());
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.castShadow = false;
      m.renderOrder = 900;
      m.name = 'terrain';
      m.matrixAutoUpdate = false; // drawn late: whatever stands in front hides it for free
      mesh.add(m);
    }
  stage.scene.add(mesh);

  // --- Mountain shadow: a low sun leaves the valley dark far beyond the cascades -------------------
  // Worked out on the CPU a few rows at a time, so the passing day never causes a hitch.
  let key = '',
    job = null;
  const M = 256,
    out = stage.farMap.image.data;
  const rows = (count) => {
    const { sun } = job,
      L = Math.hypot(sun.x, sun.z) || 1e-3,
      dx = sun.x / L,
      dz = sun.z / L,
      rise = Math.max(sun.y, 0.01) / L,
      end = Math.min(M, job.row + count);
    for (let j = job.row; j < end; j++)
      for (let i = 0; i < M; i++) {
        const x = ((i + 0.5) / M) * stage.worldSize - stage.worldSize / 2,
          z = ((j + 0.5) / M) * stage.worldSize - stage.worldSize / 2,
          y = heightAt(x, z) + 1.2;
        let lit = 1;
        for (let d = 6; d < 1500; d *= 1.22) {
          const over = (heightAt(x + dx * d, z + dz * d) - y - rise * d) / (d * 0.035 + 1);
          if (over > -1) lit = Math.min(lit, clamp(0.5 - over * 0.5));
          if (lit <= 0) break;
        }
        out[j * M + i] = lit * 255;
      }
    job.row = end;
    if (end === M) {
      job = null;
      stage.farMap.needsUpdate = true;
    }
  };
  const start = (sun) => {
    const k = sun
      .toArray()
      .map((q) => q.toFixed(2))
      .join();
    if (k === key || job) return;
    const first = key === '';
    key = k;
    job = { sun: sun.clone(), row: 0 };
    if (first || !stage.running) rows(M);
  };
  stage.onLight(start);
  start(env.sunDir.value);
  stage.onFrame(() => {
    const t = performance.now();
    while (job && performance.now() - t < 0.8) rows(2);
  });
  if (water !== null) env.fogBase.value = water;

  return {
    mesh,
    material: mat,
    heightAt,
    normalAt,
    field,
    fieldAt,
    size,
    cell,
    water,
    noise: n,
    /** 0..1: how much grass grows here. */
    density: (x, z) => {
      const i = Math.round((x + half) / cell),
        j = Math.round((z + half) / cell);
      return i < 0 || j < 0 || i >= N || j >= N ? 0 : data[(j * N + i) * 4 + 3];
    }
  };
}

/** Droplet erosion: running water strips soil from slopes and leaves it on flat ground. This is what carves gullies. */
function erode(H, N, cell, drops, seed, sea = -1e6) {
  const r = rng(seed + 99),
    R = 3,
    brush = [];
  let W = 0;
  for (let y = -R; y <= R; y++)
    for (let x = -R; x <= R; x++) {
      const w = Math.max(0, R - Math.hypot(x, y));
      if (w) {
        brush.push([y * N + x, w]);
        W += w;
      }
    }
  for (const b of brush) b[1] /= W;
  for (let d = 0; d < drops; d++) {
    let x = R + 1 + r() * (N - 2 * R - 3),
      y = R + 1 + r() * (N - 2 * R - 3),
      dx = 0,
      dy = 0,
      speed = 1,
      water = 1,
      sed = 0;
    for (let s = 0; s < 34; s++) {
      const i = x | 0,
        j = y | 0,
        u = x - i,
        v = y - j,
        k = j * N + i,
        a = H[k],
        b = H[k + 1],
        c = H[k + N],
        e = H[k + N + 1];
      const gx = ((b - a) * (1 - v) + (e - c) * v) / cell,
        gy = ((c - a) * (1 - u) + (e - b) * u) / cell,
        h = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + e * u * v;
      dx = dx * 0.06 - gx * 0.94;
      dy = dy * 0.06 - gy * 0.94;
      const L = Math.hypot(dx, dy);
      if (L < 1e-5) break;
      dx /= L;
      dy /= L;
      x += dx;
      y += dy;
      if (x < R + 1 || y < R + 1 || x > N - R - 2 || y > N - R - 2) break;
      const i2 = x | 0,
        j2 = y | 0,
        u2 = x - i2,
        v2 = y - j2,
        k2 = j2 * N + i2,
        h2 = H[k2] * (1 - u2) * (1 - v2) + H[k2 + 1] * u2 * (1 - v2) + H[k2 + N] * (1 - u2) * v2 + H[k2 + N + 1] * u2 * v2,
        dh = h2 - h;
      if (h2 < sea + 0.15) break; // the river carries the soil away; do not fill its bed
      const cap = Math.max((-dh / cell) * speed * water * 5, 0.01);
      if (sed > cap || dh > 0) {
        const q = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3;
        sed -= q;
        H[k] += q * (1 - u) * (1 - v);
        H[k + 1] += q * u * (1 - v);
        H[k + N] += q * (1 - u) * v;
        H[k + N + 1] += q * u * v;
      } else {
        const q = Math.min((cap - sed) * 0.3, -dh);
        for (const [o, w] of brush) H[k + o] -= q * w;
        sed += q;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - (dh / cell) * 4));
      water *= 0.985;
    }
  }
}
