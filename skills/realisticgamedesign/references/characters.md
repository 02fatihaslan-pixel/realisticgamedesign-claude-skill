# Characters

A capsule with a ball on top makes the best scenery look like a prototype. People read other people better than anything else:
proportion, face, weight and where someone looks decide within a second whether a scene feels alive.

Contents: [Which way](#which-way) · [The traveller](#the-traveller) · [Instead of a capsule](#instead-of-a-capsule) · [Your own model](#your-own-model) ·
[Movement](#movement) · [What makes a person believable](#what-makes-a-person-believable) · [Building one](#building-one) · [Where to get models](#where-to-get-models)

## Which way

| Situation | Do |
|---|---|
| New browser game, needs a hero or passers-by | `loadPeople()`: a finished, dressed, animated person |
| The game exists and its hero is a capsule or box man | `adopt(..., { people })` or `people.takeOver(hero)` |
| There is a rigged model (Mixamo, Blender, store) | `dressCharacter(model)`, then clips or `createAnimator(model)` |
| A very specific character | MPFB in Blender for the body, 3d-artist.md for clothes and textures, then the row above |
| Unity, Unreal, Godot | Table at the end of unity.md / unreal-godot.md; the principles below hold everywhere |

Never build a visible hero out of primitives, and never let a character slide over the ground in a fixed pose.

## The traveller

`kit/character.js` with `models/traveller.glb` (1.8 MB, 50k / 14k / 3.6k triangles, all quads before export, made for this kit, MIT like the rest).

```js
import { loadPeople, randomLook, SKIN_TONES } from './kit/character.js';
const people = await loadPeople(stage);                      // once
const hero = people.create({ heightAt: terrain.heightAt });  // as often as you like
hero.object.position.set(3, 0, 4);                           // move and turn it; it walks, runs and stops by itself
hero.object.rotation.y = Math.atan2(vx, vz);                 // looks to +z
```

`create({ skin, hair, eyes, colours, wear, height, build, head, heightAt, drive, seed })`
- `skin` a name from `SKIN_TONES` (fair light olive tan brown dark) or a colour; `hair`, `eyes` colours
- `colours: { jacket, trousers, scarf, cap, pack, boot }`; folds, dirt and stitches stay
- `wear: { cap: false, scarf: false, pack: false, beard: false }`, later `hero.dress({ cap: true })`
- `drive: object` follows any object your game moves

On the person: `.look(point | null)`, `.wave(sec)`, `.hold(object)` (right hand), `.animator.sitting = true`, `.animator.onStep = (position, speed, left) => feel.step(position, ...)`,
`.remove()`. `people.create(randomLook(i))` gives a crowd in which nobody looks the same. Detail levels, shadows and update rate follow the distance by themselves.

## Instead of a capsule

The old object stays, keeps its name and goes on being moved by the game; only its body turns invisible. Collision, controls and camera need no change.

```js
const people = await loadPeople(stage);
adopt(stage, scene, { people });                                   // finds player, enemy, npc, villager, oyuncu, düşman ... by name
people.takeOver(player, { wear: { pack: false }, heightAt });      // or one by one
```

Height comes from the old body, the jacket takes its colour, so teams stay recognisable. What it carries (names such as gun, sword, torch) stays visible. If the
person faces the wrong way, pass `front: Math.PI` (games whose heroes look to -z). Objects that never turn: the person looks where it goes.

## Your own model

```js
const gltf = await new GLTFLoader().loadAsync('hero.glb');
dressCharacter(gltf.scene);            // skin, hair, eyes, cloth by material or mesh name
stage.scene.add(gltf.scene);
const anim = createAnimator(gltf.scene, { heightAt });   // walk, run, jump, sit, look, without clips
stage.onFrame((dt) => anim.update(dt));                  // the model moves with its object, as above
```

- **Check the size** (1.6-1.9 m; Mixamo FBX comes in centimetres: scale 0.01) and that it looks to +z.
- **Names.** `dressCharacter` reads skin, face, hair, brow, eye, teeth and so on. Mixamo's one-material characters count as cloth: pass
  `guess: (mesh, material) => 'skin' | 'eye' | 'hair' | 'cloth'`, or split the material in Blender.
- **Bones** of Mixamo, Unreal, VRM, Rigify and most others are found by name (`findBones(root).ok`).
- **Clips instead of code:** `AnimationMixer` works as usual. Use either clips or the animator for a character, not both on the same bones. Match the playback speed to the ground speed, or the feet slide.
- **`steady(mesh)`** (done by `dressCharacter`) matters for every skinned mesh that moves: without it three.js gives wrong motion vectors and the character smears.
- One skeleton per character. Clones made with `SkeletonUtils.clone` get one per mesh; bind them to the first.

## Movement

`createAnimator` follows these rules; keep them when you write or choose other animations.

- **A foot on the ground does not move.** The body travels over it. Sliding feet are the first thing people notice.
- **Walking** 1.3-1.5 m/s, a step every 0.5 s, feet almost on one line. **Running** from 2.2 m/s, both feet leave the ground, the body leans 10-15°.
- **Hips** drop at every step, sway over the standing leg and turn against the chest. Arms swing opposite to the legs, bent 90° when running.
- **Heel, sole, toe:** the heel strikes, the sole rolls, the toes push off.
- **The eyes go first,** then the head, then the chest. The head stays level.
- **Weight:** lean into acceleration, dip on landing, knees soften, bags and scarves arrive late.
- **Idle is not still:** breathing 14 times a minute, weight from one leg to the other, a blink every 2-6 s, a glance.
- **Turning on the spot** takes little steps; nobody rotates like a figure on a music box.
- Player control stays immediate: animation follows the body, it never delays it.

## What makes a person believable

| Part | Numbers and details |
|---|---|
| Proportion | 7.5 heads tall; crotch at half height; fingertips reach mid thigh; shoulders 2 heads wide; hand as long as the face |
| Face | Eyes at half the height of the head, one eye width apart; nose as wide as the space between them; mouth a third of the way from nose to chin |
| Topology | Rings around eyes and mouth, three loops at every joint, the centre line of the face on an edge |
| Eyes | Ball 24 mm, iris 12 mm, upper lid covers its top 1-2 mm; clear bulge over the iris; shadow under the lid; a glint |
| Skin | Red in shadow edges (subsurface), pores in the shine, zones of roughness, redder ears, nose and knuckles |
| Hair | Cards in three layers, a loose hairline, painted scalp below, two highlights across the strands |
| Clothes | Simulated folds, seams with stitches, thick hems, wear at elbows, knees and edges, mud below |
| Asymmetry | Hair to one side, a loose strap, one worn boot. Mirrored people look like dolls |
| Contrast | Head and hands lighter or darker than the clothes; one accent colour, so players find the hero |
| Light | A rim from behind frees the outline from the background |

## Building one

How the traveller was made; every step can be repeated with free tools:

1. **Body** from distance fields (or MPFB, or a sculpt): head, hands, body as separate detailed meshes.
2. **Clothes** as open shells around the body, dropped in Blender's cloth simulation: pinned at collar, cuffs and waist, cloth grown by 3-4 %, trousers first, the jacket over a body that includes them.
3. **Quads.** `quad_remesh(symmetry=True)` for head and pack, clothes with open rims. The face was enlarged around eyes, mouth and ears before remeshing, so those got more quads.
4. **Lids.** A clean edge loop along the eye opening, with a rim. Cuffs, hems and collars got thickness.
5. **UVs.** Cuts behind the head, along the sides of clothes, around the soles. The face got more pixels than the back of the head.
6. **Bakes,** each part alone: normal, AO, curvature, position.
7. **Textures painted by rule** from those maps: skin zones and pores, stubble, seams, pockets, buttons, mud from below, wear on edges.
8. **Hair cards** along a flow over the scalp, with strands drawn into an atlas; fringe, beard, brows, lashes.
9. **Rig.** Mixamo bone names. Automatic weights solved on a closed body, then handed to the clothes; a `blink` shape key.
10. **LODs** merged per material, export, quantised and compressed (6 MB became 1.8).

## Where to get models

Checked in December 2026. Read the licence page again before you ship, and tell the user where a model came from.

| Source | What | Terms in short |
|---|---|---|
| MPFB 2 (Blender extension, from the MakeHuman project) | Adjustable realistic people with clothes, rigs and skins | Bundled assets CC0 |
| Mixamo | Characters, automatic rigging, thousands of motions | Free with an Adobe account, also in commercial games; raw files must not be handed on |
| MetaHuman | The most realistic people, heavy | Epic's licence; other engines are allowed, free below a revenue limit |
| Poly Haven, ambientCG | Realistic props, textures, skies | CC0 |
| Quaternius, Kenney | Low-poly packs, good for blocking out; `enrich()` lifts their look | CC0 |

An AI-generated mesh needs the full treatment first: `quad_remesh`, new UVs, bake from the original, then a skeleton.
