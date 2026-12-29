---
name: realisticgamedesign
description: Makes 3D games and scenes look and feel the way their maker wants, realistic by default, or cinematic, hand painted, toon, dark, neon, retro. First asks with ready answers for style, light, textures, models, camera and device, then sets normal maps, texture maps, lights, shadows, fog and game feel to match. Use it whenever someone wants a 3D game, scene, character, prop, terrain, forest, water, city, interior, vehicle, light or material in three.js, WebGL, WebGPU, Unity, Unreal or Godot, says "make a realistic game", "improve the graphics", "it looks basic / plastic / low poly", "it lags", "add game feel", or asks for 3D artist work such as retopology, UV unwrap, baking, LODs, PBR, rigging, Blender. Turkish too - "3D oyun yap", "gerçekçi oyun yap", "grafikleri iyileştir", "low poly duruyor", "karakter modeli", "UV aç", "bake al", "kasıyor", "oyun hissi". Use it even when no style is named. Brings a tested three.js kit, a rigged human, Blender scripts and a look-and-fix loop. Not for 2D or pixel art.
license: MIT
---

# Realistic Game Design

"Make me a realistic game" gives weak results, because the sentence does not say which technique, in which order, with which values. This skill
fills that gap: **ask the game makers what they want to see and feel, turn the answers into settings, build with them.** Normal maps, texture maps, light, shadow, fog and all
the rest serve their style, their models and their mood. They need not know a single technical term; you ask, choose, apply and explain in plain words.

Realistic is the default, not the only way. Whatever the style, a game looks right through **consistent light** (sky, sun, fog and ambient from one source),
**surfaces that fit together** (one amount of texture, relief and wear everywhere), **motion with mass**, and **people who look like people**. Everything switched on at once
gives a blurred, glowing, slow picture. Choose what serves the scene and leave the rest off.

## Which way

| The user has | Go |
|---|---|
| An idea, or "make me a game" | Workflow below, from step 1: ask first |
| A three.js game that looks like boxes and capsules | `references/models.md`: `adopt()` upgrades the whole scene in one call, people included. Then steps 5 and 6 |
| A game in Unity, Unreal or Godot | `references/unity.md` or `references/unreal-godot.md`; steps 3 to 6 hold there too |
| A character, or a hero made of a capsule | `references/characters.md` |
| A model to build, unwrap, bake, reduce or judge | `references/3d-artist.md` |
| A game that lags | `references/performance.md` first, looks afterwards |
| A game that looks good but feels dead | `references/game-feel.md` |

## Workflow

### 1. Ask for style and settings

Before you build a new game or scene, ask **one round of questions with ready answers to click**: style, mood and light, surfaces (texture and normal map, wear), characters and models,
camera and feel, device. Wording, answers and what each one sets: `references/styles.md`. Read it first; the questions are what makes it their game and not yours.

- Use the host's question tool if there is one, otherwise a numbered list. First answer = your recommendation. In the user's language, in terms of what one sees, with the technique in brackets if it helps.
- Leave out what the request or the project already answers. A small repair ("the shadows flicker", "it lags") needs no questions at all.
- "You decide" or no answer: take your recommendations, say so, start.

Then show the **settings card**: what you understood and which numbers follow from it. The user can change any line. Start in the same message; do not wait for approval.

```
Style      : one of seven, or a mix       Light    : hour, weather, sun to ambient, shadows
Place      : one concrete place           Surfaces : texture map, normal map, roughness, wear
Hero       : what the eye goes to         Models   : proportions, shapes, clothes
Action     : the one verb of the player   Feel     : camera, weight, answers to actions
Target     : engine, device               Left out : what would only disturb
```

Nearest recipe for the place, with what to add and what to **leave out**: `references/scene-recipes.md`.

### 2. Choose the engine

- **Existing project:** its engine, version and pipeline. Read them, do not change them.
- **Browser game or nothing said:** three.js. Read `references/threejs.md` and copy `assets/threejs/`; do not write shaders from scratch.
- Other engines profit from the kit too: terrain, trees, SDF, verlet and flocks are plain JavaScript that can be ported.

### 3. Set the techniques to the style

Enter the numbers of the style once, in one place, and let everything read them: in the kit `createStage({ style: 'painted' })` or `{ base: 'toon', outline: 2 }`, in other engines global parameters and one volume.
The kit's panel (`createPanel(stage)`, F4) lets the user move every setting and copy the result back to you.

**Core, in every scene, as strong as the style wants it:** ambient light from the sky (IBL), one dominant light with shadows, ambient occlusion, exposure, ACES, texture + normal + roughness, anti-aliasing.

**By scene, four to eight of these:**

| Layer | Techniques |
|---|---|
| World | ridged multifractal, procedural grass, signed distance fields, space colonization, texture mapping, normal mapping, roughness map |
| Light | Mie scattering, cascaded shadows, soft shadows, ambient occlusion, god rays, volumetric light, emissive lights |
| Movement | procedural animation, verlet integration, boids, rigid body physics, flow maps, rain particles |
| Camera | screen space reflections, motion blur, bloom, ACES tone mapping |

Values, usual mistakes and the kit's version: read the entry in `references/techniques.md` before you use one.

### 4. Build in this order

Each step is judged under the light of the one before. Leave light to the end and every colour has to be done again.

1. **Light.** Grey boxes, sky, sun, shadows, fog, exposure. It must have depth even in grey.
2. **Control.** The player moves well with nothing but boxes. Mushy control cannot be repaired by graphics.
3. **Large forms.** Terrain, main buildings, silhouettes, the horizon. In the shapes of the style: thick and round for painted, clean for toon, broken for dark.
4. **Characters.** The hero is on screen all the time: a real body with walk, run and gaze, never a capsule or a stack of primitives.
5. **Materials.** Texture map, normal map and roughness on every surface, as strong as the style says. One flat colour only where the user chose it.
6. **Detail.** Plants, stones, things, in groups and varied.
7. **Life.** Wind, water, birds, cloth, physics.
8. **Answers.** Every action gets motion, particles, sound. Goal, success, failure.
9. **Post.** God rays, SSR, motion blur, bloom. Last and little.

### 5. Look and fix

Code without errors is not a good picture. If you can take pictures (`scripts/capture.mjs`, a browser, the engine's screenshot), take at least four: from the player's eye, towards the light,
close up, and the character in motion. Look at them and fix with this table, two rounds at least. If you cannot see the game, say so and ask the user for a screenshot.

| You see | Likely cause | Cure |
|---|---|---|
| Toy, plastic | One flat colour, constant roughness, hard edges | `surface()` or a PBR set, bevels, varied roughness |
| Facets, corners in round outlines | Too few edges, flat shading | Smooth shading, more edges on the outline only, `enrich()` |
| Black shadows, dead metal | No environment map | IBL, light bounced off the ground |
| Flat, no depth | Light from everywhere, no haze, empty foreground | One direction, aerial perspective, grass or stone close by |
| Everything glows | Bloom threshold too low, too much fog | Threshold above 1, half the strength |
| Washed out or burnt | Colour spaces mixed | Colour maps sRGB, all others linear, tone mapping once |
| Things float | Shadow bias too large, no AO, not sunk in | Smaller bias, AO, 5-10 % into the ground |
| Pattern repeats | One tiling scale | Second scale plus slow noise |
| Copies | Same size, turn and tone, equal distances | Vary, group |
| Dents where bumps should be | Normal map for the other convention | Flip green |
| Texture stretched or smeared on a model | Bad or missing UVs | Checker view, unwrap again, or triplanar |
| Dark smears or seams on a baked model | Rays hit a neighbour, padding too small | Bake parts alone, cage, padding |
| Doll, wax figure | Skin without subsurface, eyes without shadow and glint, mirror symmetry | `characters.md`, table of believable people |
| Feet slide, robot walk | Clip speed differs from ground speed, linear motion | `createAnimator`, foot planting, springs |
| Moving things smear | No motion vectors | `positionPrevious`, `steady(mesh)` |
| Water like a sheet of glass | No depth, foam or flow | Absorption, clear edges, flow map |
| The world ends | Edge of the terrain in view | Coarse mesh to the horizon, haze |
| Things come from different games | Mixed amounts of texture, relief, wear or bevel | One set of style numbers for all, `styles.md`, Keeping the style |
| Not what the user had in mind | Wrong guess about style or mood | Name the two numbers you would change, or open the panel |
| Looks fine, feels dead | Actions without answers | `game-feel.md` |

### 6. Keep the budget

A stuttering game does not feel real. Smoothness first, effects second.

| Target | Frame | Triangles, all passes | Draw calls | Lights |
|---|---|---|---|---|
| Desktop with a dedicated card | 60 | 3-8M | < 400 | sun + 6 |
| Laptop with an integrated chip | 45-60 | < 1.5M | < 200 | sun + 3 |
| Phone | 60 | < 0.7M | < 120 | sun + 2 |

Measure with `F3` before you cut. Order of cuts, and laptops whose browser runs on the weak chip: `references/performance.md`.

## Every model passes this

Made, downloaded or handed over by the user:

- **Scale:** 1 unit = 1 m. Door 2.1, person 1.75, grass 0.3-0.5.
- **Silhouette:** readable in plain black. Edges go where the outline bends.
- **Edges:** a bevel on each one that can be seen.
- **Mesh:** no holes, no flipped faces, quads where it bends or is smooth, LODs if it appears often.
- **UVs:** no stretch, even texel density, padding. Or triplanar.
- **Surface:** albedo, normal, roughness; wear on edges, dirt in cavities.
- **Seat:** slightly sunk in, contact shadow, something around its foot.
- **Alive?** Breath, gaze, feet that stand.

In three.js the numbers come from `createInspector` and `report` (`kit/model.js`), in Blender from `scripts/blender_tools.py`.
For downloaded models check the licence and tell the user where they come from.

## Talking with the user

- In their language. When you use a term, say what it brings: "I added god rays, so the sun falls through the trees in beams."
- With the first version say in two or three sentences how it follows from the answers, what you left out on purpose, and which setting to move if it should go in another direction.
- If they want all the techniques at once, do it, and say what it costs in speed and clarity.
- Never present something as working that you have not run. Name the browser or engine you looked in. Without a graphics card you can judge the picture, not the frame rate: say so and ask for the F3 line.

## Files

| File | When |
|---|---|
| `references/styles.md` | Step 1, always: the questions, what each answer sets, seven styles with numbers |
| `references/scene-recipes.md` | Steps 1 and 3, always |
| `references/techniques.md` | The entry of a technique before you use it |
| `references/threejs.md` | Before you use the kit: every call, and the pitfalls |
| `references/characters.md` | People: ready ones, your own, movement, faces, sources |
| `references/models.md` | Rescuing simple scenes, making models from code |
| `references/3d-artist.md` | High poly, topology, UVs, baking, textures, rigging, all the terms, with commands |
| `references/game-feel.md` | Control, answers to actions, camera, sound |
| `references/performance.md` | Measuring, cutting, budgets |
| `references/unity.md`, `references/unreal-godot.md` | Projects in those engines |
| `assets/threejs/` | Running starter scene with a hero (third and first person), `kit/` and `models/traveller.glb`; copy as it is |
| `assets/threejs/interior/` | Second starter for rooms, tunnels, horror: metro platform, flashlight, lamps, a figure, a short story |
| `scripts/blender_tools.py` | Quad remesh, bevels, UVs, bakes, LODs, GLB, previews; in Blender, as a Python module or through an MCP server |
| `scripts/capture.mjs` | Pictures and console errors from a browser game |
| `scripts/single-file.mjs` | The whole game as one HTML file |
