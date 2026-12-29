# The 3D artist's craft

What separates a model that looks made from one that looks generated. Use the words below when you plan, and do the
steps, not just the words. Everything here can be done in two places:

- **Blender**, through `scripts/blender_tools.py` (command line, `pip install bpy`, or a Blender MCP server)
- **The browser**, through `assets/threejs/kit/model.js`, when the model comes from code

Contents: [One prop, start to finish](#one-prop-start-to-finish) · [Form](#1-form) · [High poly](#2-high-poly) · [Low poly and topology](#3-low-poly-and-topology) ·
[Shading and normals](#4-shading-and-normals) · [UVs](#5-uvs) · [Baking](#6-baking) · [Materials and textures](#7-materials-and-textures) ·
[Skin, hair, eyes, cloth](#8-skin-hair-eyes-cloth) · [Rigging](#9-rigging-and-deformation) · [Ready for the game](#10-ready-for-the-game) · [Presentation](#11-presentation) · [Hand-over check](#hand-over-check)

## One prop, start to finish

Blockout, detailed model, quads, UVs, bake, material, LODs, collision, check. In that order: every step rests on the one before.

**In Blender.** Any detailed or messy model in, a game model out:

```bash
pip install bpy        # or use an installed Blender: blender -b -P blender_tools.py -- model.glb ...
python scripts/blender_tools.py model.glb --faces 4000 --size 2048 \
  --maps normal,ao,curvature,color,roughness --lods 0.4,0.12 --collision --preview --out model_game.glb
```

Then look at the preview picture and the printed report. Add `--hard 0.01` for machines and furniture, `--voxel` when the parts overlap or
have holes, `--uv smart|seams|keep` to choose how it is unwrapped. For anything special, `import blender_tools as bt` and call the steps one by one:

```python
high = bt.load('sculpt.glb')[0]
low  = bt.quad_remesh(high, faces=5000, sharp=False, symmetry=True)   # quads; one half, mirrored
bt.seams_by_region(low, lambda c, n: c.y < 0)                         # a cut wherever the answer changes
bt.unwrap(low, 'seams'); bt.pack([low], weights={'face': 1.5})        # more pixels where people look
maps = bt.bake(high, low, 2048, ['normal', 'ao', 'curvature'], cage=0.01)
bt.lods(low); bt.collision(low); bt.preview([low], 'look.png', mode='wire'); bt.export_glb([low], 'out.glb')
```

**In the browser.** The same steps for models made with `sdf.js`:

```js
const high = new THREE.Mesh(meshSDF(shape, { min, max, res: 190 }));
const low  = new THREE.Mesh(quadMesh(plainShape, { min, max, cell: 0.02 }));     // even quads, points relaxed along the surface
unwrap(low, { size: 1024 });
const maps = await bakeMaps(high, low, { size: 1024, cage: 0.014 });              // normal, ao, curvature
low.material = surface('paint', { space: 'object', tint: 0xa32018, maps });       // wear and dirt follow the baked maps
createInspector(stage, low, { maps }).view('wireframe');                          // or clay, checker, normal, ao, curvature ...
await exportGLB(stage, low, 'hydrant.glb');                                       // for Unity, Unreal, Godot, Blender
```

Try it with `hydrant()` from `kit/props.js`. The repository of this skill has a page for it, `examples/model-viewer`, which shows every view and takes your own GLB by drag and drop.

## 1. Form

| Term | What it is for | When, typical value |
|---|---|---|
| Reference | Real objects drive the shapes, not memory | 3-5 photos per prop: whole, detail, material, scale |
| Blockout, greybox | Proportion and layout with plain shapes | First, always. Judge it from the game camera, not from close up |
| Primary, secondary, tertiary form | Mass, then parts, then surface detail | Do not start the next one before the last one reads. Roughly 70 / 25 / 5 % of the attention |
| Silhouette | The outline people recognise from afar | Paint the model black: still clear? If not, no texture will help |
| Big, medium, small | Shapes in uneven sizes look designed, even ones look generated | No two neighbouring parts of the same size or spacing |
| Proportion, scale | Doors 2.1 m, tables 0.75 m, steps 0.17 m, people 1.75 m | 1 unit = 1 m. Check next to a person |
| Kitbash | New objects from a set of finished parts | Machines, ruins, clutter. Fuse the seams or hide them |
| Modular kit | Walls, floors and corners that snap together | Buildings. Grid 1, 2 or 4 m; pivot in the corner |
| Pivot, origin | The point an object turns and stands on | Bottom centre for props, the hinge for doors |
| Negative space | Holes and gaps, which make a shape light and readable | Railings, chairs, branches |

## 2. High poly

The detailed model exists to be baked. It may have millions of faces; nobody will ever load it.

| Term | What it is for | When, typical value |
|---|---|---|
| Sculpt | Organic form and wear by pushing the surface | Creatures, rocks, cloth, damage. In code: SDFs plus `erode` |
| Subdivision surface | A coarse cage becomes a smooth surface (Catmull-Clark) | Level 2-3. Hard surfaces and characters |
| Support loops, crease | Extra edges that keep a subdivided corner tight | Two loops, 5-10 % of the edge length away |
| Boolean | Cut or join solids | Panels, holes. Clean up with a remesh or a bevel afterwards |
| Voxel remesh, dynamesh | One closed skin from overlapping parts | Before sculpting or automatic retopology. Voxel = 1/200 of the size |
| Bevel, chamfer | Rounds edges so that they catch light | Every visible edge. 1-2 % of the size, 2-3 segments. The cheapest gain there is |
| Displacement | Real relief from a height map | Bricks, bark, ground on the high poly |
| Floaters | Detail that hovers over the surface and is only baked | Screws, vents, rivets. 1-2 mm above |
| Cloth simulation | Folds nobody can draw by hand | Clothes, flags, tablecloths. Simulate in metres; let the cloth grow 3-4 % for natural folds |
| Alpha, stamp | A small height image pressed into the sculpt | Stitches, scales, pores, letters |

## 3. Low poly and topology

| Term | What it is for | When, typical value |
|---|---|---|
| Retopology | A light, ordered mesh over the detailed one | Every sculpt, scan and AI-generated mesh. `quad_remesh`, `quadMesh`, by hand for faces |
| Quad | Four-sided face: bends evenly, subdivides, takes loops | Anything that deforms or is edited again. Engines cut them into triangles, which is fine |
| Triangle, n-gon | Three sides; more than four sides | Triangles are fine on rigid flat parts. No n-gons on curved or bending ones |
| Edge flow | Edges run along form, muscles and folds | Loops around eyes and mouth, rings around limbs |
| Edge loop, ring | A closed line of edges | 3 loops at every joint: elbow, knee, finger. Without them the joint collapses |
| Pole | A point where 3 or 5+ edges meet | Unavoidable. Keep it off joints and shiny curves |
| Manifold, watertight | Every edge has two faces, no holes | Needed for remeshing, baking, 3D print, collision. `make_manifold`, `clean` |
| Density | Same size of faces on screen, more on the outline | Faces where the silhouette or the deformation needs them, none on flat parts |
| Budget | Triangles per object at its closest view | Small prop 300-1,500 · prop 2-8k · weapon in first person 15-40k · car 30-100k · hero 30-80k · crowd 5-15k |
| Symmetry | Model and remesh one half | Faces, bodies, most machines. A loop then runs down the middle |

Automatic retopology is good, not perfect. `quad_remesh` tries several settings, keeps the closest one and repairs what it can; look for the rest:

| After the remesh | Cause | Cure |
|---|---|---|
| Black triangles that stay black in any light | Quads folded over a neighbour | `unfold(low, high)`; `report()` counts them as folded triangles |
| A pinhole, or texture torn into stripes around one point | A face is missing, often beside an open rim | `close_holes(low, high)`, then unwrap again |
| Brim, strap or finger gone | Part thinner than the voxel size | Smaller `voxel`, more faces, or remesh that part alone. `low['gap']` is the worst distance to the sculpt |
| Eyes, mouth or ears melted | Too few quads there | Enlarge those spots before the remesh, shrink them back afterwards |
| Everything refused | One edge with three faces | `make_manifold`, or `voxel` |

## 4. Shading and normals

| Term | What it is for | When, typical value |
|---|---|---|
| Smooth, flat shading | Normals shared or split between faces | Smooth everywhere, plus bevels or hard edges |
| Hard edge, smoothing group | A split normal at a sharp corner | Angle over 40-60°. **Every hard edge must also be a UV seam**, or the bake shows a line |
| Weighted normals | Large faces decide the normal, so flat sides stay flat | Bevelled hard surfaces, always. `hard_surface(obj, 0.01)`; in three.js `computeVertexNormals()` on an indexed bevelled mesh does it |
| Normal transfer | Borrowed normals from a simple shape | Leaf cards take those of the crown, hair cards those of the scalp, or every card shows |
| Tangent space | The frame a normal map is written in | MikkTSpace everywhere. Bake and engine must use the same one, otherwise seams light up |
| OpenGL, DirectX normals | Which way green points | OpenGL: three.js, Blender, Unity, Godot. DirectX: Unreal. Flip green when moving |

## 5. UVs

| Term | What it is for | When, typical value |
|---|---|---|
| Seam | Where the skin is cut open to lie flat | Along hard edges, under arms, inside legs, behind the head: where nobody looks |
| Island, shell | One connected piece in the UV square | Few and large. Under 30 for a prop by hand; automatic tools make more. Browser: `unwrap(mesh, { bend })`, larger means fewer |
| Unwrap: angle based, conformal, minimum stretch | Ways to flatten an island | Angle based for organic parts, box or cylinder for hard ones |
| Stretch, distortion | Texture pulled one way more than the other | Check with a checker map. Below 5 % of the surface over 2:1 |
| Texel density | Pixels per centimetre | Same over the whole scene: 5 in first person, 2.5 in third, 10+ for hands and faces. Give more to what is seen, less to soles and backs |
| Padding, margin | Free pixels between islands | Size / 256, so 8 px at 2048. Too little and neighbours bleed into the distance |
| Packing | Using the square | 65-85 % by hand, 50-70 % by machine. Both tools turn the islands and give them equal density |
| Mirrored, overlapping UVs | Two sides share pixels | Bolts, straps, gloves. Offset the copies by 1 before baking |
| Trim sheet | One texture with strips for many objects | Buildings, sci-fi, furniture: one material, sharp detail everywhere |
| Tiling texture | Repeats without a seam | Walls, ground, cloth. Break it with slow noise, a second scale and decals |
| Atlas | Many objects in one texture | Small props, fewer draw calls |
| UDIM | Several UV squares per model | Film and hero characters; merge for games |
| Lightmap UV, UV2 | A second set without overlaps for baked light | Static objects with baked lighting. Padding 4+ px at lightmap size |

## 6. Baking

Rays run from a shell around the light model to the detailed one and write what they find into the texture.

| Term | What it is for | When, typical value |
|---|---|---|
| Normal map | Small form as light | Every baked prop |
| Ambient occlusion | How much sky a point sees | Dirt, contact, multiplied into ambient light only. **Bake each part alone**, or a hat leaves its shadow on the forehead |
| Curvature | Edge or cavity | Edge wear, dust in grooves: the most useful mask of all |
| Thickness | How much light gets through | Skin, wax, leaves, ears |
| Position, world normal | Where and which way | Mud from below, dust and snow from above, sun bleaching |
| ID, colour mask | Which material goes where | One texture set with several materials |
| Bent normal | Direction of the open sky | Better ambient light in high-end engines |
| Height | Depth of relief | Parallax, blending ground materials |
| Cage | The shell the rays start from | 1-3 % of the size. `cage=` in metres |
| Skew | Rays hit detail at a slant | Add an edge loop near the detail, or bake a straight and a smooth version and blend |
| Match by name, explode | Neighbouring parts do not catch each other's rays | `screw_high` with `screw_low`; bake part by part |
| Supersampling, dilation | Clean edges; colour runs over island borders | Bake at double size and shrink; dilate before mipmaps |

| What you see in the bake | Cause | Cure |
|---|---|---|
| Holes, black spots | cage too thin, or normals inside out | wider cage; recalculate normals |
| Detail of another part | cage too thick, parts baked together | thinner cage; one part at a time |
| Lines along every seam | too little padding, blur over the empty background, tangents do not match | pad first, then filter; MikkTSpace |
| Waves on flat sides | few vertices with stretched smooth normals | bevel + weighted normals, or a hard edge with a UV seam |
| Everything looks dented | green channel | flip green |
| Faceted highlights | 8 bit normal map in JPEG, or flat shaded high poly | PNG, BC5; shade smooth |

## 7. Materials and textures

| Term | What it is for | When, typical value |
|---|---|---|
| PBR: albedo, roughness, metalness, normal, AO | Materials that react right in any light | Always. Albedo without light or shadow in it |
| Albedo range | Real things are neither black nor white | Linear 0.03 (coal) to 0.8 (snow); most things 0.1-0.4 |
| Metalness | Metal or not | 0 or 1. Metal takes its colour from reflections: iron 0.56, gold (1, 0.77, 0.34), copper (0.95, 0.64, 0.54) |
| Roughness breakup | Fingerprints, streaks, worn spots | ±0.15 at two scales. It makes more difference than the colour |
| Fresnel, F0 | Reflection at a glancing angle | 4 % for everything that is not metal; do not touch it |
| Macro variation | Slow colour change over metres | ±10 %, hides tiling |
| Detail normal | A second, finely tiled normal map | Cloth weave, skin pores, leather grain up close; 10-30 repeats |
| Smart material, mask generator | Wear and dirt derived from the baked maps | Edge wear = curvature + noise. Dirt = cavity + low AO. Dust = up. Rain streaks = down, below ledges |
| Layers with a story | Base, paint, chips, rust, dirt, dust | In the order it happened. What touched, scratched or rained on it, and where? |
| Decal | A picture laid over a surface | Signs, cracks, leaks, blood, tyre marks |
| Vertex paint | A value per point | Wet edges, blended ground, moss, wind strength |
| Height blend | Stones stand out of the sand instead of fading | Ground materials |
| Parallax occlusion | Depth without geometry | Bricks, pebbles nearby; not at the outline |
| Triplanar, biplanar projection | Texture without UVs | Rocks, terrain, SDF models. `surface()` does it |
| Clearcoat | A second glossy layer | Car paint, varnish, wet eyes |
| Emission, opacity mask | Glow; cut-out | Lamps, screens; leaves, fences, hair |
| Channel packing | Three grey maps in one file | ORM (AO, roughness, metalness) for three.js, Unreal, Godot; Unity wants smoothness = 1 - roughness in alpha |
| Colour space | How numbers are read | Albedo and emission sRGB, everything else linear |
| Compression, mipmaps | Memory and calm surfaces | BC7 colour, BC5 normal, ASTC on phones; mipmaps on, anisotropy 4-8 |

## 8. Skin, hair, eyes, cloth

| Term | What it is for | When, typical value |
|---|---|---|
| Subsurface scattering | Light enters, spreads, comes out red | Skin, wax, leaves, marble. Radius red 1 cm, green 0.3, blue 0.15 |
| Pores, micro normal | Skin that is not plastic | Detail normal at 20-30 repeats, strongest on nose, cheeks, forehead |
| Skin zones | Oily, dry, red, bony | Roughness 0.35 on nose and forehead, 0.55 on cheeks; redder nose, ears, knuckles |
| Hair cards | Ribbons with strands painted on them | Three layers: dense base, breakup, single flyaways. Normals from the scalp |
| Anisotropic highlight | The shine runs across the strands | Hair, brushed metal, satin. Two highlights for hair: white, and one in the colour of the hair |
| Root and tip | Dark at the root, light at the tip | Hair, fur, grass |
| Cornea, limbal ring, wet line | What makes an eye alive | Clear bulge over the iris, dark rim around it, a line of water along the lower lid |
| Lid shadow | The upper third of the eyeball is in shade | Always. Without it people stare |
| Sheen, fuzz | A soft bright rim on cloth | Wool, velvet, cotton |
| Folds: pipe, drop, zigzag, spiral, half-lock, diaper, inert | The seven ways cloth hangs | Pipe from one point, zigzag behind the knee and at the ankle, half-lock in the elbow |
| Seams, stitches, hems | Clothes are sewn | A groove with a row of stitches 3-4 mm beside it; a hem with thickness |

## 9. Rigging and deformation

| Term | What it is for | When, typical value |
|---|---|---|
| Armature, skeleton | Bones that carry the mesh | Mixamo or Unreal names, so that animations fit |
| Bind pose: A, T | The pose the mesh is skinned in | A-pose (45°) for shoulders that look right |
| Skin weights | Which bone moves which point | 4 influences at most, sum 1, soft over 2-3 loops at joints |
| Twist bones | The forearm turns along its length | Forearms and thighs of heroes |
| Blend shape, morph, shape key | Points move without bones | Faces, blinking, corrective shapes for shoulders and knees |
| IK, FK | Foot decides the leg; hip decides the leg | IK for feet and hands on things, FK for swinging arms |
| Root motion | The animation moves the body | Attacks, climbing; walking is better driven by the game |
| Retargeting | One animation on another skeleton | Mixamo clips on your own hero |
| Socket | A named point on a bone | Weapon, lamp, backpack |
| Secondary motion | Things that hang lag behind | Hair, cloth, straps, bags: springs or verlet |

## 10. Ready for the game

| Term | What it is for | When, typical value |
|---|---|---|
| LOD | Lighter copies for the distance | 100, 40, 12 %. Switch when the object is about 1/4 and 1/10 of the screen height. Fade or dither the change |
| Impostor, billboard | A picture instead of a model | Trees and buildings on the horizon |
| Collision mesh | Simple shape for physics | Boxes, capsules, one convex hull of up to 64 faces. Never the visible mesh |
| Instancing | One mesh drawn many times | Anything there are more than 10 of |
| Draw calls, material slots | What the CPU pays for | One material per prop, two for heroes plus hair and eyes |
| Occlusion, culling | Not drawing what nobody sees | Split large models so that parts can be skipped |
| Freeze transforms, axis, units | The model arrives upright and life-size | Apply scale and rotation; glTF: y up, metres, looks to +z |
| Naming | Engines and people find things | `SM_Crate_LOD1`, `UCX_Crate`, `T_Crate_N`, `M_Crate` |

## 11. Presentation

- **Clay first.** One grey material and one lamp show whether the form works. Texture hides mistakes only from the person who made them.
- **Raking light**, almost along the surface, for normal maps and dents. Turn the light, not only the model.
- **Three lights** for a portrait: warm key from the side and above, cool fill at a quarter of it, rim from behind to cut the outline free.
- **Lens** 50-85 mm (vertical FOV 20-30°). Wide lenses make small things look like toys and noses long.
- **Contact.** It stands on something, throws a shadow, and has dust or leaves around its foot.
- **Turntable, wireframe, maps** next to the picture: that is what other artists look at. `createInspector`, `preview(mode='wire')`.

## Hand-over check

`report()` (both tools) prints the numbers; look at the pictures for the rest.

- [ ] Silhouette clear when painted black, proportions right beside a person
- [ ] No sharp edge that would be round in reality
- [ ] Quads over 95 % on parts that bend; no holes, no folded triangles, no inverted normals
- [ ] Triangles within the budget, LODs and collision present
- [ ] Stretched surface under 5 %, one texel density, enough padding
- [ ] Normal map shows no seams under raking light, green channel right for the engine
- [ ] Roughness varies; wear on edges, dirt in cavities, a reason for both
- [ ] Metalness 0 or 1, albedo between 0.03 and 0.8 linear
- [ ] Pivot at the foot, scale applied, sensible names, one or two materials
- [ ] Seen from the distance and angle of the game camera, in the light of the game
