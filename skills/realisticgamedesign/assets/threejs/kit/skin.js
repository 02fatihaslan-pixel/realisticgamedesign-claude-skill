// Materials for people: skin that lets light in, hair with two highlights, wet eyes, woven cloth. They keep the textures
// a model came with and change how light falls on them, so they also lift characters from Mixamo, Blender or a store.
import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  bitangentView,
  color,
  diffuseColor,
  dot,
  float,
  max,
  mix,
  normalMap,
  normalView,
  normalViewGeometry,
  normalWorld,
  normalize,
  positionViewDirection,
  pow,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec3,
  vec4
} from 'three/tsl';
import { ambientFrom, dither, env } from './env.js';
import { FoliageMaterial, SurfaceMaterial, bakePBR, wetten } from './materials.js';
import { ramp, stepped } from './style.js';

// --- Light on skin, hair -----------------------------------------------------------------------------------
/** Light enters skin, spreads and comes out red: shadows get a warm edge and pores stay visible only in the shine. */
class SkinLighting extends THREE.PhysicalLightingModel {
  direct(light, builder) {
    super.direct(light, builder);
    if (stepped()) return; // a drawn face has no soft edge of light
    const { lightDirection: L, lightColor, reflectedLight } = light;
    const blur = (k) => dot(normalize(mix(normalView, normalViewGeometry, k)), L);
    const soft = vec3(blur(0.9), blur(0.6), blur(0.4))
      .add(vec3(0.34, 0.13, 0.07))
      .div(vec3(1.34, 1.13, 1.07))
      .clamp(0, 1);
    reflectedLight.directDiffuse.addAssign(
      lightColor
        .mul(diffuseColor.rgb)
        .mul(1 / Math.PI)
        .mul(soft.sub(dot(normalView, L).clamp(0, 1)))
    );
  }
}
class SkinMaterial extends SurfaceMaterial {
  static get type() {
    return 'SkinMaterial';
  }
  setupLightingModel() {
    return new SkinLighting();
  }
}

/** Strands shine across, not around: one pale highlight, and a second one in the colour of the hair (Kajiya-Kay). */
class HairLighting extends THREE.LightingModel {
  direct({ lightDirection: L, lightColor, reflectedLight }, builder) {
    const { along, jitter } = builder.material;
    const H = normalize(L.add(positionViewDirection));
    const lobe = (shift, power) => {
      const t = dot(normalize(along.add(normalView.mul(float(shift).add(jitter)))), H);
      return pow(sqrt(max(float(1).sub(t.mul(t)), 0)), power);
    };
    const facing = dot(normalView, L);
    const wrap = ramp(facing.add(0.4).div(1.4).clamp(0, 1));
    reflectedLight.directDiffuse.addAssign(
      lightColor
        .mul(diffuseColor.rgb)
        .mul(wrap)
        .mul(1 / Math.PI)
    );
    reflectedLight.directSpecular.addAssign(
      lightColor
        .mul(
          vec3(0.045)
            .mul(lobe(-0.09, 110))
            .add(diffuseColor.rgb.mul(0.55).mul(lobe(0.12, 22)))
        )
        .mul(smoothstep(-0.25, 0.5, facing))
    );
  }
  indirect(builder) {
    const { ambientOcclusion, reflectedLight } = builder.context;
    reflectedLight.indirectDiffuse.addAssign(ambientFrom(normalWorld).mul(diffuseColor.rgb).mul(ambientOcclusion));
  }
}
class HairMaterial extends FoliageMaterial {
  static get type() {
    return 'HairMaterial';
  }
  setupLightingModel() {
    return new HairLighting();
  }
}

// Every copy of a character can have its own colours: they travel with the object, not with the material
const WHITE = new THREE.Color(1, 1, 1);
const own = (key, fallback) => uniform(fallback.clone()).onObjectUpdate(({ object }) => object.userData[key] ?? fallback);
const ownFloat = (key) => uniform(0).onObjectUpdate(({ object }) => object.userData[key] ?? 0);

const folds = () => env.relief.mul(0.7).add(0.3); // the large folds of a baked map belong to the shape: they never go away completely
const sampler = (map, at = uv()) => (map ? texture(map, at) : null);
/** src: the material that came with the model. Its textures are kept, the light on them changes. */
export function skinMaterial(src = {}, { pores = 1 } = {}) {
  const m = new SkinMaterial({ name: 'skin' });
  m.userData.source = src;
  const at = uv();
  const map = sampler(src.map);
  const orm = sampler(src.roughnessMap);
  const grain = bakePBR('leather', { size: 256, seed: 12 });
  const base = (map ? map.rgb : vec3(1)).mul(color(src.color ?? 0xffffff)).mul(own('skinTone', WHITE));
  const w = wetten(base, orm ? orm.g : float(src.roughness ?? 0.5), 0.35);
  m.albedoNode = w.rgb;
  m.roughnessNode = w.rough.clamp(0.22, 1);
  m.metalnessNode = float(0);
  if (src.aoMap) m.aoNode = texture(src.aoMap, at).r;
  const fine = texture(grain.normalMap, at.mul(26))
    .xy.mul(2)
    .sub(1)
    .mul(env.relief.mul(0.22 * pores));
  const big = src.normalMap ? texture(src.normalMap, at).xyz.mul(2).sub(1) : vec3(0, 0, 1);
  m.normalNode = normalMap(vec3(big.xy.mul(folds()).add(fine), big.z).normalize().mul(0.5).add(0.5));
  return m;
}
export function hairMaterial(src = {}, { cutoff = 0.12 } = {}) {
  const m = new HairMaterial({ name: 'hair' });
  m.userData.source = src;
  const t = src.map ? texture(src.map, uv()) : null;
  const alpha = src.alphaMap ? texture(src.alphaMap, uv()).g : t ? t.a : float(1);
  m.along = bitangentView;
  m.jitter = t ? t.r.sub(0.5).mul(0.22) : float(0);
  m.albedoNode = (t ? t.rgb : vec3(1)).mul(own('hairTone', src.color ?? WHITE)).mul(mix(1, 0.6, env.wet));
  m.maskNode = alpha.greaterThan(dither().mul(0.75).add(cutoff)); // soft tips: temporal upscaling averages the pattern
  m.maskShadowNode = alpha.greaterThan(0.4);
  m.aoNode = t ? smoothstep(-0.3, 0.75, uv().y.oneMinus()).mul(0.6).add(0.4) : float(1);
  return m;
}
export function eyeMaterial(src = {}) {
  const m = new THREE.MeshPhysicalNodeMaterial({ name: 'eye', roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03 });
  m.userData.source = src;
  const at = uv();
  const map = src.map ? texture(src.map, at).rgb : vec3(0.6);
  // The lids always shade the upper part of the ball; without it eyes seem to stare
  m.colorNode = map
    .mul(color(src.color ?? 0xffffff))
    .mul(own('eyeTone', WHITE))
    .mul(smoothstep(0.98, 0.52, at.y).mul(0.62).add(0.38));
  return m;
}
/** Cloth, leather and gear with baked maps, plus a weave that the baked texture is too coarse for. */
export function clothMaterial(src = {}, { weave = 19, fuzz = 1 } = {}) {
  const m = new SurfaceMaterial({ name: 'cloth', side: src.side ?? THREE.FrontSide });
  m.userData.source = src;
  const at = uv();
  const orm = sampler(src.roughnessMap);
  const threads = bakePBR('fabric', { size: 512 });
  const rough = orm ? orm.g.mul(src.roughness ?? 1) : float(src.roughness ?? 0.85);
  const woven = smoothstep(0.62, 0.78, rough);
  const facing = dot(normalViewGeometry, positionViewDirection).clamp(0, 1);
  let rgb = (src.map ? texture(src.map, at).rgb : vec3(1)).mul(color(src.color ?? 0xffffff));
  const light = dot(rgb, vec3(0.3, 0.59, 0.11));
  const dye = Fn((_, builder) =>
    builder.geometry.hasAttribute('dye') ? attribute('dye', 'vec4') : vec4(own('dye', WHITE), ownFloat('dyed'))
  )();
  rgb = mix(rgb, dye.rgb.mul(light), dye.a);
  rgb = rgb
    .mul(
      pow(facing.oneMinus(), 4)
        .mul(1.4 * fuzz)
        .mul(woven)
        .add(1)
    )
    .mul(texture(threads.map, at.mul(weave)).a.sub(0.5).mul(0.5).mul(woven).mul(env.texture).add(1));
  const w = wetten(rgb, rough, woven.mul(0.6).add(0.3));
  m.albedoNode = w.rgb;
  m.roughnessNode = w.rough.clamp(0.05, 1);
  m.metalnessNode = orm && src.metalnessMap ? texture(src.metalnessMap, at).b : float(src.metalness ?? 0);
  if (src.aoMap) m.aoNode = texture(src.aoMap, at).r;
  const fine = texture(threads.normalMap, at.mul(weave)).xy.mul(2).sub(1).mul(woven.mul(0.7)).mul(env.relief);
  const big = src.normalMap ? texture(src.normalMap, at).xyz.mul(2).sub(1) : vec3(0, 0, 1);
  m.normalNode = normalMap(vec3(big.xy.mul(folds()).add(fine), big.z).normalize().mul(0.5).add(0.5));
  return m;
}

// --- Characters from elsewhere ----------------------------------------------------------------------------------
const NAMES = [
  ['eye', /eye(?!brow|lash|lid)|cornea|iris|sclera|göz/i],
  ['hair', /hair|brow|lash|beard|moustache|mustache|saç|sakal|kaş|kirpik/i],
  ['teeth', /teeth|tongue|gum|diş/i],
  ['skin', /skin|face|head|arm|leg|hand|nail|flesh|deri|yüz|^body$|_body$/i]
];
/**
 * Call it once for skinned meshes you load yourself. three.js derives the motion of a skinned mesh from last frame's bones
 * but this frame's mesh matrix; when the mesh moves, the two disagree and the character smears under temporal
 * upscaling. The bones carry the whole movement anyway, so the mesh itself can stay put.
 */
export function steady(mesh) {
  mesh.bindMode = THREE.DetachedBindMode;
  mesh.matrixWorldAutoUpdate = false;
  mesh.matrixWorld.copy(mesh.bindMatrix);
  mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
  mesh.frustumCulled = false; // its bounds belong to the rest pose
  return mesh;
}
/** One mesh of a character; see dressCharacter. made: a Map shared by the meshes, so that equal materials stay one. */
export function dressMesh(o, { made = new Map(), kinds = {}, guess = null, weave = 19 } = {}) {
  if (o.isSkinnedMesh) steady(o);
  o.castShadow = o.receiveShadow = true;
  const dress = (m) => {
    const name = `${m.name} ${o.name}`;
    const kind =
      guess?.(o, m) ?? NAMES.find(([, words]) => words.test(m.name))?.[0] ?? NAMES.find(([, words]) => words.test(name))?.[0] ?? 'cloth';
    kinds[kind] = (kinds[kind] || 0) + 1;
    const key = m.uuid + kind;
    if (!made.has(key))
      made.set(
        key,
        kind === 'skin'
          ? skinMaterial(m)
          : kind === 'hair'
            ? hairMaterial(m)
            : kind === 'eye'
              ? eyeMaterial(m)
              : kind === 'teeth'
                ? skinMaterial(m, { pores: 0 })
                : clothMaterial(m, { weave })
      );
    return made.get(key);
  };
  o.material = Array.isArray(o.material) ? o.material.map(dress) : dress(o.material);
  return kinds;
}
/**
 * Gives any loaded character skin, eyes, hair and cloth that react to light, rain and shadow like the rest of the scene.
 * guess(mesh, material) => 'skin' | 'eye' | 'hair' | 'cloth' | null overrides the choice made from the names.
 * Many Mixamo models have a single material for everything: they are treated as cloth unless you say otherwise.
 */
export function dressCharacter(root, options = {}) {
  const shared = { made: new Map(), kinds: {}, ...options };
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (o.isMesh) dressMesh(o, shared);
  });
  return shared.kinds;
}
