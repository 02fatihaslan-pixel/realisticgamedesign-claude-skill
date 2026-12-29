// Shared by every module: weather uniforms, seeded noise, and a few cheap shader helpers.
// Wind, wetness, sun and time are changed in one place, so grass, leaves, water, rain and cloth
// all react to the same weather.
import * as THREE from 'three/webgpu';
import { Fn, dot, interleavedGradientNoise, max, mix, screenCoordinate, texture, uniform, vec2 } from 'three/tsl';

export const env = {
  time: uniform(0), // seconds; stops while the game is paused
  frame: uniform(0), // frame counter for noise that changes every frame (temporal upscaling averages it out)
  center: uniform(new THREE.Vector3()), // position of the main camera, also inside shadow and mirror passes
  player: uniform(new THREE.Vector3(0, -999, 0)), // presses the grass down
  sunDir: uniform(new THREE.Vector3(0, 1, 0)),
  sunColor: uniform(new THREE.Color(1, 1, 1)), // colour x intensity
  skyColor: uniform(new THREE.Color(0.5, 0.7, 1)), // light falling from the sky on a horizontal surface
  groundColor: uniform(new THREE.Color(0.2, 0.2, 0.15)), // light bounced back up from the ground
  wind: uniform(new THREE.Vector2(1, 0.35).normalize()),
  windStrength: uniform(0.5), // 0 calm, 1 storm
  wet: uniform(0), // 0 dry, 1 soaked
  // How surfaces look in every material at once; style.js sets them
  texture: uniform(1), // how much of the texture map one sees: 0 one clean colour, 1 as in life
  relief: uniform(1), // strength of normal maps
  matte: uniform(0), // roughness: 1 all matt, 0 as in life, below 0 shinier
  age: uniform(1), // wear, dirt and moss
  fogSun: uniform(new THREE.Color()), // fog colour looking towards the sun
  fogAway: uniform(new THREE.Color()), // and away from it
  fogDensity: uniform(0.0012),
  fogBase: uniform(0), // height (m) where the fog gathers
  fogFalloff: uniform(0.02) // larger: fog stays in the valleys
};

export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Seeded random numbers: the same seed builds the same world on every device. */
export function rng(seed = 1) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gradient noise on the CPU. Give a period p to make it tile (needed for textures). */
export function makeNoise(seed = 1) {
  const r = rng(seed),
    P = new Uint8Array(512),
    G = new Float32Array(512);
  for (let i = 0; i < 256; i++) P[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = (r() * (i + 1)) | 0;
    [P[i], P[j]] = [P[j], P[i]];
  }
  for (let i = 0; i < 256; i++) {
    P[i + 256] = P[i];
    const a = r() * Math.PI * 2;
    G[i * 2] = Math.cos(a);
    G[i * 2 + 1] = Math.sin(a);
  }
  const g = (ix, iy, x, y, p) => {
    if (p) {
      ix = ((ix % p) + p) % p;
      iy = ((iy % p) + p) % p;
    }
    const h = P[P[ix & 255] + (iy & 255)] * 2;
    return G[h] * x + G[h + 1] * y;
  };
  /** About -1..1. */
  const noise = (x, y, p = 0) => {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      fx = x - ix,
      fy = y - iy;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10),
      v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = g(ix, iy, fx, fy, p),
      b = g(ix + 1, iy, fx - 1, fy, p);
    const c = g(ix, iy + 1, fx, fy - 1, p),
      d = g(ix + 1, iy + 1, fx - 1, fy - 1, p);
    return (a + (b - a) * u + (c + (d - c) * u - (a + (b - a) * u)) * v) * 1.5;
  };
  const fbm = (x, y, oct = 5, p = 0, gain = 0.5) => {
    let s = 0,
      a = 0.5,
      f = 1;
    for (let i = 0; i < oct; i++) {
      s += a * noise(x * f + i * 17 * (p ? 0 : 1), y * f, p * f);
      a *= gain;
      f *= 2;
    }
    return s;
  };
  /** Ridged multifractal (Musgrave): sharp ridges, smooth valleys. About 0..1. */
  const ridged = (x, y, oct = 6, { lacunarity = 2.07, gain = 2, H = 1, offset = 1 } = {}, p = 0) => {
    let f = 1,
      w = 1,
      s = 0,
      norm = 0;
    for (let i = 0; i < oct; i++) {
      let n = offset - Math.abs(noise(x * f + (p ? 0 : i * 31.7), y * f - (p ? 0 : i * 11.3), p * f));
      n *= n * w;
      w = clamp(n * gain);
      const e = f ** -H;
      s += n * e;
      norm += e;
      f *= p ? 2 : lacunarity;
    }
    return s / norm;
  };
  /** Cell noise: distance to the two nearest points (cracks, stones, scales). */
  const cell = (x, y, p = 0) => {
    const ix = Math.floor(x),
      iy = Math.floor(y);
    let a = 9,
      b = 9,
      id = 0;
    for (let j = -1; j < 2; j++)
      for (let i = -1; i < 2; i++) {
        const cx = ix + i,
          cy = iy + j;
        let hx = cx,
          hy = cy;
        if (p) {
          hx = ((cx % p) + p) % p;
          hy = ((cy % p) + p) % p;
        }
        const h = P[P[hx & 255] + (hy & 255)],
          k = P[(h + 57) & 255];
        const dx = cx + h / 255 - x,
          dy = cy + k / 255 - y,
          d = dx * dx + dy * dy;
        if (d < a) {
          b = a;
          a = d;
          id = h;
        } else if (d < b) b = d;
      }
    return { f1: Math.sqrt(a), f2: Math.sqrt(b), id: id / 255 };
  };
  return { noise, fbm, ridged, cell };
}

// --- Shader helpers ------------------------------------------------------------------------------

/**
 * Four seamless noises baked into one small texture. Reading it costs one fetch; computing 3D noise in the
 * shader costs a hundred instructions per octave. r and b have 8 cells per tile, g has 42 and a has 37.
 */
let noiseTile = null;
export function noiseTexture(size = 512) {
  if (noiseTile) return noiseTile;
  const d = new Uint8Array(size * size * 4),
    sets = [
      [8, 11],
      [42, 12],
      [8, 13],
      [37, 14]
    ].map(([p, s]) => [p, makeNoise(s).noise]);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      for (let c = 0; c < 4; c++) {
        const [p, f] = sets[c];
        d[(y * size + x) * 4 + c] = 127.5 + 127.5 * clamp(f((x / size) * p, (y / size) * p, p) * 0.83, -1, 1);
      }
  noiseTile = new THREE.DataTexture(d, size, size);
  noiseTile.wrapS = noiseTile.wrapT = THREE.RepeatWrapping;
  noiseTile.magFilter = THREE.LinearFilter;
  noiseTile.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTile.generateMipmaps = true;
  noiseTile.needsUpdate = true;
  return noiseTile;
}
/** Samples the noise tile: vec4 of values in about -1..1. Pass a mip level when calling it in a vertex shader. */
export const noiseAt = (uv, level = null) => {
  const t = texture(noiseTexture(), uv);
  return (level === null ? t : t.level(level)).mul(2).sub(1);
};
/** Flattens a 3D position to 2D without stretching on walls: use it as noise coordinate for any surface. */
export const skewed = (P) => P.xz.add(vec2(0.73, 0.41).mul(P.y));

/** Ambient light arriving from direction N (world space): sky above, light bounced off the ground below. */
export const ambientFrom = (N) => mix(env.groundColor, env.skyColor, N.y.mul(0.5).add(0.5));

/** Sun + ambient without any texture. For things seen in the water mirror or very far away. */
export const litSimple = Fn(([albedo, N, shade]) =>
  albedo.mul(
    env.sunColor
      .mul(max(dot(N, env.sunDir), 0))
      .mul(shade)
      .mul(1 / Math.PI)
      .add(ambientFrom(N))
  )
);

/** Per-pixel noise in 0..1 that changes every frame. Temporal upscaling turns it into a smooth gradient. */
export const dither = () => interleavedGradientNoise(screenCoordinate.xy.add(env.frame.mod(64).mul(5.588238)));
