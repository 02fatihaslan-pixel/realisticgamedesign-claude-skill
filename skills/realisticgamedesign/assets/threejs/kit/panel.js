// Tuning the look by eye: styles as buttons, every setting as a slider, and "Copy" for the line that belongs into the code or
// into the chat with the AI. Switch it on in any game: createPanel(stage), then F4. Take it out before you publish.
import { STYLES, resolveStyle } from './style.js';

/** group, from, to; a trailing true: this one builds the picture differently and needs a restart of the page */
// prettier-ignore
const LEVERS = {
  texture: ['surface', 0, 1.5], relief: ['surface', 0, 2], matte: ['surface', -0.6, 1], age: ['surface', 0, 2],
  hour: ['light', 0, 24], sun: ['light', 0, 2], sky: ['light', 0, 2], shafts: ['light', 0, 1.5], bands: ['light', 0, 4, true],
  haze: ['air', 0, 1], clouds: ['air', 0, 1], fog: ['air', 0, 1], wet: ['air', 0, 1],
  exposure: ['picture', 0.4, 2], contrast: ['picture', 0.6, 2], saturation: ['picture', 0, 2], bloom: ['picture', 0, 0.6], vignette: ['picture', 0, 1], grain: ['picture', 0, 0.1], blur: ['picture', 0, 1],
  outline: ['drawn', 0, 4, true], paint: ['drawn', 0, 2, true], pixel: ['drawn', 0, 480, true], head: ['drawn', 1, 1.4, true]
};
// prettier-ignore
const TEXT = {
  en: { title: 'Look', copy: 'Copy settings', copied: 'Copied', reset: 'Reset', surface: 'Surfaces', light: 'Light', air: 'Air and weather', picture: 'Picture', drawn: 'Drawn styles',
    realistic: 'Realistic', cinematic: 'Cinematic', painted: 'Painted', toon: 'Toon', dark: 'Dark', neon: 'Neon', retro: 'Retro',
    texture: 'Texture map', relief: 'Normal map', matte: 'Roughness', age: 'Wear and dirt', hour: 'Hour', sun: 'Direct light', sky: 'Ambient light', shafts: 'God rays', bands: 'Light in steps',
    haze: 'Haze', clouds: 'Clouds', fog: 'Fog', wet: 'Wetness', exposure: 'Exposure', contrast: 'Contrast', saturation: 'Colour', bloom: 'Bloom', vignette: 'Vignette', grain: 'Grain', blur: 'Motion blur',
    outline: 'Outlines', paint: 'Brush strokes', pixel: 'Pixel lines', head: 'Head size' },
  tr: { title: 'Görünüm', copy: 'Ayarları kopyala', copied: 'Kopyalandı', reset: 'Sıfırla', surface: 'Yüzeyler', light: 'Işık', air: 'Hava', picture: 'Görüntü', drawn: 'Çizim stilleri',
    realistic: 'Gerçekçi', cinematic: 'Sinematik', painted: 'El boyaması', toon: 'Toon', dark: 'Karanlık', neon: 'Neon', retro: 'Retro',
    texture: 'Texture map', relief: 'Normal map', matte: 'Roughness', age: 'Eskime ve kir', hour: 'Saat', sun: 'Doğrudan ışık', sky: 'Ortam ışığı', shafts: 'God rays', bands: 'Basamaklı ışık',
    haze: 'Pus', clouds: 'Bulut', fog: 'Sis', wet: 'Islaklık', exposure: 'Pozlama', contrast: 'Kontrast', saturation: 'Renk', bloom: 'Bloom', vignette: 'Vignette', grain: 'Film greni', blur: 'Motion blur',
    outline: 'Dış çizgi', paint: 'Fırça darbesi', pixel: 'Piksel satırı', head: 'Kafa boyu' }
};
const CSS = `
.look-panel{position:fixed;top:0;right:0;bottom:0;width:min(290px,86vw);overflow:auto;padding:16px 16px 22px;background:#121416ea;color:#e9e6df;font:14px/1.35 system-ui,sans-serif;z-index:50;box-shadow:-1px 0 0 #ffffff1c;user-select:none}
.look-panel[hidden]{display:none}
.look-panel h2{margin:0 0 10px;font-size:17px;font-weight:600}
.look-panel h3{margin:18px 0 6px;font-size:13px;font-weight:600;color:#f0c48a}
.look-panel nav{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.look-panel button{padding:7px 8px;border:1px solid #ffffff2e;border-radius:4px;background:none;color:inherit;font:inherit;cursor:pointer}
.look-panel button:hover,.look-panel button:focus-visible{border-color:#f0c48a}
.look-panel button[aria-pressed=true]{background:#f0c48a;border-color:#f0c48a;color:#16130e}
.look-panel label{display:grid;grid-template-columns:1fr auto;gap:0 8px;margin:7px 0}
.look-panel output{font-variant-numeric:tabular-nums;opacity:.75}
.look-panel input{grid-column:1/3;width:100%;margin:2px 0 0;accent-color:#f0c48a}
.look-panel footer{display:flex;gap:6px;margin-top:20px}`;

/** Style and own numbers from the address: ?style=toon&look={"outline":2}. The panel uses it to restart the page. */
export function styleFromURL(fallback = 'realistic') {
  const q = new URLSearchParams(location.search);
  let own = {};
  try {
    own = JSON.parse(q.get('look') || '{}');
  } catch {
    /* somebody edited the address by hand */
  }
  return { base: STYLES[q.get('style')] ? q.get('style') : fallback, ...own };
}

export function createPanel(stage, { open = false, lang = navigator.language, key = 'F4' } = {}) {
  const T = /^tr/i.test(lang) ? TEXT.tr : TEXT.en,
    { base } = stage.look,
    original = resolveStyle(base),
    root = document.createElement('aside');
  const css = document.createElement('style');
  css.textContent = CSS;
  root.className = 'look-panel';
  root.hidden = !open;
  root.append(css);
  const el = (tag, text, parent = root) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    parent.append(e);
    return e;
  };
  /** Only what differs from the style: short to read, and it still profits when the style gets better. */
  const changed = () =>
    Object.fromEntries(
      Object.keys(LEVERS)
        .filter((k) => Math.abs(stage.look[k] - original[k]) > 1e-3)
        .map((k) => [k, +stage.look[k].toFixed(3)])
    );
  const restart = (style, own) => {
    const q = new URLSearchParams(location.search);
    q.set('style', style);
    if (own && Object.keys(own).length) q.set('look', JSON.stringify(own));
    else q.delete('look');
    location.search = q;
  };
  const code = () => {
    const own = changed();
    return Object.keys(own).length
      ? `style: ${JSON.stringify({ base, ...own })
          .replace(/"(\w+)":/g, ' $1: ')
          .replace(/"/g, "'")
          .replace('}', ' }')}`
      : `style: '${base}'`;
  };

  el('h2', T.title);
  const nav = el('nav');
  for (const name of Object.keys(STYLES)) {
    const b = el('button', T[name], nav);
    b.setAttribute('aria-pressed', name === base);
    b.onclick = () => restart(name);
  }
  let group = '';
  for (const [name, [g, from, to, again]] of Object.entries(LEVERS)) {
    if (g !== group) el('h3', T[(group = g)]);
    const label = el('label', T[name]),
      out = el('output', '', label),
      input = el('input', '', label);
    input.type = 'range';
    input.min = from;
    input.max = to;
    input.step = to > 100 ? 20 : name === 'bands' ? 1 : (to - from) / 100;
    input.value = stage.look[name];
    const show = () => {
      out.textContent = +(+input.value).toFixed(to > 10 ? 1 : 2);
    };
    show();
    input.oninput = () => {
      show();
      if (!again) stage.restyle({ [name]: +input.value });
    };
    if (again) input.onchange = () => restart(base, { ...changed(), [name]: +input.value });
  }
  const foot = el('footer'),
    copy = el('button', T.copy, foot),
    reset = el('button', T.reset, foot);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code());
      copy.textContent = T.copied;
    } catch {
      copy.textContent = code(); // no permission: at least it can be read
    }
    setTimeout(() => (copy.textContent = T.copy), 1800);
  };
  reset.onclick = () => restart(base);
  for (const e of ['pointerdown', 'click', 'wheel']) root.addEventListener(e, (v) => v.stopPropagation());
  document.body.append(root);
  addEventListener('keydown', (e) => {
    if (e.code !== key) return;
    e.preventDefault();
    root.hidden = !root.hidden;
    if (!root.hidden) document.exitPointerLock?.();
  });
  return { root, code, changed };
}
