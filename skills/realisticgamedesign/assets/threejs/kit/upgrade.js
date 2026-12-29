// Rescue for simple scenes: boxes, cylinders, flat colours, low-poly models. One call rounds the edges, adds the
// missing segments, bakes ambient occlusion and wear, turns flat colours into real materials and gives crowns leaves.
// The colours and the layout stay the author's; only the toy look goes away.
import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraViewMatrix,
  clamp as tclamp,
  color,
  dot,
  float,
  floor,
  ivec2,
  materialColor,
  mix,
  normalLocal,
  normalize,
  positionLocal,
  positionPrevious,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3
} from 'three/tsl';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, env, lerp, noiseAt, rng, smooth } from './env.js';
import { createGrass } from './grass.js';
import { FoliageMaterial, mirrorMaterial, surface } from './materials.js';
import { dressMesh } from './skin.js';
import { erode, meshSDF } from './sdf.js';
import { createTerrain, meadowColor } from './terrain.js';
import { leafTexture } from './tree.js';

// --- What is this thing made of? -------------------------------------------------------------------
// First by name (English and Turkish, a dot marks a whole word), then by colour and shape. Pass `guess` to decide yourself.
// prettier-ignore
const WORDS = Object.entries({
  water: 'water,ocean,sea.,lake,pond,river,su.,deniz,göl.,nehir,havuz', glow: 'bullet,laser,orb.,flame,fire.,neon,glow,mermi,alev,ateş,ışık',
  leaves: 'leaf,leaves,foliage,crown,canopy,bush,hedge.,shrub,tree top,tree crown,yaprak,çalı,taç', bark: 'trunk,bark.,log.,stump,gövde,kütük', tree: 'tree,ağaç',
  roof: 'roof,çatı,kiremit', thatch: 'thatch,straw.,hay.,saman', glass: 'glass,window,windshield,pane.,cam.,pencere',
  rubber: 'tire,tyre,wheel,rubber,tekerlek,lastik', gold: 'coin,gold,treasure,trophy,altın,jeton,kupa', leather: 'leather,saddle,boot,shoe,belt.,glove,deri.,ayakkabı,çizme,kemer',
  fabric: 'cloth,fabric,curtain,flag,tent.,sail.,carpet,rug.,banner,cape.,pillow,sofa,armchair,kumaş,bayrak,perde,çadır,halı.,yelken', marble: 'marble,mermer', tiles: 'tile,bathroom,fayans,seramik', cobble: 'cobble,paving,kaldırım,parke',
  wood: 'wood,plank,crate,barrel,door,table,chair,fence,bench,shelf,floorboard,bridge,ahşap,tahta,kapı,masa.,sandık,çit.', brick: 'brick,chimney,tuğla,baca.', rock: 'rock.,rocks,stone,boulder,cliff,ruin,statue,taş,kaya',
  metal: 'metal,steel,iron.,pipe,gear.,robot,sword,blade,lamp,pole.,post.,lantern,rail,demir,çelik,boru,direk', asphalt: 'road,street,asphalt,yol.,asfalt', concrete: 'concrete,pavement,sidewalk,beton',
  wall: 'wall,house,building,tower,castle,pillar,column,duvar,bina,kule,kale.,ev.,sütun', ground: 'ground,terrain,floor,field,island,grass,lawn,zemin,yer.,arazi,çim', paint: 'car.,vehicle,truck,ship.,plane.,sign.,toy,machine,araba,araç,gemi,uçak',
  figure: 'player,hero.,character,human,person,npc,enemy,zombie,soldier,villager,knight,monster,oyuncu,karakter,insan,düşman,asker,köylü,kahraman,canavar',
  limb: 'body,head.,arm.,leg.,hand.,foot.,feet.,face.,torso,hair,shirt,pants,gövde,kafa,kol.,bacak,saç.'
}).map(([kind, words]) => [kind, new RegExp(`(?<!\\p{L})(?:${words.split(',').map((w) => w.replace('.', '(?!\\p{L})')).join('|')})`, 'u')]);
const HSL = {},
  size3 = new THREE.Vector3(),
  plain = (text) =>
    text
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
      .replace(/[^\p{L}]+/gu, ' ')
      .toLowerCase();

/** Returns the kind of thing a mesh seems to be: wood, brick, leaves, skin, gold, ground ... */
export function guessMaterial(mesh, material = mesh.material) {
  (material.color || new THREE.Color(0.5, 0.5, 0.5)).getHSL(HSL, THREE.SRGBColorSpace);
  const { h, s, l } = HSL,
    deg = h * 360,
    green = deg > 65 && deg < 170 && s > 0.15,
    brown = deg > 8 && deg < 50,
    box = new THREE.Box3().setFromObject(mesh, true).getSize(size3),
    type = mesh.geometry.type;
  if (mesh.isInstancedMesh) {
    const g = mesh.geometry,
      M = new THREE.Matrix4();
    if (!g.boundingBox) g.computeBoundingBox();
    mesh.getMatrixAt(0, M);
    g.boundingBox.getSize(box).multiply(mesh.getWorldScale(new THREE.Vector3())).multiplyScalar(M.getMaxScaleOnAxis());
  } // one copy, not the whole field of them
  const wide = Math.max(box.x, box.z);
  const masonry = () =>
    s < 0.12 && l < 0.6 ? 'concrete' : deg < 24 && s > 0.2 && l < 0.6 ? 'brick' : brown && s > 0.25 && l < 0.6 ? 'wood' : 'plaster'; // a wall: grey, red, brown or light
  const colour = {
    wall: masonry,
    tree: () => (brown ? 'bark' : 'leaves'),
    figure: () => (deg > 8 && deg < 45 && s > 0.2 && l > 0.6 ? 'skin' : l < 0.16 ? 'leather' : 'fabric')
  };
  let limb = false;
  const names = [mesh.name, material.name];
  for (let o = mesh.parent, i = 0; o && i < 4; o = o.parent, i++) names.push(o.name);
  for (let i = 0; i < names.length; i++) {
    const text = plain(names[i] || '');
    if (!text.trim()) continue;
    for (const [kind, words] of WORDS) {
      if (!words.test(text) || (kind === 'bark' && !brown && s > 0.25) || (kind === 'wall' && i > 1 && Math.max(box.y, wide) < 1.6))
        continue; // "house" says little about its door handle
      if (kind === 'limb') {
        limb = true;
        continue;
      } // the body of a hero or of a car? the parent knows
      return colour[kind]?.() ?? kind;
    }
  }
  if (limb) return colour.figure();
  const flat = box.y < 0.12 * wide && wide > 12,
    sided = mesh.geometry.parameters?.radialSegments,
    pitched = sided === 4 || sided === 3,
    faceted = /cosa|Dodeca|Octa|Tetra/.test(type);
  if (material.metalness > 0.5) return brown && s > 0.35 ? 'gold' : material.roughness < 0.45 ? 'steel' : 'metal';
  if (flat) return s < 0.12 && l < 0.5 ? 'asphalt' : 'ground';
  if (pitched && wide > 1.8 && !green) return 'roof';
  if (!faceted && !/Sphere|Torus/.test(type) && box.y > 2.1 && wide > 2.4 && !green) return masonry();
  if (green) return faceted || /Cone|Sphere/.test(type) ? 'leaves' : 'paint';
  if (deg > 12 && deg < 48 && s > 0.18 && l < 0.75) return 'wood';
  return s < 0.14 && faceted ? 'rock' : s < 0.14 && l > 0.3 ? 'concrete' : 'paint';
}
// prettier-ignore
const LOOK = { // how each kind is dressed: recipe, metres per tile, wear, dirt, moss, roughness
  wood: ['wood', 1.4, 0.45, 0.6, 0], bark: ['bark', 1.3, 0, 0.5, 0.15], brick: ['brick', 1.8, 0.2, 0.6, 0.12], rock: ['rock', 2.2, 0.35, 0.7, 0.3], metal: ['metal', 1.6, 0.6, 0.5, 0], steel: ['steel', 0.9, 0.3, 0.4, 0], gold: ['steel', 0.9, 0.35, 0.5, 0],
  roof: ['rooftile', 2.2, 0.1, 0.4, 0.12], thatch: ['thatch', 1.8, 0, 0.5, 0.1], plaster: ['plaster', 3.2, 0.12, 0.55, 0], marble: ['marble', 2.4, 0.1, 0.4, 0], tiles: ['tiles', 1.8, 0, 0.4, 0], cobble: ['cobble', 2, 0.1, 0.4, 0.2], fabric: ['fabric', 0.6, 0, 0.4, 0],
  asphalt: ['asphalt', 2.6, 0, 0.3, 0], concrete: ['concrete', 2.6, 0.25, 0.65, 0.08], ground: ['soil', 2.8, 0, 0, 0], paint: ['enamel', 1.1, 0.5, 0.5, 0], skin: ['enamel', 0.4, 0, 0.3, 0, 1.3], leather: ['leather', 0.4, 0.35, 0.5, 0], rubber: ['enamel', 0.4, 0.2, 0.7, 0, 1.9]
};
const GOLD = new THREE.Color(1, 0.72, 0.3); // measured; the usual pure yellow turns green in reflections. A little glow keeps pickups readable
const mapped = (m) => !!(m.normalMap || m.roughnessMap || m.metalnessMap || m.isShaderMaterial || m.colorNode); // somebody already made this one properly

// --- Shapes ------------------------------------------------------------------------------------------
const pack = (P, N, C, I, U = null) => {
  const g = new THREE.BufferGeometry();
  if (U) g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('curv', new THREE.Float32BufferAttribute(C, 1));
  g.setIndex(I);
  return g;
};

/** A box as it leaves a workshop: rounded edges, and enough points on its sides to carry shade and dirt. */
export function roundedBox(w, h, d, r = 0.03, cell = 0.6) {
  const half = [w / 2, h / 2, d / 2];
  r = Math.min(r, ...half.map((v) => v * 0.45));
  const lines = half.map((H) => {
    const I = H - r,
      n = Math.max(1, Math.min(10, Math.ceil((2 * I) / cell))),
      out = [-H, -I - r * 0.414, -I];
    for (let k = 1; k < n; k++) out.push(-I + (2 * I * k) / n);
    return [...out, I, I + r * 0.414, H];
  });
  const P = [],
    N = [],
    C = [],
    I = [],
    T = [],
    p = [0, 0, 0],
    q = [0, 0, 0],
    f = [w, h, d].map((size, i) => (sign) => 0.5 + (sign * p[i]) / size);
  const picture = [(s) => [f[2](-s), f[1](1)], (s) => [f[0](1), f[2](-s)], (s) => [f[0](s), f[1](1)]]; // same UVs as BoxGeometry
  for (let a = 0; a < 3; a++)
    for (const s of [-1, 1]) {
      const u = (a + 1) % 3,
        v = (a + 2) % 3,
        U = lines[u],
        V = lines[v],
        at = P.length / 3;
      for (const y of V)
        for (const x of U) {
          p[a] = s * half[a];
          p[u] = x;
          p[v] = y;
          T.push(...picture[a](s));
          let L = 0,
            edge = 0;
          for (let k = 0; k < 3; k++) {
            const inner = clamp(p[k], -(half[k] - r), half[k] - r);
            q[k] = p[k] - inner;
            L += q[k] * q[k];
            if (k !== a) edge = Math.max(edge, Math.abs(q[k]) / r);
            p[k] = inner;
          }
          L = Math.sqrt(L) || 1;
          for (let k = 0; k < 3; k++) {
            N.push(q[k] / L);
            P.push(p[k] + (q[k] / L) * r);
          }
          C.push(edge);
        }
      for (let j = 0; j < V.length - 1; j++)
        for (let i = 0; i < U.length - 1; i++) {
          const k = at + j * U.length + i,
            e = k + U.length;
          I.push(...(s > 0 ? [k, k + 1, e + 1, k, e + 1, e] : [k, e + 1, k + 1, k, e, e + 1]));
        }
    }
  return pack(P, N, C, I, T);
}

/**
 * An outline pulled along z: corridors, tunnels, vaults, skirtings, gutters, rails. line: points [x, y], against the clock as seen
 * from inside the room, so that the surface faces inwards. One vault made this way looks better than six planes.
 */
export function sweep(line, z0, z1, steps = Math.max(1, Math.round(Math.abs(z1 - z0)))) {
  const P = [],
    N = [],
    I = [],
    n = line.length;
  line.forEach(([x, y], i) => {
    const a = line[Math.max(0, i - 1)],
      b = line[Math.min(n - 1, i + 1)],
      l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = 0; k <= steps; k++) {
      P.push(x, y, z0 + ((z1 - z0) * k) / steps);
      N.push(-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0);
    }
  });
  const flip = z1 > z0;
  for (let i = 0; i < n - 1; i++)
    for (let k = 0; k < steps; k++) {
      const a = i * (steps + 1) + k,
        b = a + steps + 1;
      if (flip) I.push(a, a + 1, b, b, a + 1, b + 1);
      else I.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  return g.setIndex(I);
}

/** Cylinder or cone with softened rims. */
export function roundedCylinder(top, bottom, h, { r = 0.03, sides = 36, cell = 0.6, open = false } = {}) {
  r = Math.min(r, h * 0.45, Math.max(top, bottom) * 0.45);
  const slope = Math.atan2(bottom - top, h),
    prof = [],
    H = h / 2; // points: radius, y, normal angle, edge
  const rim = (R, y, a0, a1, sgn) => {
    if (R < r) {
      prof.push([Math.max(R, 0.002), y, (a0 + a1) / 2, 0.6]);
      return;
    }
    for (let k = 0; k <= 4; k++) {
      const a = lerp(a0, a1, k / 4);
      prof.push([R - r + Math.cos(a) * r, y - sgn * r + Math.sin(a) * r, a, 1 - Math.abs(k - 2) / 2]);
    }
  };
  const flat = (R, y, a) => {
    if (!open && R > r) {
      prof.push([0, y, a, 0], [(R - r) * 0.6, y, a, 0], [R - r, y, a, 0]);
    }
  };
  flat(bottom, -H, -Math.PI / 2);
  rim(bottom, -H, -Math.PI / 2, slope, -1);
  const n = Math.max(1, Math.min(10, Math.ceil(h / cell)));
  for (let k = 1; k < n; k++) prof.push([lerp(bottom, top, k / n), -H + (h * k) / n, slope, 0]);
  rim(top, H, slope, Math.PI / 2, 1);
  const cap = [];
  if (!open && top > r) cap.push([top - r, H, Math.PI / 2, 0], [(top - r) * 0.6, H, Math.PI / 2, 0], [0, H, Math.PI / 2, 0]);
  prof.push(...cap);
  const P = [],
    N = [],
    C = [],
    I = [],
    T = [],
    S = sides + 1,
    wide = Math.max(top, bottom);
  for (const [R, y, a, e] of prof)
    for (let i = 0; i < S; i++) {
      const t = (i / sides) * 6.28319,
        c = Math.cos(t),
        s = Math.sin(t);
      P.push(s * R, y, c * R);
      T.push(
        ...(Math.abs(Math.sin(a)) > 0.9 ? [0.5 + (c * R) / wide / 2, 0.5 + (s * R * Math.sign(y)) / wide / 2] : [i / sides, y / h + 0.5])
      );
      N.push(s * Math.cos(a), Math.sin(a), c * Math.cos(a));
      C.push(e);
    }
  for (let j = 0; j < prof.length - 1; j++)
    for (let i = 0; i < sides; i++) {
      const k = j * S + i;
      I.push(k, k + 1, k + S + 1, k, k + S + 1, k + S);
    }
  return pack(P, N, C, I, T);
}

/** Flat sides of a closed convex shape, or null. Lets any crystal, prism, pyramid or low-poly rock be rebuilt with round edges. */
function convexPlanes(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry,
    p = g.attributes.position,
    a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    out = [];
  if (p.count > 1500) return null;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    b.cross(c);
    if (b.lengthSq() < 1e-14) continue;
    b.normalize();
    const d = b.dot(a);
    if (!out.some((q) => q[0] * b.x + q[1] * b.y + q[2] * b.z > 0.999 && Math.abs(q[3] - d) < 1e-3)) out.push([b.x, b.y, b.z, d]);
    if (out.length > 90) return null;
  }
  const size = geometry.boundingSphere?.radius || 1;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    for (const q of out) if (q[0] * x + q[1] * y + q[2] * z - q[3] > size * 0.004) return null;
  }
  return out.length > 3 ? out : null;
}
/** Cuts a small rounded bevel along every edge of a convex solid and gives its sides enough points for shade. */
function bevelConvex(planes, r, cell) {
  const n = planes.map((q) => new THREE.Vector3(q[0], q[1], q[2])),
    corners = [],
    M = new THREE.Matrix3(),
    v = new THREE.Vector3();
  for (let i = 0; i < planes.length; i++)
    for (let j = i + 1; j < planes.length; j++)
      for (let k = j + 1; k < planes.length; k++) {
        M.set(n[i].x, n[i].y, n[i].z, n[j].x, n[j].y, n[j].z, n[k].x, n[k].y, n[k].z);
        if (Math.abs(M.determinant()) < 1e-5) continue;
        v.set(planes[i][3], planes[j][3], planes[k][3]).applyMatrix3(M.invert());
        if (planes.some((q) => q[0] * v.x + q[1] * v.y + q[2] * v.z - q[3] > 2e-3)) continue;
        let c = corners.find((o) => o.p.distanceToSquared(v) < 1e-5);
        if (!c) corners.push((c = { p: v.clone(), f: new Set(), at: new Map() }));
        for (const f of [i, j, k]) c.f.add(f);
      }
  const P = [],
    N = [],
    C = [],
    I = [],
    put = (p, q, e) => {
      P.push(p.x, p.y, p.z);
      N.push(q.x, q.y, q.z);
      C.push(e);
      return P.length / 3 - 1;
    },
    tri = (a, b, c, q) => {
      const g = (i) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]),
        x = g(a),
        y = g(b).sub(x),
        z = g(c).sub(x);
      y.cross(z).dot(q) >= 0 ? I.push(a, b, c) : I.push(a, c, b);
    };
  const loops = n.map((q, f) => {
    // corners of each side in order, then moved inwards
    const mine = corners.filter((c) => c.f.has(f));
    if (mine.length < 3) return null;
    const mid = mine.reduce((s, c) => s.add(c.p), new THREE.Vector3()).divideScalar(mine.length),
      a = mine[0].p.clone().sub(mid).normalize(),
      b = q.clone().cross(a);
    mine.sort(
      (x, y) =>
        Math.atan2(x.p.clone().sub(mid).dot(b), x.p.clone().sub(mid).dot(a)) -
        Math.atan2(y.p.clone().sub(mid).dot(b), y.p.clone().sub(mid).dot(a))
    );
    mine.forEach((c, i) => {
      const L = mine[(i + mine.length - 1) % mine.length].p.clone().sub(c.p),
        R = mine[(i + 1) % mine.length].p.clone().sub(c.p),
        s = Math.min(r, L.length() * 0.35, R.length() * 0.35);
      L.normalize();
      R.normalize();
      c.at.set(
        f,
        c.p.clone().add(
          L.clone()
            .add(R)
            .multiplyScalar(s / Math.max(0.2, L.clone().cross(R).length()))
        )
      );
    });
    return { mine, mid };
  });
  const pieces = (a, b) => Math.max(1, Math.min(14, Math.ceil(a.distanceTo(b) / cell)));
  loops.forEach((L, f) => {
    // the side itself: rings that shrink to the centre
    if (!L) return;
    const rim = [];
    L.mine.forEach((c, i) => {
      const d = L.mine[(i + 1) % L.mine.length],
        a = c.at.get(f),
        b = d.at.get(f),
        k = pieces(c.p, d.p);
      for (let q = 0; q < k; q++) rim.push(a.clone().lerp(b, q / k));
    });
    const rings = Math.max(1, Math.min(6, Math.ceil(Math.max(...rim.map((p) => p.distanceTo(L.mid))) / cell / 1.4))),
      id = [];
    for (let k = 0; k < rings; k++) id.push(rim.map((p) => put(p.clone().lerp(L.mid, k / rings), n[f], 0)));
    const top = put(L.mid, n[f], 0),
      m = rim.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      for (let k = 0; k < rings - 1; k++) {
        tri(id[k][i], id[k][j], id[k + 1][j], n[f]);
        tri(id[k][i], id[k + 1][j], id[k + 1][i], n[f]);
      }
      tri(id[rings - 1][i], id[rings - 1][j], top, n[f]);
    }
  });
  for (let f = 0; f < n.length; f++)
    for (let g = f + 1; g < n.length; g++) {
      // the rounded strip between two sides
      const e = corners.filter((c) => c.f.has(f) && c.f.has(g));
      if (e.length !== 2 || !e[0].at.has(f) || !e[0].at.has(g)) continue;
      const [A, B] = e,
        q = n[f].clone().add(n[g]).normalize(),
        k = pieces(A.p, B.p),
        rows = [];
      const am = A.at.get(f).clone().add(A.at.get(g)).multiplyScalar(0.5),
        bm = B.at.get(f).clone().add(B.at.get(g)).multiplyScalar(0.5),
        dir = B.p.clone().sub(A.p).normalize(),
        on = (m) => A.p.clone().addScaledVector(dir, m.clone().sub(A.p).dot(dir)),
        ac = am.clone().lerp(on(am), 0.5),
        bc = bm.clone().lerp(on(bm), 0.5);
      (A.mid ??= new Map()).set(f * 1000 + g, ac);
      (B.mid ??= new Map()).set(f * 1000 + g, bc);
      for (let i = 0; i <= k; i++) {
        const t = i / k;
        rows.push([
          put(A.at.get(f).clone().lerp(B.at.get(f), t), n[f], 0.15),
          put(ac.clone().lerp(bc, t), q, 1),
          put(A.at.get(g).clone().lerp(B.at.get(g), t), n[g], 0.15)
        ]);
      }
      for (let i = 0; i < k; i++)
        for (const s of [0, 1]) {
          tri(rows[i][s], rows[i + 1][s], rows[i + 1][s + 1], q);
          tri(rows[i][s], rows[i + 1][s + 1], rows[i][s + 1], q);
        }
    }
  for (const c of corners) {
    // the cap on every corner
    const around = [...c.at].map(([f, p]) => ({ p, q: n[f] })),
      q = around.reduce((s, a) => s.add(a.q), new THREE.Vector3()).normalize();
    for (const [k, p] of c.mid || [])
      around.push({
        p,
        q: n[(k / 1000) | 0]
          .clone()
          .add(n[k % 1000])
          .normalize()
      });
    if (around.length < 3) continue;
    const m = around.reduce((s, a) => s.add(a.p), new THREE.Vector3()).divideScalar(around.length),
      a = new THREE.Vector3(Math.abs(q.y) > 0.9 ? 1 : 0, Math.abs(q.y) > 0.9 ? 0 : 1, 0).cross(q).normalize(),
      b = q.clone().cross(a),
      ang = (o) => {
        const d = o.p.clone().sub(m);
        return Math.atan2(d.dot(b), d.dot(a));
      };
    around.sort((x, y) => ang(x) - ang(y));
    const top = put(m.lerp(c.p, 0.3), q, 1),
      id = around.map((o) => put(o.p, o.q, 0.8));
    for (let i = 0; i < id.length; i++) tri(id[i], id[(i + 1) % id.length], top, q);
  }
  return pack(P, N, C, I);
}

/** A low-poly rock becomes a worn one: its flat sides blend into each other and noise eats the rest. */
function softConvex(planes, box, r, { rough = 0, seed = 1, res = 40 } = {}) {
  let f = (x, y, z) => {
    let d = -1e9;
    for (const q of planes) {
      const e = q[0] * x + q[1] * y + q[2] * z - q[3],
        h = Math.max(r - Math.abs(d - e), 0) / r;
      d = Math.max(d, e) + h * h * r * 0.25;
    }
    return d;
  };
  const s = box.getSize(new THREE.Vector3()),
    m = Math.max(s.x, s.y, s.z);
  if (rough) f = erode(f, rough * m, 2.6 / m, seed);
  const pad = m * 0.08;
  return meshSDF(f, { min: box.min.toArray().map((v) => v - pad), max: box.max.toArray().map((v) => v + pad), res, aoRadius: m * 0.2 });
}

/** Rebuilds a geometry with the detail its size deserves. Returns null when it should stay as it is. */
function refine(mesh, kind, size, { bevel, seed, detail }) {
  const g = mesh.geometry,
    p = g.parameters || {},
    w = size,
    big = Math.max(...new THREE.Box3().setFromBufferAttribute(g.attributes.position).getSize(new THREE.Vector3()).multiply(w).toArray());
  const r = clamp(big * 0.018, 0.006, 0.045) * bevel,
    cell = 0.55 / detail,
    unscale = (q) => {
      const P = q.attributes.position,
        N = q.attributes.normal;
      for (let i = 0; i < P.count; i++) {
        P.setXYZ(i, P.getX(i) / w.x, P.getY(i) / w.y, P.getZ(i) / w.z);
        const x = N.getX(i) * w.x,
          y = N.getY(i) * w.y,
          z = N.getZ(i) * w.z,
          L = Math.hypot(x, y, z) || 1;
        N.setXYZ(i, x / L, y / L, z / L);
      }
      return q;
    };
  const full = !p.thetaLength || p.thetaLength > 6.28;
  if (g.type === 'BoxGeometry') return unscale(roundedBox(p.width * w.x, p.height * w.y, p.depth * w.z, r, cell));
  if (/^(Cylinder|Cone)Geometry$/.test(g.type) && p.radialSegments > 6 && full && Math.abs(w.x - w.z) < w.x * 0.02) {
    const top = (g.type === 'ConeGeometry' ? 0 : p.radiusTop) * w.x,
      bottom = (g.type === 'ConeGeometry' ? p.radius : p.radiusBottom) * w.x;
    return unscale(
      roundedCylinder(top, bottom, p.height * w.y, {
        r,
        sides: clamp(Math.round(18 + Math.max(top, bottom) * 26), 20, 64),
        cell,
        open: p.openEnded
      })
    );
  }
  const whole = (p.phiLength ?? 7) > 6.28 && (p.thetaLength ?? 7) > 3.14;
  const smoothBall = g.type === 'SphereGeometry' && whole && !mesh.material.flatShading && kind !== 'rock';
  if (smoothBall) return p.widthSegments >= 28 ? null : new THREE.SphereGeometry(p.radius, 40, 28);
  if (g.type === 'CapsuleGeometry')
    return p.radialSegments >= 24 ? null : new THREE.CapsuleGeometry(p.radius, p.height ?? p.length, 10, 32);
  if (g.type === 'TorusGeometry') return p.radialSegments >= 16 ? null : new THREE.TorusGeometry(p.radius, p.tube, 20, 72, p.arc);
  if (g.type === 'PlaneGeometry' || g.type === 'CircleGeometry' || g.attributes.position.count > 6000) return null;
  const planes = convexPlanes(g);
  if (planes && kind === 'rock') {
    const box = new THREE.Box3().setFromBufferAttribute(g.attributes.position),
      m = Math.max(...box.getSize(new THREE.Vector3()).toArray());
    return softConvex(planes, box, m * 0.09 * bevel, { rough: 0.035, seed, res: 34 });
  }
  if (planes && !mesh.material.map)
    return unscale(
      bevelConvex(
        planes.map(([x, y, z, d]) => {
          const a = x / w.x,
            b = y / w.y,
            c = z / w.z,
            L = Math.hypot(a, b, c);
          return [a / L, b / L, c / L, d / L];
        }),
        r,
        cell
      )
    );
  const c = g.clone();
  for (const k of Object.keys(c.attributes)) if (!['position', 'uv', 'color', 'normal'].includes(k)) c.deleteAttribute(k);
  c.deleteAttribute('normal');
  return mergeVertices(toCreasedNormals(c, 0.7)); // hard corners stay, facets on round parts disappear
}

/** A crown full of leaves inside the shape that used to be a green ball or cone. */
function crown(mesh, size, { seed, leaf = 0.5 }) {
  const r = rng(seed),
    box = new THREE.Box3().setFromBufferAttribute(mesh.geometry.attributes.position),
    s = box.getSize(new THREE.Vector3()).multiply(size),
    c = box.getCenter(new THREE.Vector3()).multiply(size),
    cone = /Cone/.test(mesh.geometry.type);
  const big = Math.max(s.x, s.y, s.z),
    L = clamp(big * 0.24, 0.16, leaf),
    n = Math.min(1500, Math.round(((s.x * s.y + s.y * s.z + s.x * s.z) / (L * L)) * 4.2) + 40),
    P = [],
    N = [],
    U = [],
    A = [],
    I = [],
    a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    o = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const t = cone ? 1 - Math.sqrt(r()) : r(),
      y = r() * 2 - 1,
      ang = r() * 6.2832,
      deep = 1 - r() ** 2.2 * 0.75,
      R = cone ? 1 - t : Math.sqrt(1 - y * y);
    o.set(Math.cos(ang) * R * deep * 0.5, cone ? t - 0.5 : y * deep * 0.5, Math.sin(ang) * R * deep * 0.5);
    const x = c.x + o.x * s.x,
      yy = c.y + o.y * s.y,
      z = c.z + o.z * s.z,
      k = L * (0.65 + r() * 0.7);
    o.set(o.x * 2, cone ? 0.35 : o.y * 2 + 0.25, o.z * 2).normalize();
    a.set(r() - 0.5, r() - 0.5, r() - 0.5)
      .cross(o)
      .normalize();
    b.crossVectors(o, a)
      .addScaledVector(o, (r() - 0.5) * 1.4)
      .normalize();
    const at = P.length / 3,
      tile = (r() * 4) | 0,
      shade = lerp(0.3, 1, deep ** 2) * lerp(0.75, 1, clamp(o.y * 0.5 + 0.5)),
      id = r();
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ]) {
      P.push(
        (x + (a.x * u + b.x * v) * k * 0.5) / size.x,
        (yy + (a.y * u + b.y * v) * k * 0.5) / size.y,
        (z + (a.z * u + b.z * v) * k * 0.5) / size.z
      );
      N.push(o.x * size.x, o.y * size.y, o.z * size.z);
      U.push(((tile % 2) + (u + 1) / 2) / 2, ((tile >> 1) + (v + 1) / 2) / 2);
      A.push(shade, id);
    }
    I.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('leaf', new THREE.Float32BufferAttribute(A, 2));
  g.setIndex(I);
  return g;
}
let leafMap = null;
function crownMaterial(tone) {
  leafMap ??= leafTexture('broad');
  const m = new FoliageMaterial(),
    t = texture(leafMap, uv()),
    L = attribute('leaf', 'vec2'),
    light = dot(tone, vec3(0.3, 0.59, 0.11)),
    soft = mix(vec3(0.92, 1.14, 0.36).mul(light), tone, 0.55),
    c = soft.mul(t.rgb).mul(1.35).mul(L.y.mul(0.5).add(0.75)).toVar(); // real leaves are less vivid than a colour picker
  m.albedoNode = c.mul(mix(float(1), float(0.72), env.wet));
  m.aoNode = L.x;
  m.glow = c
    .mul(vec3(1.2, 1.15, 0.55))
    .mul(L.x)
    .mul(1.3);
  m.gloss = float(0.02).mul(L.x);
  m.opacityNode = t.a;
  m.alphaTest = 0.42;
  m.maskShadowNode = t.a.greaterThan(0.42);
  m.normalNode = cameraViewMatrix.transformDirection(normalize(normalLocal));
  m.positionNode = Fn(() => {
    const p = positionLocal.toVar(),
      k = L.y.mul(40),
      g = sin(env.time.mul(0.9).add(dot(p.xz, vec2(1.3, 0.9))))
        .mul(0.5)
        .add(0.6);
    p.addAssign(
      vec3(sin(env.time.mul(5.1).add(k)), sin(env.time.mul(6.3).add(k.mul(1.7))), sin(env.time.mul(4.7).add(k.mul(2.3)))).mul(
        env.windStrength.mul(0.03).add(0.004)
      )
    );
    p.xz.addAssign(env.wind.mul(env.windStrength).mul(g).mul(0.05));
    positionPrevious.assign(p);
    return p;
  })();
  return m;
}

// --- Occlusion between the parts of the model ----------------------------------------------------------
/** A coarse grid of what is solid. Vertices ask it how much sky they can see: under a roof, behind a crate, near the floor. */
function occupancy(meshes, box, floorY) {
  const s = box.getSize(new THREE.Vector3()),
    cell = Math.max(0.09, Math.max(s.x, s.y, s.z) / 90),
    O = box.min.clone().subScalar(cell * 3),
    D = [s.x, s.y, s.z].map((v) => Math.min(128, Math.ceil(v / cell) + 6)),
    G = new Uint8Array(D[0] * D[1] * D[2]);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    mark = (x, y, z) => {
      const i = ((x - O.x) / cell) | 0,
        j = ((y - O.y) / cell) | 0,
        k = ((z - O.z) / cell) | 0;
      if (i >= 0 && j >= 0 && k >= 0 && i < D[0] && j < D[1] && k < D[2]) G[i + D[0] * (j + D[1] * k)] = 1;
    };
  for (const m of meshes) {
    const P = m.geometry.attributes.position,
      I = m.geometry.index,
      n = I ? I.count : P.count;
    if (n > 60000) continue;
    for (let t = 0; t < n; t += 3) {
      a.fromBufferAttribute(P, I ? I.getX(t) : t).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(P, I ? I.getX(t + 1) : t + 1)
        .applyMatrix4(m.matrixWorld)
        .sub(a);
      c.fromBufferAttribute(P, I ? I.getX(t + 2) : t + 2)
        .applyMatrix4(m.matrixWorld)
        .sub(a);
      const q = Math.min(60, Math.ceil(Math.max(b.length(), c.length()) / (cell * 0.7)));
      for (let i = 0; i <= q; i++)
        for (let j = 0; j <= q - i; j++) mark(a.x + (b.x * i + c.x * j) / q, a.y + (b.y * i + c.y * j) / q, a.z + (b.z * i + c.z * j) / q);
    }
  }
  const dirs = Array.from({ length: 18 }, (_, i) => {
      const y = 1 - (i + 0.5) / 18,
        q = Math.sqrt(1 - y * y),
        t = i * 2.39996;
      return [Math.cos(t) * q, y, Math.sin(t) * q];
    }),
    T = new THREE.Vector3(),
    B = new THREE.Vector3();
  return (p, n) => {
    T.set(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0)
      .cross(n)
      .normalize();
    B.crossVectors(n, T);
    let open = 0,
      all = 0;
    for (const [x, y, z] of dirs) {
      const dx = T.x * x + n.x * y + B.x * z,
        dy = T.y * x + n.y * y + B.y * z,
        dz = T.z * x + n.z * y + B.z * z;
      let v = 1;
      all += y;
      for (const t of [1, 2, 3.4, 5.5, 9]) {
        const px = p.x + n.x * cell * 1.7 + dx * t * cell,
          py = p.y + n.y * cell * 1.7 + dy * t * cell,
          pz = p.z + n.z * cell * 1.7 + dz * t * cell;
        if (py < floorY) {
          v = clamp(t / 12);
          break;
        }
        const i = ((px - O.x) / cell) | 0,
          j = ((py - O.y) / cell) | 0,
          k = ((pz - O.z) / cell) | 0;
        if (i >= 0 && j >= 0 && k >= 0 && i < D[0] && j < D[1] && k < D[2] && G[i + D[0] * (j + D[1] * k)]) {
          v = clamp(t / 12);
          break;
        }
      }
      open += v * y;
    }
    return clamp(open / all);
  };
}

/** Things that stand on the ground reach a little into it; a rounded edge would let a line of light through underneath. */
function plant(o, ground) {
  const P = o.geometry.attributes.position,
    b = new THREE.Box3().setFromObject(o, true),
    v = new THREE.Vector3(),
    inv = o.matrixWorld.clone().invert();
  if (Math.abs(b.min.y - ground) > 0.05 || b.max.y - b.min.y < 0.1) return;
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
    if (v.y < b.min.y + 0.05) {
      v.y -= 0.08;
      v.applyMatrix4(inv);
      P.setXYZ(i, v.x, v.y, v.z);
    }
  }
}

/** Curvature for geometry that has none: +1 on outer edges, -1 in corners. */
function curvature(g) {
  if (!g.index) return new Float32Array(g.attributes.position.count);
  const P = g.attributes.position,
    N = g.attributes.normal,
    I = g.index.array,
    C = new Float32Array(P.count),
    W = new Float32Array(P.count);
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const i = I[t + e],
        j = I[t + ((e + 1) % 3)],
        dx = P.getX(j) - P.getX(i),
        dy = P.getY(j) - P.getY(i),
        dz = P.getZ(j) - P.getZ(i),
        L = Math.hypot(dx, dy, dz) || 1,
        k = ((N.getX(j) - N.getX(i)) * dx + (N.getY(j) - N.getY(i)) * dy + (N.getZ(j) - N.getZ(i)) * dz) / L;
      for (const q of [i, j]) {
        C[q] += k;
        W[q]++;
      }
    }
  for (let i = 0; i < C.length; i++) C[i] = clamp((C[i] / (W[i] || 1)) * 1.1, -1, 1);
  return C;
}

const FIGURE = WORDS.find(([kind]) => kind === 'figure')[1],
  STANDS = /wood|bark|brick|rock|plaster|concrete|marble|tiles|metal|steel|thatch/;
/** The character a mesh belongs to, or null. Characters move, so they must not carry the shade of the wall they started at. */
const bodyOf = (o) => {
  let found = null;
  for (let p = o; p; p = p.parent) if (FIGURE.test(plain(p.name))) found = p;
  return found;
};

/** Still water for a flat blue plane: dark, glossy, with two layers of moving ripples. Rivers and lakes with depth: water.js */
function pond(tone) {
  const m = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, roughness: 0.06 }),
    p = positionWorld.xz,
    t = env.time.mul(0.018),
    e = 0.06,
    h = (q) => noiseAt(q.mul(0.11).add(vec2(t, t.mul(0.6)))).g.add(noiseAt(q.mul(0.043).sub(vec2(t.mul(0.7), t.mul(-0.4)))).a.mul(0.7)),
    c = h(p).toVar();
  m.colorNode = mix(vec3(0.006, 0.022, 0.024), color(tone).mul(0.1), 0.45);
  m.normalNode = cameraViewMatrix.transformDirection(
    normalize(vec3(c.sub(h(p.add(vec2(e, 0)))).mul(0.2 / e), 1, c.sub(h(p.add(vec2(0, e)))).mul(0.2 / e)).mul(vec3(0.07, 1, 0.07)))
  );
  return m;
}

/**
 * Upgrades everything under `root` in place. The scene graph, names, transforms and animations stay intact, and so do
 * models that already have normal or roughness maps. guess(mesh, material) => kind | null overrides the choice of
 * material (the names in LOOK); skip(mesh) => true leaves a mesh alone; floorY: height of the ground.
 * Returns { meshes, before, after, kinds } so you can tell the player what was changed.
 */
export function enrich(
  root,
  stage,
  { bevel = 1, detail = 1, leaves = true, wear = 1, dirt = 1, guess = null, skip = null, floorY = null, seed = 5 } = {}
) {
  root.updateMatrixWorld(true);
  const list = [],
    old = [],
    made = new Map(),
    mats = new Map(),
    kinds = {},
    tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  let before = 0,
    after = 0;
  const cast = { made: new Map() }; // characters with bones keep their shape and textures and get skin, hair, eyes and cloth
  root.traverse((o) => {
    if (o.isSkinnedMesh && !o.userData.enriched && !o.userData.managed && !skip?.(o)) {
      dressMesh(o, cast);
      o.userData.enriched = true;
    } else if (o.isMesh && !o.userData.enriched && !o.userData.managed && !skip?.(o)) list.push(o);
    if (o.isAmbientLight || o.isHemisphereLight || o.isDirectionalLight || /Helper$/.test(o.type)) old.push(o);
  });
  for (const l of old) l.removeFromParent(); // the stage already has a sun and a sky; a second set flattens everything
  const uses = new Map();
  for (const o of list) {
    const k = o.geometry.uuid;
    uses.set(k, (uses.get(k) || 0) + 1);
  }

  list.forEach((o, i) => {
    // shapes first, so that occlusion sees the final model
    before += tris(o.geometry) * (o.count ?? 1);
    const m = Array.isArray(o.material) ? o.material[0] : o.material,
      kind = guess?.(o, m) || (mapped(m) ? 'textured' : guessMaterial(o, m)),
      size = o.getWorldScale(new THREE.Vector3());
    o.userData.kind = kind;
    o.userData.look = m;
    kinds[kind] = (kinds[kind] || 0) + 1;
    if (
      o.isSkinnedMesh ||
      o.morphTargetInfluences?.length ||
      Array.isArray(o.material) ||
      /textured|glass|ground|water/.test(kind) ||
      (o.isInstancedMesh && kind === 'leaves')
    )
      return;
    const key = o.geometry.uuid + size.toArray().map((v) => v.toFixed(3)) + kind;
    let g = made.get(key);
    if (g === undefined) {
      g =
        kind === 'leaves' && leaves && !m.map
          ? crown(o, size, { seed: seed + i })
          : refine(o, kind, size, { bevel, seed: seed + i, detail });
      made.set(key, g);
    }
    if (g) {
      o.userData.shared = uses.get(o.geometry.uuid) > 3;
      o.geometry = o.userData.shared ? g : g.clone();
    }
  });

  const solid = list.filter(
      (o) => !/leaves|glass|ground|water|glow|textured/.test(o.userData.kind) && !o.isSkinnedMesh && !o.isInstancedMesh
    ),
    still = solid.filter((o) => !bodyOf(o)),
    box = new THREE.Box3(),
    bodies = new Map([[null, still]]);
  for (const o of still) box.expandByObject(o);
  const ground = floorY ?? (box.isEmpty() ? -1e9 : box.min.y);
  for (const o of still) if (!o.userData.shared && STANDS.test(o.userData.kind)) plant(o, ground);
  for (const o of solid) {
    const b = bodyOf(o);
    if (b) bodies.has(b) ? bodies.get(b).push(o) : bodies.set(b, [o]);
  }
  const p = new THREE.Vector3(),
    n = new THREE.Vector3(),
    N3 = new THREE.Matrix3();
  for (const [body, parts] of bodies) {
    if (!parts.length) continue;
    box.makeEmpty();
    for (const o of parts) box.expandByObject(o);
    const sky = occupancy(parts, box, body ? -1e9 : ground);
    for (const o of parts) {
      const g = o.geometry;
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.curv) g.setAttribute('curv', new THREE.BufferAttribute(curvature(g), 1));
      if (g.attributes.ao && o.userData.shared) continue;
      const A = new Float32Array(g.attributes.position.count).fill(1);
      N3.getNormalMatrix(o.matrixWorld);
      if (!o.userData.shared)
        for (let i = 0; i < A.length; i++) {
          p.fromBufferAttribute(g.attributes.position, i).applyMatrix4(o.matrixWorld);
          n.fromBufferAttribute(g.attributes.normal, i).applyMatrix3(N3).normalize();
          A[i] = 0.25 + 0.75 * sky(p, n);
        }
      g.setAttribute('ao', new THREE.BufferAttribute(A, 1));
    }
  }

  const along = (o) => {
    // wood grows lengthwise: boards, doors and posts have their grain along the longest side
    o.geometry.computeBoundingBox();
    const size = o.geometry.boundingBox.getSize(new THREE.Vector3());
    const m = o.matrixWorld.clone();
    if (o.isInstancedMesh) {
      const one = new THREE.Matrix4();
      o.getMatrixAt(0, one);
      m.multiply(one);
    }
    const k = new THREE.Vector3().setFromMatrixScale(m).multiply(size);
    const axis = k.y > k.x * 1.15 && k.y >= k.z ? 1 : k.z > k.x * 1.15 ? 2 : 0;
    if (!o.isInstancedMesh) return 'xyz'[axis];
    const e = new THREE.Vector3().setFromMatrixColumn(m, axis).normalize(); // instances are textured in world space
    return Math.abs(e.y) > 0.7 ? 'y' : Math.abs(e.z) > 0.7 ? 'z' : 'x';
  };
  const dress = (o, m) => {
    // one material per look, shared by every mesh that has the same one
    const kind = o.userData.kind,
      grain = kind === 'wood' ? along(o) : 'x',
      key = [m.uuid, kind, grain, o.isInstancedMesh ? 1 : 0, o.geometry.attributes.curv ? 1 : 0].join();
    if (kind === 'textured') return m;
    if (mats.has(key)) return mats.get(key);
    const tone = m.color ? m.color.clone() : new THREE.Color(0.5, 0.5, 0.5);
    let base = materialColor,
      q;
    if (m.vertexColors && o.geometry.attributes.color) base = base.mul(attribute('color', 'vec3'));
    if (kind === 'leaves' && o.geometry.attributes.leaf) q = crownMaterial(color(tone));
    else if (kind === 'glow')
      q = new THREE.MeshStandardNodeMaterial({
        color: 0x000000,
        emissive: tone,
        emissiveIntensity: 4,
        transparent: m.transparent,
        opacity: m.opacity,
        side: m.side
      });
    else if (kind === 'water') q = pond(tone);
    else if (m.transparent && m.opacity < 0.9)
      q = new THREE.MeshPhysicalNodeMaterial({
        color: tone,
        roughness: 0.06,
        metalness: 0,
        transparent: true,
        opacity: Math.min(m.opacity, 0.38),
        clearcoat: 1,
        side: m.side
      });
    else if (kind === 'glass')
      q = new THREE.MeshPhysicalNodeMaterial({
        color: tone.multiplyScalar(0.07),
        roughness: 0.08,
        metalness: 0,
        clearcoat: 1,
        side: m.side
      }); // a pane on a wall: dark inside, sky on the outside
    else {
      const [recipe, scale, w, d, moss, rough = 1] = LOOK[m.map ? 'paint' : kind] || (kind === 'leaves' ? LOOK.ground : LOOK.paint); // a picture brings its own pattern and only needs light and wear
      q = surface(recipe, {
        base,
        scale,
        space: o.isInstancedMesh ? 'world' : 'object',
        wear: w * wear,
        dirt: d * dirt,
        moss,
        geometry: o.geometry,
        slope: kind === 'roof' || kind === 'thatch',
        grain,
        bump: recipe === 'enamel' ? 0.6 : 1,
        rough
      });
      q.side = m.side;
      if (kind === 'gold') {
        q.color.copy(tone).lerp(GOLD, 0.7);
        q.emissive.copy(q.color);
        q.emissiveIntensity = 0.16;
      } else if (m.color) q.color = m.color;
      q.map = m.map;
      q.userData.mirror = mirrorMaterial(tone); // the colour object is shared: game code that tints the old material still works
    }
    if (m.emissive && m.emissive.getHex() && m.emissiveIntensity > 0) {
      q.emissive?.copy(m.emissive);
      q.emissiveIntensity = m.emissiveIntensity;
      q.emissiveMap = m.emissiveMap;
    }
    if (m.alphaTest) {
      q.alphaTest = m.alphaTest;
      if (m.map) q.opacityNode = texture(m.map, uv()).a;
    }
    q.name = m.name || kind;
    q.flatShading = false;
    mats.set(key, q);
    return q;
  };
  for (const o of list) {
    o.material = Array.isArray(o.material) ? o.material.map((m) => dress(o, m)) : dress(o, o.userData.look);
    o.geometry.computeBoundingSphere();
    const reach = o.geometry.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis();
    o.castShadow = !/glass|ground|water|glow/.test(o.userData.kind) && reach > 0.12;
    o.receiveShadow = true;
    o.userData.enriched = true;
    o.frustumCulled = true; // shadows of tiny parts cost a draw call per cascade and nobody sees them
    after += tris(o.geometry) * (o.count ?? 1);
  }
  return { meshes: list.length, before: Math.round(before), after: Math.round(after), kinds };
}

/**
 * Moves an ordinary three.js scene onto the stage and upgrades it. Objects stay; its lights, fog and helpers go.
 * A big flat ground becomes a landscape. land: 'hills' keeps it flat where the game takes place and raises hills
 * behind it, 'flat' continues it to the horizon, false keeps the old plane. grass: length of the blades, 0 for none.
 * The old ground stays in the scene, invisible, so raycasts and physics that use it still work.
 * people: what loadPeople() of character.js returned. Players, enemies and passers-by made of capsules and boxes then turn
 * into real persons that walk where your game moves the old ones. person(object) => options | null decides one by one.
 */
export function adopt(stage, scene, { land = 'hills', grass = 0.3, people = null, person = null, ...options } = {}) {
  const g = new THREE.Group();
  g.name = 'adopted';
  for (const c of [...scene.children]) if (!c.isCamera) g.add(c);
  stage.scene.add(g);
  const cast = people
    ? figures(g).flatMap((o) => {
        const how = person ? person(o) : {};
        return how ? [people.takeOver(o, how)] : [];
      })
    : [];
  const info = enrich(g, stage, options);
  let best = null,
    wide = 20,
    sea = 0;
  const s = new THREE.Vector3();
  g.traverse((o) => {
    if (!o.isMesh || !/ground|water/.test(o.userData.kind)) return;
    new THREE.Box3().setFromObject(o, true).getSize(s);
    const w = Math.min(s.x, s.z);
    if (o.userData.kind === 'water') sea = Math.max(sea, w);
    else if (s.y < w * 0.06 && w > wide) {
      wide = w;
      best = o;
    }
  });
  return { group: g, people: cast, ...info, land: land && best && sea < wide ? landscape(stage, g, best, land, grass) : null };
}
const HUMAN =
  /player|hero|character|human|person|npc|soldier|villager|knight|guard|zombie|enemy|walker|pedestrian|oyuncu|karakter|insan|düşman|asker|köylü|kahraman|yaya/;
/** Objects that stand for a human being: by name, upright, with no bones of their own. */
function figures(root) {
  const out = [],
    box = new THREE.Box3(),
    s = new THREE.Vector3();
  root.traverse((o) => {
    if (
      out.some((p) => {
        for (let q = o; q; q = q.parent) if (q === p) return true;
        return false;
      }) ||
      !HUMAN.test(plain(o.name)) ||
      /s$|list|group|spawn/.test(plain(o.name)) ||
      o.isInstancedMesh
    )
      return;
    let bones = false,
      parts = 0;
    o.traverse((c) => {
      bones ||= !!c.isBone || !!c.isSkinnedMesh;
      parts += c.isMesh ? 1 : 0;
    });
    if (bones || !parts) return;
    box.setFromObject(o, true).getSize(s);
    if (s.y / Math.max(s.x, s.z) > 1.25 && s.y / Math.max(s.x, s.z) < 7) out.push(o);
  });
  return out;
}
function landscape(stage, group, old, land, grass) {
  const box = new THREE.Box3().setFromObject(old, true),
    c = box.getCenter(new THREE.Vector3()),
    s = box.getSize(new THREE.Vector3()),
    y = box.max.y,
    center = [c.x, c.z],
    half = Math.max(s.x, s.z) / 2,
    look = {};
  old.userData.look.color.getHSL(look, THREE.SRGBColorSpace);
  const green = look.h > 0.17 && look.h < 0.47 && look.s > 0.12,
    soil = !green && look.l > 0.6 ? 'sand' : 'soil',
    grows = green && grass > 0,
    mask = grows ? clearing(group, { size: Math.min(half * 2, 400), center }) : false;
  const beyond = (x, z) => Math.hypot(Math.max(Math.abs(x - c.x) - s.x / 2, 0), Math.max(Math.abs(z - c.z) - s.z / 2, 0));
  const ground =
    land === 'hills' && half + Math.hypot(...center) < stage.worldSize * 0.36
      ? createTerrain(stage, {
          seed: 9,
          height: 70,
          snow: 88,
          soil,
          grassMask: mask,
          keep: (x, z) => 1 - smooth(1, 12, beyond(x, z)),
          shape: (x, z, h) => y + (h * 0.8 + 2) * smooth(1, 110, beyond(x, z))
        })
      : createFloor(stage, { size: Math.min(half * 2, 400), y, center, mask, soil });
  if (grows) createGrass(stage, ground, { height: grass });
  old.visible = false;
  return ground;
}

/**
 * Where the objects stand: (x, z) => 1 on free ground, 0 under a house or a crate. Use it as grassMask of
 * createTerrain or mask of createFloor, so that grass grows around things and not through them.
 */
export function clearing(roots, { size = 200, cells = 512, margin = 0.08, center = [0, 0] } = {}) {
  const N = cells,
    cell = size / N,
    ox = center[0] - size / 2,
    oz = center[1] - size / 2,
    free = new Uint8Array(N * N).fill(1),
    p = new THREE.Vector3(),
    low = 0.35,
    box = new THREE.Box3(),
    all = new THREE.Box3(),
    list = [];
  for (const root of [].concat(roots)) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (o.isMesh && !/leaves|ground|water|glow/.test(o.userData.kind || '') && !bodyOf(o)) {
        list.push(o);
        all.expandByObject(o);
      }
    });
  }
  for (const o of list) {
    box.setFromObject(o);
    if (box.min.y > all.min.y + low) continue; // it hangs in the air
    const inv = o.matrixWorld.clone().invert(),
      g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox,
      from = (v, o0) => Math.max(0, Math.floor((v - o0) / cell) - 1),
      to = (v, o0) => Math.min(N - 1, Math.ceil((v - o0) / cell) + 1);
    for (let j = from(box.min.z, oz); j <= to(box.max.z, oz); j++)
      for (let i = from(box.min.x, ox); i <= to(box.max.x, ox); i++) {
        // tested in the object's own frame, so turned houses leave no gaps
        p.set((i + 0.5) * cell + ox, box.min.y, (j + 0.5) * cell + oz).applyMatrix4(inv);
        if (p.x > b.min.x - margin && p.x < b.max.x + margin && p.z > b.min.z - margin && p.z < b.max.z + margin) free[j * N + i] = 0;
      }
  }
  return (x, z) => {
    const i = Math.floor((x - ox) / cell),
      j = Math.floor((z - oz) / cell);
    return i < 0 || j < 0 || i >= N || j >= N ? 1 : free[j * N + i];
  };
}

/**
 * Flat ground with the same interface as createTerrain, so createGrass works on it. mask(x, z) => 0..1 says where grass
 * grows (see clearing), false means bare ground. endless: the ground goes on to the horizon beyond `size`.
 */
export function createFloor(
  stage,
  { size = 120, y = 0, center = [0, 0], mask = null, cells = 384, material = null, soil = 'soil', scale = 2.6, endless = true } = {}
) {
  const N = cells,
    cell = size / (N - 1),
    ox = center[0] - size / 2,
    oz = center[1] - size / 2,
    data = new Float32Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = i * cell + ox,
        z = j * cell + oz;
      data.set([y, 0, 0, mask === false ? 0 : mask ? mask(x, z) : 1], (j * N + i) * 4);
    }
  const field = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.FloatType);
  field.needsUpdate = true;
  const fieldAt = Fn(([xz]) => {
    const p = xz
        .sub(vec2(ox, oz))
        .div(cell)
        .clamp(0, N - 1.001),
      i = floor(p),
      f = p.sub(i),
      L = (a, b) => texture(field).load(ivec2(tclamp(i.add(vec2(a, b)), 0, N - 1)));
    return mix(mix(L(0, 0), L(1, 0), f.x), mix(L(0, 1), L(1, 1), f.x), f.y);
  });
  const m = material || surface(soil, { scale });
  if (!material && mask !== false) {
    // where grass grows the ground takes its colour: blades end in the distance, the meadow does not
    const P = positionWorld,
      k = smoothstep(0.1, 0.8, fieldAt(P.xz).w).toVar(),
      far = smoothstep(18, 70, P.distance(env.center));
    m.albedoNode = mix(
      m.albedoNode,
      meadowColor(P.xz)
        .mul(mix(vec3(0.86), vec3(1.5, 1.4, 1.02), far))
        .mul(mix(float(1), float(0.62), env.wet)),
      k
    );
    m.roughnessNode = mix(m.roughnessNode, float(0.96), k);
  }
  const wide = endless ? 5200 : size,
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(wide, wide).rotateX(-Math.PI / 2), m);
  mesh.position.set(center[0], y, center[1]);
  mesh.receiveShadow = true;
  mesh.renderOrder = 900;
  mesh.name = 'floor';
  stage.scene.add(mesh);
  const at = (x, z) => {
    let i = Math.round((x - ox) / cell),
      j = Math.round((z - oz) / cell);
    if (!endless && (i < 0 || j < 0 || i >= N || j >= N)) return 0;
    i = clamp(i, 0, N - 1);
    j = clamp(j, 0, N - 1);
    return data[(j * N + i) * 4 + 3];
  };
  return {
    mesh,
    material: m,
    field,
    fieldAt,
    size,
    cell,
    water: null,
    heightAt: () => y,
    normalAt: (x, z, e, out = new THREE.Vector3()) => out.set(0, 1, 0),
    density: at
  };
}
