// The look of the whole game in one place. A style sets what the surfaces, the light and the finished picture do.
// createStage({ style: 'toon' }) or createStage({ style: { base: 'toon', outline: 2 } }); live: stage.restyle({ saturation: 1.2 }).
// What each number means and which one to ask the game maker about: references/styles.md.
import * as THREE from 'three/webgpu';
import {
  Fn,
  dot,
  float,
  floor,
  fract,
  interleavedGradientNoise,
  max,
  min,
  mix,
  normalView,
  perspectiveDepthToViewZ,
  pow,
  rtt,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  uniform,
  unpackRGBToNormal,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import { env } from './env.js';

const BASE = {
  // Surfaces: how much of the texture map, normal map and roughness map one sees, and how old things look
  texture: 1,
  relief: 1,
  matte: 0,
  age: 1,
  // Light and air
  hour: 17,
  sun: 1,
  sky: 1,
  haze: 0.3,
  clouds: 0.4,
  fog: 0.3,
  wet: 0,
  shafts: 0.5,
  bloom: 0.1,
  bands: 0, // light in steps: 0 smooth, 2-4 drawn
  ssr: false,
  // The finished picture
  tone: 'aces',
  exposure: 1,
  saturation: 1,
  contrast: 1,
  lift: 0, // 0.05: black turns to dark grey, like old film
  shadows: 0xffffff, // colour that dark parts lean to
  lights: 0xffffff, // and bright parts
  vignette: 0.35,
  grain: 0.012,
  sharpen: 0.35,
  blur: 0.5,
  outline: 0, // lines around things, in pixels of a 1080p picture
  ink: 0x17121c,
  paint: 0, // brush strokes: 1 fine, 2 broad
  pixel: 0, // lines of a coarse old screen, 240 for example
  levels: 0, // colours per channel with a dot pattern
  fov: 55,
  // People and game feel
  head: 1,
  feel: { shake: 1, stop: 1, squash: 1 }
};

// prettier-ignore
export const STYLES = {
  realistic: {},
  cinematic: { relief: 1.1, hour: 17.1, sun: 1.35, sky: 0.8, haze: 0.44, fog: 0.42, shafts: 0.85, bloom: 0.17, exposure: 1.18, contrast: 1.28, saturation: 0.95, lift: 0.012, shadows: 0x86aebd, lights: 0xffe3bf, vignette: 0.55, grain: 0.03, blur: 0.75, fov: 44, feel: { shake: 0.8, stop: 1.2, squash: 0.7 } },
  painted: { texture: 0.5, relief: 0.4, matte: 0.5, age: 0.6, hour: 16.4, sun: 1.12, sky: 1.25, haze: 0.42, shafts: 0.6, bloom: 0.15, tone: 'neutral', saturation: 1.22, contrast: 1.12, shadows: 0xb9a8e8, lights: 0xfff0cc, vignette: 0.15, grain: 0, sharpen: 0, blur: 0.2, paint: 1, head: 1.12, feel: { shake: 0.9, stop: 1, squash: 1.5 } },
  toon: { texture: 0.1, relief: 0.1, matte: 0.9, age: 0.2, hour: 15, sun: 1.15, sky: 1.15, haze: 0.2, clouds: 0.3, fog: 0.16, shafts: 0, bloom: 0.04, bands: 3, tone: 'neutral', saturation: 1.3, contrast: 1.12, vignette: 0, grain: 0, blur: 0, outline: 1.6, head: 1.2, feel: { shake: 1, stop: 1.4, squash: 2 } },
  dark: { texture: 1.1, relief: 1.3, matte: -0.15, age: 1.7, hour: 17.75, sun: 0.8, sky: 0.85, haze: 0.62, clouds: 0.86, fog: 0.66, wet: 0.35, shafts: 0.4, bloom: 0.08, exposure: 1.3, saturation: 0.55, contrast: 1.3, shadows: 0x9db3ab, lights: 0xeef0dd, vignette: 0.8, grain: 0.04, blur: 0.4, fov: 60, feel: { shake: 1.3, stop: 1, squash: 0.4 } },
  neon: { matte: -0.3, hour: 21.2, sky: 0.55, haze: 0.3, clouds: 0.6, fog: 0.42, wet: 0.85, shafts: 0.3, bloom: 0.24, ssr: true, tone: 'agx', exposure: 1.15, saturation: 1.5, contrast: 1.4, shadows: 0x8d86ff, lights: 0xffdcf4, vignette: 0.5, grain: 0.02, blur: 0.6, feel: { shake: 1.1, stop: 1, squash: 0.8 } },
  retro: { texture: 1.25, relief: 0, matte: 1, hour: 16.5, haze: 0.4, fog: 0.62, shafts: 0, bloom: 0, tone: 'neutral', saturation: 1.05, contrast: 1.12, vignette: 0, grain: 0, sharpen: 0, blur: 0, pixel: 240, levels: 26, fov: 60, head: 1.08, feel: { shake: 1.2, stop: 1, squash: 1.2 } }
};

const TONES = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
  none: THREE.LinearToneMapping
};

/** 'toon', or { base: 'toon', outline: 2 }: any number of the style can be replaced. */
export function resolveStyle(style = 'realistic') {
  const { base = 'realistic', ...own } = typeof style === 'string' ? { base: style } : style || {};
  if (!STYLES[base]) throw new Error(`Unknown style "${base}". Choose one of: ${Object.keys(STYLES).join(', ')}`);
  const s = { ...BASE, ...STYLES[base], ...own };
  s.feel = { ...BASE.feel, ...STYLES[base].feel, ...own.feel };
  s.base = base;
  return s;
}
export const toneOf = (tone) => TONES[tone] ?? tone;

// --- Light in steps ------------------------------------------------------------------------------------------
let steps = 0;
export const stepped = () => steps > 0;
/** x: how much a surface faces the light, 0-1. Smooth as it is, or in flat steps when the style is drawn. */
export const ramp = (x) => {
  if (!steps) return x;
  const n = Math.max(1, Math.round(steps) - 1);
  let y = float(0);
  for (let i = 0; i < n; i++) {
    const at = n === 1 ? 0.16 : 0.07 + (i / n) * 0.78;
    y = y.add(smoothstep(at - 0.03, at + 0.03, x));
  }
  return y.mul(0.86 / n);
};
let patched = false;
/** Has to run before the first material is compiled; createStage does it. */
export function lightInSteps(n) {
  steps = n;
  if (!n || patched) return;
  patched = true;
  const { prototype } = THREE.PhysicalLightingModel,
    { direct } = prototype;
  prototype.direct = function (light, builder) {
    if (!steps) return direct.call(this, light, builder);
    const facing = dot(normalView, light.lightDirection).clamp(0, 1).toVar();
    return direct.call(this, { ...light, lightColor: light.lightColor.mul(ramp(facing).div(facing.max(0.02))) }, builder);
  };
}

// --- The finished picture ----------------------------------------------------------------------------------------
const tint = (hex, out) => {
  const c = new THREE.Color(hex),
    s = [c.r, c.g, c.b].map((v) => v ** (1 / 2.2)),
    l = 0.3 * s[0] + 0.59 * s[1] + 0.11 * s[2];
  return out.set(...s.map((v) => v / Math.max(l, 1e-3))); // colour only: a tint must not make the picture darker
};

export function createPicture(look, camera) {
  const U = {
    outline: uniform(0),
    paint: uniform(0),
    pixel: uniform(240),
    levels: uniform(0),
    saturation: uniform(1),
    contrast: uniform(1),
    lift: uniform(0),
    vignette: uniform(0.35),
    grain: uniform(0.012),
    shadows: uniform(new THREE.Vector3(1, 1, 1)),
    lights: uniform(new THREE.Vector3(1, 1, 1)),
    ink: uniform(new THREE.Color())
  };
  const near = uniform(camera.near),
    far = uniform(camera.far);
  const flat = (v) => v.div(v.add(1)),
    grid = () => vec2(floor(U.pixel.mul(screenSize.x).div(screenSize.y)), U.pixel);

  return {
    U,
    update() {
      for (const k of ['outline', 'paint', 'pixel', 'levels', 'saturation', 'contrast', 'lift', 'vignette', 'grain']) U[k].value = look[k];
      tint(look.shadows, U.shadows.value);
      tint(look.lights, U.lights.value);
      U.ink.value.set(look.ink);
      for (const k of ['texture', 'relief', 'matte', 'age']) env[k].value = look[k];
    },
    /** Plants, sky and water leave this at 0: a line around every blade of grass is only noise. */
    inkable: () => uniform(1).onObjectUpdate(({ object, material }) => material?.ink ?? object?.userData.ink ?? 1),
    /** Lines where depth or direction jumps. Drawn before temporal upscaling, which then smooths them. */
    outline(rgb, depth, normals) {
      if (!look.outline) return rgb;
      const px = vec2(1)
        .div(screenSize)
        .mul(max(U.outline.mul(screenSize.y).div(1080), 0.75))
        .toVar();
      const z = (x, y) => perspectiveDepthToViewZ(depth.sample(screenUV.add(px.mul(vec2(x, y)))).r, near, far).negate(),
        n = (x, y) => normals.sample(screenUV.add(px.mul(vec2(x, y))));
      const here = z(0, 0).toVar(),
        bend = (a, b) => float(1).div(a).add(float(1).div(b)).sub(float(2).div(here)).abs(), // 1/z is straight on any flat wall
        turn = (a, b) => float(1).sub(dot(unpackRGBToNormal(a.rgb), unpackRGBToNormal(b.rgb)));
      const jump = max(bend(z(-1, 0), z(1, 0)), bend(z(0, -1), z(0, 1))).mul(here),
        fold = max(turn(n(-1, 0), n(1, 0)), turn(n(0, -1), n(0, 1)));
      const line = max(smoothstep(0.012, 0.045, jump), smoothstep(0.3, 0.75, fold))
        .mul(n(0, 0).a)
        .mul(smoothstep(110, 25, here));
      return mix(rgb, U.ink, line);
    },
    /** Brush strokes: each pixel takes the calmest of the four corners around it (Kuwahara), so areas run together and edges stay. */
    brush(image) {
      if (!look.paint) return image;
      const strokes = rtt(
        Fn(() => {
          const px = vec2(U.paint.mul(1.9).mul(screenSize.y).div(1080).max(1)).div(screenSize).toVar(),
            all = vec4(0).toVar();
          for (const [sx, sy] of [
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1]
          ]) {
            const m = vec3(0).toVar(),
              q = vec3(0).toVar();
            for (let i = 0; i < 3; i++)
              for (let j = 0; j < 3; j++) {
                const c = flat(image.sample(screenUV.add(px.mul(vec2(sx * i, sy * j)))).rgb.max(0)).toVar();
                m.addAssign(c);
                q.addAssign(c.mul(c));
              }
            m.divAssign(9);
            const spread = max(q.div(9).sub(m.mul(m)), 0),
              w = float(1).div(pow(spread.x.add(spread.y).add(spread.z).mul(900).add(0.02), 3).add(1e-4));
            all.addAssign(vec4(m.mul(w), w));
          }
          const c = all.rgb.div(all.a).min(0.9995);
          return vec4(c.div(c.oneMinus()), 1);
        })(),
        null,
        null,
        { depthBuffer: false }
      );
      strokes.name = 'brush';
      return strokes;
    },
    /** Where to read the picture: as it is, or in the coarse squares of an old screen. */
    at: () => (look.pixel ? floor(screenUV.mul(grid())).add(0.5).div(grid()) : screenUV),
    vignette: () => float(1).sub(smoothstep(0.45, 0.95, screenUV.sub(0.5).length()).mul(U.vignette)),
    /** Colour grading on the finished, tone mapped picture. */
    grade(rgb) {
      let c = rgb.clamp(0, 1);
      const l = dot(c, vec3(0.3, 0.59, 0.11)).toVar();
      c = mix(vec3(l), c, U.saturation);
      c = c.mul(mix(U.shadows, vec3(1), smoothstep(0, 0.55, l))).mul(mix(vec3(1), U.lights, smoothstep(0.35, 1, l)));
      c = c.clamp(0, 1).toVar();
      c = mix(c, c.mul(c).mul(float(3).sub(c.mul(2))), U.contrast.sub(1)); // an S curve: neither end is cut off
      c = mix(c, U.shadows.mul(0.5), U.lift);
      if (look.levels) {
        const p = floor(screenUV.mul(grid())),
          two = (a) => {
            const v = floor(a);
            return fract(v.x.div(2).add(v.y.mul(v.y).mul(0.75)));
          };
        c = floor(
          c
            .clamp(0, 1)
            .mul(U.levels)
            .add(two(p.mul(0.5)).mul(0.25).add(two(p)))
        ).div(U.levels);
      }
      const grain = interleavedGradientNoise(screenCoordinate.add(env.frame.mod(64).mul(5.588))).sub(0.5);
      return min(c.add(grain.mul(U.grain)), 1);
    }
  };
}
