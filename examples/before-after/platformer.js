// The other thing an AI usually writes: a third person platformer made of boxes on a green plane,
// with an ambient light, a directional light and fog. adopt() takes the whole scene as it is.
import * as THREE from 'three/webgpu';

export function buildPlatformer() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 30, 110);
  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(12, 18, 8);
  scene.add(sun);

  const add = (geometry, color, x, y, z, name = '', parent = scene, more = {}) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, ...more }));
    mesh.position.set(x, y, z);
    mesh.name = name;
    parent.add(mesh);
    return mesh;
  };

  add(new THREE.PlaneGeometry(120, 120), 0x55aa44, 0, 0, 0, 'ground').rotation.x = -Math.PI / 2;

  const box = (w, h, d, color, x, z, name) => add(new THREE.BoxGeometry(w, h, d), color, x, h / 2, z, name);
  box(3, 1, 3, 0x996633, -4.6, -3, 'platform');
  box(3, 2, 3, 0x996633, -0.6, -6.5, 'platform');
  box(3, 3, 3, 0x996633, 4, -9, 'platform');
  box(2, 2.4, 2, 0xcc4433, 8, -4.5, 'block');
  box(4, 6, 4, 0x888888, -9, -12, 'tower');
  for (let i = 0; i < 5; i++) add(new THREE.CylinderGeometry(0.35, 0.35, 4, 8), 0xdddddd, -3 + i * 1.8, 2, -16, 'pillar');

  const tree = (x, z, s) => {
    add(new THREE.CylinderGeometry(0.2 * s, 0.25 * s, 2 * s, 6), 0x6b4423, x, s, z, 'trunk');
    add(new THREE.SphereGeometry(1.4 * s, 8, 6), 0x3f8f2f, x, 2.9 * s, z, 'treeTop');
  };
  tree(8, -14, 1.5);
  tree(12, -9, 1.2);
  tree(-13, -7, 1.4);
  tree(-14, -18, 1.8);
  tree(3, -21, 1.6);

  for (const [x, y, z] of [
    [-4.6, 1.9, -3],
    [-0.6, 2.9, -6.5],
    [4, 3.9, -9]
  ]) {
    add(new THREE.CylinderGeometry(0.35, 0.35, 0.08, 16), 0xffd700, x, y, z, 'coin', scene, {
      metalness: 0.8,
      roughness: 0.3
    }).rotation.set(Math.PI / 2, 0, 0.5);
  }

  const player = new THREE.Group();
  player.name = 'player';
  player.position.set(1.4, 0, 1.6);
  scene.add(player);
  add(new THREE.CapsuleGeometry(0.3, 0.6, 4, 8), 0x2255cc, 0, 0.95, 0, 'body', player);
  add(new THREE.SphereGeometry(0.24, 12, 8), 0xffcc99, 0, 1.65, 0, 'head', player);
  for (const s of [-1, 1]) {
    add(new THREE.CapsuleGeometry(0.08, 0.5, 4, 8), 0x2255cc, s * 0.36, 0.98, 0, 'arm', player).rotation.z = s * 0.25;
    add(new THREE.BoxGeometry(0.2, 0.4, 0.28), 0x222222, s * 0.15, 0.2, 0, 'leg', player);
  }
  return scene;
}
