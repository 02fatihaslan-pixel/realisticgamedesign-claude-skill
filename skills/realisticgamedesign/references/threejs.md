# The three.js kit

`assets/threejs/` is a running scene: river valley, forest, grass, and a hero who walks, runs and jumps, seen from behind (V: through his eyes).
`assets/threejs/interior/` is the second starter: an abandoned metro platform in first person, with a flashlight, a flickering lamp and somebody at the end of it.
Copy the folder into the project, change the `main.js` that is closer to your game, delete the rest. You need not read the modules; the
signatures below are enough. Open a module only to change it.

Contents: [Ground rules](#ground-rules) · [Stage](#stage) · [Indoors](#indoors) · [Materials and models](#materials-and-models) · [World](#world) · [Life and motion](#life-and-motion) · [Pitfalls](#pitfalls) · [Pictures and packing](#pictures-and-packing)

## Ground rules

- **Version `three@0.187.0`**, `WebGPURenderer` with TSL; falls back to WebGL 2 by itself. Do not raise it casually: r188 removed the SSR, SSAO and GTAO passes for WebGL and three.js changes every month. After an upgrade, test the whole scene.
- **1 unit = 1 metre.** Sun about 4, ambient about 1, emission 3-9, point lights 5-20 with a range of 10-16 m belong to this scale.
- **Order in a frame:** your game step, then `stage.render(dt)`. `stage.run(tick)` does both.
- Existing game with boxes and capsules: models.md. People: characters.md. Slow: performance.md.

## Stage

```js
const stage = await createStage({ parent, quality: 'auto', style: 'realistic', fov: 55, haze: .3, clouds: .4, fog: .3, shafts: .5, blur: .5, bloom: .1, ssr: false, worldSize: 600, targetFps: 60 });
stage.setTime(17, { haze: .3, clouds: .4, fog: .35 });  // hour 0-24: light, fog, ambient and exposure move together
stage.set({ elevation: 20, azimuth: 60 });              // the sun by hand
stage.restyle({ texture: .5, relief: .4, saturation: 1.2 });  // the look, live: every control is in styles.md
stage.glow(light, 1);                                    // fog lights up around a lamp
stage.setShafts(.5); stage.cut();                        // god rays; forget old frames after a teleport
await stage.warmup(); stage.run((dt, real) => { ... });  // compile everything behind the loading screen, then start
stage.report(); stage.overlay();                         // numbers for judging speed, also on F3
```

Also `.scene .camera .renderer .sun .quality .gpu .fps .timeScale`, hooks `.onFrame(f) .onView(f) .onAfter(f) .onLight(f)`.
Quality `low | medium | high | ultra | auto`; auto reads the name of the graphics chip. `ssr: true` only for wet or polished ground. `style`: `realistic cinematic painted toon dark neon retro` or `{ base: 'toon', outline: 2 }`; whatever else you give wins over the style. `createPanel(stage)` from `panel.js`: F4 shows all controls as sliders.

Uniforms in `env.js`, for your own shaders so that wind, rain and style are the same everywhere: `env.time sunDir sunColor skyColor wind windStrength wet player center texture relief matte age`.

## Indoors

```js
stage.indoors({ level: .045, ambient: 0xa9bccb, floor: 0x6b6256, fog: .42, wet: .5, exposure: 1.2 });  // no sky, no sun: a faint ambient and your lamps
stage.indoors({ sun: 1, level: .25 }); stage.setTime(16);                                             // a room with windows: daylight falls through the holes in the wall
const torch = createTorch(stage, { power: 18, angle: .44, beam: 1 }); torch.toggle(); torch.contact = .4;   // flashlight that lags behind the hand; contact < 1 flickers
new THREE.Mesh(sweep([[2, 0], [2, 2.2], [1.4, 2.9], [-1.4, 2.9], [-2, 2.2], [-2, 0]], 0, -30), surface('plaster'));   // a corridor: one outline pulled along z
```
`level` is what is left when every lamp is off: 0.02 black cellar, 0.05 night, 0.1 dim, 0.5 office by day. Without a sun the shadow cascades cost nothing. Dimensions, lamps and mood: scene-recipes.md.

## Materials and models

```js
surface('rock', { scale: 2, tint: 0xffffff, wear: .5, dirt: .5, moss: 0, dust: 0, rough: 1, bump: 1, space: 'world', grain: 'x', geometry, maps, slope: false });
```
Recipes: `rock soil sand bark concrete metal paint wood brick asphalt plaster rooftile cobble marble tiles fabric enamel steel leather thatch`. `metal` rusts, `paint` chips, `enamel` and
`steel` are clean. No UVs needed. `space: 'object'` for a mesh that moves, or the texture swims. `geometry` with `ao` and `curv` (from `meshSDF`, `enrich`) or `maps` (from
`bakeMaps` or Blender) decide where wear and dirt go. `grain` is the axis wood runs along: `'y'` for doors and posts. `slope: true` lays roof tiles down the slope.
Your own recipe: `RECIPES.name = { normal, macro, h: (u, v, noise) => 0..1, s: (height, cavity, u, v, noise) => [[r, g, b] linear, roughness, metalness] }`.
`standard(name, { repeat })` for models with UVs.

`sdf.js`: shapes `sphere box ellipsoid capsule cylinder cone torus plane`, operations `union smooth cut intersect at scale rotX rotY rotZ mirrorX around twist shell bound erode`, then `meshSDF(f, { min, max, res })`,
`rockGeometry(seed, { radius, res })`. `props.js`: `hydrant stoneLantern handLamp`. `upgrade.js`: `adopt enrich clearing createFloor roundedBox roundedCylinder sweep`. `model.js`: `quadMesh unwrap bakeMaps shade flatten simplify report wires createInspector exportGLB`.

## World

```js
const T = createTerrain(stage, { seed, height: 90, hills: 9, water: 0, snow: 90, erosion: 70000, shape: (x, z, h, noise) => h, keep: (x, z) => 0, grassMask: (x, z) => 1, soil: 'soil' });
T.heightAt(x, z); T.normalAt(x, z);
```
`shape` is where the game takes place: carve roads, rivers, plazas, cliffs. `keep` 1 protects a plot from erosion, which would bury it. `meadow.lush / .dry / .dryness` colour grass and ground together.
Flat games: `createFloor(stage, { size, soil: 'cobble', mask: false })`.

```js
createGrass(stage, T, { height: .42, flowers: .012, density: 1 });
createForest(stage, scatter(T, { count, gap: 4.5, ok }), { variants: [{ shape: 'oak', height: 9.5, radius: 4.2, thickness: .25 }], leaf: { autumn: 0 }, needle: false });
createInstances(stage, scatter(T, { count, minScale, maxScale, sink: .3, ok: (x, y, z, normal, random) => true }), { lods: [{ parts: [[fine, m]], until: 26 }, { parts: [[plain, m]] }], far: 160 });
createWater(stage, T, { flow: flowMap(T, { dir: (x, z) => [dx, dz] }), clarity: 1.5 });
const rain = createRain(stage, T); rain.set(.8); rain.update(dt);       // also wets the ground and closes the sky
const lamps = createLamps(stage); lamps.add({ position, color, power: 8, distance: 14, flicker: 1, glow: 1 });   // any number; the nearest get real light
```
Tree shapes `round oak cone column flat`.

## Life and motion

```js
createFlock(stage, { count: 90, kind: 'bird', center, heightAt }).update(dt);             // or 'fish'
const people = await loadPeople(stage); people.create({ heightAt });                       // characters.md
const me = createWalker(stage, { heightAt, walk: 2.6, run: 5.4, blocked: (x, z) => false });      // first person: WASD, Shift, Space, me.stick for touch
const cam = createChase(stage, { target, distance: 4.2, height: 1.7, side: .45, heightAt, solid }); cam.look(dx, dy); cam.update(dt);   // third person
createCloth({ width, height, pin: (u, v) => v === 0 }); createRope({ a, b, slack: 1.12 });  // .mesh, .update(dt)
const P = await createPhysics(); P.terrain(T); P.add(mesh, [w, h, d], { density: 600 }); P.update(dt);           // Rapier
new Spring(x, 2.2, .6).to(goal, dt); ik2(hip, foot, thigh, shin, pole); createGait({ ... });
const feel = createFeel(stage, { heightAt }); feel.impact(point, .6, { kind: 'spark' });     // game-feel.md
const sound = createSound();                                                                 // after a click
```

## Pitfalls

Each of these cost hours; most fail without an error message.

- **Shaders rebuild every frame** when something in `renderer.contextNode` or the light setup differs between passes or frames. Never add, remove or hide lights while playing (use the lamp pool); change intensity instead. Test: the number of node builders after `warmup()` must stay 0.
- **At most 16 sampled textures per shader stage,** shadow maps, environment and AO included. Beyond that the object vanishes; the console says "sampled textures". Pack greyscale maps into channels.
- **Custom `positionNode`:** assign `positionPrevious` too, or temporal upscaling and motion blur smear it. On an `InstancedMesh` that moves, add the difference instead: `positionPrevious.addAssign(p.sub(positionLocal))`, because three.js already holds last frame's matrices.
- **A light next to the eye** fills the picture with fog. Give its glow a core of about a metre: `stage.glow(light, 1, 1.2)`; `createTorch` does.
- **Skinned meshes that move smear** for the same reason; `steady(mesh)` or `dressCharacter` cures it.
- **Tangents.** `tangentWorld` needs a tangent attribute; `tangentView` works without.
- **`colorNode` is evaluated again in shadow passes.** Heavy colour goes into the `albedoNode` slot of `SurfaceMaterial` and `FoliageMaterial`.
- **TSL:** `.assign()` only inside `Fn`; textures inside `If` need `.grad()` or `.level()`; names given to `rtt` must be plain identifiers; do not shadow TSL functions with your variables.
- **After a teleport or a jump in light** call `stage.cut()`, or bright pixels stay behind.
- **`setTime` bakes the environment again.** With a running day, call it about three times a second, not every frame.
- **Water draws the scene a second time.** Keep things out of it with `createInstances(..., { mirror: null })`; loose objects join on layer 5 only.
- **`file://` does not work:** modules need a server (`npx serve`), or `scripts/single-file.mjs`.
- **Offline games:** three.js comes from jsDelivr; copy the package into the project and change the import map.
- **Browser on the weak graphics chip:** laptops do that. `stage.gpu.name` tells; performance.md says what to do.

## Pictures and packing

```bash
npm i playwright three@0.187.0     # three is then served locally, also without internet
node scripts/capture.mjs <game folder> <output prefix> [--w 960 --h 540] [--quality high] [--gl] -- "dusk|S.stage.setTime(18)" "close|S.player.pos.set(4,0,12)"
node scripts/single-file.mjs <game folder> game.html
```

`capture.mjs` opens the page with `?capture`; the starter then does not run its loop but sets `window.__game = { stage, terrain, player, tick }`. Keep that hook in your game. Without a graphics
card a frame takes seconds; that says nothing about the speed of the game. `--root <folder>` when the page loads files from outside its own folder.
