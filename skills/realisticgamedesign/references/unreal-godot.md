# Unreal and Godot

State of December 2026: Unreal 5.8, Godot 4.7 stable with 4.8 in beta. If a setting has another name, open the
documentation of the project's version; do not give menu paths from memory.

Contents: [Techniques](#techniques) · [Models and characters](#models-and-characters) · [First things first](#first-things-first)

## Techniques

| Technique | Unreal 5.8 | Godot 4.7 (Forward+) |
|---|---|---|
| Ambient light, GI | Lumen; Lumen Lite (beta) for mid-range | Sky + SDFGI outside, VoxelGI or LightmapGI inside |
| Mie scattering | Sky Atmosphere, Volumetric Cloud; sun marked as Atmosphere Sun Light | PhysicalSkyMaterial (rayleigh, mie, turbidity) |
| Cascaded, soft shadows | Virtual Shadow Maps, Source Angle 0.53 | DirectionalLight3D: PSSM 4 Splits, Blend Splits, Angular Distance 0.5 |
| Many lights with shadows | MegaLights (ready for production in 5.8) | Few shadowed lights, the rest baked |
| AO | Part of Lumen, otherwise GTAO | Environment > SSAO and SSIL |
| God rays, volumetric light | Exponential Height Fog > Volumetric Fog; Volumetric Scattering Intensity on the light | Environment > Volumetric Fog, FogVolume; Volumetric Fog Energy on the light |
| SSR | Lumen Reflections | Environment > SSR (rewritten in 4.6) |
| Emissive | Lights its surroundings through Lumen; add a light if the surface is small | Emission plus OmniLight or SpotLight; rectangular area light since 4.7 |
| Normal maps | DirectX, green flipped (Flip Green Channel in the texture) | OpenGL |
| PBR | Substrate or Default Lit | StandardMaterial3D, ORMMaterial3D |
| Ridged multifractal | Heightmap into Landscape, or PCG; algorithm in `kit/env.js` | FastNoiseLite (Ridged, domain warp) + ArrayMesh |
| Grass | Landscape Grass or PCG | MultiMeshInstance3D with a vertex shader, logic in `kit/grass.js` |
| Space colonization | Procedural Vegetation Editor (experimental), or a mesh from outside | Port `growTree` to C# or GDScript, ArrayMesh |
| SDF | Modeling Tools (Voxel), Geometry Script | Port `meshSDF` |
| Flow map | FlowMaps material function, Water plugin | ShaderMaterial with two UV phases |
| Rain | Niagara, Material Parameter Collection "Wetness" | GPUParticles3D, global shader uniform |
| Boids | Niagara or Mass Entity | C# with RenderingServer, compute for large flocks |
| Verlet | Cable Component, Chaos Cloth | SoftBody3D, or port `Verlet` |
| Rigid bodies | Chaos, substepping on | Jolt (default for new projects since 4.6), Physics Interpolation on |
| Motion blur | Post Process: Amount 0.3-0.5 | Not built in; needs a CompositorEffect |
| Bloom, tone mapping | Bloom 0.3-0.6; the filmic tone mapper is ACES based | Glow; Tonemap ACES or AgX |
| Anti-aliasing | TSR | TAA or FSR 2 |
| Game feel | Camera Shake, Global Time Dilation, Force Feedback | Camera on a spring, `Engine.time_scale`, `Input.start_joy_vibration` |

## Models and characters

| Step | Unreal 5.8 | Godot 4.7 |
|---|---|---|
| Import | FBX or glTF, Import Normals and Tangents; 1 unit = 1 cm | glTF or a `.blend` file; 1 unit = 1 m |
| Detail | Nanite for static meshes; LODs for characters, thin leaves and phones | LODs are generated on import; visibility ranges for whole objects |
| Realistic person | MetaHuman (Creator runs inside the editor) | MPFB or Mixamo, through Blender |
| Other rigs | IK Rig + IK Retargeter | Import dialog: BoneMap with SkeletonProfileHumanoid |
| Movement | Motion Matching, or a Blend Space over speed; Stride Warping | AnimationTree with a BlendSpace over speed |
| Feet and gaze | Foot Placement, Control Rig, Look At node | `TwoBoneIK3D` (since 4.6), `LookAtModifier3D` |
| Skin | Subsurface Profile | StandardMaterial3D > Subsurface Scattering, Skin Mode |
| Hair | Groom strands close by, cards further away, Hair shading model | Cards: alpha scissor or hash with alpha antialiasing, anisotropy |
| Eyes | Eye shading model, or the MetaHuman eye | Clear dome (clearcoat, roughness 0.05) over a matte iris |
| Cloth | Cloth shading model with fuzz | Roughness 0.8-0.95, a little Rim |

Capsule hero: keep the pawn or CharacterBody3D with its collision shape, hide the capsule mesh, attach the character as a child, and drive the
animation with the measured speed.

## First things first

**Unreal:** limit Auto Exposure (Min and Max EV100), or the scene brightens and darkens on its own and no setting holds.

**Godot:** make sure the renderer is Forward+. Mobile and Compatibility have no SSR, SSIL, SDFGI or volumetric fog; for phones, plan with baked light.
