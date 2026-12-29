# Models: making them, and saving simple ones

Contents: [Rescue in one call](#rescue-in-one-call) · [What it does](#what-it-does) · [Making models from code](#making-models-from-code) · [Checklist](#checklist-for-every-model) · [Other engines](#other-engines)

## Rescue in one call

For three.js games that work but look like toys: boxes, cylinders, flat colours, low-poly packs.

```js
import { createStage } from './kit/stage.js';
import { adopt, enrich } from './kit/upgrade.js';
import { loadPeople } from './kit/character.js';

const stage = await createStage({ parent });          // sky, sun, shadows, ambient light, post
const info = adopt(stage, scene, { people: await loadPeople(stage) });   // the whole old scene, with heroes and ground
// in the loop: your game code as before, then stage.render(dt) instead of renderer.render(scene, camera)
```

`adopt` moves the scene over, removes its lights and fog, upgrades everything and turns a big flat ground into a landscape
(`land: 'hills' | 'flat' | false`, `grass: 0.3` metres or 0). `enrich(object, stage)` upgrades one object or group and leaves the ground to you. Both
work in place: names, transforms, animation and raycasts stay valid. Copy the position of the old camera to `stage.camera`.

If the old game used `WebGLRenderer` with its own GLSL shaders, those shaders need TSL versions; built-in materials work unchanged.

## What it does

1. **Shapes.** Boxes, cylinders and cones get rounded edges and more points; low-poly rocks become worn ones; facets on round parts disappear; green balls and cones become crowns full of leaves.
2. **Shade.** Ambient occlusion between all parts of a building, curvature for edges and corners.
3. **Materials.** Guessed by name first (English and Turkish), then by colour and shape: wood, bark, brick, rock, metal, steel, gold, roof, thatch, plaster, concrete, glass, fabric, leather, rubber, skin, paint, water, glow. Your colours stay. Wood runs along the long side of each part, roof tiles down the slope.
4. **People.** Stand-ins become characters (characters.md); rigged models get skin, hair, eyes and cloth.
5. **Seat.** Things that stand on the ground reach a little into it; grass keeps clear of them (`clearing()`).

Check the result: `info.kinds` lists what it took things for. Correct it with
`guess: (mesh, material) => 'wood' | null`, leave things alone with `skip: (mesh) => true`, set strength with `bevel`, `wear`, `dirt`, `detail`. Good names help most: `barrel`, `roof`, `player`.
Models that already have normal or roughness maps are left as they are.

Rescue lifts the floor. The few objects the player looks at for long deserve a real model.

## Making models from code

Blend, carve, wear down, then mesh. Sizes are full sizes in metres.

```js
import * as S from './kit/sdf.js';
const stone = S.erode(S.smooth(0.1, S.box(1, 0.4, 2, 0.05), S.at(S.sphere(0.4), 0, 0.4, 0.5)), 0.01, 4);
const geometry = S.meshSDF(stone, { min: [-1, -0.5, -1.3], max: [1, 1, 1.3], res: 72 });
const mesh = new THREE.Mesh(geometry, surface('rock', { moss: 0.3, geometry }));
```

- `res`: 20-30 for things you scatter, 50-70 for props, 80-120 for the hero object. Above that, bake it down (3d-artist.md).
- Blend radius 5-20 % of the size: small for machines, large for bodies.
- Wear with `erode(f, 0.5-3 % of the size, frequency)`. New and clean only where the story says so.
- `around(bolt, 8, 0.16)` sets eight bolts, `mirrorX` saves half the work, `shell` makes pots, `bound` keeps it fast.
- Think in trades: a lantern is a turned foot, a glass, bent strips, a cap, a ring. Build those parts, not "a lantern shape".

`kit/props.js` holds three complete models, a hydrant, a carved stone lantern and a lamp to carry: use them, or read them as examples.

## Checklist for every model

Everything that enters the game, made, downloaded or handed over, passes these:

- **Scale.** 1 unit = 1 m. Door 2.1, person 1.75, table 0.75, grass 0.3-0.5.
- **Silhouette.** Readable when painted black.
- **Edges.** A bevel on every edge anyone can see.
- **Surface.** Albedo, normal, roughness; wear on edges, dirt in cavities, dust or moss on top.
- **Seat.** Slightly sunk into the ground, contact shadow, grass or crumbs around it.
- **Light.** Casts and receives shadows, sees the environment map, fades into the fog.
- **Copies.** Different size, turn and tone, in groups.
- **Alive?** Breath, gaze, feet on the ground.

## Other engines

The same rescue by hand, in this order because each step shows the most for the least work:

1. Light: sky, one sun, shadows, ambient from the sky, tone mapping (unity.md, unreal-godot.md)
2. Bevels: `python blender_tools.py model.glb --hard 0.01`, or a Bevel plus Weighted Normal modifier
3. Materials with normal and roughness instead of flat colours (Poly Haven, ambientCG: CC0), triplanar where UVs are missing
4. AO baked per object, screen AO between objects
5. Real trees, grass and people instead of cones and capsules
6. Decals, clutter, variation in size and turn
