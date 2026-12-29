# Techniques: what each is for, where to start, where it breaks

Read the entry of a technique before you use it. Values assume 1 unit = 1 metre. "Kit" is the ready code in
`assets/threejs/kit/`; for another engine, port the algorithm from there.

Contents: [Foundation](#foundation) · [World](#world) · [Light](#light) · [Movement](#movement) · [Camera and post](#camera-and-post)

## Foundation

The steps most often skipped, and half of the difference. Without them nothing below saves the picture.

**Ambient light (IBL).** Bake the sky or the room into an environment map and give it to every PBR material. Without it
shadows are black, metal is dead and plastic looks flat. Bake again when the sun has moved a few degrees, not every frame. Put the colour that
bounces off the ground into its lower half, or the underside of everything stays blue. Kit: `stage.js`.

**Exposure.** Sun, sky and lamps differ by orders of magnitude; one value does not fit all. Move it between 0.6 and 2 over
the day and let night stay dark: do not compensate fully.

**Bevels and wear.** No real edge is sharp. A bevel catches a line of light and the eye says "solid". At least 1-2 % of the
size of the object. Wear on outer edges, dirt in cavities. Kit: `sdf.js`, `enrich()`, `surface()`.

**Variation.** Copies differ in size, rotation and tone, and stand in groups rather than at equal distances. Nothing in
nature is there twice, and the eye finds a repetition within a second.

## World

**Ridged multifractal.** Mountain ridges. `n = 1 - |noise|`, square it, weight every octave with the one before. 6-8 octaves,
lacunarity 2.07 (exactly 2 lines up into a pattern), gain 2. Never alone: valleys with fBm, a domain warp of 100-200 m, then
droplet erosion. Flatten the playground with `shape`, protect it with `keep`. Mistake: the edge of the world shows; run a
coarse mesh to the horizon and let the haze take it. Kit: `terrain.js`.

**Procedural grass.** A fixed number of blades that follows the camera in tiles. 1 cm wide close by, 3-4 cm far away. Root dark and
cool, tip light and warm; normals lean upwards; wind runs as a wave over the field, not per blade. The ground must take its colour from the same
source, or a ring shows where the grass ends. Thin it out by number, never by length. It casts no shadow; dark roots do that job. Kit: `grass.js`.

**Signed distance fields.** A modelling tool: blend shapes (k = 5-20 % of the size), carve, wear them down with noise
(0.5-3 %), then turn them into a mesh. AO and curvature come free. Right for rocks, statues, arches, creatures, car bodies, furniture. Do
not raymarch a whole scene on screen; a mesh takes part in shadows, AO and physics by itself. Wrap small parts in `bound()`
to save time. Kit: `sdf.js`.

**Space colonization.** Trees, roots, veins, cracks, river networks. 800-1500 points in the crown, step 0.2-0.3 m, kill distance
1.5-2 steps. Thickness by the pipe model `r^e = sum of children^e`, e = 1.8-2.6. Turn leaf card normals outwards from the centre of the
crown, or every card shows. Make two levels of detail. Kit: `tree.js`.

**Texture mapping.** 5 texels per centimetre in first person, 2.5 in third person; what counts is the same density everywhere. No
UVs: project from two or three sides. Break the repetition with a second scale and slow noise. Linear albedo:
coal 0.03, soil 0.1, stone 0.2-0.3, snow 0.8; never pure black or white. Kit: `materials.js`.

**Normal mapping.** Bends the light, not the outline; model what matters for the silhouette. The green channel points the
other way in DirectX engines (three.js, Blender, Unity, Godot: OpenGL; Unreal: DirectX). If bumps look like dents, that is why. Too
strong looks like plastic. How to bake one: 3d-artist.md.

**Roughness map.** The map that carries most of the realism. No surface keeps one value; vary at least ±0.15. Dry soil 0.9, painted
metal 0.35-0.5, wet stone 0.1-0.3, still water 0.02-0.05. Metalness is 0 or 1; values between only where rust or dust fades in.

## Light

**Mie scattering.** Dust and moisture in the air: the halo around the sun, the pale horizon. Directionality g 0.76-0.9, turbidity 2 (clean
mountain air) to 10 (hazy city). The real gain: fog, sun colour and ambient light come from the same sky. Colours picked by
hand look like stage scenery. Kit: `atmosphere.js`, `setTime()`.

**Cascaded shadows.** Sharp nearby, wide far away. 2-3 cascades, 110-240 m, 1024-2048 px, blended at the borders. Keep the bias small (light
leaking under an object means it is too large), normal bias 2-4 cm. Beyond that, mountains shade the valley through one coarse map. Only the nearest cascade needs
drawing every frame. Kit: `stage.js`.

**Soft shadows.** A shadow softens with distance from its caster. PCF radius 1.5-3, or PCSS where the engine has it. The sun is 0.53° wide, an
overcast sky the whole dome. The contact point stays dark; AO or a contact shadow does that.

**Ambient occlusion.** GTAO, radius 0.4-0.8 m, half resolution, filtered over time. It darkens ambient light only: AO in
direct sun means it was multiplied in the wrong place. Dark halos: smaller radius. Bake the fine AO of a model, add screen AO between models.

**God rays.** They need three things together: something that blocks the light (branches, window, ridge), dust or haze, and a camera that
looks towards the light. If one is missing, switch them off. March through the shadow map in 12-24 steps at a third of the resolution. Kit: `volume.js`, `setShafts()`.

**Volumetric light.** The same idea for one lamp: street light, flashlight, projector. Phase g 0.3-0.6. Kit: `stage.glow(light)`.

**Emissive lights.** Without GI a glowing surface lights nothing. Put a light of the same colour next to it. Emission 3-8, above the bloom
threshold. Flames flicker 5-15 % with two speeds of noise. Many lamps: a pool of 2-6 real lights that the nearest lamps borrow. Kit: `lights.js`.

## Movement

**Procedural animation.** Weight comes from delay. Springs instead of lerp: 1.5-3 Hz, damping 0.5-0.8. A foot on the ground does not
slide: plan the step, fit the leg with two-bone IK. Everything alive breathes and shifts its weight. Kit: `animate.js` for people, `motion.js` for the rest (`Spring`, `ik2`, `createGait`).

**Verlet integration.** Cloth, ropes, chains, antennas. No stored velocity: the change of position is the velocity, constraints fix
the positions. 90 Hz steps, 6 iterations for cloth, 14 for ropes. Wind varies over the cloth. Kit: `createCloth`, `createRope`.

**Boids.** Birds, fish, insects. Separation over alignment over cohesion, 14 neighbours at most, a spatial hash. Without banking in turns a flock looks
like a pile of arrows. They avoid the ground and the player. 60-200 are enough. Kit: `flock.js`.

**Rigid body physics.** Fixed step (1/60) plus interpolation. Real densities: wood 600, stone 2600, steel 7800 kg/m³. If things
float as on the moon, the scale is wrong. CCD for small fast bodies. Jumps use 12-18 m/s² for gravity; the real 9.81 feels like slow motion. Kit: `createPhysics` (Rapier).

**Flow maps.** A texture that says where water runs. Blend two phases so that it never jumps, remove the part that would run into the
bank. 0.1-0.2 cycles per second. Also lava, clouds, sand storms, magic. Water is more than waves: absorption with depth (red goes first), clear
edges, foam. Kit: `water.js`.

**Rain particles.** 3-11 thousand thin lines in a box around the camera, 0.7 m long, 19 m/s. What sells rain is not the drops but wetness: albedo down by half,
roughness down, puddles on flat ground, rings on water, closed clouds, dim sun. One value `wet` drives them all. Kit: `weather.js`.

## Camera and post

Post finishes a good picture and never saves a bad one. It has to look right with everything off.

**Screen space reflections.** Wet roads, polished floors, metal. Shows only what is on screen: fade at the borders, fall back to the environment
map. Still water is better served by a planar mirror. Off in matte scenes, where it only costs.

**Motion blur.** A 180° shutter = 0.5. Scale it with the frame rate and cap it. Racing 0.6-0.8, exploring 0.2-0.4. Let players switch it off; it makes some of them sick.

**Bloom.** Threshold above 1 in HDR, strength 0.05-0.15. If a white wall or the sky glows, the threshold is too low. Everything glowing is the
best known sign of an AI-made game.

**ACES tone mapping.** Compresses highlights like film and adds contrast. Saturated neon shifts (blue to violet, red to orange); try AgX there. The
chain: linear maths, tone mapping once, sRGB output. Colour textures are sRGB; normal, roughness and AO are linear. Mixed up, everything looks washed out or burnt.

**Temporal anti-aliasing and upscaling.** Cures flickering grass and wires, and draws the scene at half to three quarters of the resolution. The price: every
material that moves vertices must also say where they were last frame, or it smears. Kit: TAAU in `stage.js`; `cut()` after a teleport.
