// Sound without files: filtered noise for wind, river and rain, short bursts for steps and hits.
// Create it after the first click; browsers do not allow sound before that.
import { env, clamp } from './env.js';

export function createSound() {
  const C = new (window.AudioContext || window.webkitAudioContext)(),
    out = C.createGain();
  out.gain.value = 0.6;
  const lim = C.createDynamicsCompressor();
  out.connect(lim);
  lim.connect(C.destination);
  const N = C.sampleRate * 4,
    buf = C.createBuffer(1, N, C.sampleRate),
    d = buf.getChannelData(0);
  let a = 0,
    b = 0,
    c = 0;
  for (let i = 0; i < N; i++) {
    const w = Math.random() * 2 - 1;
    a = 0.997 * a + w * 0.03;
    b = 0.96 * b + w * 0.1;
    c = 0.6 * c + w * 0.3;
    d[i] = (a * 1.6 + b * 0.7 + c * 0.5) * 0.5;
  } // close to pink noise
  const layer = (type, f, q) => {
    const s = C.createBufferSource(),
      k = C.createBiquadFilter(),
      g = C.createGain();
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = 0.9 + Math.random() * 0.2;
    k.type = type;
    k.frequency.value = f;
    k.Q.value = q;
    g.gain.value = 0;
    s.connect(k);
    k.connect(g);
    g.connect(out);
    s.start(0, Math.random() * 3);
    return { g: g.gain, f: k.frequency };
  };
  const wind = layer('bandpass', 320, 0.6),
    hiss = layer('highpass', 2600, 0.3),
    river = layer('bandpass', 620, 0.5),
    rain = layer('highpass', 1500, 0.2);
  let T = 0;
  const hit = (f, q, vol, len, type = 'bandpass', to = out) => {
    const s = C.createBufferSource(),
      k = C.createBiquadFilter(),
      g = C.createGain(),
      t = C.currentTime;
    s.buffer = buf;
    k.type = type;
    k.frequency.value = f;
    k.Q.value = q;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(k);
    k.connect(g);
    g.connect(to);
    s.start(t, Math.random() * 3, len + 0.05);
  };
  const tone = (from, to, vol, len, type = 'sine', out2 = out) => {
    const o = C.createOscillator(),
      g = C.createGain(),
      t = C.currentTime;
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    o.connect(g);
    g.connect(out2);
    o.start(t);
    o.stop(t + len + 0.05);
  };
  // Every sound is built from a hit of noise and a falling tone, so nothing has to be downloaded
  const SFX = {
    thud: (v, d) => {
      hit(150, 0.7, v * 1.6, 0.22, 'lowpass', d);
      tone(110, 42, v * 0.8, 0.2, 'sine', d);
    },
    clink: (v, d) => {
      tone(2300 + Math.random() * 500, 1900, v * 0.25, 0.35, 'triangle', d);
      tone(3700, 3300, v * 0.12, 0.22, 'sine', d);
      hit(5200, 2, v * 0.3, 0.05, 'bandpass', d);
    },
    crack: (v, d) => {
      hit(1700, 0.8, v * 1.2, 0.07, 'bandpass', d);
      hit(420, 0.9, v, 0.16, 'bandpass', d);
    },
    whoosh: (v, d) => hit(700, 0.8, v * 0.9, 0.28, 'bandpass', d),
    splash: (v, d) => {
      hit(1100, 0.4, v, 0.42, 'bandpass', d);
      hit(3200, 0.4, v * 0.4, 0.3, 'highpass', d);
    },
    ignite: (v, d) => {
      hit(900, 0.6, v, 0.5, 'bandpass', d);
      hit(180, 1, v, 0.35, 'bandpass', d);
      tone(180, 340, v * 0.15, 0.4, 'triangle', d);
    },
    pickup: (v, d) => {
      tone(660, 990, v * 0.3, 0.12, 'triangle', d);
      setTimeout(() => tone(990, 1480, v * 0.28, 0.18, 'triangle', d), 70);
    },
    boom: (v, d) => {
      hit(90, 0.5, v * 2.4, 1.3, 'lowpass', d);
      tone(72, 24, v * 1.4, 0.9, 'sine', d);
      hit(900, 0.4, v * 0.8, 0.25, 'bandpass', d);
    },
    click: (v, d) => tone(1400, 900, v * 0.18, 0.05, 'square', d),
    jump: (v, d) => hit(420, 0.9, v * 0.5, 0.12, 'bandpass', d)
  };
  const at = (p, cam) => {
    // left/right and distance, as heard from the camera
    const g = C.createGain(),
      s = C.createStereoPanner?.();
    if (!p || !cam) {
      g.connect(out);
      return g;
    }
    const e = cam.matrixWorld.elements,
      dx = p.x - e[12],
      dy = p.y - e[13],
      dz = p.z - e[14],
      d = Math.hypot(dx, dy, dz) || 1;
    g.gain.value = 1 / (1 + d * 0.12);
    if (s) {
      s.pan.value = clamp((dx * e[0] + dy * e[1] + dz * e[2]) / d, -1, 1) * 0.8;
      g.connect(s);
      s.connect(out);
    } else g.connect(out);
    return g;
  };
  return {
    context: C,
    hit,
    tone,
    names: Object.keys(SFX),
    get volume() {
      return out.gain.value;
    },
    set volume(v) {
      out.gain.value = v;
    },
    /** name: thud clink crack whoosh splash ignite pickup boom click jump. Give position and camera to place it in the world. */
    play(name, { volume = 0.6, position = null, camera = null } = {}) {
      SFX[name]?.(volume, at(position, camera));
    },
    step(surface = 'grass', speed = 2.6) {
      const v = clamp(speed / 5) * 0.5 + 0.18,
        r = 0.9 + Math.random() * 0.2; // no two steps sound alike
      if (surface === 'wood') {
        hit(190 * r, 2.2, v * 1.5, 0.11);
        hit(900 * r, 1, v * 0.3, 0.05);
      } else if (surface === 'sand' || surface === 'snow') hit(1300 * r, 0.5, v * 0.8, 0.16);
      else if (surface === 'stone') {
        hit(2600 * r, 0.9, v * 0.5, 0.05);
        hit(320 * r, 1.2, v * 0.9, 0.07);
      } else if (surface === 'water') {
        hit(1000 * r, 0.5, v, 0.26);
        hit(2800 * r, 0.4, v * 0.4, 0.2, 'highpass');
      } else {
        hit(2300 * r, 0.5, v * 0.5, 0.14, 'highpass');
        hit(240 * r, 0.8, v * 0.8, 0.09);
      }
    },
    /** near: distance to water (m). rainAmount: 0-1. */
    update(dt, { near = 99, rainAmount = 0 } = {}) {
      T += dt;
      const t = C.currentTime + 0.1,
        w = env.windStrength.value,
        g = 0.6 + 0.4 * Math.sin(T * 0.5) * Math.sin(T * 0.23 + 1);
      wind.g.linearRampToValueAtTime(w * g * 0.5, t);
      wind.f.linearRampToValueAtTime(240 + 260 * w * g, t);
      hiss.g.linearRampToValueAtTime(w * g * 0.05, t);
      river.g.linearRampToValueAtTime(0.55 * clamp(1 - near / 34) ** 1.7, t);
      rain.g.linearRampToValueAtTime(rainAmount * 0.3, t);
    }
  };
}
