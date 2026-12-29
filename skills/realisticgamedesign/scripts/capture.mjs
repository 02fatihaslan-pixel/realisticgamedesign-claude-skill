#!/usr/bin/env node
/*
Takes pictures of a browser game and prints console errors and draw statistics, so you can look at what you built.

  node capture.mjs <folder> <output prefix> [options] -- "name|js" "name|js" ...

  --w 960 --h 540      size of the picture
  --n 16               frames to draw before each picture (temporal upscaling needs about 12 to settle)
  --quality medium     low, medium, high, ultra
  --query "scene=a"    extra query string
  --gl                 WebGL 2 instead of WebGPU
  --gpu                use the real graphics card (default: software rendering, which works everywhere)
  --root ../..         folder to serve, when the page loads files from outside its own folder

The js runs with S = window.__game, for example:  "dusk|S.stage.setTime(18.2)"  "low|S.stage.camera.position.set(0,1,3)"
The page must set window.__game = { stage, tick(dt) } when its address contains ?capture; main.js of the kit does.

Needs: npm i playwright    (and: npx playwright install chromium, if there is no Chrome)
Without access to the CDN: npm i three@0.187.0 in the project; requests to jsDelivr are then answered from node_modules.
*/
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

function playwright() {
  const places = [process.cwd() + '/', import.meta.url];
  try {
    places.push(execSync('npm root -g').toString().trim() + '/');
  } catch {
    /* no npm */
  }
  for (const p of places) {
    try {
      return createRequire(p)('playwright');
    } catch {
      /* next place */
    }
  }
  console.error('playwright is missing: npm i playwright');
  process.exit(1);
}

const args = process.argv.slice(2);
const cut = args.indexOf('--');
const opt = cut < 0 ? args : args.slice(0, cut);
const shots = cut < 0 ? ['picture|'] : args.slice(cut + 1);
if (opt.length < 2) {
  console.error('Usage: node capture.mjs <folder> <output prefix> [options] -- "name|js" ...');
  process.exit(1);
}
const get = (name, fallback) => (opt.includes(name) ? opt[opt.indexOf(name) + 1] : fallback);
const folder = path.resolve(opt[0]);
const root = path.resolve(get('--root', folder));
const address = path
  .relative(root, folder)
  .split(path.sep)
  .filter(Boolean)
  .map((d) => encodeURIComponent(d) + '/')
  .join('');
if (address.startsWith('..')) {
  console.error('--root must contain the folder');
  process.exit(1);
}
const gl = opt.includes('--gl');
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm'
};

const server = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep)) p += 'index.html';
  fs.readFile(p, (e, data) => {
    r.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    r.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const flags = ['--ignore-gpu-blocklist'];
if (!opt.includes('--gpu')) {
  flags.push('--enable-unsafe-swiftshader', '--use-angle=swiftshader');
  if (!gl)
    flags.push('--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan,WebGPU', '--use-vulkan=swiftshader');
}
const chrome = [
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
].find((p) => fs.existsSync(p));
const browser = await playwright().chromium.launch({ headless: true, args: flags, ...(chrome ? { executablePath: chrome } : {}) });
const page = await browser.newPage({ viewport: { width: +get('--w', 960), height: +get('--h', 540) } });

// A local copy of a package answers for the CDN when it has the same version
const stores = [];
for (let d of [process.cwd(), root])
  for (; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'node_modules'))) stores.push(path.join(d, 'node_modules'));
    if (d === path.dirname(d)) break;
  }
await page.route('https://cdn.jsdelivr.net/npm/**', (r) => {
  const m = new URL(r.request().url()).pathname.match(/^\/npm\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.+)$/);
  const hit =
    m &&
    stores
      .map((d) => path.join(d, m[1]))
      .find((d) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(d, 'package.json'))).version === m[2];
        } catch {
          return false;
        }
      });
  if (!hit) return r.continue();
  return r.fulfill({
    status: 200,
    contentType: 'text/javascript',
    headers: { 'access-control-allow-origin': '*' },
    body: fs.readFileSync(path.join(hit, m[3]))
  });
});

let bad = 0;
const seen = new Set();
page.on('console', (m) => {
  const text = m.text();
  if (!['error', 'warning'].includes(m.type()) || /ReadPixels|favicon/.test(text)) return;
  const key = text.slice(0, 70);
  if (seen.has(key) || seen.size > 11) return;
  seen.add(key);
  if (m.type() === 'error') bad++;
  console.log(`[${m.type()}]`, text.slice(0, 700));
});
let stop;
const crash = new Promise((_, no) => (stop = no));
crash.catch(() => {});
page.on('pageerror', (e) => {
  bad++;
  console.log('[page error]', String(e.stack || e).slice(0, 900));
  stop(e);
});

try {
  await page.goto(
    `http://127.0.0.1:${server.address().port}/${address}?capture&quality=${get('--quality', 'medium')}${gl ? '&gl' : ''}&${get('--query', '')}`
  );
  await Promise.race([crash, page.waitForFunction(() => window.__game, undefined, { timeout: 180000 })]);
  for (const shot of shots) {
    const i = shot.indexOf('|');
    const name = i < 0 ? shot : shot.slice(0, i);
    const start = Date.now();
    const info = await page.evaluate(
      async ([js, frames]) => {
        const S = window.__game;
        S.stage.adaptive = false;
        await new Function('S', `return (async()=>{${js}})()`)(S);
        for (let k = 0; k < frames; k++) {
          S.tick(1 / 60);
          await S.stage.done?.();
          await new Promise((r) => requestAnimationFrame(r)); // three.js counts frames here; without it nothing has a last frame
        }
        const I = S.stage.renderer.info.render;
        return I.triangles ? `${(I.triangles / 1e6).toFixed(2)}M triangles, ${I.drawCalls ?? I.calls} draws` : '';
      },
      [i < 0 ? '' : shot.slice(i + 1), +get('--n', 16)]
    );
    const file = `${opt[1]}${name}.png`;
    await page.screenshot({ path: file, timeout: 180000 });
    console.log(file, info, `(${((Date.now() - start) / 1000).toFixed(0)} s)`);
  }
} catch (e) {
  bad++;
  console.log('No picture:', String(e.message || e).slice(0, 300));
}
await browser.close();
server.close();
process.exit(bad ? 1 : 0);
