# Unity

Checked against Unity's documentation in December 2026 (Unity 6.7 LTS). Read the version of the project first
(`ProjectSettings/ProjectVersion.txt`); if a menu name does not match, open the manual of that version instead of guessing.

Contents: [Pipeline](#pipeline) · [Ten settings](#ten-settings-urp) · [Techniques](#where-each-technique-lives) · [Models and characters](#models-and-characters) · [Mobile](#mobile-urp) · [With an MCP server](#working-through-an-mcp-server)

## Pipeline

| Target | Pipeline | Why |
|---|---|---|
| Phones, web, Switch, mid-range PC, small team | **URP** | Right for most projects. SSR, GTAO, AgX and Surface Cache GI are built in since 6.7 |
| Strong PC or console, looks above all | **HDRP** | Volumetric fog, physical sky, clouds, SSGI, contact shadows, skin and hair shaders from the start; does not run on phones |

Never switch the pipeline of an existing project on your own: every material has to be converted. Ask.

## Ten settings (URP)

1. Project Settings > Player > Color Space: **Linear**
2. URP Asset: HDR on, Main Light Shadows 2048, **Cascade Count 3-4**, Shadow Distance 120-200, Soft Shadows High
3. Renderer: Forward+ or Deferred+ for many lights; Depth and Opaque Texture on (water, soft particles)
4. Renderer Feature Screen Space Ambient Occlusion; from 6.7 mode **GTAO**, radius 0.4-0.8, After Opaque off
5. Global Volume: **Tonemapping ACES** (or AgX), Bloom threshold 1.0, intensity 0.1-0.3, Color Adjustments > Post Exposure, Motion Blur 0.2-0.4, a light Vignette
6. Camera: Post Processing on, Anti-aliasing **TAA**, or Render Scale 0.6-0.8 with **STP**
7. Lighting window: ambient and reflections from the skybox; Reflection Probes with Box Projection where it matters
8. GI: from 6.7 on devices with compute **Surface Cache GI** (Renderer Feature + Volume override; Static Batching off, Default Mesh Buffer Target Raw; not together with baked GI). Older versions and phones: Adaptive Probe Volumes or lightmaps
9. Sun: change its strength together with the sky, never alone; 2500-3500 K when it is low
10. Textures: type Normal Map for normals, **sRGB off** for masks, Aniso 4-8

## Where each technique lives

| Technique | URP | HDRP |
|---|---|---|
| Mie, sky | The procedural skybox is weak; build Preetham or Hosek in Shader Graph, formulas in `kit/atmosphere.js` | Physically Based Sky, Volumetric Clouds |
| Cascaded, soft shadows | URP Asset > Shadows | Directional Light: PCSS, Contact Shadows, Micro Shadows |
| AO | SSAO feature (GTAO) | GTAO or ray-traced AO override |
| God rays, volumetric light | Not built in: a Renderer Feature that marches through the shadow map at half resolution | Fog override > Volumetric Fog, Local Volumetric Fog |
| SSR | From 6.7 Renderer Feature + Volume override; before that Reflection Probe or planar reflection | Screen Space Reflection override |
| Emissive | Lit > Emission (HDR colour) plus a light next to it | Emissive plus Area Light |
| Normal, roughness | Lit: smoothness = 1 - roughness | Mask Map: R metal, G AO, B detail, A smoothness |
| Ridged multifractal | C# into `TerrainData.SetHeights`; port `ridged` (`kit/env.js`) and `erode` (`kit/terrain.js`) | same |
| Grass | `Graphics.RenderMeshIndirect` with compute, or VFX Graph; logic in `kit/grass.js` | same |
| Space colonization | Port `growTree`, build a Mesh, add a LOD Group, save as prefab | same |
| SDF | Port `meshSDF` with Burst; run-time effects: VFX Graph SDF Bake Tool | same |
| Flow map | Two-phase UV offset in Shader Graph | Water System has current maps |
| Rain | VFX Graph (Particle System on phones) plus a global `_Wetness` | same |
| Boids, verlet | Jobs + Burst from a few hundred on; Cloth component for simple cloth | same |
| Rigid bodies | Interpolate on, Continuous Dynamic for fast ones, mass = density x volume | same |
| Motion blur, bloom, ACES | Volume overrides | Volume overrides |
| Game feel | Cinemachine (follow, Impulse for shake), `Time.timeScale` for hit stop, Input System rumble | same |

## Models and characters

| Step | How |
|---|---|
| Import | FBX from Blender (Apply Transform), or glTF through the glTFast package. Normals: Import. Tangents: Calculate Mikktspace |
| Mask from ORM | Unity wants metal in R and smoothness in A. Convert `occlusion, roughness, metal` or build it in Shader Graph |
| LODs | Meshes named `_LOD0`, `_LOD1` become a LOD Group; since 6.2 the importer can also create Mesh LODs itself |
| Second UV set | Generate Lightmap UVs, only for baked light |
| Rig | Rig > Humanoid: any human clip then fits any human model. Check the T-pose in the Avatar window |
| Movement | Animator with a blend tree over speed (idle, walk, run), root motion off for player control, clip speed matched to ground speed |
| Feet and gaze | Animation Rigging: Two Bone IK per foot with a raycast, Multi-Aim for head and chest, damping on the constraint |
| Skin | HDRP: Lit with Subsurface Scattering and a Diffusion Profile. URP: no built-in; wrap the light and tint the shadow edge red in Shader Graph |
| Hair | HDRP: Hair Shader Graph. URP: cards, Lit, alpha clipping with alpha to coverage, both sides, roughness 0.4 |
| Eyes | HDRP: Eye Shader Graph. URP: separate clear dome, smoothness 0.95, over a matte iris |
| Cloth | HDRP: Fabric Shader Graph. URP: Lit, smoothness 0.1-0.3, a weave as detail normal |
| Crowd | LOD Group down to one material, GPU instancing or animation baked into textures beyond 40 m |

Capsule hero: keep the object with Character Controller and scripts, disable its Mesh Renderer, put the character below it as a child and feed the
Animator with the measured speed. Gameplay stays untouched.

## Mobile (URP)

One cascade 1024, Shadow Distance 40-60, MSAA 4x instead of TAA, SSAO off or at half resolution, no SSR and no volumetrics, baked light plus probes, Bloom on low, textures ASTC
6x6, 150-300 thousand triangles in view, 100-150 draw calls. Use Adaptive Performance against heat. Here realism comes from light, colour and well baked AO, not from effects.

## Working through an MCP server

- Read first: scene hierarchy, pipeline, version, existing Volumes. Then change in small steps and look at the console after each.
- Names: `M_` for materials, `T_` for textures, or whatever the project already does.
- Put generators behind a menu item (`[MenuItem("Realistic/...")]`), so the user can build the scene again.
- Take a picture of the Game view and go through the table in SKILL.md. An empty console does not mean that it looks good.
