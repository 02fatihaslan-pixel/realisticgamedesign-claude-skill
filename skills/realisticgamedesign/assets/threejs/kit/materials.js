// PBR surfaces baked from code: albedo, normal, roughness, AO and metalness, then wear, dirt, moss and
// wetness on top. A flat colour is the first thing that makes a model look like a toy; never ship one.
import * as THREE from 'three/webgpu';
import {
  atan,
  attribute,
  bitangentView,
  cameraViewMatrix,
  cameraWorldMatrix,
  color,
  cos,
  dFdx,
  dFdy,
  diffuseColor,
  dot,
  float,
  floor,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  normalGeometry,
  normalize,
  normalMap,
  normalView,
  normalViewGeometry,
  normalWorld,
  normalWorldGeometry,
  positionGeometry,
  positionViewDirection,
  positionWorld,
  pow,
  saturate,
  select,
  sin,
  smoothstep,
  sqrt,
  tangentView,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3
} from 'three/tsl';
import { ambientFrom, clamp, env, lerp, litSimple, makeNoise, noiseAt, skewed, smooth } from './env.js';
import { ramp } from './style.js';

const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

// Each recipe: h(u,v) is the height 0-1; s(h, cavity, u, v) returns [linear colour, roughness, metalness].
// Noise periods are whole numbers, so every texture tiles without a seam. macro: strength of the large, slow colour change.
export const RECIPES = {
  rock: {
    normal: 5,
    h: (u, v, n) => {
      const w = n.fbm(u * 4, v * 4, 3, 4) * 0.35,
        c = n.cell(u * 5 + w, v * 5 + w, 5);
      const crack = smooth(0.01, 0.1, c.f2 - c.f1);
      return (0.5 * n.ridged(u * 4, v * 4, 5, {}, 4) + 0.32 * (n.fbm(u * 9, v * 9, 5, 9) + 0.5) + 0.2 * c.id) * lerp(0.68, 1, crack);
    },
    s: (h, k, u, v, n) => {
      const t = n.fbm(u * 3, v * 3, 4, 3),
        l = smooth(0.16, 0.34, n.fbm(u * 7 + 3, v * 7, 4, 7)) * 0.45;
      const c = mixc(mixc([0.085, 0.08, 0.076], [0.27, 0.255, 0.235], clamp(h * 1.25)), [0.22, 0.18, 0.135], clamp(0.4 + t * 1.6) * 0.4);
      return [mul(mixc(c, [0.2, 0.21, 0.125], l), 1 + k * 1.6), clamp(0.84 - k * 0.8), 0];
    }
  },
  soil: {
    normal: 4,
    h: (u, v, n) => {
      const c = n.cell(u * 19, v * 19, 19),
        peb = c.id > 0.8 ? 1 - smooth(0.1, 0.22 + c.id * 0.22, c.f1) : 0;
      return clamp(0.42 + n.fbm(u * 6, v * 6, 6, 6) * 0.55 + peb * 0.3);
    },
    s: (h, k, u, v, n) => {
      const c = n.cell(u * 19, v * 19, 19),
        peb = c.id > 0.8 ? 1 - smooth(0.16, 0.2 + c.id * 0.22, c.f1) : 0;
      const base = mixc([0.075, 0.052, 0.034], [0.2, 0.145, 0.092], clamp(h * 1.2 + n.fbm(u * 3, v * 3, 3, 3) * 0.6));
      return [mul(mixc(base, [0.17, 0.155, 0.135], peb * 0.8), 1 + k * 1.4), 0.93 - peb * 0.15, 0];
    }
  },
  sand: {
    normal: 1.3,
    h: (u, v, n) =>
      clamp(0.5 + 0.15 * Math.sin((v * 14 + n.fbm(u * 3, v * 3, 3, 3) * 2.6) * Math.PI * 2) + n.fbm(u * 24, v * 24, 3, 24) * 0.3),
    s: (h, k, u, v, n) => [mul(mixc([0.3, 0.235, 0.16], [0.5, 0.41, 0.29], h), 1 + k + n.noise(u * 90, v * 90, 90) * 0.1), 0.92, 0]
  },
  bark: {
    normal: 7,
    h: (u, v, n) => {
      // deep vertical furrows
      const w = n.fbm(u * 4, v * 4, 3, 4),
        ridge = 1 - Math.abs(n.noise(u * 9 + w * 0.9, v * 3, 9)) * 1.9;
      return clamp(smooth(0.1, 0.95, ridge) * 0.75 + n.fbm(u * 24, v * 8, 4, 24) * 0.28 + 0.1);
    },
    s: (h, k) => [mul(mixc([0.045, 0.033, 0.024], [0.21, 0.165, 0.125], smooth(0.15, 0.85, h)), 1 + k * 1.2), 0.94, 0]
  },
  concrete: {
    normal: 1.6,
    h: (u, v, n) => {
      const c = n.cell(u * 26, v * 26, 26),
        pit = c.id > 0.8 ? 1 - smooth(0.05, 0.22, c.f1) : 0;
      const seam = Math.min(Math.abs(v - 0.5), v, 1 - v);
      return clamp(0.62 + n.fbm(u * 7, v * 7, 6, 7) * 0.28 - pit * 0.35) * lerp(0.72, 1, smooth(0.002, 0.008, seam));
    },
    s: (h, k, u, v, n) => {
      const stain = smooth(0, 0.4, n.fbm(u * 4, v * 4, 5, 4));
      return [mul(mixc([0.33, 0.32, 0.3], [0.2, 0.185, 0.16], stain * 0.7), 1 + k * 2), clamp(0.8 + stain * 0.1), 0];
    }
  },
  metal: {
    normal: 1.2,
    h: (u, v, n) =>
      clamp(
        0.6 + n.fbm(u * 3, v * 3, 3, 3) * 0.12 + n.noise(u * 200, v * 8, 200) * 0.05 - smooth(0.1, 0.32, n.fbm(u * 5, v * 5, 5, 5)) * 0.12
      ),
    s: (h, k, u, v, n) => {
      // Rust starts in fine specks and leaves a brown stain around it; old steel has a dull film and is never a clean mirror
      const f = n.fbm(u * 5, v * 5, 5, 5),
        g = n.fbm(u * 40, v * 40, 3, 40),
        rust = smooth(0.13, 0.3, f + g * 0.12),
        stain = smooth(-0.05, 0.24, f + g * 0.1) * 0.55,
        film = clamp(0.5 + n.fbm(u * 9, v * 9, 4, 9));
      const steel = mixc(mul([0.42, 0.43, 0.45], 0.8 + film * 0.3), [0.19, 0.125, 0.085], stain);
      return [
        mixc(steel, mixc([0.075, 0.032, 0.017], [0.21, 0.086, 0.034], clamp(0.5 + g * 1.4)), rust),
        lerp(clamp(0.27 + film * 0.24 + stain * 0.3), 0.93, rust),
        (1 - rust) * (0.94 - film * 0.22 - stain * 0.35)
      ];
    }
  },
  paint: {
    normal: 1.1,
    h: (u, v, n) => clamp(0.7 + n.fbm(u * 30, v * 30, 3, 30) * 0.05 - smooth(0.23, 0.27, n.fbm(u * 6, v * 6, 6, 6)) * 0.3),
    s: (h, k, u, v, n) => {
      // painted metal: coloured by tint, bare steel and rust where it chipped
      const chip = smooth(0.235, 0.26, n.fbm(u * 6, v * 6, 6, 6)),
        halo = smooth(0.16, 0.26, n.fbm(u * 6, v * 6, 6, 6));
      const base = mul([0.8, 0.8, 0.8], 0.86 + n.fbm(u * 3, v * 3, 4, 3) * 0.3);
      return [
        mixc(mixc(base, [0.3, 0.13, 0.06], halo * 0.55), [0.3, 0.28, 0.27], chip),
        clamp(lerp(0.38, 0.7, chip) + n.fbm(u * 9, v * 9, 4, 9) * 0.3),
        chip * 0.8
      ];
    }
  },
  wood: {
    normal: 2.4,
    h: (u, v, n) => {
      const b = Math.floor(v * 5),
        f = v * 5 - b,
        gap = smooth(0, 0.035, Math.min(f, 1 - f));
      return clamp(0.55 + 0.2 * n.noise(u * 3, v * 64, 64) + 0.14 * n.noise(u * 9, v * 128, 128)) * lerp(0.35, 1, gap);
    },
    s: (h, k, u, v, n) => {
      const b = Math.floor(v * 5),
        t = n.noise(u * 2 + b * 3, v * 40, 0),
        q = (b * 0.37) % 1;
      return [
        mul(mixc([0.115, 0.066, 0.034], [0.3, 0.19, 0.105], clamp(0.5 + t * 0.6 + (q - 0.5) * 0.5)), 1 + k * 2.4),
        clamp(0.7 - t * 0.1),
        0
      ];
    }
  },
  brick: {
    normal: 5,
    h: (u, v, n) => {
      const row = Math.floor(v * 10),
        x = u * 5 + (row % 2) * 0.5,
        fx = x - Math.floor(x),
        fy = v * 10 - row;
      const e = Math.min(Math.min(fx, 1 - fx) * 2, Math.min(fy, 1 - fy)) + n.fbm(u * 20, v * 20, 3, 20) * 0.06;
      return clamp(smooth(0.03, 0.14, e) * (0.8 + n.fbm(u * 16, v * 16, 4, 16) * 0.3) + 0.12 + n.noise(u * 60, v * 60, 60) * 0.05);
    },
    s: (h, k, u, v, n) => {
      const row = Math.floor(v * 10),
        x = u * 5 + (row % 2) * 0.5,
        id = n.cell((Math.floor(x) % 5) + 0.5, row + 0.5, 0).id,
        m = smooth(0.32, 0.5, h);
      return [mul(mixc([0.3, 0.28, 0.25], mixc([0.22, 0.07, 0.04], [0.4, 0.17, 0.1], id), m), 1 + k), lerp(0.95, 0.82, m), 0];
    }
  },
  asphalt: {
    normal: 2.4,
    h: (u, v, n) => {
      const c = n.cell(u * 60, v * 60, 60);
      return clamp(0.35 + (1 - c.f1) * 0.4 * (0.5 + c.id * 0.5) + n.fbm(u * 5, v * 5, 4, 5) * 0.2);
    },
    s: (h, k, u, v, n) => [
      mul(mixc([0.022, 0.022, 0.024], [0.095, 0.093, 0.09], h), 1 + n.fbm(u * 4, v * 4, 4, 4) * 0.7),
      clamp(0.92 - h * 0.16),
      0
    ]
  }
};
Object.assign(RECIPES, {
  plaster: {
    normal: 1.7,
    h: (u, v, n) => {
      const c = n.cell(u * 5 + n.fbm(u * 6, v * 6, 3, 6) * 0.5, v * 5, 5),
        crack = 1 - (1 - smooth(0.004, 0.02, c.f2 - c.f1)) * smooth(0.05, 0.2, n.fbm(u * 3 + 5, v * 3, 3, 3));
      return clamp(0.6 + n.fbm(u * 5, v * 5, 5, 5) * 0.32 + n.noise(u * 70, v * 70, 70) * 0.05) * lerp(0.6, 1, crack);
    },
    s: (h, k, u, v, n) => {
      const stain = smooth(0.02, 0.36, n.fbm(u * 3, v * 3, 5, 3)),
        warm = n.fbm(u * 7 + 2, v * 7, 4, 7);
      return [mul(mixc([0.62, 0.57, 0.49], [0.43, 0.385, 0.315], stain * 0.75), 1 + k * 1.6 + warm * 0.12), 0.93, 0];
    }
  },
  rooftile: {
    normal: 6,
    h: (u, v, n) => {
      // overlapping clay tiles, lower end on top of the row below
      const row = Math.floor(v * 8),
        x = u * 10 + (row % 2) * 0.5,
        fx = x - Math.floor(x),
        fy = v * 8 - row,
        id = n.cell((Math.floor(x) % 10) + 0.5, row + 0.5).id;
      const arch = Math.sqrt(Math.max(0, 1 - (fx * 2 - 1) ** 2 * 0.92)),
        lip = smooth(0, 0.07, fy) * lerp(1, 0.62, fy);
      return clamp((0.18 + arch * 0.62) * lip * (0.9 + id * 0.16) + n.fbm(u * 24, v * 24, 3, 24) * 0.08);
    },
    s: (h, k, u, v, n) => {
      const row = Math.floor(v * 8),
        x = u * 10 + (row % 2) * 0.5,
        id = n.cell((Math.floor(x) % 10) + 0.5, row + 0.5).id,
        old = smooth(0.05, 0.3, n.fbm(u * 5, v * 5, 5, 5));
      const c = mixc([0.24, 0.085, 0.05], [0.46, 0.2, 0.115], id);
      return [
        mul(mixc(mixc(c, [0.3, 0.26, 0.2], old * 0.55), [0.05, 0.035, 0.028], smooth(0.24, 0.08, h) * 0.8), 1 + k),
        clamp(0.8 + old * 0.12),
        0
      ];
    }
  },
  cobble: {
    normal: 6,
    h: (u, v, n) => {
      const w = n.fbm(u * 6, v * 6, 2, 6) * 0.35,
        c = n.cell(u * 9 + w, v * 9 + w, 9),
        d = c.f2 - c.f1;
      return clamp(smooth(0.02, 0.42, d) ** 0.6 * (0.72 + c.id * 0.2) + 0.08 + n.fbm(u * 30, v * 30, 3, 30) * 0.12);
    },
    s: (h, k, u, v, n) => {
      const w = n.fbm(u * 6, v * 6, 2, 6) * 0.35,
        c = n.cell(u * 9 + w, v * 9 + w, 9),
        m = smooth(0.2, 0.42, h);
      return [
        mul(mixc([0.075, 0.062, 0.048], mixc([0.16, 0.155, 0.15], [0.34, 0.315, 0.28], c.id), m), 1 + k * 1.4),
        lerp(0.96, 0.72, m),
        0
      ];
    }
  },
  marble: {
    normal: 0.35,
    h: (u, v, n) => clamp(0.6 + n.fbm(u * 9, v * 9, 3, 9) * 0.1),
    s: (h, k, u, v, n) => {
      const w = n.fbm(u * 3, v * 3, 5, 3),
        vein = 1 - smooth(0.004, 0.09, Math.abs(n.fbm(u * 3 + w * 1.6, v * 3 + w, 5, 0) + 0.02));
      return [mixc(mul([0.68, 0.665, 0.64], 1 + w * 0.22), [0.24, 0.235, 0.245], vein * 0.7), clamp(0.2 + w * 0.12), 0];
    }
  },
  tiles: {
    normal: 2.4,
    h: (u, v, n) => {
      const fx = (u * 6) % 1,
        fy = (v * 6) % 1,
        e = Math.min(fx, 1 - fx, fy, 1 - fy);
      return (
        smooth(0.012, 0.04, e) * (0.8 + n.cell(Math.floor(u * 6) + 0.5, Math.floor(v * 6) + 0.5).id * 0.08) +
        n.noise(u * 40, v * 40, 40) * 0.012 +
        0.08
      );
    },
    s: (h, k, u, v, n) => {
      const id = n.cell(Math.floor(u * 6) + 0.5, Math.floor(v * 6) + 0.5).id,
        m = smooth(0.3, 0.6, h),
        dirt = smooth(0, 0.4, n.fbm(u * 4, v * 4, 4, 4));
      return [mixc([0.2, 0.185, 0.165], mul([0.55, 0.53, 0.49], 0.85 + id * 0.25 - dirt * 0.12), m), lerp(0.95, 0.24 + dirt * 0.2, m), 0];
    }
  },
  fabric: {
    normal: 1.5,
    h: (u, v, n) => {
      const a = Math.sin(u * 402.1),
        b = Math.sin(v * 402.1),
        over = (Math.floor(u * 128) + Math.floor(v * 128)) & 1;
      return clamp(0.5 + (over ? a * a : b * b) * 0.24 + n.fbm(u * 5, v * 5, 4, 5) * 0.3);
    },
    s: (h, k, u, v, n) => [mul([0.5, 0.49, 0.47], 0.88 + h * 0.2 + n.fbm(u * 6, v * 6, 4, 6) * 0.18), 0.94, 0]
  },
  enamel: {
    normal: 0.45,
    macro: 0.14,
    h: (u, v, n) => clamp(0.55 + n.fbm(u * 46, v * 46, 3, 46) * 0.2 + n.fbm(u * 5, v * 5, 4, 5) * 0.08), // clean paint or plastic: never perfectly even
    s: (h, k, u, v, n) => {
      const worn = n.fbm(u * 4, v * 4, 5, 4),
        smear = n.fbm(u * 3 + 7, v * 11, 4, 0);
      return [
        mul([0.6, 0.6, 0.6], 1 + worn * 0.09 + n.noise(u * 60, v * 60, 60) * 0.03),
        clamp(0.44 + worn * 0.28 + smear * 0.2, 0.2, 0.8),
        0
      ];
    }
  },
  steel: {
    normal: 0.7,
    macro: 0.2,
    h: (u, v, n) => clamp(0.6 + n.noise(u * 230, v * 5, 230) * 0.07 + n.fbm(u * 4, v * 4, 4, 4) * 0.12), // clean brushed metal; tint it for gold, copper or brass
    s: (h, k, u, v, n) => {
      const f = n.fbm(u * 5, v * 5, 5, 5);
      return [
        mul([0.56, 0.57, 0.585], 1 + n.noise(u * 230, v * 5, 230) * 0.1 + f * 0.12),
        clamp(0.28 + f * 0.34 + n.noise(u * 90, v * 3, 90) * 0.05, 0.12, 0.6),
        1
      ];
    }
  },
  leather: {
    normal: 2.6,
    h: (u, v, n) => {
      const w = n.fbm(u * 9, v * 9, 3, 9) * 0.5,
        c = n.cell(u * 38 + w, v * 38 + w, 38);
      return clamp(0.25 + smooth(0, 0.4, c.f2 - c.f1) * 0.42 + n.fbm(u * 5, v * 5, 4, 5) * 0.3);
    },
    s: (h, k, u, v, n) => {
      const f = n.fbm(u * 4, v * 4, 4, 4);
      return [
        mul(mixc([0.085, 0.052, 0.033], [0.24, 0.15, 0.095], clamp(h + f * 0.5)), 1 + k * 1.2),
        clamp(0.56 - f * 0.25 - k * 0.4, 0.3, 0.85),
        0
      ];
    }
  },
  thatch: {
    normal: 5,
    h: (u, v, n) => {
      const row = v * 5,
        f = row - Math.floor(row);
      return clamp(
        (0.35 + n.noise(u * 90, v * 7, 90) * 0.3 + n.noise(u * 41, v * 4, 41) * 0.24) * lerp(1, 0.6, f) + smooth(0, 0.06, f) * 0.14
      );
    },
    s: (h, k, u, v, n) => [
      mul(mixc([0.1, 0.075, 0.042], [0.44, 0.35, 0.2], smooth(0.1, 0.6, h)), 1 + k * 1.2 + n.fbm(u * 4, v * 4, 4, 4) * 0.4),
      0.95,
      0
    ]
  }
});
const cache = new Map();

/** Bakes a recipe into textures. map.a = height, orm = AO / roughness / metalness, mean = average colour. */
export function bakePBR(name, { size = 512, seed = 7 } = {}) {
  const key = (typeof name === 'string' ? name : (name.id ??= 'custom' + cache.size)) + size + '_' + seed;
  if (cache.has(key)) return cache.get(key);
  const R = typeof name === 'string' ? RECIPES[name] : name,
    n = makeNoise(seed),
    N = size,
    H = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) H[y * N + x] = R.h(x / N, y / N, n);
  const blur = (r) => {
    // seamless box blur: tells cavities from ridges
    const a = new Float32Array(N * N),
      b = new Float32Array(N * N),
      k = 1 / (2 * r + 1);
    for (let y = 0; y < N; y++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += H[y * N + ((i + N) % N)];
      for (let x = 0; x < N; x++) {
        a[y * N + x] = s * k;
        s += H[y * N + ((x + r + 1) % N)] - H[y * N + ((x - r + N) % N)];
      }
    }
    for (let x = 0; x < N; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += a[((i + N) % N) * N + x];
      for (let y = 0; y < N; y++) {
        b[y * N + x] = s * k;
        s += a[((y + r + 1) % N) * N + x] - a[((y - r + N) % N) * N + x];
      }
    }
    return b;
  };
  const B = blur(Math.max(2, N >> 6)),
    mean = [0, 0, 0];
  const col = new Uint8Array(N * N * 4),
    nor = new Uint8Array(N * N * 4),
    orm = new Uint8Array(N * N * 4);
  const srgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * clamp(v) ** (1 / 2.4) - 0.055);
  const S = (R.normal * N) / 512;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x,
        j = i * 4,
        k = H[i] - B[i];
      const [c, r, m] = R.s(H[i], k, x / N, y / N, n);
      for (let q = 0; q < 3; q++) {
        const v = Math.max(0, c[q]);
        mean[q] += v;
        col[j + q] = srgb(v);
      }
      col[j + 3] = 255 * clamp(H[i]);
      const dx = (H[y * N + ((x + 1) % N)] - H[y * N + ((x + N - 1) % N)]) * S * 4,
        dy = (H[((y + 1) % N) * N + x] - H[((y + N - 1) % N) * N + x]) * S * 4,
        L = 1 / Math.hypot(dx, dy, 1);
      nor[j] = 127.5 - dx * L * 127.5;
      nor[j + 1] = 127.5 - dy * L * 127.5;
      nor[j + 2] = 127.5 + L * 127.5;
      nor[j + 3] = 255;
      orm[j] = 255 * clamp(0.92 + k * 2.6);
      orm[j + 1] = 255 * clamp(r);
      orm[j + 2] = 255 * clamp(m);
      orm[j + 3] = 255;
    }
  const tex = (d, isColor) => {
    const t = new THREE.DataTexture(d, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const out = { map: tex(col, true), normalMap: tex(nor), orm: tex(orm), mean: new THREE.Color(...mean.map((v) => v / (N * N))) };
  cache.set(key, out);
  return out;
}

/**
 * Three.js runs colorNode again in every shadow pass, only to read its alpha. Kept in its own slot, the albedo
 * costs nothing there: shadow casters shade no textures at all.
 */
const withAlbedo = (Base) =>
  class extends Base {
    albedoNode = null;
    setupDiffuseColor(builder) {
      const own = this.colorNode;
      this.colorNode = own ?? this.albedoNode;
      super.setupDiffuseColor(builder);
      this.colorNode = own;
    }
  };
export class SurfaceMaterial extends withAlbedo(THREE.MeshStandardNodeMaterial) {
  static get type() {
    return 'SurfaceMaterial';
  }
}

/** Wetness: albedo darkens, roughness drops. When rain starts every surface gets wet at the same moment. */
export const wetten = (rgb, dry, porosity = 1, puddle = float(0)) => {
  const rough = mix(dry, float(0.96), max(env.matte, 0)).mul(min(env.matte, 0).mul(0.6).add(1));
  const w = saturate(env.wet.mul(porosity).add(puddle.mul(env.wet)));
  return { rgb: rgb.mul(mix(float(1), float(0.52), w)), rough: mix(rough, mix(rough.mul(0.45), float(0.04), puddle), w) };
};

/** A texture-free stand-in used by the water mirror. `surface` and `standard` attach one to their materials. */
export function mirrorMaterial(mean) {
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = litSimple(color(mean).mul(0.9), normalWorldGeometry.normalize(), float(0.85));
  return m;
}

/** Standard material for a model that has UVs. repeat: how often the texture tiles (number or [u, v]). */
export function standard(name, { repeat = 1, seed, size, tint = 0xffffff, normalScale = 1, ...rest } = {}) {
  const s = bakePBR(name, { seed, size }),
    at = uv().mul(Array.isArray(repeat) ? vec2(...repeat) : vec2(repeat));
  const m = new SurfaceMaterial(rest),
    o = texture(s.orm, at),
    w = wetten(texture(s.map, at).rgb.mul(color(tint)), o.g);
  m.albedoNode = w.rgb;
  m.roughnessNode = w.rough;
  m.metalnessNode = o.b;
  m.aoNode = o.r;
  m.normalNode = normalMap(texture(s.normalMap, at), vec2(env.relief.mul(normalScale)));
  m.userData.mirror = mirrorMaterial(s.mean.clone().multiply(new THREE.Color(tint)));
  return m;
}

/**
 * Projects a texture set onto any shape without UVs. Biplanar: only the two sides that face the pixel are
 * sampled, which looks like triplanar and costs a third less. Safe inside If() because it passes its own gradients.
 * Returns { rgb, h, r, m, ao, n }; n is the bent normal in the space of P and N.
 */
export function project(set, P, N, scale, { sharp = 3, orm = true, bump = 1, grad = null } = {}) {
  const p = P.div(scale).toVar(),
    gx = (grad ? grad[0].div(scale) : dFdx(p)).toVar(),
    gy = (grad ? grad[1].div(scale) : dFdy(p)).toVar(),
    n = N.abs().toVar();
  const hiX = n.x.greaterThanEqual(n.y).and(n.x.greaterThanEqual(n.z)),
    hiY = hiX.not().and(n.y.greaterThanEqual(n.z));
  const loX = n.x.lessThan(n.y).and(n.x.lessThan(n.z)),
    loY = loX.not().and(n.y.lessThan(n.z));
  const midX = hiX.or(loX).not(),
    midY = midX.not().and(hiY.or(loY).not());
  const side = (v, x, y) => select(x, v.zy, select(y, v.xz, v.xy)); // the plane we look at
  const back = (t, x, y) => select(x, vec3(0, t.y, t.x), select(y, vec3(t.x, 0, t.y), vec3(t.x, t.y, 0))); // its bump, back in 3D
  const a = side(p, hiX, hiY).toVar(),
    ax = side(gx, hiX, hiY).toVar(),
    ay = side(gy, hiX, hiY).toVar();
  const b = side(p, midX, midY).toVar(),
    bx = side(gx, midX, midY).toVar(),
    by = side(gy, midX, midY).toVar();
  const top = n.x.max(n.y).max(n.z),
    mid = n.x.add(n.y).add(n.z).sub(top).sub(n.x.min(n.y).min(n.z));
  const lean = vec2(top, mid)
      .sub(0.5773)
      .div(0.4227)
      .clamp(0, 1)
      .pow(vec2(sharp / 2))
      .toVar(),
    w = lean.div(lean.x.add(lean.y).max(1e-4)).toVar();
  const tap = (t) => texture(t, a).grad(ax, ay).mul(w.x).add(texture(t, b).grad(bx, by).mul(w.y));
  const na = texture(set.normalMap, a).grad(ax, ay).xyz.mul(2).sub(1),
    nb = texture(set.normalMap, b).grad(bx, by).xyz.mul(2).sub(1);
  const c = tap(set.map).toVar(),
    o = orm ? tap(set.orm).toVar() : null;
  const bent = N.add(
    back(na, hiX, hiY)
      .mul(w.x)
      .add(back(nb, midX, midY).mul(w.y))
      .mul(env.relief.mul(bump))
  ).normalize();
  return {
    rgb: mix(color(set.mean), c.rgb, env.texture).max(0),
    h: c.a,
    r: o ? o.g : c.a.mul(-0.12).add(0.97),
    m: o ? o.b : float(0),
    ao: o ? o.r : smoothstep(0.1, 0.55, c.a).mul(0.4).add(0.6),
    n: bent
  };
}

/**
 * One projection that follows the slope: u runs along the eaves, v down the roof. The direction of the eaves is rounded
 * to 32 steps: flat sides keep straight rows whatever way the house is turned, and a round tower gets facets like a real one.
 */
function shingle(set, P, N, scale, bump) {
  const lean = sqrt(float(1).sub(N.y.mul(N.y)).max(0.02)),
    turn = floor(
      atan(N.x, N.z)
        .div(Math.PI / 16)
        .add(0.5)
    )
      .mul(Math.PI / 16)
      .toVar(),
    along = vec3(cos(turn), 0, sin(turn).negate()),
    at = vec2(dot(P, along), P.y.div(lean)).div(scale);
  const c = texture(set.map, at).toVar(),
    o = texture(set.orm, at),
    b = texture(set.normalMap, at).xy.mul(2).sub(1).mul(env.relief.mul(bump));
  const down = normalize(vec3(0, 1, 0).sub(N.mul(N.y)));
  return {
    rgb: mix(color(set.mean), c.rgb, env.texture).max(0),
    h: c.a,
    r: o.g,
    m: o.b,
    ao: o.r,
    n: N.add(along.mul(b.x)).add(down.mul(b.y)).normalize()
  };
}

// A crate scaled to 2 x 1 x 1 must not stretch its planks, and ten crates must not share one pattern
const sizeOf = uniform(new THREE.Vector3(1, 1, 1)).onObjectUpdate(
  ({ object }) => (object.userData.size ??= object.getWorldScale(new THREE.Vector3()))
);
const shiftOf = uniform(new THREE.Vector3()).onObjectUpdate(
  ({ object }) =>
    (object.userData.shift ??= new THREE.Vector3(object.id * 0.731, object.id * 0.379, object.id * 0.557).multiplyScalar(
      object.userData.vary === false ? 0 : 1
    ))
);

/** The normal of the detailed model, read from a baked map, in world space or turned into the frame of the object. */
const bakedNormal = (map, obj) => {
  const t = texture(map, uv()).xyz.mul(2).sub(1),
    n = tangentView.mul(t.x).add(bitangentView.mul(t.y)).add(normalViewGeometry.mul(t.z)).transformDirection(cameraWorldMatrix);
  return (obj ? n.transformDirection(modelWorldMatrixInverse) : n).toVar();
};

/**
 * The main material for any model. No UVs needed.
 * space: 'world' for things that stand still (InstancedMesh too), 'object' for a single mesh that moves.
 * If the geometry carries 'ao' and 'curv' (meshSDF and upgrade.js bake them), worn edges and dirt in the
 * cavities appear by themselves. slope: lays the pattern along the slope, so roof tiles run down every side.
 * base: a node with the model's own colour; the recipe then only adds its detail. Rust, and steel under chipped
 * paint, keep their own colour whatever the tint is.
 * grain: the axis along which wood runs, 'x', 'y' or 'z'. Boards and beams have it along their long side; doors and posts need 'y'.
 * maps: { normal, ao, curvature } from bakeMaps (model.js) or Blender: the detailed model then decides where wear and
 * dirt go, also on a mesh that has only a few hundred faces.
 */
export function surface(
  name,
  {
    scale = 2,
    space = 'world',
    tint = 0xffffff,
    wear = 0.5,
    wearColor = null,
    dirt = 0.5,
    moss = 0,
    mossColor = 0x47512a,
    dust = 0,
    seed = 7,
    size = 512,
    rough = 1,
    bump = 1,
    geometry = null,
    base = null,
    slope = false,
    grain = 'x',
    maps = null
  } = {}
) {
  const set = bakePBR(name, { size, seed }),
    mat = new SurfaceMaterial();
  const obj = space === 'object',
    P = obj ? positionGeometry.mul(sizeOf).add(shiftOf) : positionWorld,
    N = maps?.normal ? bakedNormal(maps.normal, obj) : (obj ? normalGeometry.div(sizeOf) : normalWorldGeometry).normalize();
  const turn = { y: 'yxz', z: 'zyx' }[grain]; // the pattern runs along x; swapping two axes lays it along another one
  const t = slope ? shingle(set, P, N, scale, bump) : project(set, turn ? P[turn] : P, turn ? N[turn] : N, scale, { bump });
  if (turn && !slope) t.n = t.n[turn];
  const q = noiseAt(skewed(P).mul(0.03 / scale)),
    macro = q.r.mul(0.5).add(q.g.mul(0.5)).toVar(); // hides the tiling
  const own = name === 'metal' ? t.m.oneMinus() : name === 'paint' ? t.m : null,
    toned = base ? base.mul(t.rgb.div(color(set.mean)).clamp(0.25, 2.2)) : t.rgb.mul(color(tint));
  let rgb = (own ? mix(toned, t.rgb, own) : toned).mul(
      macro
        .mul(RECIPES[name]?.macro ?? 0.45)
        .mul(env.texture.min(1))
        .add(1)
    ),
    r = t.r.mul(rough).add(macro.mul(0.12)),
    m = t.m,
    ao = t.ao;
  if (maps?.curvature || geometry?.hasAttribute('curv')) {
    const cv = maps?.curvature ? texture(maps.curvature, uv()).r.mul(2).sub(1) : attribute('curv', 'float'),
      oc = maps?.ao ? texture(maps.ao, uv()).r : geometry?.hasAttribute('ao') ? attribute('ao', 'float') : float(1);
    const edge = smoothstep(0.15, 0.75, cv.add(t.h.sub(0.5).mul(0.5))).mul(env.age.mul(wear).min(1));
    const cav = smoothstep(0.1, 0.8, cv.negate().add(float(1).sub(oc).mul(0.8)).add(t.h.sub(0.5).mul(-0.4))).mul(env.age.mul(dirt).min(1));
    rgb = mix(rgb, wearColor ? color(wearColor) : rgb.mul(1.7).add(0.03), edge);
    rgb = mix(rgb, rgb.mul(vec3(0.36, 0.31, 0.25)), cav);
    r = mix(mix(r, r.mul(0.8), edge), float(0.95), cav);
    ao = ao.mul(oc);
  }
  const up = obj ? normalWorldGeometry.y : t.n.y;
  if (moss > 0) {
    const k = smoothstep(
      0.35,
      0.75,
      up
        .add(macro.mul(0.8))
        .add(t.h.sub(0.5).mul(-0.5))
        .add(moss - 0.55)
        .add(env.age.sub(1).mul(0.25))
    );
    rgb = mix(rgb, color(mossColor).mul(t.h.mul(0.9).add(0.45)).mul(macro.mul(0.8).add(1)), k);
    r = mix(r, float(0.97), k);
    m = m.mul(k.oneMinus());
  }
  if (dust > 0) {
    const k = smoothstep(0.3, 1, up.add(macro.mul(0.4))).mul(dust);
    rgb = mix(rgb, vec3(0.36, 0.31, 0.25), k);
    r = mix(r, float(0.96), k);
    m = m.mul(k.oneMinus());
  }
  const w = wetten(rgb, r, float(1).sub(m).mul(0.9).add(0.1));
  mat.albedoNode = max(w.rgb, 0);
  mat.roughnessNode = w.rough.clamp(0.04, 1);
  mat.metalnessNode = m;
  mat.aoNode = ao;
  mat.normalNode = obj ? transformNormalToView(t.n.mul(sizeOf)) : cameraViewMatrix.transformDirection(t.n);
  mat.userData.mirror = mirrorMaterial(set.mean.clone().multiply(new THREE.Color(tint)));
  return mat;
}

/**
 * Lighting for grass and leaves. They cover the screen many times over, so full PBR per leaf is what usually
 * eats the frame. This keeps what the eye notices: soft wrap, sun glowing through the blade, a waxy glint.
 */
class FoliageLighting extends THREE.LightingModel {
  direct({ lightDirection: L, lightColor, reflectedLight }, builder) {
    const { glow, gloss } = builder.material,
      V = positionViewDirection;
    const facing = ramp(dot(normalView, L).add(0.3).div(1.3).clamp(0, 1));
    const behind = pow(max(dot(V, L.negate()), 0), 4)
      .mul(0.55)
      .add(max(dot(normalView, L.negate()), 0).mul(0.12));
    reflectedLight.directDiffuse.addAssign(
      lightColor.mul(
        diffuseColor.rgb
          .mul(facing)
          .mul(1 / Math.PI)
          .add(glow.mul(behind))
      )
    );
    reflectedLight.directSpecular.addAssign(lightColor.mul(pow(max(dot(normalView, normalize(L.add(V))), 0), 22).mul(gloss)));
  }
  indirect(builder) {
    const { ambientOcclusion, reflectedLight } = builder.context;
    reflectedLight.indirectDiffuse.addAssign(ambientFrom(normalWorld).mul(diffuseColor.rgb).mul(ambientOcclusion));
  }
}

/** Material for thin plant parts. glowNode: colour of light that comes through; gloss: strength of the waxy glint. */
export class FoliageMaterial extends withAlbedo(THREE.NodeMaterial) {
  static get type() {
    return 'FoliageMaterial';
  }
  constructor(values = {}) {
    super();
    this.lights = true;
    this.fog = true;
    this.side = THREE.DoubleSide;
    this.glow = vec3(0);
    this.gloss = float(0);
    this.ink = 0; // no outlines around single leaves
    this.setValues(values);
  }
  setupLightingModel() {
    return new FoliageLighting();
  }
}
