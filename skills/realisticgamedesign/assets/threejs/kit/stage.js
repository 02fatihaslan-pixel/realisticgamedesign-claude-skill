// The frame of every scene: renderer, physical sky (Mie), cascaded shadows, ambient light taken from the sky,
// height fog, the post chain with ACES, and a governor that trades detail for frame rate while you play.
// Start here; everything else is judged under this light.
import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  context,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  hash,
  max,
  metalness,
  min,
  mix,
  mrt,
  normalize,
  normalView,
  output,
  packNormalToRGB,
  pass,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  renderOutput,
  roughness,
  rtt,
  sample,
  screenSize,
  screenUV,
  select,
  smoothstep,
  sqrt,
  texture,
  uniform,
  unpackRGBToNormal,
  vec2,
  vec3,
  vec4,
  velocity
} from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { ssr as screenReflections } from 'three/addons/tsl/display/SSRNode.js';
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js';
import { bloom as bloomPass } from 'three/addons/tsl/display/BloomNode.js';
import { env, clamp, lerp, noiseAt, smooth } from './env.js';
import { skyAverage, skyRadiance, sunlight } from './atmosphere.js';
import { createPicture, lightInSteps, resolveStyle, toneOf } from './style.js';
import { createVolume } from './volume.js';
import { LAYER } from './lod.js';

/**
 * dpr: upper limit for the output resolution. scale: the scene is drawn at this share of it (the governor moves
 * between the two numbers) and temporal upscaling rebuilds the rest. splits: where each shadow cascade ends, in metres.
 * ao / shafts / blur: sample counts, 0 turns the effect off. mirror: resolution of the water reflection.
 */
// prettier-ignore
export const QUALITY = {
  low:    { dpr: 1,    scale: [0.5, 0.7],   splits: [14, 70],      map: 1024, ao: 0,  shafts: 0,  mirror: 0,    blur: 0, bloom: 0.25 },
  medium: { dpr: 1.25, scale: [0.5, 0.67],  splits: [15, 110],     map: 1024, ao: 8,  shafts: 8,  mirror: 0.3,  blur: 0, bloom: 0.25 },
  high:   { dpr: 1.5,  scale: [0.5, 0.77],  splits: [12, 44, 170], map: 1536, ao: 12, shafts: 12, mirror: 0.4,  blur: 6, bloom: 0.5 },
  ultra:  { dpr: 2,    scale: [0.67, 1],    splits: [12, 50, 240], map: 2048, ao: 16, shafts: 20, mirror: 0.5,  blur: 8, bloom: 0.5 }
};

const SKY_GAIN = 0.16; // brings SkyMesh to an "exposure 1" scale: sun about 4, ambient about 1
const SUN_POWER = 4.6;

/**
 * Which graphics chip is the browser really using? Laptops with two chips often hand the browser the weak one,
 * and the number of CPU cores says nothing about it.
 */
export function detectGPU() {
  let name = '';
  try {
    const g = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' }),
      e = g.getExtension('WEBGL_debug_renderer_info');
    name = String(g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    g.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    /* no WebGL: stays unknown */
  }
  const short = (name.match(/((?:GeForce|Quadro|RTX|Radeon|UHD|Iris|HD|Arc|Apple M|Adreno|Mali)[^(,]*?)(?= \(0x| Direct|,|\)|$)/) || [
    '',
    name.slice(0, 48)
  ])[1]
    .replace(/\((TM|R)\)/gi, '')
    .trim();
  const software = /swiftshader|llvmpipe|basic render/i.test(name),
    phone = matchMedia('(pointer: coarse)').matches && !/win|mac/i.test(navigator.platform || '');
  const integrated =
    !software &&
    (/intel/i.test(name) ? !/arc.{0,6} [ab]\d/i.test(name) : /radeon(\(tm\))? (graphics|vega)|radeon \d{3}m|vega \d+ graphics/i.test(name));
  const strong = /rtx|gtx|radeon rx|radeon pro|arc.{0,6} [ab]\d|quadro|apple m\d+ (pro|max|ultra)|apple m[3-9]/i.test(name);
  return { name: short, full: name, integrated, software, phone, tier: phone || software ? 'low' : strong ? 'high' : 'medium' };
}

/** style: a name from STYLES or { base, ...own numbers }. Whatever else is given here wins over the style. */
export async function createStage(options = {}) {
  const look = resolveStyle(options.style);
  for (const k in look) if (k in options) look[k] = options[k];
  const {
    parent = document.body,
    near = 0.1,
    far = 6000,
    groundColor = 0x59603f,
    worldSize = 600,
    targetFps = 60,
    forceWebGL = false
  } = options;
  const { fov, ssr, blur, bloom, sharpen } = look;
  let { quality = 'auto' } = options,
    { shafts } = look,
    stage = null;
  lightInSteps(look.bands);
  const gpu = detectGPU();
  if (gpu.software) console.warn('No graphics card in use: turn on hardware acceleration in the browser settings.');
  if (quality === 'auto') quality = gpu.tier;
  const Q = { ...QUALITY[quality] },
    splits = Q.splits;

  const renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL, powerPreference: 'high-performance' });
  await renderer.init();
  renderer.toneMapping = toneOf(look.tone);
  renderer.info.autoReset = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // soft since r182
  parent.appendChild(renderer.domElement);
  // Temporal filtering reads the outermost pixels from the opposite edge; let the canvas run 2 px over and hide them
  renderer.domElement.style.cssText = 'display:block;position:absolute;left:-2px;top:-2px;width:calc(100% + 4px);height:calc(100% + 4px)';
  if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
  parent.style.overflow = 'hidden';

  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(fov, 1, near, far);
  camera.position.set(0, 1.7, 5);

  // --- Sky: Rayleigh + Mie scattering ---------------------------------------------------------
  const night = uniform(0),
    dusk = uniform(0),
    duskDir = uniform(new THREE.Vector3(1, 0, 0)),
    cover = uniform(0),
    greySky = uniform(new THREE.Color());
  const makeSky = () => {
    const s = new SkyMesh();
    s.scale.setScalar(1000);
    s.frustumCulled = false;
    s.renderOrder = 1000;
    s.name = 'sky';
    const base = s.material.colorNode;
    s.material.colorNode = Fn(() => {
      const d = normalize(positionWorld.sub(cameraPosition)),
        c = base.rgb.mul(SKY_GAIN).toVar();
      const g = d.mul(190),
        id = floor(g),
        f = fract(g).sub(0.5),
        h = hash(id.x.add(id.y.mul(157)).add(id.z.mul(113)).add(90000));
      const star = smoothstep(0.22, 0, f.length())
        .mul(smoothstep(0.988, 1, h))
        .mul(smoothstep(0.02, 0.3, d.y));
      c.addAssign(star.mul(night).mul(0.5));
      c.addAssign(vec3(0.02, 0.032, 0.062).mul(night).mul(float(1.3).sub(d.y)));
      // Twilight: the glow left on the horizon after sunset (the Preetham model turns black here)
      const hz = exp(max(d.y, 0).mul(-6)),
        west = pow(max(dot(normalize(vec3(d.x, 0, d.z)), duskDir), 0), 3);
      c.addAssign(
        mix(vec3(0.03, 0.05, 0.115), vec3(0.085, 0.095, 0.15), hz)
          .add(vec3(0.5, 0.19, 0.06).mul(west).mul(hz))
          .mul(dusk)
      );
      // Rain clouds: a closed grey layer, brighter overhead than at the horizon, with slow soft shapes in it
      const h01 = max(d.y, 0),
        q = d.xz.div(h01.add(0.22)).mul(0.045).add(env.time.mul(0.0012)),
        soft = noiseAt(q, 0).r.add(noiseAt(q.mul(2.7), 0).r.mul(0.5));
      c.assign(mix(c, greySky.mul(h01.mul(1.1).add(0.72)).mul(soft.mul(0.3).add(1)), cover));
      return vec4(c, 1);
    })();
    return s;
  };
  const sky = makeSky(),
    skyEnv = makeSky();
  skyEnv.showSunDisc.value = 0;
  scene.add(sky);

  // --- Sun and cascaded shadows ---------------------------------------------------------------
  const sun = new THREE.DirectionalLight(0xffffff, SUN_POWER),
    reach = splits.at(-1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(Q.map, Q.map);
  sun.shadow.bias = -0.00006;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 1.6;
  sun.shadow.camera.far = 620;
  scene.add(sun, sun.target);
  const csm = new CSMShadowNode(sun, {
    cascades: splits.length,
    maxFar: reach,
    mode: 'custom',
    lightMargin: 160,
    customSplitsCallback: (n, a, b, out) => splits.forEach((s) => out.push(s / reach))
  });
  csm.fade = true;

  // Shadow must not end where the cascades end: the terrain writes mountain shadow here, the sky adds clouds
  const farMap = new THREE.DataTexture(new Uint8Array(256 * 256).fill(255), 256, 256, THREE.RedFormat);
  farMap.minFilter = farMap.magFilter = THREE.LinearFilter;
  farMap.needsUpdate = true;
  const cloudShade = uniform(0.35);
  /** Mountain and cloud shadow at a world position. Reaches much further than the cascades. */
  const farShadow = Fn(([P]) => {
    const uv = P.xz.div(worldSize).add(0.5),
      edge = smoothstep(0.5, 0.47, max(uv.x.sub(0.5).abs(), uv.y.sub(0.5).abs()));
    const c = noiseAt(
      P.xz
        .mul(0.0042)
        .sub(env.wind.mul(env.time.mul(0.012)))
        .div(8)
    ).r;
    return mix(float(1), texture(farMap, uv).r, edge).mul(float(1).sub(smoothstep(0.02, 0.42, c).mul(cloudShade)));
  });
  const csmSetup = csm.setup;
  csm.setup = function (builder) {
    return csmSetup.call(this, builder).mul(farShadow(positionWorld));
  };
  sun.shadow.shadowNode = csm;
  csm._init({ camera, renderer });
  // Each cascade also sees its own layer, where lod.js puts light-weight casters. They are redrawn by turns.
  csm.lights.forEach((l, i) => {
    l.shadow.camera.layers.set(0);
    l.shadow.camera.layers.enable(LAYER.cascade + i);
    l.shadow.autoUpdate = false;
    l.shadow.needsUpdate = true;
  });

  // The light in the air reads the shadow maps, and three.js creates those only once something receives a shadow
  const receiver = new THREE.Mesh(new THREE.PlaneGeometry(0, 0), new THREE.MeshStandardNodeMaterial());
  receiver.receiveShadow = true;
  receiver.frustumCulled = false;
  receiver.name = 'shadow receiver';
  scene.add(receiver);

  // --- Ambient light: the sky plus the colour bounced back by the ground -------------------------
  const pmrem = new THREE.PMREMGenerator(renderer),
    envScene = new THREE.Scene();
  const bounce = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ fog: false }));
  bounce.position.y = -1.2;
  envScene.add(skyEnv, bounce);
  let envTarget,
    baked = null,
    bakedAt = -1e9;
  // Indoors the light does not come from the sky: a dim shell, darker below, with a few soft panels for shiny things to reflect
  const roomScene = new THREE.Scene(),
    roomTop = uniform(new THREE.Color()),
    roomDown = uniform(new THREE.Color());
  const shell = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false }));
  shell.material.colorNode = mix(roomDown, roomTop, smoothstep(-0.5, 0.6, normalize(positionLocal).y));
  roomScene.add(shell);
  for (const [x, z] of [
    [0, 0],
    [4, 14],
    [-5, -13]
  ]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 7).rotateX(Math.PI / 2), new THREE.MeshBasicNodeMaterial({ fog: false }));
    panel.material.colorNode = roomTop.mul(9);
    panel.position.set(x, 9, z);
    roomScene.add(panel);
  }
  const bakeAmbient = (key, level) => {
    envTarget = pmrem.fromScene(state.room ? roomScene : envScene, 0, 0.1, 200, { renderTarget: envTarget });
    scene.environment = envTarget.texture;
    baked = { key, level };
    bakedAt = performance.now();
  };

  // --- Fog: thins out with height, glows towards the sun ----------------------------------------
  scene.fogNode = Fn(() => {
    const ray = positionWorld.sub(cameraPosition),
      dist = ray.length().max(0.001),
      k = env.fogFalloff.mul(ray.y);
    const integral = select(k.abs().lessThan(0.001), float(1), float(1).sub(exp(k.negate())).div(k));
    const start = exp(env.fogFalloff.mul(cameraPosition.y.sub(env.fogBase)).negate().clamp(-4, 4));
    const T = exp(vec3(0.85, 1, 1.22).mul(env.fogDensity.mul(dist).mul(start).mul(integral)).negate());
    const toSun = pow(max(dot(ray.div(dist), env.sunDir), 0), 5);
    return vec4(mix(mix(env.fogAway, env.fogSun, toSun), output.rgb, T), output.a);
  })();

  // --- Daylight -------------------------------------------------------------------------------
  const P = { turbidity: 2, rayleigh: 1, mieCoefficient: 0.005, mieDirectionalG: 0.8 };
  const state = { elevation: 30, azimuth: 40, haze: look.haze, clouds: look.clouds, fog: look.fog, wet: look.wet, room: null };
  const openAir = { falloff: env.fogFalloff.value };
  const lightHooks = [],
    frameHooks = [],
    viewHooks = [],
    afterHooks = [],
    V = new THREE.Vector3(),
    H = new THREE.Vector3();

  function applyRoom(force) {
    const { room } = state,
      up = roomTop.value.set(room.ambient).multiplyScalar(room.level * look.sky),
      down = roomDown.value.set(room.floor).multiplyScalar(room.level * 0.5 * look.sky);
    sky.visible = room.sun > 0;
    sun.intensity = SUN_POWER * room.sun * look.sun;
    env.sunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
    env.skyColor.value.copy(up);
    env.groundColor.value.copy(down);
    env.fogSun.value.copy(up).multiplyScalar(0.6);
    env.fogAway.value.copy(env.fogSun.value);
    env.fogDensity.value = lerp(0.0004, 0.05, state.fog ** 1.6); // rooms are short, so the dust in them is thicker
    env.fogFalloff.value = 1e-5;
    env.wet.value = state.wet;
    cloudShade.value = 0;
    if (air) air.shafts.value = room.sun > 0 ? shafts * lerp(0.45, 1.6, state.fog) : 0;
    const key = [room.level * 300, up.getHex(), down.getHex(), 0],
      moved = !baked || key.some((v, i) => v !== baked.key[i]);
    if (force || moved) bakeAmbient(key, 1);
    scene.environmentIntensity = 1;
    renderer.toneMappingExposure = look.exposure * room.exposure;
    for (const f of lightHooks) f(env.sunDir.value);
  }

  function applyLight(force = false) {
    if (state.room) return applyRoom(force);
    env.fogFalloff.value = openAir.falloff;
    sky.visible = true;
    const { elevation: el, azimuth: az } = state;
    P.turbidity = lerp(1.6, 9, state.haze);
    P.rayleigh = lerp(1.1, 2.6, smooth(25, 2, el));
    P.mieCoefficient = lerp(0.002, 0.008, state.haze);
    P.mieDirectionalG = lerp(0.92, 0.8, state.haze);
    V.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
    for (const s of [sky, skyEnv]) {
      for (const k in P) s[k].value = P[k];
      s.sunPosition.value.copy(V);
      s.cloudCoverage.value = lerp(0.15, 0.85, state.clouds);
      s.cloudDensity.value = lerp(0.25, 0.7, state.clouds);
    }
    const n = smooth(-3, -9, el),
      k = smooth(5, -1, el) * smooth(-11, -3.5, el);
    night.value = n;
    dusk.value = k;
    duskDir.value.set(V.x, 0, V.z).normalize();
    const L = sunlight(V, P),
      avg = skyAverage(V, P).map((v) => v * SKY_GAIN * look.sky),
      overcast = smooth(0.7, 0.95, state.clouds);
    const grey = (c, k) => {
      const l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
      return c.map((v, i) => lerp(v, l * [0.95, 1, 1.07][i], k));
    }; // clouds take the colour out of light, sky and fog alike
    avg.splice(0, 3, ...grey(avg, overcast * 0.9));
    cover.value = overcast * 0.96;
    greySky.value.setRGB(...grey(avg, 1).map((v) => v * 1.05));
    let power = SUN_POWER * look.sun * L.strength * lerp(1, 0.08, overcast);
    if (el < -2.5) {
      V.set(-V.x, Math.max(0.45, -V.y), -V.z).normalize();
      L.color.setRGB(0.56, 0.7, 1);
      power = 0.42 * smooth(-2.5, -8, el);
    } // moonlight
    env.sunDir.value.copy(V);
    sun.position.copy(V).multiplyScalar(100);
    sun.color.copy(L.color);
    sun.intensity = power;
    env.sunColor.value.copy(L.color).multiplyScalar(power);
    env.skyColor.value.setRGB(avg[0] + 0.02 * n + 0.06 * k, avg[1] + 0.032 * n + 0.072 * k, avg[2] + 0.062 * n + 0.125 * k);
    cloudShade.value = lerp(0.1, 0.55, state.clouds) * (1 - overcast);
    if (air) air.shafts.value = shafts * lerp(0.45, 1.6, state.fog);

    H.set(V.x, 0, V.z).normalize();
    const horizon = (x, z) => {
      const c = skyRadiance(new THREE.Vector3(x, 0.07, z).normalize(), sky.sunPosition.value, P),
        k = Math.min(SKY_GAIN, 1.25 / Math.max(...c, 1e-3)),
        clear = c.map((v) => v * k),
        full = grey(avg, 1);
      return clear.map((v, i) => lerp(v, full[i] * 0.8, overcast));
    }; // limit all channels together, or the sunset turns green
    const toward = horizon(H.x, H.z),
      side = horizon(H.z, -H.x),
      away = horizon(-H.x, -H.z);
    env.fogSun.value.setRGB(toward[0] + 0.022 * n + 0.3 * k, toward[1] + 0.036 * n + 0.16 * k, toward[2] + 0.068 * n + 0.13 * k);
    env.fogAway.value.setRGB(...[0, 1, 2].map((i) => (side[i] + away[i]) / 2 + [0.022, 0.036, 0.068][i] * n + [0.072, 0.085, 0.14][i] * k));
    env.fogDensity.value = lerp(0.00018, 0.006, state.fog ** 1.9);
    env.wet.value = state.wet;

    const g = new THREE.Color(groundColor),
      sunH = (power * Math.max(V.y, 0)) / Math.PI;
    env.groundColor.value.setRGB(...['r', 'g', 'b'].map((c, i) => g[c] * (L.color[c] * sunH + avg[i])));
    bounce.material.color.copy(env.groundColor.value);
    // Rebaking the ambient map costs a few milliseconds, so while time flows it happens now and then, not every frame
    const level = avg[0] + avg[1] + avg[2] + 0.1 * (n + k),
      key = [el, az * 0.3, state.clouds * 12, state.haze * 6];
    const moved = baked ? Math.max(...key.map((v, i) => Math.abs(v - baked.key[i]))) : 1e9;
    if (force || moved > 12 || (moved > 0.8 && performance.now() - bakedAt > 1500)) bakeAmbient(key, level);
    scene.environmentIntensity = clamp(level / Math.max(baked.level, 1e-3), 0.6, 1.6) * look.sky;

    // Eye adaptation: exposure opens in the dark, but night still looks like night
    const exposed = sunH + (avg[0] + avg[1] + avg[2]) / 3 + 0.03 + 0.06 * k;
    const was = renderer.toneMappingExposure;
    renderer.toneMappingExposure = look.exposure * clamp(0.86 * (1.35 / exposed) ** 0.42, 0.55, 2.1);
    if (stage?.running && Math.abs(Math.log(was / renderer.toneMappingExposure)) > 0.12) stage.cut(); // noon to night in one step: old bright pixels would linger as sparkles
    for (const f of lightHooks) f(env.sunDir.value);
  }

  // --- Post chain -------------------------------------------------------------------------------
  // One geometry pass writes colour, normal and motion; everything after it works on those images.
  const pipeline = new THREE.RenderPipeline(renderer),
    blurAmount = uniform(0),
    aoReady = uniform(0),
    nodes = {};
  const main = pass(scene, camera),
    picture = createPicture(look, camera);
  nodes.main = main;
  picture.update();
  const targets = {
    output,
    normal: look.outline ? vec4(packNormalToRGB(normalView), picture.inkable()) : packNormalToRGB(normalView),
    velocity
  };
  if (ssr) {
    // SSRNode weighs reflections by metalness, but a wet road or varnish is no metal. Write a Fresnel weight instead
    const F = pow(float(1).sub(dot(normalView, positionViewDirection).clamp(0, 1)), 5)
      .mul(0.96)
      .add(0.04);
    targets.metalrough = vec2(max(metalness, F).mul(smoothstep(0.55, 0.12, roughness)), roughness);
  }
  main.setMRT(mrt(targets));
  main.getTexture('normal').type = THREE.UnsignedByteType;
  main.getTexture('velocity').format = THREE.RGFormat;
  const color = main.getTextureNode('output'),
    depth = main.getTextureNode('depth'),
    motion = main.getTextureNode('velocity');
  const normal = sample((uv) => unpackRGBToNormal(main.getTextureNode('normal').sample(uv)));

  if (Q.ao) {
    const a = ao(depth, normal, camera);
    nodes.ao = a;
    a.resolutionScale = 0.4;
    a.radius.value = 0.55;
    a.samples.value = Q.ao;
    a.scale.value = 0.9;
    a.useTemporalFiltering = true;
    // Surfaces read last frame's occlusion, moved along with the camera. That saves drawing the scene twice and
    // darkens ambient light only. The context belongs to the renderer and never changes: a context that differs
    // between passes makes three.js rebuild every shader every frame.
    const past = texture(a.getTextureNode().value, screenUV.sub(velocity.mul(vec2(0.5, -0.5)))).r;
    renderer.contextNode = context({
      getAO: (node, { material, renderer: r }) => {
        if (material.transparent || !r.getMRT()?.has('velocity')) return node;
        const v = mix(float(1), past, aoReady);
        return node ? node.mul(v) : v;
      }
    });
  }
  const air = Q.shafts || Q.ao ? createVolume({ camera, csm, splits, depth, farMap, worldSize, steps: shafts > 0 ? Q.shafts : 0 }) : null;

  let c = color;
  if (ssr && Q.ao) {
    const mr = main.getTextureNode('metalrough'),
      s = screenReflections(color, depth, normal, { metalnessNode: mr.r, roughnessNode: mr.g, reflectNonMetals: true });
    s.maxDistance.value = 18;
    s.thickness.value = 0.25;
    s.resolutionScale = 0.5;
    nodes.ssr = s;
    c = color.add(vec4(s.rgb.min(6), 0)); // one stray bright hit would sparkle for many frames
  }
  const composed = Fn(() => {
    const src = c.toVar(),
      drawn = picture.outline(src.rgb, depth, main.getTextureNode('normal')),
      rgb = air ? air.apply(drawn) : drawn;
    return vec4(rgb, nodes.ao ? nodes.ao.getTextureNode().sample(screenUV).r : 1); // reading the occlusion here keeps its pass running
  })();
  const beauty = rtt(composed, null, null, { depthBuffer: false });
  beauty.name = 'beauty';
  const sharp = taau(beauty, depth, motion, camera);
  nodes.taau = sharp;
  let image = sharp.getTextureNode();
  if (Q.blur && blur > 0) {
    image = rtt(motionBlur(image, motion.mul(blurAmount).clamp(-0.06, 0.06), Q.blur), null, null, { depthBuffer: false });
    image.name = 'motionBlur';
  }
  image = picture.brush(image);
  const glow = bloom > 0 ? bloomPass(image, bloom, 0.55, 1.1) : null;
  if (glow) {
    glow.setResolutionScale(Q.bloom);
    nodes.bloom = glow;
  }

  pipeline.outputColorTransform = false;
  pipeline.outputNode = Fn(() => {
    const px = vec2(1).div(screenSize),
      flat = (v) => v.div(v.add(1)),
      at = picture.at(),
      tap = (x, y) => flat(image.sample(at.add(px.mul(vec2(x, y)))).rgb.max(0));
    const mid = tap(0, 0).toVar();
    if (sharpen > 0) {
      // contrast-adaptive: crisp edges, no halos
      const n = tap(0, -1).toVar(),
        s = tap(0, 1).toVar(),
        w = tap(-1, 0).toVar(),
        e = tap(1, 0).toVar();
      const lo = min(mid, min(min(n, s), min(w, e))),
        hi = max(mid, max(max(n, s), max(w, e)));
      const k = sqrt(min(lo, hi.oneMinus()).div(hi.max(1e-4)).clamp(0, 1)).mul(-0.2 * sharpen);
      mid.assign(mid.add(n.add(s).add(w).add(e).mul(k)).div(k.mul(4).add(1)).clamp(0, 0.9995));
    }
    let hdr = mid.div(mid.oneMinus());
    if (glow) hdr = hdr.add(glow.rgb);
    return vec4(picture.grade(renderOutput(vec4(hdr.mul(picture.vignette()), 1)).rgb), 1);
  })();

  // --- Size and the governor ---------------------------------------------------------------------
  const dpr = Math.min(devicePixelRatio || 1, Q.dpr);
  let level = 1,
    ceiling = 1,
    scale = 0,
    frame = 0;
  function setLevel(v) {
    // 1..0.4 lowers resolution, 0.4..0 also thins out grass and brings simple models closer
    level = clamp(v);
    stage.level = level;
    const next = Math.round(lerp(Q.scale[0], Q.scale[1], clamp((level - 0.4) / 0.6)) * 50) / 50;
    stage.detail = lerp(0.45, 1, clamp(level / 0.4));
    if (next !== scale) {
      scale = next;
      main.setResolutionScale(scale);
      beauty.setResolutionScale(scale);
    }
  }
  function resize() {
    const w = (parent.clientWidth || innerWidth) + 4,
      h = (parent.clientHeight || innerHeight) + 4;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    aoReady.value = 0;
    frame = 0;
    csm.updateFrustums();
    csm.lights.forEach(({ shadow: { camera: k } }, i) => {
      if (i) {
        for (const e of ['left', 'right', 'top', 'bottom']) k[e] *= 1.08;
        k.updateProjectionMatrix();
      }
    }); // room for cascades that lag a frame
  }

  // --- What each camera of this frame can see ------------------------------------------------------
  const frustum = new THREE.Frustum(),
    M4 = new THREE.Matrix4(),
    eye = new THREE.Vector3(),
    aim = new THREE.Vector3();
  const planesOf = (cam, out, projection = cam.projectionMatrix) => {
    frustum.setFromProjectionMatrix(M4.multiplyMatrices(projection, cam.matrixWorldInverse), cam.coordinateSystem);
    frustum.planes.forEach((p, i) => {
      out[i * 4] = p.normal.x;
      out[i * 4 + 1] = p.normal.y;
      out[i * 4 + 2] = p.normal.z;
      out[i * 4 + 3] = p.constant;
    });
  };
  const view = {
    x: 0,
    y: 0,
    z: 0,
    planes: new Float32Array(24),
    mirror: { active: false, planes: new Float32Array(24) },
    cascades: splits.map(() => {
      const m = new Float32Array(8),
        k = {
          active: true,
          m,
          half: 0,
          yaw: 9,
          hits: (x, y, z, r) =>
            Math.abs(m[0] * x + m[1] * y + m[2] * z + m[3]) < k.half + r && Math.abs(m[4] * x + m[5] * y + m[6] * z + m[7]) < k.half + r
        };
      return k;
    })
  };
  function see(all) {
    camera.getWorldPosition(eye);
    view.x = eye.x;
    view.y = eye.y;
    view.z = eye.z;
    planesOf(camera, view.planes);
    csm.updateBefore();
    const e = camera.matrixWorld.elements,
      yaw = Math.atan2(e[8], e[10]);
    view.cascades.forEach((k, i) => {
      const turned = Math.abs(((yaw - k.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) > 0.2,
        l = csm.lights[i],
        s = l.shadow.camera;
      k.active = all || (sun.intensity > 0 && (i === 0 || turned || (i === 1 ? frame % 2 === 0 : frame % 4 === 1)));
      if (!k.active) return;
      k.yaw = yaw;
      k.half = s.right;
      l.shadow.needsUpdate = true;
      s.position.setFromMatrixPosition(l.matrixWorld);
      s.lookAt(aim.setFromMatrixPosition(l.target.matrixWorld));
      s.updateMatrixWorld();
      const m = s.matrixWorldInverse.elements;
      k.m.set([m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13]]);
    });
  }

  const done = async () => {
    // resolves when the graphics chip has finished everything sent so far
    const { device, gl } = renderer.backend;
    if (device) return device.queue.onSubmittedWorkDone();
    const f = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0),
      end = performance.now() + 60000;
    gl.flush();
    while (gl.clientWaitSync(f, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() < end) await new Promise((r) => setTimeout(r, 4));
    gl.deleteSync(f);
  };

  let slow = 0,
    sum = 0,
    count = 0,
    busy = 0,
    calm = 0,
    held = 0,
    drops = 0,
    firstMs = 0,
    goal = 1000 / targetFps,
    panel = null;
  function govern(real, cpu) {
    if (real <= 0.24) slow = 0;
    else if (real > 2 || ++slow < 4) return; // one long frame is a hitch or a hidden tab; four in a row are a slow machine
    sum += real;
    count++;
    busy += cpu;
    if (sum < 0.5) return;
    const ms = (sum / count) * 1000;
    stage.fps = 1000 / ms;
    stage.cpu = busy / count;
    held += sum;
    sum = count = busy = 0;
    if (panel) panel.textContent = stage.report();
    if (!stage.adaptive) return;
    if (held > 20) {
      held = 0;
      ceiling = Math.min(1, ceiling + 0.1);
    }
    if (ms > goal * 1.12) {
      calm = 0;
      if (!drops++) firstMs = ms;
      if (drops > 5 && level < 0.5 && ms > firstMs * 0.92) {
        goal = ms;
        drops = 0;
        ceiling = 1;
        return setLevel(1);
      } // less work did not help: the display or the browser caps the rate
      ceiling = Math.max(0, level - 0.02);
      held = 0;
      setLevel(level - clamp((ms / goal - 1) * 0.35, 0.04, 0.3));
    } else {
      calm += 0.5;
      drops = 0;
      if (level < ceiling && calm > (ms < goal * 0.7 ? 0.4 : 3)) {
        calm = 0;
        setLevel(Math.min(ceiling, level + (ms < goal * 0.7 ? 0.15 : 0.05)));
      }
    }
  }

  stage = {
    renderer,
    scene,
    camera,
    sun,
    csm,
    sky,
    env,
    quality,
    gpu,
    Q,
    state,
    nodes,
    farMap,
    farShadow,
    worldSize,
    pipeline,
    look,
    view,
    air,
    cascades: csm.lights,
    detail: 1,
    level: 1,
    fps: 0,
    cpu: 0,
    adaptive: true,
    timeScale: 1,
    warming: false,
    running: false,
    mirror: null,
    planesOf,
    done,
    /** Runs when the light changes; receives the direction of the sun. */
    onLight: (f) => {
      lightHooks.push(f);
    },
    /** Runs every frame before drawing, with the time step in seconds. */
    onFrame: (f) => {
      frameHooks.push(f);
    },
    /** Runs once per frame after the camera is final: decide here what to draw (see lod.js). */
    onView: (f) => {
      viewHooks.push(f);
    },
    /** Runs after the frame was drawn. */
    onAfter: (f) => {
      afterHooks.push(f);
    },
    set(values) {
      const jump = !stage.running;
      for (const k of ['haze', 'clouds', 'fog', 'wet']) if (k in values) look[k] = values[k];
      Object.assign(state, values);
      applyLight(jump);
      return stage;
    },
    /**
     * Changes numbers of the style while the game runs: { saturation, texture, relief, sun, fog, hour ... }. Only what builds the picture
     * differently (outline, bands, paint, pixel, levels, ssr, tone, head) has to be there from the start.
     */
    restyle(changes = {}) {
      Object.assign(look, changes, changes.feel && { feel: { ...look.feel, ...changes.feel } });
      picture.update();
      if ('shafts' in changes) ({ shafts } = changes);
      if (nodes.bloom) nodes.bloom.strength.value = look.bloom;
      for (const k of ['haze', 'clouds', 'fog', 'wet']) if (k in changes) state[k] = changes[k];
      if ('hour' in changes) stage.setTime(changes.hour);
      else applyLight(true);
      return stage;
    },
    /** Hour 0-24: 6 sunrise, 12 noon, 18 sunset. The golden hours are 6-7 and 17-18. Without extras the style decides about the air. */
    setTime(hour = look.hour, extra = {}) {
      look.hour = hour;
      const u = (hour - 6) / 12;
      return stage.set({
        elevation: u >= 0 && u <= 1 ? Math.sin(u * Math.PI) * 58 : -Math.sin((u < 0 ? -u : u - 1) * Math.PI) * 40,
        azimuth: lerp(-95, 95, u),
        ...extra
      });
    },
    /**
     * Rooms, tunnels, cellars: no sky and no sun, only a faint ambient light and the lamps you hang up. ambient, floor: colours of
     * the light from above and below; level: how much of it is left, 0.02 black cellar, 0.1 dim, 0.5 office by day; sun: 0..1 if daylight
     * falls through windows (setTime() decides from where); fog: dust in the air. indoors(false) goes back outside.
     */
    indoors(options = {}) {
      const { fog = state.fog, wet = state.wet, ...more } = options || {};
      state.room = options ? { ambient: 0xbfc8d6, floor: 0x8a7f70, level: 0.1, exposure: 1.1, sun: 0, ...state.room, ...more } : null;
      Object.assign(state, { fog, wet });
      applyLight(true);
      return stage;
    },
    setShafts(v) {
      shafts = v;
      applyLight();
    },
    /** Forget the previous frames. Call it after a teleport or a cut to another camera, so nothing smears into the new picture. */
    cut() {
      sharp._historyRenderTarget.setSize(1, 1);
      aoReady.value = 0;
      frame = 0;
    },
    /** Lets fog and dust light up around a PointLight or SpotLight. */
    glow: (light, strength, core) => air?.add(light, strength, core),
    /** 0..1, by hand. The governor moves it on its own unless adaptive is false. */
    setLevel,
    /**
     * Compiles every shader behind the loading screen and picks a starting resolution that fits this machine.
     * Call it once, before you show the scene: otherwise the first seconds are black or stutter.
     */
    async warmup() {
      const saved = [];
      scene.traverse((o) => {
        if (o.isMesh) {
          saved.push([o, o.visible, o.count, o.frustumCulled]);
          o.visible = true;
          o.frustumCulled = false;
          if (o.count === 0) o.count = 1;
        }
      });
      stage.warming = true;
      for (let i = 0; i < 2; i++) {
        stage.render(0);
        await done();
      }
      stage.warming = false;
      for (const [o, v, n, f] of saved) {
        o.visible = v;
        o.frustumCulled = f;
        if (o.isInstancedMesh || n !== undefined) o.count = n;
      }
      const start = performance.now();
      while (stage.adaptive && level > 0.1 && performance.now() - start < 1500) {
        const t = performance.now();
        for (let i = 0; i < 3; i++) {
          stage.render(0);
          await done();
        }
        const ms = (performance.now() - t) / 3;
        if (ms < goal * 0.85) break;
        setLevel(level - clamp((ms / goal - 0.8) * 0.3, 0.06, 0.4));
      }
      ceiling = Math.min(1, level + 0.15);
      sum = count = busy = 0;
    },
    /** Draws one frame. */
    render(dt = 1 / 60) {
      renderer.info.reset();
      env.time.value += dt;
      stage.running = true;
      frame++;
      env.frame.value = frame;
      aoReady.value = clamp((frame - 2) / 6);
      for (const f of frameHooks) f(dt);
      camera.updateMatrixWorld();
      env.center.value.setFromMatrixPosition(camera.matrixWorld);
      sky.position.copy(env.center.value);
      see(stage.warming || frame < 3);
      stage.mirror?.aim(frame);
      for (const f of viewHooks) f(view);
      stage.mirror?.draw();
      air?.update(state.fog);
      blurAmount.value = look.blur * Math.min(1, 1 / 60 / Math.max(dt, 0.004));
      pipeline.render();
      for (const f of afterHooks) f(dt);
    },
    /** Starts the loop. tick(dt, real) is your game step; dt follows stage.timeScale (hit stop, slow motion). */
    run(tick) {
      let last = performance.now();
      renderer.setAnimationLoop((now) => {
        const real = (now - last) / 1000,
          dt = Math.min(0.05, real) * stage.timeScale,
          t0 = performance.now();
        last = now;
        tick(dt, Math.min(0.05, real));
        stage.render(dt);
        govern(real, performance.now() - t0);
      });
    },
    /** One line with everything needed to judge speed. Ask the player to read it to you. */
    report() {
      const i = renderer.info.render,
        w = renderer.domElement.width,
        h = renderer.domElement.height;
      return `${stage.fps.toFixed(0)} FPS | code ${stage.cpu.toFixed(1)} ms | ${quality} ${(level * 100).toFixed(0)}% | ${Math.round(w * scale)}x${Math.round(h * scale)} > ${w}x${h} | ${((i.triangles || 0) / 1e6).toFixed(2)}M tris, ${i.drawCalls ?? 0} draws | ${gpu.name}${gpu.integrated ? ' (integrated)' : ''}`;
    },
    /** Shows report() in a corner. */
    overlay(on = !panel) {
      if (!on) {
        panel?.remove();
        panel = null;
        return;
      }
      if (panel) return;
      panel = document.createElement('div');
      panel.textContent = stage.report();
      panel.style.cssText =
        'position:fixed;left:10px;top:10px;z-index:9;padding:5px 9px;border-radius:5px;font:12px/1.4 ui-monospace,Consolas,monospace;color:#fff;background:#0009;pointer-events:none';
      document.body.append(panel);
    }
  };
  addEventListener('resize', resize);
  resize();
  setLevel(1);
  addEventListener('keydown', (e) => {
    if (e.code === 'F3') {
      e.preventDefault();
      stage.overlay();
    }
  });
  applyLight(true);
  return stage;
}
