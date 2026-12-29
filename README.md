# realisticgamedesign

**A skill for Claude that makes 3D games look and feel the way their maker wants, instead of like low-poly demos.**

[Türkçe](README.tr.md)

Tell an AI "make me a realistic game" and you get boxes, capsules and flat colours, because the sentence does not say which technique to use, in which order,
with which values. This skill does. It **asks you first**: which style, which light, how strong the textures and normal maps, which characters, how it should feel, on which device. Your answers become settings, and
everything is built with them, using code that has already been run. Then it looks at the result and fixes it.

![One village in seven styles: realistic, cinematic, painted, toon, dark, neon and retro](docs/images/styles.jpg)

*One scene, seven styles. Only `createStage({ style })` differs. The panel (F4) shows every setting as a slider and copies the line for your game.*

![The same village before and after](docs/images/village-before-after.jpg)

*Left: the kind of scene an AI usually builds. Right: the same objects in the same places, upgraded by the kit. The capsule has become a person who walks where the game moves the capsule.*

![The same platform game before and after](docs/images/platformer-before-after.jpg)

*A whole game in one call: `adopt(stage, scene, { people })`. The game code stays as it is.*

## What is inside

- **Questions before code:** one short round with ready answers, then a settings card you can change line by line
- **Seven styles** with numbers for every technique: realistic, cinematic, hand painted, toon, dark, neon, retro. Mix them or move single settings while the game runs
- **24 graphics techniques** with starting values and usual mistakes, for three.js, Unity, Unreal and Godot
- **A three.js kit** (WebGPU, falls back to WebGL 2): sky and light, terrain with erosion, grass, trees that grow, water, rain, god rays, interiors with flashlight and lamps, physics, cloth, birds, 20 PBR materials without texture files
- **People:** a rigged, dressed human with a face, hair cards and clothes you can recolour or take off; walking, running, jumping, looking and blinking from code; skin, eye, hair and cloth shaders that also lift Mixamo and other models
- **3D artist tools:** quad remesh, UV unwrapping, normal / AO / curvature baking, LODs and GLB export, as a Blender script and inside the browser, plus a guide to the terms from edge flow to texel density
- **A rescue for simple games:** boxes get bevels and materials, green cones become trees, capsules become people
- **Game feel:** hit stop, shake, recoil, dust, footprints, coyote time, sounds made without files
- **Performance:** one geometry pass, temporal upscaling, a governor that holds the frame rate, and a guide to finding out what is slow

| | |
|---|---|
| ![A traveller with cap, scarf and backpack](docs/images/traveller.jpg) | ![Seven people, all from the same model](docs/images/crowd.jpg) |
| The traveller: quads, UVs and bakes made with the Blender script of this skill | One model, many people: skin, hair, colours, clothes, height |
| ![A valley at dusk, a burning stone lantern and a man who waves](docs/images/five-lanterns.jpg) | ![A hiker seen from behind, walking along a river towards mountains](docs/images/starter.jpg) |
| *Five Lanterns*, a small game made with the kit | The starter scene that every new browser game grows from |

![A dark metro platform, a man standing still under a flickering lamp](docs/images/interior.jpg)

*Last Stop, the second starter: rooms without sky and sun. A flashlight, two lamps that still work and somebody on the platform.*

![A hydrant as sculpt, quads, UV checker, normal map and finished model](docs/images/model-viewer.jpg)

*Sculpt, quads, UVs, bake and material, all made in the browser. The model viewer shows each step and does the same for your own files.*

## Install

**Claude Code**

```
claude plugin marketplace add 02fatihaslan-pixel/realisticgamedesign-claude-skill
claude plugin install realisticgamedesign@realisticgamedesign
```

or by hand: copy `skills/realisticgamedesign` to `~/.claude/skills/` (for all projects) or to `.claude/skills/` in one project.

**Claude app:** download `dist/realisticgamedesign.skill` and upload it on the Plugins page (Add > Upload plugin).

## Use

Just say what you want. The skill starts by itself.

- "Make a horror game in an abandoned metro station, for the browser."
- "A cosy fishing game by a lake, hand painted."
- "My three.js game works, but everything looks like boxes. Fix the graphics, keep the gameplay."
- "The hero is a capsule. Give me a real character."
- "Unwrap this model, bake the high poly onto it and show me the UVs."
- "The game lags on my laptop."
- "It looks nice but feels dead."

## Try the examples

Modules need a web server, a double click on the file is not enough:

```
npx serve .
```

| Example | Address |
|---|---|
| Before and after, village and platformer | `/examples/before-after/` |
| Model viewer: wireframe, UVs, baked maps, your own GLB by drag and drop | `/examples/model-viewer/` |
| Five Lanterns, a small first-person game | `/examples/five-lanterns/` |
| One village, seven styles, all settings as sliders | `/examples/styles/` |
| Starter scene that every new game outdoors begins with | `/skills/realisticgamedesign/assets/threejs/` |
| Last Stop, the starter for interiors: a short walk in the dark | `/skills/realisticgamedesign/assets/threejs/interior/` |

Add `?quality=low`, `medium`, `high` or `ultra` to choose the quality, press `F3` for frame rate and graphics chip. With GitHub Pages switched on, the
start page of this repository lists all of them.

**Slow on a laptop with two graphics chips?** Browsers often get the weak one. On Windows: Settings, System, Display, Graphics, add the browser, High performance, restart it.

## Techniques

Ridged multifractal, procedural grass, signed distance fields, space colonization, texture, normal and roughness mapping, Mie scattering, cascaded and soft shadows, ambient occlusion, god
rays, volumetric light, emissive lights, procedural animation, verlet integration, boids, rigid body physics, flow maps, rain particles, screen space reflections, motion blur, bloom, ACES tone mapping.
On top: image based light, hydraulic erosion, temporal upscaling, subsurface skin, hair cards, wetness.

## Good to know

- three.js is pinned to `0.187.0`. Later versions removed passes that the kit uses.
- The kit was tested in headless Chromium with WebGPU and WebGL 2, on a machine without a graphics card: pictures and shaders are checked, frame rates on real cards are not. If you measure some, open an issue.
- The guides for Unity, Unreal and Godot are written from their documentation (December 2026) and the same algorithms; there are no sample projects for them yet.
- Not meant for 2D or pixel art.

## Folders

```
skills/realisticgamedesign/   the skill: SKILL.md, references/, assets/threejs/, scripts/
examples/                     four examples that use the kit
dist/                         the skill as one file for the Claude app
.claude-plugin/               makes this repository installable in Claude Code
```

## Licence

[MIT](LICENSE), code and models. The kit loads [three.js](https://threejs.org) (MIT) and, when you use physics, [Rapier](https://rapier.rs) (Apache 2.0) from jsDelivr. Contributions are
welcome: a new material recipe, a second character, a sample project for another engine.
