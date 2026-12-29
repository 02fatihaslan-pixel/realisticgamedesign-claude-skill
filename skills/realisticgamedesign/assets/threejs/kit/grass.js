// Procedural grass. The ground around the player is split into tiles; only tiles that are in view and really
// carry grass are drawn, nearest first. Blades live entirely in the vertex shader, so the world can be any size.
import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  cameraViewMatrix,
  color,
  cos,
  dot,
  float,
  hash,
  instanceIndex,
  max,
  mix,
  normalize,
  positionPrevious,
  sin,
  smoothstep,
  uint,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3
} from 'three/tsl';
import { env, noiseAt } from './env.js';
import { FoliageMaterial } from './materials.js';
import { inside } from './lod.js';
import { meadowColor } from './terrain.js';

/** One instance is a tuft of `fan` blades. x: -1..1 across, y: 0..1 up, z: which blade of the tuft. */
function tuft(seg, fan) {
  const p = [],
    i = [];
  for (let f = 0; f < fan; f++) {
    const o = f * (seg * 2 + 1);
    for (let s = 0; s < seg; s++) p.push(-1, s / seg, f, 1, s / seg, f);
    p.push(0, 1, f);
    for (let s = 0; s < seg - 1; s++) {
      const a = o + s * 2;
      i.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    i.push(o + seg * 2 - 2, o + seg * 2 - 1, o + seg * 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(i);
  return g;
}

/**
 * Rings from fine to coarse. from / to: distance in metres; tile: tile size; tufts: tufts per square metre;
 * seg: bends per blade; fan: blades per tuft; width: half width of a blade in metres.
 */
// prettier-ignore
export const GRASS = {
  low:    [{ from: 0, to: 13, tile: 3, tufts: 34, seg: 2, fan: 3, width: 0.016 }, { from: 10, to: 30, tile: 7, tufts: 4.5, seg: 1, fan: 3, width: 0.034 }],
  medium: [{ from: 0, to: 8, tile: 2, tufts: 92, seg: 3, fan: 2, width: 0.0105 }, { from: 6.5, to: 20, tile: 4, tufts: 24, seg: 2, fan: 3, width: 0.017 }, { from: 16, to: 46, tile: 9, tufts: 4.2, seg: 1, fan: 3, width: 0.036 }],
  high:   [{ from: 0, to: 9, tile: 2, tufts: 130, seg: 4, fan: 2, width: 0.01 }, { from: 7.5, to: 24, tile: 4, tufts: 34, seg: 2, fan: 3, width: 0.015 }, { from: 19, to: 62, tile: 10, tufts: 5.5, seg: 1, fan: 3, width: 0.036 }],
  ultra:  [{ from: 0, to: 12, tile: 2, tufts: 150, seg: 4, fan: 2, width: 0.01 }, { from: 10, to: 32, tile: 4, tufts: 46, seg: 2, fan: 3, width: 0.014 }, { from: 26, to: 85, tile: 12, tufts: 7, seg: 1, fan: 3, width: 0.034 }]
};
const MAX_TILES = 160;

export function createGrass(
  stage,
  terrain,
  { height = 0.42, layers = GRASS[stage.quality], flowers = 0.012, flowerColor = 0xf3e6b0, density = 1 } = {}
) {
  const info = new Map(); // what the CPU knows about a tile: ground height and whether any grass grows there
  const lookup = (ix, iz, T) => {
    const key = T + ':' + ix + ':' + iz;
    let t = info.get(key);
    if (!t) {
      let grows = 0,
        lo = 1e9,
        hi = -1e9;
      for (let a = 0; a <= 4; a++)
        for (let b = 0; b <= 4; b++) {
          const x = (ix + a / 4) * T,
            z = (iz + b / 4) * T,
            y = terrain.heightAt(x, z);
          grows = Math.max(grows, terrain.density(x, z));
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
      t = { grows: grows * density > 0.03, y: (lo + hi) / 2, r: Math.hypot(T * 0.71, (hi - lo) / 2 + height) + 0.3 };
      if (info.size > 20000) info.clear();
      info.set(key, t);
    }
    return t;
  };

  const meshes = layers.map((L, li) => {
    const T = L.tile,
      side = Math.round(Math.sqrt(L.tufts) * T),
      B = side * side, // a full grid, or a bare strip shows between tiles
      tiles = Array.from({ length: MAX_TILES }, () => new THREE.Vector4());
    const U = uniformArray(tiles, 'vec4'),
      band = uniform(new THREE.Vector4(L.from * 0.82, L.from * 1.08 + 0.01, L.to * 0.74, L.to * 0.98)),
      pixel = uniform(0.001);
    const mat = new FoliageMaterial({ name: 'grass' });
    const vC = varying(vec3(), 'gC' + li),
      vG = varying(vec3(), 'gG' + li),
      vN = varying(vec3(), 'gN' + li),
      vS = varying(float(), 'gS' + li);
    mat.positionNode = Fn(() => {
      const p = attribute('position', 'vec3'),
        t = p.y,
        fan = p.z,
        id = instanceIndex.mod(uint(B)),
        tile = U.element(instanceIndex.div(uint(B))).toVar();
      const seed = tile.z.toUint().mul(4096).add(id).toVar(),
        rnd = (k) => hash(seed.add(k * 200003));
      // Jittered grid: pure randomness clumps and leaves holes, so it needs twice the blades to look full
      const cell = vec2(float(id.mod(uint(side))), float(id.div(uint(side))))
          .add(vec2(rnd(1), rnd(2)))
          .div(side),
        xz = tile.xy.add(cell).mul(T).toVar();
      const spin = fan.mul(2.2).add(rnd(6).mul(6.2832)),
        f = terrain.fieldAt(xz).toVar(),
        dist = xz.sub(env.center.xz).length().toVar();
      const ring = smoothstep(band.x, band.y, dist).mul(smoothstep(band.w, band.z, dist));
      const clump = noiseAt(xz.mul(0.045), 0).toVar(),
        dense = f.w.add(clump.g.mul(0.9).mul(f.w).mul(f.w.oneMinus()).mul(2)); // at the fringe grass stands in clumps, not as single blades
      const keep = smoothstep(0, 0.015, dense.mul(density).sub(rnd(3).mul(0.9).add(0.04))),
        flower = smoothstep(1 - flowers, 1 - flowers + 0.0001, rnd(4));
      const h = float(height)
        .mul(rnd(5).pow(1.4).mul(0.95).add(0.45))
        .mul(clump.g.mul(0.42).add(1))
        .mul(mix(0.66, 1, f.w))
        .mul(flower.mul(0.35).add(1))
        .mul(fan.mul(-0.14).add(1))
        .mul(ring)
        .mul(keep)
        .toVar();
      const face = vec2(cos(spin), sin(spin)),
        across2 = vec2(face.y.negate(), face.x),
        root = xz.add(face.mul(fan.min(1).mul(0.055)));
      // Wind: a gust travelling over the field plus the blade's own flutter
      const along = dot(xz, env.wind),
        across = dot(xz, vec2(env.wind.y.negate(), env.wind.x));
      const gust = sin(
        along
          .mul(0.32)
          .sub(env.time.mul(2.1))
          .add(sin(across.mul(0.19).add(env.time.mul(0.3))).mul(1.8))
      )
        .mul(0.5)
        .add(0.5);
      const flutter = sin(env.time.mul(rnd(7).mul(3).add(5)).add(rnd(8).mul(30))).mul(0.09);
      const push = xz.sub(env.player.xz),
        pd = push.length().max(0.05),
        press = smoothstep(0.95, 0.15, pd).mul(smoothstep(1.6, 0.6, abs(env.player.y.sub(f.x))));
      const bend = face
        .mul(rnd(9).mul(0.55).add(0.12))
        .add(env.wind.mul(gust.mul(0.85).add(0.1).add(flutter).mul(env.windStrength)))
        .add(push.div(pd).mul(press.mul(1.5)))
        .toVar();
      const k = bend.length().min(1.35),
        dir = bend.div(bend.length().max(0.001)),
        curve = t.mul(t);
      const lay = dir.mul(curve.mul(k).mul(h).mul(0.8)),
        up = t.mul(h).mul(float(1).sub(curve.mul(k).mul(0.34)));
      const petal = flower
        .mul(smoothstep(0.8, 0.86, t))
        .mul(3.2)
        .add(1);
      // A blade thinner than a pixel flickers; widen it with distance instead
      const width = max(float(L.width).mul(rnd(10).mul(0.6).add(0.7)).mul(h.div(height).mul(0.5).add(0.5).min(1.15)), dist.mul(pixel))
        .mul(float(1).sub(t.pow(1.7).mul(0.9)))
        .mul(petal)
        .mul(smoothstep(0, 0.02, h));
      const s = across2.mul(p.x.mul(width));
      // Colour is decided per vertex: grass covers each pixel many times, so the fragment shader must stay tiny
      const tone = rnd(11),
        base = meadowColor(root, 0).mul(tone.mul(0.5).add(0.85)).toVar();
      const blade = mix(base.mul(vec3(0.72, 0.76, 0.78)), base.mul(vec3(1.7, 1.58, 1.2)), t); // cool dark root, warm bright tip
      vC.assign(mix(blade, color(flowerColor), flower.mul(smoothstep(0.8, 0.84, t))).mul(mix(float(1), float(0.7), env.wet)));
      vG.assign(
        base
          .mul(vec3(1.9, 1.8, 0.75))
          .mul(t.mul(t))
          .mul(0.34)
      ); // sunlight that shines through the upper half
      vS.assign(
        smoothstep(-0.1, 0.7, t)
          .mul(L.from ? 0.4 : 0.65)
          .add(L.from ? 0.6 : 0.35)
      );
      vN.assign(
        normalize(
          vec3(f.y, L.from ? 1.7 : 1.15, f.z).add(
            vec3(face.x.add(across2.x.mul(p.x).mul(0.7)), 0, face.y.add(across2.y.mul(p.x).mul(0.7))).mul(0.42)
          )
        )
      );
      const out = vec3(root.x.add(lay.x).add(s.x), f.x.add(up).sub(0.02), root.y.add(lay.y).add(s.y)).toVar();
      positionPrevious.assign(out); // without this, motion vectors break and temporal filtering smears the grass
      return out;
    })();
    mat.albedoNode = vC;
    mat.glow = vG;
    mat.gloss = mix(float(0.012), float(0.05), env.wet).mul(vS);
    mat.aoNode = vS;
    mat.normalNode = cameraViewMatrix.transformDirection(normalize(vN));
    const m = new THREE.Mesh(tuft(L.seg, L.fan), mat);
    m.count = 0;
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.castShadow = false;
    m.renderOrder = 10 + li;
    m.name = 'grass' + li;
    m.userData.noMirror = true;
    stage.scene.add(m);

    const list = [];
    stage.onView((v) => {
      const far = L.to * (0.55 + 0.45 * stage.detail),
        near = L.from * (0.55 + 0.45 * stage.detail); // under pressure the rings shrink together
      band.value.set(near * 0.82, near * 1.08 + 0.01, far * 0.74, far * 0.98);
      pixel.value = (1.15 * Math.tan((stage.camera.fov * Math.PI) / 360)) / Math.max(200, stage.renderer.domElement.height * 0.7);
      const R = Math.ceil(far / T),
        cx = Math.floor(v.x / T),
        cz = Math.floor(v.z / T);
      let n = 0;
      for (let a = -R; a <= R; a++)
        for (let b = -R; b <= R; b++) {
          const ix = cx + a,
            iz = cz + b,
            x = (ix + 0.5) * T,
            z = (iz + 0.5) * T,
            d = Math.hypot(x - v.x, z - v.z);
          if (d - T * 0.71 > far || d + T * 0.71 < near * 0.82) continue;
          const t = lookup(ix, iz, T);
          if (!t.grows || !inside(v.planes, x, t.y, z, t.r)) continue;
          const e = (list[n] ??= { d: 0, ix: 0, iz: 0 });
          e.d = d;
          e.ix = ix;
          e.iz = iz;
          n++;
        }
      const top = list
        .slice(0, n)
        .sort((p, q) => p.d - q.d)
        .slice(0, MAX_TILES);
      top.forEach((e, i) => tiles[i].set(e.ix, e.iz, (((e.ix * 7919) ^ (e.iz * 104729)) >>> 0) % 1048573, 0));
      m.count = Math.max(stage.warming ? B : 0, top.length * B);
      m.visible = m.count > 0;
    });
    return m;
  });
  return { meshes };
}
