// Water: waves carried along a flow map, light absorbed with depth, foam at the shore, and a Fresnel reflection.
// It knows the terrain, so shallow water shows its bed and the edge fades into wet ground.
import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  cameraPosition,
  dot,
  exp,
  float,
  fract,
  max,
  mix,
  normalize,
  pmremTexture,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import { clamp, env, makeNoise, noiseAt } from './env.js';
import { LAYER } from './lod.js';

/** Wave normals at two scales, seamless. */
function rippleTexture(size = 256, seed = 5) {
  const n = makeNoise(seed),
    H = new Float32Array(size * size),
    d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      H[y * size + x] = n.fbm(u * 4, v * 4, 5, 4, 0.52) * 1.1 + (1 - Math.abs(n.noise(u * 9, v * 9, 9))) * 0.16;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const a = (H[y * size + ((x + 1) % size)] - H[y * size + ((x + size - 1) % size)]) * 9,
        b = (H[((y + 1) % size) * size + x] - H[((y + size - 1) % size) * size + x]) * 9,
        L = 127.5 / Math.hypot(a, b, 1);
      d.set([127.5 - a * L, 127.5 - b * L, 127.5 + L, 255 * clamp(H[y * size + x])], (y * size + x) * 4);
    }
  const t = new THREE.DataTexture(d, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Flow map: the main direction, bent along the bank where water would run into it. dir(x, z) => [x, z] describes a river. */
export function flowMap(terrain, { size = 192, dir = () => [0.25, 0.1], swirl = 0.35, seed = 8 } = {}) {
  const n = makeNoise(seed),
    d = new Uint8Array(size * size * 4),
    S = terrain.size,
    lv = terrain.water ?? 0;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size) * S - S / 2,
        z = ((j + 0.5) / size) * S - S / 2;
      let [fx, fz] = dir(x, z);
      fx += n.noise(x * 0.03, z * 0.03) * swirl;
      fz += n.noise(x * 0.03 + 50, z * 0.03) * swirl;
      const e = 3,
        gx = terrain.heightAt(x + e, z) - terrain.heightAt(x - e, z),
        gz = terrain.heightAt(x, z + e) - terrain.heightAt(x, z - e),
        g = Math.hypot(gx, gz) || 1,
        depth = lv - terrain.heightAt(x, z);
      const close = clamp(1 - depth / 1.6),
        into = (fx * gx + fz * gz) / g;
      if (into > 0) {
        fx -= (gx / g) * into * close;
        fz -= (gz / g) * into * close;
      } // remove the part that runs into the bank
      const slow = clamp(0.25 + depth * 0.6);
      d.set([127.5 + 127 * clamp(fx * slow, -1, 1), 127.5 + 127 * clamp(fz * slow, -1, 1), 0, 255], (j * size + i) * 4);
    }
  const t = new THREE.DataTexture(d, size, size);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Planar reflection made cheap: low resolution, every second frame, only while water is in sight, and with
 * texture-free stand-ins (material.userData.mirror). The picture is looked up through the matrix it was drawn
 * with, so an image that is one frame old does not slide when the player turns.
 */
function createMirror(stage, level, resolution, water) {
  const { scene, camera, renderer, view } = stage,
    cam = new THREE.PerspectiveCamera(),
    target = new THREE.RenderTarget(2, 2, { type: THREE.HalfFloatType });
  const matrix = uniform(new THREE.Matrix4()),
    straight = new THREE.Matrix4(),
    plane = new THREE.Plane(),
    clip = new THREE.Vector4(),
    q = new THREE.Vector4();
  const f = new THREE.Vector3(),
    u = new THREE.Vector3(),
    ball = new THREE.Sphere(),
    frustum = new THREE.Frustum(),
    size = new THREE.Vector2(),
    undo = [];
  cam.matrixAutoUpdate = true;
  cam.layers.set(0);
  cam.layers.enable(LAYER.mirror);
  target.texture.name = 'water mirror';
  let seen = true,
    drawn = false;
  water.occlusionTest = true;
  water.onBeforeRender = (r, s, c) => {
    if (c === camera) seen = !r.isOccluded(water);
  };
  const mirror = {
    texture: target.texture,
    matrix,
    enabled: true,
    aim(frame) {
      const due = mirror.enabled && view.y > level + 0.02 && (stage.warming || !drawn || (seen && frame % 2 === 1));
      view.mirror.active = due;
      if (!due) return;
      drawn = true;
      const e = camera.matrixWorld.elements; // a camera under the surface sees what the water reflects
      f.set(-e[8], e[9], -e[10]);
      u.set(e[4], -e[5], e[6]);
      cam.position.set(view.x, 2 * level - view.y, view.z);
      cam.up.copy(u);
      cam.lookAt(f.add(cam.position));
      cam.updateMatrixWorld();
      cam.near = camera.near;
      cam.far = camera.far;
      cam.coordinateSystem = camera.coordinateSystem;
      const P = cam.projectionMatrix.copy(camera.projectionMatrix).elements;
      P[0] /= 1.08;
      P[5] /= 1.08; // a little wider, so waves at the rim still find a colour
      straight.copy(cam.projectionMatrix);
      matrix.value.multiplyMatrices(straight, cam.matrixWorldInverse);
      stage.planesOf(cam, view.mirror.planes, straight);
      // Near plane = water surface, so the river bed does not block the view (Lengyel's oblique projection, as in three.js ReflectorNode)
      plane.normal.set(0, 1, 0);
      plane.constant = -level + 0.01;
      plane.applyMatrix4(cam.matrixWorldInverse);
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      q.set((Math.sign(clip.x) + P[8]) / P[0], (Math.sign(clip.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]);
      clip.multiplyScalar(1 / clip.dot(q));
      P[2] = clip.x;
      P[6] = clip.y;
      P[10] = clip.z + (camera.coordinateSystem === THREE.WebGPUCoordinateSystem ? 0 : 1);
      P[14] = clip.w;
    },
    draw() {
      if (!view.mirror.active) return;
      renderer.getDrawingBufferSize(size);
      target.setSize(Math.max(2, Math.round(size.x * resolution)), Math.max(2, Math.round(size.y * resolution)));
      frustum.planes.forEach((p, i) => {
        p.normal.fromArray(view.mirror.planes, i * 4);
        p.constant = view.mirror.planes[i * 4 + 3];
      });
      scene.traverseVisible((o) => {
        if (!o.isMesh || o.name === 'sky') return;
        const own = { o, material: o.material, receiveShadow: o.receiveShadow, frustumCulled: o.frustumCulled };
        let hide = o === water || o.userData.noMirror || (o.userData.managed && o.layers.mask & 1);
        if (!hide && !o.userData.managed && o.frustumCulled) {
          if (o.isInstancedMesh) {
            if (!o.boundingSphere) o.computeBoundingSphere();
            ball.copy(o.boundingSphere);
          } else {
            if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
            ball.copy(o.geometry.boundingSphere);
          }
          ball.applyMatrix4(o.matrixWorld);
          hide = !stage.warming && (!frustum.intersectsSphere(ball) || ball.radius < ball.center.distanceTo(cam.position) * 0.004);
        }
        undo.push(own);
        if (hide) o.visible = false;
        else {
          o.material = o.material.userData?.mirror ?? o.material;
          o.receiveShadow = false;
          o.frustumCulled = false;
        }
      });
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      for (const { o, ...own } of undo) {
        o.visible = true;
        Object.assign(o, own);
      }
      undo.length = 0;
    }
  };
  return mirror;
}

export function createWater(
  stage,
  terrain,
  {
    level = terrain.water ?? 0,
    flow = null,
    speed = 0.16,
    scale = 5.5,
    deep = 0x0a2a2c,
    shallow = 0x3f6b58,
    clarity = 1.5,
    roughness = 1,
    foam = 1,
    mirror = stage.Q.mirror,
    size = null
  } = {}
) {
  const rip = rippleTexture(),
    fm = flow || flowMap(terrain),
    W = size || terrain.size * 5,
    m = new THREE.NodeMaterial({ transparent: true }),
    D = new THREE.Color(deep),
    Sh = new THREE.Color(shallow);
  m.fog = true;
  m.name = 'water';
  m.ink = 0;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, W).rotateX(-Math.PI / 2), m);
  mesh.position.y = level;
  mesh.name = 'water';
  mesh.frustumCulled = false;
  const mir = mirror ? (stage.mirror = createMirror(stage, level, mirror, mesh)) : null;
  m.colorNode = Fn(() => {
    const xz = positionWorld.xz,
      look = cameraPosition.sub(positionWorld),
      dist = look.length().toVar(),
      V = look.div(dist).toVar();
    const f = texture(fm, xz.div(terrain.size).add(0.5)).rg.mul(2).sub(1).toVar();
    // Two phases: while one rewinds the other is visible, so the flow never jumps
    const t = env.time.mul(speed),
      p0 = fract(t),
      p1 = fract(t.add(0.5)),
      w = abs(p0.mul(2).sub(1));
    const tap = (k, s) => {
      const q = xz.div(k);
      return mix(texture(rip, q.sub(f.mul(p0.mul(s)))), texture(rip, q.add(0.37).sub(f.mul(p1.mul(s)))), w);
    };
    const A = tap(scale, 0.55).toVar(),
      B = tap(scale * 0.31, 1.3).toVar();
    const drops = env.wet
      .mul(noiseAt(xz.mul(0.21).add(env.time.mul(0.31))).g.mul(noiseAt(xz.mul(0.26).sub(env.time.mul(0.27))).a))
      .mul(0.9);
    const calm = smoothstep(120, 8, dist),
      amp = float(roughness).mul(env.windStrength.mul(0.4).add(0.2)).mul(calm.mul(0.85).add(0.15));
    const s = A.xy.mul(2).sub(1).mul(0.55).add(B.xy.mul(2).sub(1).mul(0.45)).add(drops).mul(amp).toVar(),
      N = normalize(vec3(s.x, 1.6, s.y)).toVar();
    const depth = max(float(level).sub(terrain.fieldAt(xz).x), 0),
      known = smoothstep(terrain.size * 0.5, terrain.size * 0.46, max(abs(xz.x), abs(xz.y))).toVar(),
      dd = mix(float(9), depth, known).toVar();
    const T = exp(
      vec3(1.7, 0.62, 0.5)
        .mul(dd.div(clarity).div(max(V.y, 0.25)))
        .negate()
    ); // absorption: red goes first
    const light = env.skyColor
      .mul(0.9)
      .add(env.sunColor.mul(max(env.sunDir.y, 0)).mul(0.22))
      .toVar();
    const caustic = pow(A.w.mul(B.w).mul(2.1), 3)
        .mul(smoothstep(1.6, 0.1, dd))
        .mul(0.5),
      bed = vec3(0.2, 0.165, 0.11).mul(caustic.add(0.75));
    const body = mix(mix(vec3(D.r, D.g, D.b), vec3(Sh.r, Sh.g, Sh.b), exp(dd.mul(-1.1))), bed, T).mul(light);
    const F = pow(float(1).sub(max(dot(N, V), 0)), 5)
      .mul(0.98)
      .add(0.02)
      .clamp(0, 1);
    const glint = pow(max(dot(N, normalize(V.add(env.sunDir))), 0), 900)
      .mul(26)
      .mul(smoothstep(0, 0.08, env.sunDir.y));
    let sky;
    if (mir) {
      const c = mir.matrix.mul(vec4(positionWorld, 1)),
        ripple = texture(rip, xz.div(scale * 0.8).sub(env.wind.mul(env.time.mul(0.035))))
          .xy.mul(2)
          .sub(1);
      const bend = ripple
        .mul(vec2(0.012, 0.03))
        .mul(env.windStrength.mul(0.8).add(0.4))
        .mul(smoothstep(1, 9, dist))
        .mul(smoothstep(160, 20, dist).mul(0.6).add(0.4));
      sky = texture(mir.texture, c.xy.div(c.w).mul(vec2(0.5, -0.5)).add(0.5).add(bend).clamp(0.002, 0.998)).rgb;
    } else {
      const R = reflect(V.negate(), N);
      sky = pmremTexture(stage.scene.environment, vec3(R.x, max(R.y, 0.02), R.z), float(0.08)).rgb;
    }
    const edge = smoothstep(0.42, 0, dd.add(A.w.mul(0.3)).sub(sin(env.time.mul(0.8).add(xz.x.mul(0.3))).mul(0.07))).mul(known),
      rapid = smoothstep(1.02, 1.3, f.length()).mul(0.6); // open water foams only where it runs fast
    const fo = max(edge, rapid)
      .mul(smoothstep(0.28, 0.62, B.w))
      .mul(foam);
    const c = mix(body, sky, F).add(env.sunColor.mul(glint).mul(0.5));
    return vec4(mix(c, light.mul(0.62), fo), smoothstep(0, 0.32, dd).max(fo)); // clear at the shore: no line between water and wet ground
  })();
  stage.scene.add(mesh);
  return { mesh, level, mirror: mir, material: m };
}
