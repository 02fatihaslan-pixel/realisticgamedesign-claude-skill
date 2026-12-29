#!/usr/bin/env node
/*
Packs a game folder into one HTML file that opens with a double click.

  node single-file.mjs <game folder> <output.html>

Local modules move into the import map; files named as new URL('...', import.meta.url), such as models and sounds, are
embedded too. three.js still comes from the CDN, so the first start needs the internet.
*/
import fs from 'node:fs';
import path from 'node:path';

const [folder, output] = process.argv.slice(2);
if (!folder || !output) {
  console.error('Usage: node single-file.mjs <game folder> <output.html>');
  process.exit(1);
}
const root = fs.realpathSync(folder);
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const entry = html.match(/<script type="module" src="([^"]+)"><\/script>/);
const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
if (!entry || !map) {
  console.error('index.html needs an import map and <script type="module" src="...">');
  process.exit(1);
}
const imports = JSON.parse(map[1]).imports;
const names = new Map();
const own = Object.entries(imports).filter(([, to]) => to.startsWith('.')); // folders of the game itself, such as "kit/"
for (const [key] of own) delete imports[key];
const mapped = (name) => {
  const hit = own.find(([key]) => name === key || (key.endsWith('/') && name.startsWith(key)));
  return hit && path.resolve(root, hit[1] + name.slice(hit[0].length));
};
const TYPES = {
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.hdr': 'image/vnd.radiance',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.json': 'application/json'
};
let files = 0;

function pack(file) {
  const dir = path.dirname(file);
  return fs
    .readFileSync(file, 'utf8')
    .replace(/new URL\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url\s*\)/g, (all, _, name) => {
      const p = path.resolve(dir, name);
      if (!fs.existsSync(p)) return all;
      files++;
      return `new URL("data:${TYPES[path.extname(p)] || 'application/octet-stream'};base64,${fs.readFileSync(p).toString('base64')}")`;
    })
    .replace(/((?:from|import)\s*\(?\s*)(['"])([^'"\s]+)\2/g, (all, word, mark, name) => {
      const at = name.startsWith('.') ? path.resolve(dir, name) : mapped(name);
      if (!at) return all;
      const p = fs.realpathSync(at);
      if (!names.has(p)) {
        names.set(p, `game/${names.size}-${path.basename(p)}`);
        imports[names.get(p)] = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(pack(p));
      }
      return word + mark + names.get(p) + mark;
    });
}
const main = pack(path.resolve(root, entry[1])).replaceAll('</script', '<\\/script');
html = html
  .replace(map[0], () => `<script type="importmap">${JSON.stringify({ imports })}</script>`)
  .replace(entry[0], () => `<script type="module">\n${main}\n</script>`);
fs.writeFileSync(output, html);
console.log(`${output}  ${(fs.statSync(output).size / 1024).toFixed(0)} KB, ${names.size} modules and ${files} other files embedded`);
