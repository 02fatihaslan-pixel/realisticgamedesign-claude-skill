// The sky model of SkyMesh (Preetham: Rayleigh + Mie scattering) on the CPU. Sunlight colour, fog colour and
// exposure all come from here. When sky, light and fog share one source, nothing looks pasted in.
import * as THREE from 'three/webgpu';

const BR = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MC = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];

function extinction(y, p) {
  const z = Math.acos(Math.max(0, y));
  const inv = 1 / (Math.cos(z) + 0.15 * (93.885 - (z * 180) / Math.PI) ** -1.253);
  return BR.map((r, i) => {
    const bR = r * p.rayleigh,
      bM = 0.434 * (0.2 * p.turbidity * 1e-17) * MC[i] * p.mieCoefficient;
    return { bR, bM, F: Math.exp(-(bR * 8.4e3 + bM * 1.25e3) * inv) };
  });
}

const sunEnergy = (y) => 1000 * Math.max(0, 1 - Math.exp(-(1.6110731556870734 - Math.acos(Math.min(1, Math.max(-1, y)))) / 1.5));

/** Brightness of the sky in a direction (same as SkyMesh, before gain). */
export function skyRadiance(dir, sun, p) {
  const E = sunEnergy(sun.y),
    c = dir.dot(sun),
    g = p.mieDirectionalG;
  const phR = 0.05968310365946075 * (1 + (c * 0.5 + 0.5) ** 2);
  const phM = (0.07957747154594767 * (1 - g * g)) / (1 - 2 * g * c + g * g) ** 1.5;
  const low = Math.min(1, Math.max(0, (1 - sun.y) ** 5));
  return extinction(dir.y, p).map(({ bR, bM, F }, i) => {
    const s = (E * (bR * phR + bM * phM)) / (bR + bM);
    let L = (s * (1 - F)) ** 1.5;
    L *= 1 + (Math.sqrt(s * F) - 1) * low;
    return (L + 0.1 * F) * 0.04 + [0, 0.0003, 0.00075][i];
  });
}

/** Colour of sunlight that reaches the ground (brightest channel 1) and its relative strength (1 at the zenith). */
export function sunlight(sun, p) {
  const F = extinction(Math.max(sun.y, 0.012), p).map((e) => e.F);
  const top = extinction(1, p).map((e) => e.F);
  const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const m = Math.max(...F, 1e-6),
    day = Math.min(1, Math.max(0, (sun.y + 0.02) / 0.06));
  return {
    color: new THREE.Color(...F.map((v) => (v / m) ** 0.66)) /* the full formula stays blood red at the horizon */,
    strength: day * (lum(F) / lum(top)) ** 0.55
  };
}

/** Sky light on a horizontal surface / pi: how strong the ambient light is. */
export function skyAverage(sun, p, n = 48) {
  const out = [0, 0, 0],
    d = new THREE.Vector3();
  let w = 0;
  for (let i = 0; i < n; i++) {
    const y = (i + 0.5) / n,
      a = i * 2.399963,
      r = Math.sqrt(1 - y * y);
    d.set(Math.cos(a) * r, y, Math.sin(a) * r);
    const L = skyRadiance(d, sun, p);
    for (let k = 0; k < 3; k++) out[k] += L[k] * y;
    w += y;
  }
  return out.map((v) => v / w);
}
