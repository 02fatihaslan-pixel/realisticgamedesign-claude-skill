// What an AI usually writes when asked for "a realistic village": boxes, cones and flat colours.
// Nothing here is tuned for the upgrade; enrich() has to cope with it as it is.
import * as THREE from 'three/webgpu';

export function buildVillage() {
  const g = new THREE.Group(),
    mat = (color, more = {}) => new THREE.MeshStandardMaterial({ color, ...more });
  const add = (geo, m, x, y, z, parent = g, name = '') => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.name = name;
    parent.add(o);
    return o;
  };
  const wall = mat(0xd9cbb0),
    roof = mat(0x8a3b2a),
    wood = mat(0x7a5230),
    dark = mat(0x4a3220),
    pane = mat(0x9fd0ee, { roughness: 0.1 }),
    stone = mat(0x8d8d88, { flatShading: true }),
    leaf = mat(0x4c8a35, { flatShading: true }),
    pine = mat(0x2f6b36, { flatShading: true }),
    metal = mat(0x8c9196, { metalness: 0.8, roughness: 0.4 });

  const house = (x, z, turn, w = 6, d = 5) => {
    const h = new THREE.Group();
    h.position.set(x, 0, z);
    h.rotation.y = turn;
    g.add(h);
    add(new THREE.BoxGeometry(w, 3.2, d), wall, 0, 1.6, 0, h);
    add(new THREE.BoxGeometry(w + 0.4, 0.4, d + 0.4), stone, 0, 0.2, 0, h);
    const r = add(new THREE.ConeGeometry(1, 2.4, 4), roof, 0, 4.4, 0, h);
    r.rotation.y = Math.PI / 4;
    r.scale.set((w + 1) * 0.72, 1, (d + 1) * 0.72);
    add(new THREE.BoxGeometry(1.1, 2.1, 0.15), dark, -1, 1.25, d / 2 + 0.05, h, 'door');
    for (const s of [1.4, -2.4]) {
      add(new THREE.BoxGeometry(0.95, 0.95, 0.12), pane, s, 1.9, d / 2 + 0.03, h, 'window');
      add(new THREE.BoxGeometry(1.2, 0.12, 0.24), dark, s, 1.36, d / 2 + 0.08, h);
    }
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.22, 3.2, 0.22), dark, (s * w) / 2, 1.6, d / 2, h);
    add(new THREE.BoxGeometry(w, 0.22, 0.22), dark, 0, 3.05, d / 2 + 0.02, h);
    add(new THREE.BoxGeometry(0.7, 1.9, 0.7), mat(0x9a5a44), w * 0.28, 4.9, -d * 0.18, h, 'chimney');
  };
  house(-6, -6, 0.35);
  house(6.5, -8, -0.4, 5, 4.6);
  house(1, -16, 0.05, 7, 5);

  const tree = (x, z, s = 1, cone = false) => {
    add(new THREE.CylinderGeometry(0.16 * s, 0.24 * s, 2.2 * s, 6), wood, x, 1.1 * s, z, g, 'trunk');
    if (cone) for (let i = 0; i < 3; i++) add(new THREE.ConeGeometry((1.5 - i * 0.36) * s, 1.7 * s, 7), pine, x, (2.3 + i * 0.95) * s, z);
    else {
      add(new THREE.IcosahedronGeometry(1.5 * s, 0), leaf, x, 3.2 * s, z);
      add(new THREE.IcosahedronGeometry(1.05 * s, 0), leaf, x + 0.8 * s, 2.7 * s, z + 0.4 * s);
    }
  };
  tree(-12, -3, 1.25);
  tree(-11, -11, 1.1, true);
  tree(12, -5, 1.2);
  tree(11, -14, 1.35, true);
  tree(-3, -20, 1.4);
  tree(7, -20, 1.2, true);
  tree(-14, -18, 1.5, true);
  tree(15, -12, 1.4);

  const well = new THREE.Group();
  well.position.set(0.2, 0, -1.5);
  g.add(well);
  add(new THREE.CylinderGeometry(1, 1.05, 0.95, 10, 1, true), stone, 0, 0.48, 0, well).material = mat(0x8d8d88, { side: THREE.DoubleSide });
  add(new THREE.CylinderGeometry(0.86, 0.86, 0.06, 10), mat(0x2b4a5c, { roughness: 0.1 }), 0, 0.5, 0, well);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.16, 2.2, 0.16), wood, s * 0.95, 1.1, 0, well);
  const lid = add(new THREE.ConeGeometry(1.5, 0.9, 4), roof, 0, 2.55, 0, well);
  lid.rotation.y = Math.PI / 4;
  const axle = add(new THREE.CylinderGeometry(0.07, 0.07, 1.9, 8), dark, 0, 1.75, 0, well);
  axle.rotation.z = Math.PI / 2;

  for (const [x, y, z, s, t] of [
    [3.4, 0.4, 0.4, 0.8, 0.3],
    [4.3, 0.35, 0.1, 0.7, -0.2],
    [3.8, 1.13, 0.3, 0.66, 0.7]
  ])
    add(new THREE.BoxGeometry(s, s, s), wood, x, y, z).rotation.y = t;
  for (const [x, z] of [
    [-3.6, 0.9],
    [-4.5, 0.5]
  ]) {
    add(new THREE.CylinderGeometry(0.38, 0.38, 1, 8), wood, x, 0.5, z, g, 'barrel');
    for (const y of [0.22, 0.78]) add(new THREE.CylinderGeometry(0.4, 0.4, 0.07, 8), metal, x, y, z);
  }
  for (const [x, z, s] of [
    [-7, 1.6, 0.7],
    [-6.1, 2.2, 0.4],
    [6.9, 0.6, 0.85],
    [9.6, -0.6, 0.5]
  ]) {
    const r = add(new THREE.DodecahedronGeometry(s, 0), stone, x, s * 0.45, z);
    r.rotation.set(x, z, s);
  }
  for (let i = 0; i < 7; i++) {
    add(new THREE.BoxGeometry(0.14, 1.1, 0.14), wood, 7 + i * 1.3, 0.55, 3.2 - i * 0.5);
    if (i < 6)
      for (const y of [0.45, 0.85]) {
        const b = add(new THREE.BoxGeometry(1.36, 0.1, 0.06), wood, 7.65 + i * 1.3, y, 2.95 - i * 0.5);
        b.rotation.y = 0.367;
      }
  }
  const post = add(new THREE.CylinderGeometry(0.05, 0.08, 2.9, 8), metal, -1.9, 1.45, 1.2);
  post.name = 'pole';
  add(new THREE.SphereGeometry(0.17, 8, 6), mat(0xffd9a0, { emissive: 0xff9a40, emissiveIntensity: 1.6 }), -1.9, 2.95, 1.2, g, 'lamp');
  const man = new THREE.Group(); // a villager, the way they usually look at first
  man.name = 'villager';
  g.add(man);
  const shirt = mat(0x3f6fb5),
    skin = mat(0xf0c8a0);
  add(new THREE.CapsuleGeometry(0.27, 0.62, 4, 8), shirt, 0, 0.98, 0, man, 'body');
  add(new THREE.SphereGeometry(0.21, 12, 8), skin, 0, 1.6, 0, man, 'head');
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.12, 0.55, 0.12), shirt, s * 0.34, 1.05, 0, man, 'arm');
    add(new THREE.BoxGeometry(0.17, 0.5, 0.2), dark, s * 0.12, 0.25, 0, man, 'leg');
  }
  return g;
}
