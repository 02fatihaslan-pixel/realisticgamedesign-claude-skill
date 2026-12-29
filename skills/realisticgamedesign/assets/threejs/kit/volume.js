// Light you can see in the air: sun shafts between the trees, glow around a lantern, the cone of a torch.
// Everything is computed at low resolution with few steps; per-frame noise and temporal upscaling smooth it.
import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  atan,
  dot,
  exp,
  float,
  floor,
  fract,
  getViewPosition,
  int,
  lightShadowMatrix,
  max,
  min,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  pow,
  rtt,
  screenUV,
  smoothstep,
  sqrt,
  tan,
  texture,
  textureSize,
  uniform,
  uniformArray,
  vec2,
  vec4
} from 'three/tsl';
import { dither, env } from './env.js';

const MAX = 8,
  D = new THREE.Vector3(),
  Q = new THREE.Vector3();

export function createVolume({ camera, csm, splits, depth, farMap, worldSize, steps = 12, resolution = 0.34 }) {
  // Lamps: the nearest and strongest eight are sent to the shader every frame
  const lamps = [],
    at = [],
    tint = [],
    aim = [];
  for (let i = 0; i < MAX; i++) {
    at.push(new THREE.Vector4());
    tint.push(new THREE.Vector4());
    aim.push(new THREE.Vector4(0, -1, 0, -2));
  }
  const A = uniformArray(at, 'vec4'),
    C = uniformArray(tint, 'vec4'),
    S = uniformArray(aim, 'vec4'),
    count = uniform(0, 'int');
  const shafts = uniform(0.5),
    dust = uniform(1),
    reach = splits.at(-1) * 0.92;
  const near = uniform(camera.near),
    far = uniform(camera.far),
    inv = uniform(camera.projectionMatrixInverse),
    world = uniform(camera.matrixWorld),
    eye = env.center;
  const ray = (uv, d) => {
    const p = getViewPosition(uv, d, inv);
    return { len: p.length(), z: p.z.negate(), dir: normalize(world.mul(vec4(p, 0)).xyz) };
  };

  // Is this point of air in sunlight? Same shadow maps as the ground, plus mountain and cloud shadow
  const sunlit = (p, z) => {
    const lit = float(1).toVar();
    csm.lights.forEach((light, i) => {
      If(z.greaterThanEqual(i ? splits[i - 1] : 0).and(z.lessThan(splits[i])), () => {
        const q = lightShadowMatrix(light).mul(vec4(p, 1)),
          c = q.xyz.div(q.w);
        lit.assign(texture(light.shadow.map.depthTexture, vec2(c.x, c.y.oneMinus())).compare(c.z).r);
      });
    });
    return lit.mul(texture(farMap, p.xz.div(worldSize).add(0.5)).level(0).r);
  };

  const air = Fn(() => {
    const d = depth.sample(screenUV).r,
      R = ray(screenUV, d),
      len = R.len.toVar(),
      dir = R.dir.toVar(),
      cosV = R.z.div(len),
      noise = dither().toVar();
    const out = vec4(0).toVar();
    if (steps) {
      const L = min(len, reach).toVar(),
        sum = float(0).toVar();
      Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }) => {
        const t = float(i).add(noise).div(steps).mul(L).toVar();
        sum.addAssign(sunlit(eye.add(dir.mul(t)), t.mul(cosV)));
      });
      out.a.assign(exp(sum.div(steps).mul(L).mul(-0.011)).oneMinus().min(0.85));
    }
    Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i }) => {
      const P = A.element(i),
        K = C.element(i),
        N = S.element(i),
        q = P.xyz.sub(eye).toVar();
      const b = dot(q, dir).toVar(),
        h2 = max(dot(q, q).sub(b.mul(b)), 0).toVar(),
        r2 = P.w.mul(P.w);
      If(h2.lessThan(r2), () => {
        const half = sqrt(r2.sub(h2)),
          t0 = max(b.sub(half), 0).toVar(),
          t1 = min(b.add(half), len).toVar();
        If(t1.greaterThan(t0), () => {
          const h = sqrt(h2.add(K.w)).toVar(),
            glow = float(0).toVar();
          // Light that falls off with distance squared, summed along the ray, has a closed form: a point lamp needs no
          // marching. For a cone, samples are spread evenly by angle, so they gather where the lamp is brightest.
          const a0 = atan(t0.sub(b).div(h)).toVar(),
            a1 = atan(t1.sub(b).div(h)).toVar(),
            n = 8;
          If(N.w.lessThan(-1.5), () => {
            glow.assign(1);
          }).Else(() => {
            Loop({ start: int(0), end: int(n), type: 'int', condition: '<', name: 'j' }, ({ j }) => {
              const m = b.add(h.mul(tan(mix(a0, a1, float(j).add(noise).div(n))))),
                v = normalize(eye.add(dir.mul(m)).sub(P.xyz));
              glow.addAssign(smoothstep(N.w, mix(N.w, 1, 0.5), dot(v, N.xyz)).div(n));
            });
          });
          glow.mulAssign(a1.sub(a0).div(h));
          out.rgb.addAssign(K.rgb.mul(glow).mul(smoothstep(1, 0.4, h2.div(r2))));
        });
      });
    });
    return out;
  });

  const target = rtt(air(), null, null, { resolutionScale: resolution, depthBuffer: false });
  target.name = 'air';

  /** Adds the light in the air to a colour, keeping the edges of near objects crisp. */
  const apply = Fn(([color]) => {
    const d = depth.sample(screenUV).r,
      R = ray(screenUV, d),
      z = R.z.toVar(),
      size = vec2(textureSize(target)).toVar();
    const q = screenUV.mul(size).sub(0.5),
      base = floor(q).toVar(),
      f = fract(q).toVar(),
      sum = vec4(0).toVar(),
      W = float(0).toVar();
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ]) {
      const uv = base
          .add(vec2(x + 0.5, y + 0.5))
          .div(size)
          .clamp(0, 1),
        zz = perspectiveDepthToViewZ(depth.sample(uv).r, near, far).negate();
      const w = (x ? f.x : f.x.oneMinus())
        .mul(y ? f.y : f.y.oneMinus())
        .add(0.02)
        .div(z.sub(zz).abs().div(z).mul(12).add(0.05));
      sum.addAssign(target.sample(uv).mul(w));
      W.addAssign(w);
    }
    sum.divAssign(W);
    const mu = max(dot(R.dir, env.sunDir), 0),
      phase = float(0.06).add(float(0.3).div(pow(float(1.36).sub(mu.mul(1.2)), 1.5))); // Mie-like forward scattering
    const s = sum.a.mul(shafts);
    return color
      .mul(float(1).sub(s.mul(0.35)))
      .add(env.sunColor.mul(s).mul(phase).mul(0.075))
      .add(sum.rgb.mul(dust));
  });

  return {
    target,
    apply,
    shafts,
    dust,
    /**
     * Makes the air around a PointLight or SpotLight visible. Follows the light's position, colour and intensity.
     * core (m): how far around the lamp the glow stays even. A light held next to the eye needs about 1, or it blinds the player.
     */
    add(light, strength = 1, core = light.isSpotLight ? 0.17 : 0.055) {
      const l = { light, strength, core };
      lamps.push(l);
      return l;
    },
    remove(light) {
      const i = lamps.findIndex((l) => l.light === light);
      if (i >= 0) lamps.splice(i, 1);
    },
    update(fog) {
      near.value = camera.near;
      far.value = camera.far;
      dust.value = 0.0016 * (0.4 + 2.4 * fog);
      for (const l of lamps) {
        l.light.getWorldPosition(D);
        l.score = (l.light.visible ? l.light.intensity * l.strength : 0) / (1 + D.distanceToSquared(eye.value) * 0.02);
      }
      const top = lamps
        .filter((l) => l.score > 1e-4)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX);
      top.forEach(({ light, strength, core }, i) => {
        light.getWorldPosition(D);
        at[i].set(D.x, D.y, D.z, light.distance || 14);
        tint[i].set(light.color.r, light.color.g, light.color.b, 0).multiplyScalar(light.intensity * strength);
        tint[i].w = core * core;
        if (light.isSpotLight) {
          light.target.getWorldPosition(Q).sub(D).normalize();
          aim[i].set(Q.x, Q.y, Q.z, Math.cos(light.angle));
        } else aim[i].set(0, -1, 0, -2);
      });
      count.value = top.length;
      return top.length;
    }
  };
}
