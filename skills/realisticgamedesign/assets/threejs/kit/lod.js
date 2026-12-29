// Many copies of a model without paying for what nobody sees:
// - every copy picks a level of detail by distance, and neighbouring levels dissolve into each other
// - copies outside the view never reach the GPU
// - each shadow cascade and the water mirror get their own short list, drawn with light geometry
import * as THREE from 'three/webgpu';
import { Fn, bool, positionLocal, positionPrevious, positionWorld, smoothstep, uniform } from 'three/tsl';
import { dither, env, rng, lerp } from './env.js';

/** Render layers. 0 is what the player sees; cascade i also draws layer 1 + i, the mirror also draws layer 5. */
export const LAYER = { cascade: 1, mirror: 5 };

const ALWAYS = new THREE.Vector4(-2, -1, 1e8, 1e9);
const range = uniform(new THREE.Vector4()).onObjectUpdate(({ object }) => object.userData.lod ?? ALWAYS);

/** Lets a material fade in and out by distance with a dither pattern that temporal upscaling smooths out. */
export function dissolve(material) {
  if (material.userData.dissolves) return material;
  const d = positionWorld.distance(env.center),
    n = dither();
  const keep = smoothstep(range.x, range.y, d)
    .greaterThan(n)
    .and(smoothstep(range.z, range.w, d).lessThanEqual(n));
  material.maskShadowNode ??= material.maskNode ?? bool(true);
  material.maskNode = material.maskNode ? material.maskNode.and(keep) : keep;
  material.userData.dissolves = true;
  return material;
}

/** Instances change place in the buffer every frame; without this, motion vectors would point at random copies. */
export function steady(material) {
  if (material.positionNode || material.userData.steady) return material;
  material.positionNode = Fn(() => {
    positionPrevious.assign(positionLocal);
    return positionLocal;
  })();
  material.userData.steady = true;
  return material;
}

export const inside = (P, x, y, z, r) => {
  for (let i = 0; i < 24; i += 4) if (P[i] * x + P[i + 1] * y + P[i + 2] * z + P[i + 3] < -r) return false;
  return true;
};

/**
 * spots: [{ m: Matrix4 }] as returned by scatter().
 * lods: [{ parts: [[geometry, material], ...], until: metres }, ...] from detailed to simple; leave `until` out on the last one.
 * shadow: parts used for casting (default: the last level); shadowNear: parts for the first cascade.
 * mirror: parts for the water mirror, or null to leave the model out of reflections.
 */
export function createInstances(stage, spots, { lods, shadow, shadowNear, mirror, far = Infinity, fade = 0.14, name = 'instances' }) {
  const N = spots.length,
    M = new Float32Array(N * 16),
    S = new Float32Array(N * 4),
    box = new THREE.Box3(),
    ball = new THREE.Sphere(),
    v = new THREE.Vector3();
  for (const [g] of lods[0].parts) {
    g.computeBoundingBox();
    box.union(g.boundingBox);
  }
  box.getBoundingSphere(ball);
  spots.forEach((s, i) => {
    M.set(s.m.elements, i * 16);
    v.copy(ball.center).applyMatrix4(s.m);
    S.set([v.x, v.y, v.z, ball.radius * s.m.getMaxScaleOnAxis()], i * 4);
  });
  const sets = [];
  const group = (parts, { cast = false, layer = 0, tag = '' } = {}) => {
    if (!parts?.length) return null;
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, N) * 16), 16).setUsage(THREE.DynamicDrawUsage);
    const meshes = parts.map(([geometry, material], k) => {
      const m = new THREE.InstancedMesh(geometry, steady(material), 1);
      m.instanceMatrix = matrices;
      m.count = 0;
      m.visible = false;
      m.frustumCulled = false;
      m.castShadow = cast;
      m.receiveShadow = !cast;
      m.layers.set(layer);
      m.name = `${name} ${tag}${k}`;
      m.userData.managed = true;
      stage.scene.add(m);
      return m;
    });
    const s = { meshes, matrices, n: 0, lod: new THREE.Vector4() };
    for (const m of meshes) m.userData.lod = s.lod;
    s.lod.copy(ALWAYS);
    sets.push(s);
    return s;
  };
  const view = lods.map((l, i) => ({
    until: l.until ?? Infinity,
    set: group(lods.length > 1 ? l.parts.map(([g, m]) => [g, dissolve(m)]) : l.parts, { tag: `lod${i} ` })
  }));
  const last = lods.at(-1).parts,
    light = shadow === undefined ? last : shadow;
  const casters = light
    ? stage.cascades.map((_, i) =>
        group(i === 0 && shadowNear ? shadowNear : light, { cast: true, layer: LAYER.cascade + i, tag: `shadow${i} ` })
      )
    : [];
  const reflected =
    mirror === null || !stage.Q.mirror
      ? null
      : group(
          (mirror ?? last).map(([g, m]) => [g, m.userData.mirror ?? m]),
          { layer: LAYER.mirror, tag: 'mirror ' }
        );

  const put = (s, i) => {
    const o = i * 16,
      t = s.n++ * 16,
      A = s.matrices.array;
    for (let k = 0; k < 16; k++) A[t + k] = M[o + k];
  };
  const flush = (s) => {
    const n = stage.warming ? Math.max(1, s.n) : s.n;
    for (const m of s.meshes) {
      m.count = n;
      m.visible = n > 0;
    }
    if (s.n) {
      s.matrices.clearUpdateRanges();
      s.matrices.addUpdateRange(0, s.n * 16);
      s.matrices.needsUpdate = true;
    }
  };
  const update = (w) => {
    const detail = stage.detail;
    let from = 0;
    for (const l of view) {
      // distance bands in which two levels overlap
      l.from = from;
      l.to = l.until * detail;
      from = l.to;
      l.set.n = 0;
      l.set.lod.set(
        l.from ? l.from * (1 - fade) : -2,
        l.from || -1,
        l.to === Infinity ? 1e8 : l.to * (1 - fade),
        l.to === Infinity ? 1e9 : l.to
      );
    }
    const shades = casters.filter((c, i) => c && w.cascades[i].active),
      mir = w.mirror.active ? reflected : null;
    for (const c of shades) c.n = 0;
    if (mir) mir.n = 0;
    for (let i = 0; i < N; i++) {
      const k = i * 4,
        x = S[k],
        y = S[k + 1],
        z = S[k + 2],
        r = S[k + 3],
        dx = x - w.x,
        dy = y - w.y,
        dz = z - w.z,
        d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d - r > far) continue;
      if (inside(w.planes, x, y, z, r)) for (const l of view) if (d + r > l.from * (1 - fade) && d - r < l.to) put(l.set, i);
      for (let c = 0; c < casters.length; c++) if (casters[c] && w.cascades[c].active && w.cascades[c].hits(x, y, z, r)) put(casters[c], i);
      if (mir && inside(w.mirror.planes, x, y, z, r)) put(mir, i);
    }
    for (const l of view) flush(l.set);
    for (const c of shades) flush(c);
    if (mir) flush(mir);
  };
  if (N) stage.onView(update);
  return { spots, sets, view, casters, count: N };
}

/**
 * Spreads objects over a terrain. ok(x, y, z, normal, random) returns false to skip a spot.
 * sink buries the base a little and tilt leans objects with the slope, so nothing looks placed.
 */
export function scatter(
  terrain,
  {
    count,
    seed = 1,
    radius = terrain.size * 0.45,
    minScale = 0.8,
    maxScale = 1.3,
    sink = 0.1,
    tilt = 0.5,
    gap = 0,
    center = [0, 0],
    ok = null
  }
) {
  const r = rng(seed),
    out = [],
    up = new THREE.Vector3(0, 1, 0),
    nn = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    s = new THREE.Quaternion();
  for (let t = 0; t < count * 14 && out.length < count; t++) {
    const a = r() * 6.2832,
      d = Math.sqrt(r()) * radius,
      x = center[0] + Math.cos(a) * d,
      z = center[1] + Math.sin(a) * d,
      y = terrain.heightAt(x, z);
    terrain.normalAt(x, z, 1, nn);
    if (ok && !ok(x, y, z, nn, r)) continue;
    if (gap && out.some((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < gap * gap)) continue;
    const k = lerp(minScale, maxScale, r() ** 1.6);
    q.setFromUnitVectors(up, nn.lerp(up, 1 - tilt).normalize()).multiply(s.setFromAxisAngle(up, r() * 6.2832));
    out.push({
      x,
      z,
      y: y - sink * k,
      k,
      m: new THREE.Matrix4().compose(new THREE.Vector3(x, y - sink * k, z), q, new THREE.Vector3(k, k * lerp(0.9, 1.12, r()), k))
    });
  }
  return out;
}

/** A small fixed set (planks of one bridge, posts of one fence): plain InstancedMesh, culled as a whole. */
export function instances(geometry, material, spots, { cast = true } = {}) {
  const m = new THREE.InstancedMesh(geometry, steady(material), Math.max(1, spots.length));
  m.count = spots.length;
  spots.forEach((s, i) => m.setMatrixAt(i, s.m));
  m.castShadow = cast;
  m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}
