// Everything a 3D artist does with a prop, in one page: sculpt, quads, UVs, bake, material, inspection, export.
// Drop a .glb on the page to look at your own model. ?model=traveller&view=wireframe opens one directly.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createStage } from 'kit/stage.js';
import { surface } from 'kit/materials.js';
import { meshSDF } from 'kit/sdf.js';
import { createFloor } from 'kit/upgrade.js';
import { VIEWS, bakeMaps, createInspector, exportGLB, quadMesh, unwrap } from 'kit/model.js';
import { dressCharacter, loadPeople } from 'kit/character.js';
import { hydrant } from 'kit/props.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const say = async (text, part = 0) => {
  $('text').textContent = text;
  document.querySelector('#bar i').style.width = part * 100 + '%';
  await new Promise((r) => setTimeout(r));
};

await say('Starting');
const stage = await createStage({ parent: $('scene'), quality: q.get('quality') || 'auto', forceWebGL: q.has('gl'), fov: 30, blur: 0 });
createFloor(stage, { size: 60, mask: false, soil: 'asphalt', scale: 2.6 });
const orbit = new OrbitControls(stage.camera, stage.renderer.domElement);
Object.assign(orbit, { enableDamping: true, minDistance: 0.4, maxDistance: 14, maxPolarAngle: 1.62 });
const light = (hour) => stage.setTime(hour, { haze: 0.3, clouds: 0.35, fog: 0.15 });
light(+(q.get('time') || $('sun').value));

// --- The hydrant: detailed sculpt > light quads > UVs > baked maps > material ---------------------------------
const paint = (more) => surface('paint', { scale: 0.6, space: 'object', tint: 0xa32018, wear: 1, dirt: 0.9, ...more });
const show = { castShadow: true, receiveShadow: true, visible: false };
await say('Sculpting the hydrant', 0.1);
const { shape, smoothShape, min, max } = hydrant();
const sculpt = Object.assign(new THREE.Mesh(meshSDF(shape, { min, max, res: 190, aoRadius: 0.1, curv: 0.006 })), show);
sculpt.material = paint({ geometry: sculpt.geometry });
await say('Laying quads', 0.4);
const prop = Object.assign(new THREE.Mesh(quadMesh(smoothShape, { min, max, cell: 0.021 })), show);
unwrap(prop, { size: 1024, padding: 5 });
const maps = await bakeMaps(sculpt, prop, {
  size: 1024,
  cage: 0.014,
  progress: (k) => say('Baking normal, AO and curvature', 0.45 + k * 0.35)
});
prop.material = paint({ maps });
prop.name = 'hydrant';
stage.scene.add(sculpt, prop);

// --- The traveller, or your own file ---------------------------------------------------------------------------
await say('Loading the traveller', 0.85);
const people = await loadPeople(stage);
const person = people.create();
person.object.visible = false;
person.hidden = true;
const models = {
  hydrant: { root: prop, maps, size: 1024 },
  source: { root: sculpt, size: 0 },
  traveller: { root: person.object, person, size: 1024 }
};
async function open(file) {
  const root = (await new GLTFLoader().parseAsync(await file.arrayBuffer(), '')).scene;
  const box = new THREE.Box3().setFromObject(root);
  const s = box.getSize(new THREE.Vector3());
  const k = Math.max(s.x, s.y, s.z) > 30 || Math.max(s.x, s.y, s.z) < 0.05 ? 1.6 / Math.max(s.x, s.y, s.z) : 1; // centimetres or millimetres
  root.scale.multiplyScalar(k);
  box.setFromObject(root);
  root.position.sub(box.getCenter(new THREE.Vector3()).setY(box.min.y));
  let skinned = false;
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true;
    skinned ||= !!o.isSkinnedMesh;
  });
  if (skinned) dressCharacter(root);
  stage.scene.add(root);
  const map = [];
  root.traverse((o) => {
    if (o.isMesh && o.material.map) map.push(o.material.map.image?.width ?? 0);
  });
  models.file = { root, size: Math.max(0, ...map) || 1024 };
  if (!$('model').querySelector('[value=file]')) $('model').add(new Option('', 'file'));
  $('model').querySelector('[value=file]').text = file.name;
  pick('file');
}

// --- Panel -------------------------------------------------------------------------------------------------------
let now = null;
let view = VIEWS.includes(q.get('view')) ? q.get('view') : 'final';
function look(mode) {
  view = mode;
  const m = models[now];
  if (m.person) m.person.auto = mode !== 'wireframe'; // the lines are taken from the pose of this moment
  m.inspector.view(mode);
  for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.view === mode);
  sheet();
}
function sheet() {
  const m = models[now];
  const set = m.inspector.sets()[$('set').value || 0]?.material;
  const src = set?.userData.source ?? set ?? {};
  const own = { normal: src.normalMap, ao: src.aoMap, roughness: src.roughnessMap, albedo: src.map };
  m.inspector.sheet($('uv'), m.maps?.[view] ?? own[view] ?? null, set);
}
function pick(name) {
  for (const m of Object.values(models)) {
    m.root.visible = false;
    if (m.person) m.person.hidden = true;
  }
  const m = models[(now = name)];
  m.root.visible = true;
  if (m.person) m.person.hidden = false;
  m.inspector ??= createInspector(stage, m.root, { maps: m.maps, size: m.size });
  $('model').value = name;
  const box = new THREE.Box3();
  m.root.updateWorldMatrix(true, true);
  m.root.traverse((o) => {
    if (o.isMesh && o.visible && !o.userData.wire) box.expandByObject(o);
  });
  if (m.person) box.set(new THREE.Vector3(-0.3, 0, -0.3), new THREE.Vector3(0.3, 1.82, 0.3));
  const c = box.getCenter(new THREE.Vector3());
  const r = box.getSize(new THREE.Vector3()).length() / 2;
  orbit.target.copy(c);
  stage.camera.position.copy(c).add(new THREE.Vector3(0.42, 0.22, 1).normalize().multiplyScalar(r * 4.3));
  const sets = m.inspector.sets();
  $('set').replaceChildren(...sets.map((s, i) => new Option('UV: ' + s.name, i)));
  $('set').hidden = sets.length < 2;
  const n = m.inspector.report();
  const facts = [
    ['Triangles', n.triangles.toLocaleString('en')],
    ['Vertices', n.vertices.toLocaleString('en')],
    ['Quads', n.quads + ' %'],
    ['UV islands', n.islands || 'none'],
    ['Texels per cm', m.size && n.islands ? [...new Set(n.texelsPerCm)].join(' to ') : 'none'],
    ['UV area used', n.islands ? n.uvUse + ' %' : 'none'],
    ['Stretched faces', n.islands ? n.stretched + ' %' : 'none']
  ];
  $('facts').innerHTML = facts.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  look(view);
  stage.cut();
}
for (const v of VIEWS) {
  const b = document.createElement('button');
  b.textContent = { ao: 'Ambient occlusion', checker: 'UV checker' }[v] ?? v[0].toUpperCase() + v.slice(1);
  b.dataset.view = v;
  b.onclick = () => look(v);
  $('views').append(b);
}
$('set').onchange = sheet;
$('model').onchange = (e) => pick(e.target.value);
$('sun').oninput = (e) => light(+e.target.value);
$('save').onclick = async () => {
  $('save').disabled = true;
  look('final');
  await exportGLB(stage, models[now].root, now + '.glb');
  $('save').disabled = false;
};
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (/\.(glb|gltf)$/i.test(f?.name)) open(f);
});

pick(models[q.get('model')] ? q.get('model') : 'hydrant');
const tick = () => orbit.update();
if (q.has('capture'))
  window.__game = {
    stage,
    models,
    pick,
    look,
    orbit,
    exportGLB,
    tick: (dt) => {
      tick();
      stage.render(dt);
    }
  }; // for scripts/capture.mjs
else {
  await say('Compiling shaders', 0.95);
  await stage.warmup();
  stage.run(tick);
}
for (const id of ['left', 'right']) $(id).hidden = false;
$('info').remove();
$('scene').classList.add('ready');
