# Scene recipes

Map the request to the nearest recipe, then change it. The core (ambient light from the sky, shadows, AO, exposure, ACES,
normal + roughness, anti-aliasing) is part of every recipe; the table lists only what comes on top. "Leave out" matters as
much as "Add": an effect that does not serve the scene makes the picture both slower and muddier.

| Game or scene | Light and air | Add | Leave out | The moment to build for |
|---|---|---|---|---|
| Open world, valley, exploration | 16:30-17:30, haze 0.3, fog 0.3 | ridged multifractal, erosion, grass, space colonization, Mie, flow map, boids, god rays | SSR | The valley opening as you cross the ridge |
| Dense forest | 9:00 or 17:00, haze 0.5, fog 0.5 | space colonization, god rays, sparse grass in the shade, wind, moss | far mountains, strong bloom | A shaft of light between the branches |
| City, night, rain | 21:00, fog 0.45, wet 1 | rain, SSR, emissive + lamp pool, volumetric light, bloom | grass, tuning the sky | Neon stretching over the wet road |
| Racing | 8:00 or 18:00 | motion blur 0.6-0.8, SSR on a wet track, rigid bodies, camera spring + FOV, asphalt | dense grass, long shafts | The view widening in a fast bend, dust |
| Third person adventure | 16:00-17:30 | character (characters.md), chase camera, footprints, cloth, rigid bodies | SSR on matte ground | The hero in front of the goal, small against it |
| Village, castle, historic place | 17:00, haze 0.35 | SDF stonework, brick / wood / roof tiles, people, verlet flags, trees, birds, chimney smoke | SSR | Stepping through the arch onto the square |
| Under water | one light from above, blue-green, view 15-25 m | boids (fish), volumetric light, caustics, verlet kelp, particles | sky, SSR, a third cascade | A shoal crossing the curtain of light |
| Horror, interior | `indoors({ level: 0.03-0.06 })`, one or two weak lamps, dust 0.4 | flashlight, volumetric light, flickering emissive, wet floor, strong AO, hanging cables | Mie, god rays without a window, motion blur | Somebody standing still under the lamp that flickers |
| Desert | 7:30 or 18:00, haze 0.55 | ridged with low gain for dunes, sand, heat shimmer, blowing sand on a flow map, verlet cloth | grass, SSR | The hard line of light and shadow on a dune |
| Snow, mountains | 10:00, haze 0.2 | ridged + erosion, snow by slope, snow roughness 0.55-0.7, drifting snow, footprints | green tones, low bloom threshold | Blue shadow against warm sun |
| Space | one hard sun, almost no ambient | emissive, bloom, fine normal + roughness detail, rigid bodies without drag | fog, Mie away from a planet, god rays | The thin line of air on the horizon of a planet |
| Top-down, strategy | 10:00-15:00 | SDF or bevelled buildings, AO, soft shadows, cloud shadows, people at LOD 2 | motion blur, god rays, single leaves | The shadow of a cloud crossing the map |
| One object, product, model | studio or late sun | SDF, baked maps, soft shadows, SSR on the floor, shallow depth of field | fog, busy background | A soft highlight wandering along an edge |
| Phone | whatever the scene is | quality `low`, baked light, 1-2 cascades, light bloom | SSR, god rays, motion blur, real-time GI | A steady 60 frames |

## Indoors

- **Every light has a body.** A lamp is a housing, a glowing tube and a light of the same colour in the same place. Light that comes from nowhere gives a set away at once.
- **Two colours of light.** Cold tubes and a warm exit, or the other way round. The goal stands in the colour that is rare.
- **Real sizes.** Ceiling 2.6 m at home, 3-4.5 m in public. Door 0.9 x 2.1, step 0.17 x 0.3, wall tile 0.1-0.2, column 0.5-0.7, table 0.75, seat 0.45, platform edge 0.9 above the track.
- **Pull an outline, do not stack boxes** (`sweep`): a vault, a skirting and a cornice catch the light where walls meet. Boxes with bevels are for what stands in the room.
- **Break the row.** Every second lamp dead, one flickering, a cable hanging down, a pipe with brackets, rubble along the wall and none in the middle, where people walk.
- **A floor that shines a little** (`wet` 0.3-0.6) doubles every lamp and shows how long the room is.
- **Dust, not fog.** 0.3-0.5 makes beams visible; more turns the picture into milk.
- **Leave two thirds dark.** Fear comes from what one cannot see. Show something harmless and still in the distance first, and change the room while the light is out.

## Whatever the genre

- **Foreground, middle, background** in every picture: grass or a stone close by, the game in the middle, a silhouette or
  haze behind.
- **One strong direction of light.** A scene lit from everywhere looks flat. By day, sun to ambient about 4:1.
- **One hero.** On the first screen the eye goes to one place: a door, a tree, a light. Lead a path or a line to it.
- **Three movements.** Even while the player stands still, at least three things move: wind, water, birds, smoke, cloth, light.
- **A sense of scale.** Put something everybody knows the size of into the picture: a door (2.1 m), a person (1.75 m), a step (0.17 m).
- **Sound.** It does half as much as the picture. Wind, footsteps that match the ground and one distant sound are enough for a first version.

## Filling in a vague request

When somebody only says "a realistic game", fill these six gaps yourself and say them in one sentence:

1. Place: one concrete place ("a foggy tea slope by the Black Sea", "a neglected metro station")
2. Hour and weather: from the table
3. Hero: what the eye goes to
4. What the player does: one verb (walk and light, drive, gather, flee, descend)
5. Camera: first person, over the shoulder, top-down, fixed
6. Device: desktop browser (default), phone, PC game
