# Performance

A game that stutters does not feel real, however good a screenshot looks. Frame rate first, effects second.

Contents: [Measure first](#measure-first) · [Is it the graphics card](#is-it-the-graphics-card) · [What to cut, in order](#what-to-cut-in-order) · [Budgets](#budgets) · [How the kit saves time](#how-the-kit-saves-time) · [Rules for new code](#rules-for-new-code) · [Other engines](#other-engines)

## Measure first

`F3`, `stage.overlay()` or `?stats` shows one line, for example `58 FPS | code 2.1 ms | high 74% | 1240x698 > 1920x1080 | 0.71M tris, 134 draws | GeForce RTX 3050`. Ask the player to read it to you.

| The line says | Then |
|---|---|
| `code` above 6 ms | JavaScript is the brake: physics, AI, many objects updated one by one, garbage from `new` in the loop |
| `draws` above 400 | Too many separate objects: instancing, merging, culling |
| `tris` above 3M | LODs missing, grass or trees too dense, a raw sculpt in the scene |
| Low share (`high 20%`) and still slow | Pixels are the brake: lower quality, or see the next section |
| Drops only while loading or on the first shot | Shaders compile in the game: call `stage.warmup()` with everything present once |
| Drops every few seconds | Garbage collection, or the environment map baked too often |
| `(integrated)` or no card name | Wrong or no graphics card |

## Is it the graphics card

Laptops with two chips often give the browser the weak one. `stage.gpu` names the chip in use; the number of CPU cores says nothing.

- **Windows:** Settings, System, Display, Graphics: add the browser (or the app that shows the game), Options, High performance, restart it.
- **No graphics card in use** ("SwiftShader", "Basic Render"): switch on hardware acceleration in the browser settings, update the driver.
- A 1440p or 4K window costs two to four times as much as 1080p. Try a smaller window: if that helps, pixels are the brake.

## What to cut, in order

Least visible first. Light, ambient occlusion and materials go last; they carry the look.

1. Resolution scale (`stage.setLevel`, automatic): temporal upscaling hides most of it down to 60 %
2. Motion blur, god rays, SSR
3. Water reflection (`mirror: 0`)
4. Grass density and range
5. LOD distances (`stage.detail`)
6. Number and range of shadow cascades
7. AO samples

`quality: 'medium'` does most of this at once; `low` is made for phones and old laptops.

## Budgets

| Target | Frame | Triangles, all passes | Draw calls | Lights |
|---|---|---|---|---|
| Desktop, dedicated card | 60 | 3-8M | < 400 | sun + 6 |
| Laptop, integrated chip | 45-60 | < 1.5M | < 200 | sun + 3 |
| Phone | 60 | < 0.7M | < 120 | sun + 2, baked ambient |

The starter scene draws 0.6-1.05M triangles in 90-140 calls at `high`. Memory: textures 2048 only for heroes and ground, 1024 for props, 512 for small things.

## How the kit saves time

Copy these ideas into other projects; together they are worth more than any single effect switched off.

- **One geometry pass.** Colour, normals and motion go into one multi-target pass; AO, SSR and blur read from it.
- **AO from the last frame,** moved to its new place, inside the ambient term. No depth prepass.
- **Temporal upscaling.** The scene is drawn at 50-77 % and rebuilt; the governor moves the scale with the frame rate and stops when less work does not help.
- **Shadow cascades take turns.** The nearest one every frame, the others every second or fourth. Simple casters on their own layers.
- **Water mirror** at a third of the resolution, every second frame, simple models only.
- **Culling per copy, LODs with a dithered cross-fade** in one instance buffer; grass in tiles that are built once.
- **Lamp pool.** Two to six real lights, borrowed by the nearest lamps.
- **People:** one skeleton for all parts, clothes merged at a distance, shadows from the simple mesh, fewer updates far away.
- **Warm-up** compiles every shader behind the loading screen.

## Rules for new code

- More than ten of the same thing: `createInstances`, never separate meshes.
- No `new THREE.Vector3()` inside the frame loop; keep scratch objects outside.
- Nothing is created, added, hidden or given a new material during play; make it before `warmup()` and move it out of sight.
- Physics in fixed steps with simple shapes; sleep what does not move.
- AI and distant animation at 10-20 Hz, spread over frames.
- Transparent layers cost full price each: smoke with few large soft particles, glass without blending where possible.
- A new effect earns its place in a before and after picture. If nobody sees it, leave it out.

## Other engines

| | Unity | Unreal | Godot |
|---|---|---|---|
| Measure | Frame Debugger, Profiler, Rendering Statistics | `stat unit`, `stat gpu`, Unreal Insights | Debugger, Monitors; Visual Profiler |
| Upscaling | URP: Render Scale + STP; HDRP: dynamic resolution, DLSS, FSR | TSR, Screen Percentage | FSR 2 in the viewport settings |
| Many copies | GPU Resident Drawer, `RenderMeshIndirect` | HISM, Nanite | MultiMeshInstance3D |
| Culling | GPU occlusion culling, LOD Group | HZB (on by default), HLOD | OccluderInstance3D, visibility ranges |
| Lights | Forward+, baked probes | MegaLights, Lumen Lite | Baked lightmaps, few shadowed lights |
| Hitches | Shader variant warm-up, addressables | PSO precaching | Ubershaders, shader baker |
