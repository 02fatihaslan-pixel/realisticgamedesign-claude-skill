// Three finished models made of distance fields: use them, or read them as a lesson. Each returns { shape, smoothShape, min, max }:
//   const p = stoneLantern();
//   const geometry = meshSDF(p.shape, { min: p.min, max: p.max, res: 76, aoRadius: 0.2 });
// shape has the wear, smoothShape is the clean form that quadMesh() turns into the light mesh for a bake.
// Metres; everything stands on y = 0, the lamp hangs from it.
import {
  at,
  around,
  bound,
  box,
  cone,
  cut,
  cylinder,
  ellipsoid,
  erode,
  intersect,
  plane,
  rotX,
  rotZ,
  smooth,
  sphere,
  torus,
  union
} from './sdf.js';

const hex = (r, h, e = 0.004) => {
  // a nut: a cylinder cut by six planes
  let f = cylinder(r * 1.12, h, e);
  for (let i = 0; i < 6; i++) f = intersect(f, plane(Math.cos((i * Math.PI) / 3), 0, Math.sin((i * Math.PI) / 3), r), e);
  return f;
};
const bolt = (r) => smooth(0.004, hex(r, r * 1.1), at(cylinder(r * 1.45, r * 0.25, 0.002), 0, -r * 0.6, 0));
const flange = (r, h, bolts, br) =>
  union(
    cylinder(r, h, 0.006),
    at(around(bolt(br), bolts, r * 0.84), 0, h / 2 + br * 0.5, 0),
    at(around(bolt(br), bolts, r * 0.84), 0, -h / 2 - br * 0.5, 0)
  );

/** A fire hydrant, 0.77 m. Machined parts: nuts, bolts, flanges, caps with ribs, each built once and set in place with at() and around(). */
export function hydrant() {
  const barrel = smooth(
    0.02,
    at(cone(0.118, 0.108, 0.5, 0.01), 0, 0.29, 0),
    at(torus(0.108, 0.012), 0, 0.16, 0),
    at(torus(0.106, 0.009), 0, 0.42, 0)
  );
  const collar = bound(at(flange(0.158, 0.026, 8, 0.0125), 0, 0.565, 0), 0, 0.565, 0, 0.18);
  const foot = bound(union(at(flange(0.178, 0.03, 8, 0.0145), 0, 0.055, 0), at(cylinder(0.125, 0.06, 0.004), 0, 0.02, 0)), 0, 0.04, 0, 0.2);
  const dome = smooth(
    0.012,
    intersect(at(ellipsoid(0.128, 0.13, 0.128), 0, 0.585, 0), plane(0, -1, 0, -0.57), 0.004),
    at(cylinder(0.045, 0.03, 0.006), 0, 0.715, 0)
  );
  const ribs = at(around(at(box(0.012, 0.12, 0.012, 0.005), 0, 0, 0), 10, 0.1), 0, 0.62, 0);
  const crest = bound(at(hex(0.021, 0.045), 0, 0.748, 0), 0, 0.748, 0, 0.04);
  const cap = (r, l) =>
    union(
      at(cylinder(r * 0.8, l, 0.004), 0, l / 2, 0),
      at(cylinder(r * 1.12, 0.03, 0.005), 0, l * 0.42, 0),
      at(union(cylinder(r, 0.05, 0.007), at(around(box(0.011, 0.05, 0.011, 0.004), 12, r), 0, 0, 0)), 0, l, 0),
      at(hex(r * 0.34, 0.035), 0, l + 0.04, 0)
    );
  const side = bound(at(rotZ(cap(0.052, 0.09), -Math.PI / 2), 0.09, 0.47, 0), 0.165, 0.47, 0, 0.1);
  const other = bound(at(rotZ(cap(0.052, 0.09), Math.PI / 2), -0.09, 0.47, 0), -0.165, 0.47, 0, 0.1);
  const front = bound(at(rotX(cap(0.074, 0.085), Math.PI / 2), 0, 0.455, 0.09), 0, 0.455, 0.16, 0.12);
  const all = union(smooth(0.018, barrel, smooth(0.01, dome, ribs)), collar, foot, crest, side, other, front);
  return { shape: erode(all, 0.0013, 34, 5), smoothShape: all, min: [-0.27, -0.03, -0.2], max: [0.27, 0.8, 0.28] };
}

/** A Japanese garden lantern, 1.8 m, carved and weathered: stacked slabs, a fire box hollowed out from both sides, a roof, a knob. */
export function stoneLantern() {
  const hollow = union(
    at(box(0.2, 0.25, 0.7, 0.01), 0, 1.21, 0),
    at(box(0.7, 0.25, 0.2, 0.01), 0, 1.21, 0),
    at(box(0.27, 0.3, 0.27, 0.02), 0, 1.21, 0)
  );
  const all = union(
    at(box(0.64, 0.18, 0.64, 0.03), 0, 0.06, 0),
    at(box(0.46, 0.12, 0.46, 0.025), 0, 0.2, 0),
    at(cylinder(0.12, 0.74, 0.02), 0, 0.6, 0),
    at(box(0.5, 0.09, 0.5, 0.02), 0, 1, 0),
    cut(at(box(0.38, 0.38, 0.38, 0.02), 0, 1.22, 0), hollow, 0.012),
    at(cone(0.46, 0.08, 0.27, 0.02), 0, 1.53, 0),
    at(sphere(0.08), 0, 1.72, 0)
  );
  return { shape: erode(all, 0.008, 7), smoothShape: all, min: [-0.5, -0.06, -0.5], max: [0.5, 1.84, 0.5], flame: [0, 1.22, 0] };
}

/** An oil lamp to carry, 0.28 m, its ring at y = 0: foot, four bars, a hood. The flame is a small glowing ball at `flame`. */
export function handLamp() {
  const all = union(
    at(cylinder(0.062, 0.035, 0.01), 0, -0.262, 0),
    around(at(box(0.009, 0.17, 0.009, 0.003), 0.054, -0.16, 0), 4, 0),
    at(cone(0.066, 0.02, 0.05, 0.006), 0, -0.05, 0),
    at(rotX(torus(0.032, 0.005), Math.PI / 2), 0, -0.004, 0)
  );
  return { shape: all, smoothShape: all, min: [-0.09, -0.3, -0.09], max: [0.09, 0.05, 0.09], flame: [0, -0.17, 0] };
}
