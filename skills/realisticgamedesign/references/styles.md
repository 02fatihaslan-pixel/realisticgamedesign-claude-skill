# Style: ask first, then set everything to match

Whoever makes the game decides what it looks like. Normal map, texture map, roughness, light, shadow, fog, bloom and all the rest are not an end in
themselves; they are the controls that carry **that** style, those models and that mood. Your job: ask in plain words, translate the answers into numbers, show the
numbers, and keep every later model and effect inside that style.

Contents: [The questions](#the-questions) · [From answers to settings](#from-answers-to-settings) · [The settings card](#the-settings-card) · [Seven styles](#seven-styles) · [What every control does](#what-every-control-does) · [In the three.js kit](#in-the-threejs-kit) · [In other engines](#in-other-engines) · [Keeping the style](#keeping-the-style)

## The questions

One round, before anything is built. Six questions at most, each with ready answers to pick from, in the language of the user.

- If the host has a tool for questions with buttons, use it. If it allows only four questions at a time, ask 1-4 and take 5 and 6 from the defaults, or send a second card. Without such a tool write a numbered list that can be answered with "1b 2a 3c".
- The first answer is your recommendation for this game. Say what an answer brings, not what the technique is called: "worn and dirty, one sees that people live here", not "curvature mask".
- **Skip what is already answered** by the request, the project or earlier messages. "A dark horror game in a hospital" has answered 1 and 2.
- "You decide", "just make it" or no answer: take the first answers, say so in one sentence, start.
- Never ask a second round of taste. The settings card and the first picture are better questions than words.

| # | Ask | Answers to offer |
|---|---|---|
| 1 | **Style.** How should the game look? | Realistic · Cinematic, like a film · Hand painted · Toon, with lines and flat light · Dark and gritty · Neon night · Retro, early 3D. More than four are too many for one card: offer the three that fit the idea, and one that surprises |
| 2 | **Mood and light.** When and in what weather does it take place? | Golden evening · Clear noon · Fog and clouds · Night with lamps · Indoors, only lamps |
| 3 | **Surfaces.** How should things look close up? | Rich textures and deep relief · Soft textures, little relief · Almost plain colours. And their age: new and clean · used · old and ruined |
| 4 | **Characters and models.** Who is on screen? | Proportions as in life · Slightly heroic · Big head, cartoon. Plus: who the hero is, and in what clothes. Own models? Then ask for the files |
| 5 | **Camera and feel.** How does it play? | Heavy and believable · Quick and direct · Slow and tense · Bouncy and playful. Seen from: the hero's eyes · behind the hero · above |
| 6 | **Device.** Where does it run? | Laptop in the browser · PC with a graphics card · Phone |

In Turkish, for example: "Oyun nasıl görünsün?" Gerçekçi · Sinematik, film gibi · El boyaması · Toon, çizgili ve düz ışıklı. "Hangi saatte, hangi havada geçiyor?" Altın saat, akşamüstü · Sisli ve kapalı · Gece, lambalarla · Kapalı mekân.
"Yüzeyler yakından nasıl dursun?" Zengin doku, belirgin kabartma · Yumuşak doku, az kabartma · Neredeyse düz renk. "Nasıl hissettirsin?" Ağır ve inandırıcı · Hızlı ve çevik · Yavaş ve gergin · Zıpır ve eğlenceli.

## From answers to settings

| Answer | Sets |
|---|---|
| Golden evening | hour 17.4, haze 0.35, clouds 0.4, fog 0.35, shafts 0.6 |
| Clear noon | hour 12.5, haze 0.2, clouds 0.25, fog 0.2, shafts 0 |
| Fog and clouds | hour 9, haze 0.5, clouds 0.9, fog 0.65, saturation -15 % |
| Night with lamps | hour 21.5, fog 0.45, wet 0.5, bloom 0.2, a lamp wherever the player has to go |
| Indoors | `stage.indoors({ level: 0.05-0.3 })`, lamps with bodies, fog 0.4 |
| Rich textures, deep relief | texture 1.1, relief 1.3 |
| Soft textures | texture 0.6, relief 0.5, matte 0.3 |
| Plain colours | texture 0.12, relief 0.12, matte 0.8. The shape has to carry everything now: more bevels, clearer silhouettes |
| New · used · ruined | age 0.2 · 1 · 1.8, moss and dust from 1.5 on |
| As in life · heroic · cartoon | head 1 · 1.1 · 1.25 |
| Heavy and believable | acceleration 14, small shake, hit stop 0.05, squash 0.3, heavy steps |
| Quick and direct | acceleration 40, input buffer 0.12 s, punchy camera, short sounds |
| Slow and tense | walk 1.5, sway and breath, no shake until something happens, long pauses in the sound |
| Bouncy | jump springs 3 Hz with damping 0.35, squash 1.5-2, hit stop 0.09, big round particles |
| Laptop · PC · phone | quality `auto` with a 45 fps goal · `high` · `low` without fog layers, blur and reflections |

Answers can contradict the style ("toon, but old and dirty, at night in the rain"). The answer wins, always: start from the style, then change its numbers.

## The settings card

After the answers show this, filled in and short, and start building in the same message. It is what the user agrees to or changes.

```
Style        : hand painted, late summer afternoon by a lake
Light        : 16:20, warm sun, violet shadows, light haze, soft god rays
Textures     : soft, half as strong as in life; normal map 0.4; mostly matt; little wear
Models       : hero 1.15 head, round shapes, bevels twice as wide; a fisher with a straw hat
Camera, feel : behind the hero, bouncy, squash on jump and landing
Picture      : brush strokes, strong colours, a little bloom, no grain, no motion blur
Left out     : lines, screen space reflections, film grain
```

Then one line: which number to change if it goes in the wrong direction ("more like a drawing: lines on; calmer: less colour"). In the three.js kit also offer the panel (below): the
user moves the sliders and sends you the line it copies.

## Seven styles

Starting values, relative to life (1 = as measured, 0 = off). The kit has them as `STYLES` in `kit/style.js`; in other engines enter them by hand.

| | Realistic | Cinematic | Painted | Toon | Dark | Neon | Retro |
|---|---|---|---|---|---|---|---|
| Texture map | 1 | 1 | 0.5 | 0.1 | 1.1 | 1 | 1.25, coarse |
| Normal map | 1 | 1.1 | 0.4 | 0.1 | 1.3 | 1 | none |
| Roughness | as in life | as in life | mostly matt | matt | a bit wet | shiny, wet | matt |
| Wear and dirt | 1 | 1 | 0.6 | 0.2 | 1.7 | 1 | 1 |
| Hour | 17:00 | 17:05 | 16:25 | 15:00 | 17:45, clouds | 21:10 | 16:30 |
| Sun to ambient | 4 : 1 | 7 : 1 | 3.5 : 1 | 4 : 1 in 3 steps | 2 : 1, weak | lamps | 4 : 1 |
| Shadows lean to | neutral | teal | violet | clean, hard edge | grey green | blue violet | neutral |
| Lights lean to | neutral | warm | cream | neutral | pale | pink | neutral |
| Haze and fog | 0.3 | 0.43 | 0.35 | 0.18 | 0.65 | 0.4 | 0.6, hides the distance |
| God rays, volume | some | strong | some | none | weak | around lamps | none |
| Bloom | 0.1 | 0.17 | 0.15 | 0.04 | 0.08 | 0.24 | none |
| Colour, contrast | 1, 1 | 0.95, 1.28 | 1.22, 1.12 | 1.3, 1.12 | 0.55, 1.3 | 1.5, 1.4 | 1.05, 1.12 |
| Tone curve | ACES | ACES | neutral | neutral | ACES | AgX | neutral |
| Lens | 55° | 44°, blur, grain | no grain | nothing | 60°, grain, dark corners | dark corners | 60° |
| Drawn on top | | | brush strokes | lines 1.6 px | | reflections | 240 lines, 26 tones |
| Head | 1 | 1 | 1.12 | 1.2 | 1 | 1 | 1.08 |
| Feel | even | hit stop, calm | squash 1.5 | squash 2, stop 1.4 | shake 1.3 | shake 1.1 | even |

**What makes each one work, beyond the numbers**

- **Realistic:** imperfection. Nothing clean, nothing straight, nothing evenly lit.
- **Cinematic:** composition. One strong direction of light, the hero against the brightest part, a long lens, fewer things.
- **Painted:** shapes before surfaces. Thick, slightly bent forms, wide bevels, gradients instead of detail, warm light with coloured shadows.
- **Toon:** silhouettes and clean areas of colour. Three tones per material at most. Lines only on things, never on grass and leaves. Big clear poses.
- **Dark:** what one does not see. Two thirds of the picture stay black, one colour survives (blood, a red door, a yellow lamp).
- **Neon:** wet ground. Two colours of light that fight, everything else nearly black. Signs, tubes, puddles.
- **Retro:** restraint. Few triangles, coarse textures, fog close by, no soft effects at all. Here low poly is right, so do not add bevels.

Mixed and own styles: take the nearest one, change up to five numbers, write them down. A style is recognised by what is **missing** as much as by what is there.

## What every control does

For answering "what does this do?" and for finding the right one when the user says what is wrong.

| Control | In plain words | More of it | Less of it |
|---|---|---|---|
| Texture map (albedo) | The pattern and colour of a surface | photographic, busy | calm, drawn |
| Normal map | Small relief that is not in the mesh | rough, old, tactile | smooth, toy, clean |
| Roughness map | Where it shines and where it is dull | wet, polished, alive | chalk, fabric, paper |
| Edge wear, dirt | Traces of use | history, grit | new, tidy, cute |
| Direct light | Sun or main lamp | drama, clear shadows | overcast, soft |
| Ambient light, AO | Light from all around; darker in corners | friendly, readable | tense, hard |
| Shadows | Give weight and time of day | noon, theatre | mist, dream |
| Light in steps | Smooth shading or two to four flat tones | comic, drawn | natural |
| Haze, fog | Depth, distance, secrets | large, quiet, uncanny | clear, playful, readable |
| God rays, volumetric light | Beams in the air | solemn, warm, dusty | sober, fast |
| Emissive lights, bloom | Things that glow | magic, neon, heat | matter of fact |
| Tone curve, contrast, colour | The film in the camera | loud, warm, heroic | grey, documentary |
| Motion blur | Speed | racing, film | precise, arcade |
| Outline | Reads like a drawing | comic, clear | natural |
| Shake, hit stop, squash | How much an action weighs | impact, comedy | calm, realistic |

"It looks too sweet": less colour, darker shadows, more wear. "Too grey": sun lower and warmer, colour 1.15. "I cannot see where to go": less fog, a light at the goal, contrast. "Looks like plastic": roughness varied, texture up, bloom down.

## In the three.js kit

```js
const stage = await createStage({ style: 'painted' });                                   // or
const stage = await createStage({ style: { base: 'toon', outline: 2, hour: 18.3, texture: 0.25 } });
stage.setTime();                                    // hour and air of the style; setTime(20) changes only the hour
stage.restyle({ saturation: 1.1, relief: 0.6 });    // while the game runs
stage.look;                                         // every number in use
people.create({ head: 1.3 });                       // one figure on its own; otherwise the style decides
createPanel(stage);                                 // kit/panel.js: F4 opens all controls as sliders, "Copy settings" gives the line for createStage
```

- `texture relief matte age` work on every `surface()`, the terrain, skin and cloth at once. `sun sky haze clouds fog wet shafts bloom exposure saturation contrast lift shadows lights vignette grain blur` change light and picture. All of them can be moved while the game runs.
- `outline bands paint pixel levels ssr tone head` build the picture differently: set them in `createStage`, or the panel restarts the page.
- Fog, haze and clouds given to `setTime(17, { fog: .5 })` win over the style. Leave them out if the style should decide.
- `material.ink = 0` keeps lines away from a material. Plants, water, sky and ground have it.
- `outline` costs about as much as AO at low quality, `paint` 36 texture reads per pixel: on a weak laptop use `quality: 'medium'`.
- For a painted or toon game also choose rounder shapes: `roundedBox(w, h, d, 0.08)` instead of 0.03, trees `round`, flowers up, fewer and larger stones.
- `enrich()` follows the style too, so a rescued scene comes out toon or painted as well. For `retro` do not use it: it adds the detail that this style lives without.

## In other engines

The same controls, other names. Set them once, in one place, before you place models.

| Control | Unity (URP) | Unreal 5 | Godot 4 |
|---|---|---|---|
| Texture, normal, roughness | Lit shader: base map tint, normal scale, smoothness; in one Shader Graph with global floats | Master material with scalar parameters in a Material Parameter Collection | StandardMaterial3D: normal scale, roughness; or a shader with `global uniform` |
| Light in steps | Shader Graph: N·L through a small ramp texture | Post material that divides lit by base colour and steps it, or a toon shading model | StandardMaterial3D: diffuse mode Toon, specular mode Toon |
| Outline | Full Screen Pass with depth and normals | Post process material with scene depth and world normal | Full screen quad with depth and normal texture, or a grown back face `next_pass` |
| Brush strokes | Full Screen Pass, Kuwahara | Post process material, Kuwahara | CompositorEffect or canvas shader |
| Colour, contrast, tints | Volume: Color Adjustments, Shadows Midtones Highlights, Tonemapping | Post Process Volume: Color Grading | Environment: Adjustments with a colour table, Tonemap |
| Coarse pixels | Render Scale with point filter, posterize pass | Screen percentage, posterize material | SubViewport at 320 x 240, nearest filter |

## Keeping the style

- Write the settings into **one** place and read them from there. A texture that ignores the style is seen at once.
- Every new model passes this question before it is placed: same bevel width, same amount of detail per metre, same wear, same three or four colours?
- Downloaded models: `dressCharacter`, `enrich` or a new material first. Photographic textures in a toon world are the most common break.
- Take one picture of the first finished corner and keep it as the reference. Compare each later scene with it.
- Interface, font and sounds belong to the style as well: thin and quiet for cinematic, round for painted, bold for toon, mono for retro.
