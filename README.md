# Voxel Builder — asset viewer

Procedural heightmaps are generated from each block texture at runtime; no
ready-made PBR/heightmap assets and no normal-map textures are used.

The `minecraft/` asset tree is mirrored from the installed **Minecraft 26.3**
release jar. Viewer-only shaders under `shaders/viewer/` and the custom
environment sky are preserved.

**Toggle:** in the **Settings** menu, the `Heightmaps: On/Off` button (or `H`)
switches the heightmap shading live. The choice is stored in `localStorage`; the
default comes from `viewer/config.json` -> `render.heightMap`.

**Algorithm** (`index.html`, "PROCEDURAL HEIGHT MAPS"):

1. Read the albedo texture and collect every unique opaque RGB colour in the
   frame. Transparent cutout pixels are excluded.
2. Compare all of those colours against each other, sorted globally by Rec. 709
   luminance. Each colour gets a rank in that palette, so identical colours
   always get identical depth and rare colours keep their true rank.
3. Map each pixel to its colour's rank in 0..1, apply gamma, and optionally
   quantize the result into flat height levels. No neighbouring pixels are
   compared when defining depth; the darkest colour is the lowest and the
   brightest is the highest (no inversion).
4. The shader consumes that heightmap, not a normal-map image:
   - tangent-space normals are derived from height differences in the fragment
     shader;
   - a crisp edge term adds a thin highlight on the side of each height step
     whose surface normal faces the light, and a shadow on the opposite side
     ("outlined" relief). A height rise is lit where the gradient points away
     from the light, so dark mortar lines stay recessed. The time-of-day
     sun/moon direction is converted per face in the vertex shader using
     per-face tangent/bitangent attributes; the fragment only does one dot.
     There is no per-fragment world-to-tangent light transform;
   - low areas are darkened with a height cavity/AO term.
   The height field is expanded to 256x with nearest-neighbour steps, so the
   bevels stay crisp at screen resolution instead of being smoothed. The
   heightmap edges are matched (periodic) so same-texture blocks meet without a
   seam, and a per-vertex `faceScale` keeps the bevel width constant on slabs,
   stairs and other non-unit faces. The WebGL canvas renders at up to 3x device
   pixel ratio for the same reason.
5. Animated textures (vertical frame strips such as lava, magma, sculk,
   lanterns and command blocks) get a separate height field for every frame.
   The frames are stored left-to-right in one horizontal atlas, and the shader
   selects the atlas cell matching the current albedo frame (`uHeightFrames`).
6. Everything is surface shading only. Block geometry is not displaced or
   tessellated; there is no real height.

### Swimming look control

Implemented from `movement/docs/15-SWIM-LOOK-TRACE.md`:

- `Entity.updateSwimming` start: sprint + underwater + water at the feet block.
- continuation: sprint + in water, even after the head leaves the surface.
- `lookY = sin(player.pitch)`; the old pitch is the inverse of
  Minecraft `xRot`, so this equals `-sin(xRot)`.
- vertical pull `v += (lookY - v) * m` before the movement integration.
- `m = 0.085` when `lookY < -0.2`, otherwise `0.06`.
- assist only when looking down/level, jumping, or the block at `y + 0.9` is
  water.
- `LivingEntity.aiStep`/`LocalPlayer.goDownInWater` still add the basic water
  `+0.04` Space / `-0.04` Shift impulses. These are separate from and happen
  before the swimming look assist; Space also enables the look assist while
  submerged.
- Shift while already swimming is treated as a dive input: the crouch pose is
  suppressed, the swim pose and sprint state remain, and `goDownInWater` sinks
  the player.
- water drag/depth rules are unchanged.
- `jumpOutOfFluid`: a horizontal collision with room above sets `vel.y = 0.3`.
- horizontal movement remains WASD relative to yaw only.

### Elytra mode

Press `G` or use **Settings → Elytra: On/Off**.

- Toggling on equips the glider; it does **not** start gliding or disable
  creative flight.
- Creative fly/glide uses the shared jump edge and 7-tick double-tap window:
  - first edge arms the timer and may start gliding if airborne, not flying,
    not in liquid, not on a climbable;
  - second edge within 7 ticks toggles creative flight and suppresses gliding
    for that edge;
  - while `flying` is true, gliding is rejected;
  - to go from flying to gliding, toggle flight off, release jump, then press
    jump again.
- Starting requires the documented jump edge while airborne, not on a
  climbable, and not in liquid.
- `LivingEntity.updateFallFlyingMovement` is implemented from
  `movement/docs/16-GLIDING.md`: gravity/lift from look pitch, dive steering,
  up-pitch momentum conversion, horizontal alignment, and final
  `0.99, 0.98, 0.99` damping.
- Pitch controls climb/dive; horizontal steering remains look-relative.
- Ground and creative flight clear the state; climbable blocks stop it.
  Water/lava takes travel precedence while the fall-flying flag can remain set,
  matching §3.4 of the doc.
- FALL_FLYING uses the documented **0.6 × 0.6** hitbox with **0.4 eye
  height**; the pose is refreshed again when gliding ends.
- The camera has no elytra-specific branch in 16-GLIDING. It uses the normal
  third-person distance/clip and smooths the eye height toward 0.4 at 0.5 per
  tick; there is no gliding FOV or camera roll.
- The avatar uses 26.3 `AvatarRenderer` fall-flying rotation (including the
  quadratic fall-flying scale and flying yaw correction), the source
  `ElytraAnimationState` values, and the `ElytraModel` / `WingsLayer` wings
  when the glider is equipped. The HUD reports `Gliding` (or `Swimming` when
  both flags are active).
- Durability, wall-impact damage, firework boosts and server movement checks
  are not implemented in this single-player viewer.

### Mouse input

The viewer applies pointer-lock movement the same way as 26.3 `MouseHandler`:
the first move following cursor capture is ignored, then every raw
`movementX/movementY` delta is applied in full. There is no per-event clamp, no
distance spike drop, and no long-gap discard. The previous 120 px cap and
large-delta filters made normal fast mouse motion gradually slow the camera or
stop it for an event even though the renderer was still running at full FPS.

`window.__mouseStats` records `ignoredFirst`, `applied` and the last raw delta.
Pointer lock is requested with `{ unadjustedMovement: true }` so Chromium
disables OS mouse acceleration, matching the relative units used by Java
`MouseHandler`; browsers that reject the option fall back to normal pointer
lock. This is the remaining source of a "100% sensitivity feels faster" result:
with accelerated pointer lock the browser's `movementX/Y` is not the raw unit
used by the Minecraft formula.

## Transparent rendering split

The custom OIT overlay now owns only **honey and slime** — the two blocks
that need order-independent translucent shells. Glass, ice, stained/tinted
glass, nether portals, water/lava and other translucent geometry use Three's
transparent path with normal material culling and per-face sorting.

Those blocks are emitted through Three.js' transparent path again. That restores:

- the animated 16x512 `water_still` strip cropping and per-frame `offset.y`,
- the water opacity/blending,
- fluid face batching,
- per-face view-depth sorting.

The OIT overlay still gives honey/slime the order-independent shells they need.
Glass/ice use Three's FrontSide material culling, so a glass wall only shows
its visible surfaces instead of both OIT layers.
Its translucent shading now uses the live scene sun/moon direction, sun/moon
color and ambient light instead of a fixed studio direction. The directional
and ambient terms are used at full scene intensity; an earlier arbitrary 0.55
gain made honey much darker than the surrounding lit blocks. The light is
peak-normalized before the texture multiply so pale ice/glass textures keep
their blue/clear hue instead of clipping to flat white in daylight. Water and lava use
the Three.js lighting path as before.
The overlay shares Three's WebGL2 context and main canvas. It renders its OIT
targets, then blends the composite directly into the main framebuffer with
straight-alpha blending; there is no second WebGL context or canvas compositing
pass. Its render pass resets `depthMask`/`colorMask` before clearing the
framebuffer, and Three's cached GL state is reset around the manual overlay
commands. The shared drawing buffer is sized from the main renderer, so the
overlay stays aligned under the command bar and in windowed mode.
This split exists because weighted OIT is appropriate for small solid
translucent cubes but not for a large animated connected fluid surface.

### FPS counter and hardware input on touch devices

The viewer shows a small FPS counter in the upper-left of the game viewport,
updated from actual animation-frame timings every 500 ms.

Touch devices keep the mobile control overlay, but hardware keyboard/mouse
input is accepted too:

- mouse drag on the canvas looks with normal mouse sensitivity (a fallback
  when Pointer Lock is unavailable);
- a mouse click tries the normal immersive/pointer-lock path;
- clicking the game blurs any focused text field so W/A/S/D/Space/Shift reach
  the gameplay key handler;
- touch taps still only use the mobile drag-look path and do not request
  pointer lock.

### Mobile rendering

The WebGL canvas always uses the native device pixel ratio; there is no
internal resolution cap or adaptive reduction. Instead mobile saves
fragment and CPU work:

- block materials use stock Lambert shading without heightmap relief,
  reflection/env-map sampling or surface-map shaders;
- translucent face sorting is throttled to 15 Hz instead of every frame.

Heightmaps, reflections and translucent sorting remain enabled on desktop.
This targets dense alpha-tested foliage, where the bottleneck is per-fragment
shader cost while looking through many foliage layers.

### Chunked frustum and occlusion culling

World geometry is split into 16x16x16 chunks per material. Each chunk gets a
world-space AABB, so Three's normal frustum culling can reject offscreen
chunks instead of only testing one whole-world material mesh.

After the opaque scene is rendered, WebGL2 `ANY_SAMPLES_PASSED` occlusion
queries can test chunk AABBs against the depth buffer. The query hull must be
the full closed cube; an open hull drops faces and makes chunks look wrongly
occluded. Results are asynchronous and conservative (an AABB that intersects an
occluder stays visible). Chunks whose AABB is not fully inside the central
viewport are never occlusion-hidden; this prevents screen-edge chunks (and a
flat plane seen from its middle) from developing missing triangles. The query
hull is padded by 0.5 block to break coplanar depth ties in favor of keeping
geometry visible. Transparent Three materials do not write depth, so
water/glass cannot falsely occlude terrain behind them.

The pass is intentionally kept off the hot camera-motion path:

- any meaningful camera movement (or a projection/FOV change) invalidates all
  cached occlusion state at once and shows the normal frustum-culled world;
  no occlusion queries run while the camera is moving. Movement is compared
  against the pose the cached visibility belongs to, not just the previous
  frame — otherwise many small touch-pan steps below the per-frame threshold
  could add up to a large rotation while old chunks stayed hidden;
- once the camera is still, each chunk is queried once for that view, with at
  most 16 queries submitted per frame; large worlds accumulate over still
  frames instead of submitting a full-world burst in one frame;
- a stable, fully resolved view submits zero queries per frame, so ordinary
  idle rendering has no occlusion-query overhead;
- when lazy streaming adds sections and the chunk count changes, visibility is
  reset and the query pass waits one frame for a fresh depth buffer; issuing
  queries in the same frame would test newly visible geometry against a depth
  buffer that did not contain it;
- pending queries are deleted on movement/renderer state changes, and query
  objects are released after their results are read.

This replaces the old always-every-frame query pass (which created a query
object for every in-frustum chunk every frame and caused device stutters).
`window.__occlusionStats` exposes `chunks`, `hidden`, `queries`, `pending`,
`needs` and `stable`. The honey/slime OIT overlay still uses whole-batch bounds.
Appending `?noocc` to the viewer URL disables the occlusion-query pass for
diagnosis; `?noocc` does not disable normal frustum culling or distance culling.

### Opaque draw-call batching

Vanilla Minecraft compiles a section into render-layer batches and uses GPU
multi-draw for them; our earlier renderer created one Mesh per texture per
section, which reached hundreds of draw calls on the reference upload. The
opaque terrain path now uses bounded `THREE.BatchedMesh` pools, one pool series
per opaque `MeshLambertMaterial`, with `WEBGL_multi_draw`:

- each chunk/material geometry becomes one batched geometry (one draw range)
  with its own bounding sphere and per-geometry frustum culling;
- the whole pool costs one draw call when the extension is available, instead
  of hundreds of per-chunk Mesh draws;
- per-geometry visibility is wired to the existing occlusion culling
  (`chunk.meshes` visibility handles call `BatchedMesh.setVisibleAt`), so
  occlusion-hidden chunks still remove only their own draw ranges;
- pools use at most 8,192 vertices / 12,288 indices / 128 geometries and
  allocate another pool when full; oversized single geometries get a larger
  pool. Clearing a world disposes every BatchedMesh, including its matrix
  texture;
- transparent/water/glass/OIT meshes and custom `ShaderMaterial` blocks stay
  on their existing sorted per-mesh paths, which are not safe to merge;
- if `WEBGL_multi_draw` is unavailable, or `window.__batchOpaque = false`, the
  old per-chunk opaque meshes are used.

This is the same batching role as Minecraft's render-layer section buffers; we
still keep one material per block texture rather than a texture atlas, so a
forest upload can contain roughly 84 materials / 138 pools even after the
per-chunk Mesh count collapse. `window.__opaqueBatchStats()` reports pools,
geometries, materials, hidden batched geometries and multi-draw availability.

Measured on the 516,002-block reference region at the same still view with 198
of 501 lazy sections built:

```text
before batching:  889 draw calls, 227,948 triangles, 928 geometries
after batching:   151 draw calls, 227,244 triangles, 152 geometries
```

The batched screenshot was visually identical (same village, grass plane and
lighting); the small triangle difference is from the lazy build stopping at
198 sections. The opaque batched geometry contained 948 chunk/material ranges
in 138 pools across 84 materials, with 59 ranges hidden by occlusion. The
`?touch=1` mobile path also builds through BatchedMesh (one-chunk test: 5
batches / 5 geometries, still rendered correctly).

Every loaded range is still frustum-tested per frame by BatchedMesh against the
current projection matrix, so out-of-view and out-of-render-distance sections
are not drawn. On the same loaded region, reducing manual Render distance from
3,008 to 32 blocks cut a measured frame from 151 calls / 227,244 triangles to
14 calls / 29,570 triangles. The sections stay cached in memory and reappear
without rebuilding when they come back into view. This is draw-level
visibility, not an LRU eviction of GPU ranges; the lazy scheduler also avoids
building sections outside the current frustum.

Flat grass/crops are modeled as crossed planes and must remain `DoubleSide`;
a single plane is one surface and costs the same whether viewed from the front
or back. Backface culling would make half of each plant disappear. Full solid
cubes already use material backface culling and neighbor face culling.

### Player model

The third-person player avatar now uses the correct 64x64 wide-skin layout:

- Box faces map top-left/top-right/bottom-left/bottom-right to the texture
  rectangle; the previous mapping rotated every face by 180 degrees.
- Left arm and left leg use their own skin regions (32,48 / 16,48), not the
  right-side regions.
- The 32-pixel model is rendered at 0.9375 scale, matching the 1.8-block
  player pose.
- Model part origins match 26.3 `HumanoidModel`: body/head at y=24, arms at
  (±5, 22), legs at (±1.9, 12), with the vertex box centres kept in the
  corrected skin positions.
- Player animation is now a direct port of the decompiled Minecraft 26.3
  renderer code rather than an original procedural approximation:
  - `HumanoidModel.setupAnim` / `setupSwimAnimation`: walk phase formulas
    (`0.6662`, `1.4`), empty-hand arm pose, crouch transforms (`0.5 rad` body,
    `+0.4 rad` arms, source part offsets), `AnimationUtils.bobModelPart` idle
    sway, and the full 0–14 / 14–22 / 22–26 swim arm cycle with the quadratic
    arm update and `0.3 * cos` leg kick.
  - `LivingEntity.calculateEntityAnimation` / `WalkAnimationState`: per-tick
    walk-speed interpolation (`0.4`), position accumulation and partial-tick
    interpolation; both arms and legs use the source phase/speed formulas.
  - `AvatarRenderer.setupRotations` and `extractFlightData`: crouching render
    offset, `swimAmount` ±0.09/tick blending and `-90 - xRot` water swimming
    tilt, fall-flying scale `clamp(t²/100, 0, 1)`, fall-flying X rotation and
    movement-vs-look flying yaw correction.
  - `ElytraAnimationState` / `ElytraModel` / `WingsLayer`: wing tick targets
    and 0.3 damping for idle, crouching and gliding, plus the source 12x22x4
    wing cubes, 64x32 texture and wing rotation symmetry.
- Not ported because the viewer has no corresponding items/states: attack
  swings, held-item arm poses, passenger/riding, sleeping, auto-spin,
  first-person hands, and damage/death overlays. Creative flight has no
  special lean or hover animation in the source, so the earlier custom
  flight lean was removed.

The earlier viewer-side procedural animation implementation is preserved on
the `custom-player-animations` branch.

The inventory preview uses the same corrected face mapping and left-limb
regions.

### Overlay visibility culling

The OIT overlay computes a conservative world-space bounding sphere for each
honey/slime batch and tests it against the camera frustum. If no batch
intersects the frustum, the depth prepass, OIT accumulation/reveal and
full-screen composite are skipped entirely. The shared main canvas is already
visible, so nothing needs hiding; the next frame with honey/slime renders the
overlay before presenting.

### Rotated-model face culling

Opaque detection now accepts rotated blockstate variants and multi-element
overlay models such as grass_block. Cull directions are rotated by the
blockstate/model and element rotation before looking up the neighbour. Stone's
random 180-degree variants previously culled against the wrong neighbour,
which could remove outside cliff faces and make solid terrain look hollow.

## Movement & camera engines

The creative controller now uses the movement/camera engines under
`viewer/movement/`, built from the updated 26.3 movement documentation:

- `camera.js` — `Camera`-style eye-height/FOV smoothing, 4.0 block third-person
  boom, 8-ray `getMaxZoom` visual clip, front/back view, and the exact
  `getFluidInCamera` near-plane water/lava checks for fluid FOV.
- `timer.js` — exact `Timer.advanceGameTime` residual plus a 20 TPS / 10-tick
  catch-up movement clock.
- `input.js` — documented mouse sensitivity (`f = sensitivity*0.6+0.2`,
  `f^3*8*0.15` degrees/pixel) and normalized move vector.
- `movement.js` — yaw-rotated input acceleration, sprint jump impulse, air
  speeds and the tick clock.

The old collision, step-up, fluid, climbing and builder code remains in
`index.html`; the engines now drive its tick scheduling, input acceleration,
jump, look, eye/FOV smoothing and third-person camera. `F5` still cycles
first/back/front, `window.__cameraEngine` and `window.__movementEngine` expose
the engines for diagnostics.

## How RTX / deferred renderers use heightmaps

The reference implementation is Minecraft RTX. A PBR texture set may contain a
`heightmap` layer *or* a `normal` layer, but not both; the heightmap is a
single-channel image. In NVIDIA's authoring format the red channel stores
height (`1` = protrudes, `0` = recedes, `0.5` = neutral) and green/blue must be
`0`, otherwise the game treats the file as a normal map
([NVIDIA PBR guide](https://www.nvidia.com/en-us/geforce/guides/minecraft-rtx-texturing-guide/),
[Microsoft texture-set docs](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/texturesetsreference/texturesetsconcepts/texturesetsintroduction)).

The engine converts that height field into surface normals (Vanilla RTX, for
example, ships 16x heightmaps and generates 192x normals from them). In a
deferred renderer the geometry pass writes albedo, normal, depth, roughness and
metalness/emissive into the G-buffer; the lighting/ray-tracing pass then shades
using the normal from the G-buffer. The heightmap itself is not a G-buffer
channel and RTX does **not** tessellate or displace the block; the "height"
is a lighting-space normal perturbation.

This viewer is forward-rendered, so it does the same work in the material
fragment shader: sample the heightmap, derive the tangent-space normal from
height differences, and shade with it. That is equivalent to the deferred
G-buffer normal for a single-light scene. The cavity AO and outlined bevel are
viewer-side approximations; no geometry is displaced and there is no parallax
walk. The bevel's light direction is projected into each face's UV space in
the vertex shader from the current sun/moon phase, so it stays light-dependent
without a per-fragment light transform.

Config knobs (`viewer/config.json`):

```json
"render": {
  "heightMap": true,
  "reflections": false,
  "reflectionStrength": 0.5,
  "reflectionType": "normal",
  "heightMapResolution": 256,
  "heightMapLevels": 0,
  "heightMapSeamless": true,
  "heightMapAO": 0.12,
  "heightMapEdge": 0.45,
  "heightMapEdgeThreshold": 0.05,
  "heightMapLift": 0.05,
  "heightMapGamma": 1.0,
  "heightMapNormalStrength": 2.4
}
```

`heightMapResolution` is the per-frame heightmap size: **16, 256 (default), or
512 px**. Animated textures pack one independent height field per frame into a
row-major atlas at the same size, and the shader samples the atlas cell for the
current frame. Higher resolutions use more GPU memory and take longer to build. `heightMapLevels`
quantizes the height field (0 = off), `heightMapSeamless`
matches opposite texture edges for seamless tiling, `heightMapEdge` /
`heightMapEdgeThreshold` control the outlined bevel, `heightMapLift` adds a
small overall brightness lift when heightmaps are on, `heightMapAO` is
cavity-darkening strength, and `heightMapNormalStrength` scales the
height-derived normal relief.

Every block surface gets the heightmap, including translucent glass/ice and flat
cutout plants. Static textures use the selected `heightMapResolution`; animated
textures pack one independent height field per frame into a row-major atlas at
the same per-frame size, and the shader samples the atlas cell for the current
frame.

The toggle removes the whole heightmap shading pass. Running the heightmap
pipeline needs nothing beyond the existing albedo files.

## Reflections

**Reflections** (first item in Settings) cycles `Off → Normal → Minimal → Flat`.
It enables real-time cube-map reflections on **every block side**. Each material
keeps a per-texel reflection mask sampled as Three.js' Lambert `specularMap`: the
albedo alpha channel is the map, so opaque texels reflect and transparent cutout
pixels do not. Translucent sides (water, ice, glass) use a fully white mask, which
reflects the whole side. The material class only tunes the overall strength
(stone ~0.2, ice/glass/metal ~0.5-0.7); the per-pixel mask does the pixel-level
selection.

`Normal` mode rebuilds the reflection vector from the per-pixel heightmap normal
(the same normal used for shading), so reflections behave like a normal map and
follow the texture relief. `Minimal` samples a **16×16** version of the height
field (one sample per source texture pixel), giving coarser reflections
independent of the selected heightmap resolution. `Flat` uses the face normal
only. All modes are selected by the `uReflectionMode` uniform; switching modes
does not rebuild the world or recapture the probe. Animated textures use a
full-strip alpha mask whose V offset is kept in sync with the albedo frame.

A 128px `CubeCamera` probe renders the sky every 0.35 s while reflections are on.
**Blocks, stars and the sun/moon are excluded from the sky probe**:
`worldGroup`, `starContainer`, `sunMesh` and `moonMesh` are hidden during
capture, so only the sky gradient is reflected. The sun and moon are captured by
a second cube probe every 0.1 s against a black background, and the two maps are
added in the material shader, so the celestial bodies move without forcing a sky
update. Stars are never reflected. Two cube targets per probe ping-pong: the
scene is captured into one while materials still sample the other, avoiding a
WebGL feedback loop. Turning reflections off sets `uReflectionStrength` to zero
and stops both captures, so there is no world rebuild. The feature is off by
default because
each capture is six extra scene renders; the config defaults are
`render.reflections` and `render.reflectionType`.

## Settings menu

**Build**, **Upload .mca**, and **Settings** stay in the header. The **Settings** button opens a
dropdown containing the field-of-view slider (30-110°), the reflection-strength
slider (0-100%), the heightmap toggle, the heightmap-resolution slider
(16/256/512 px), the reflections mode cycle (Off/Normal/Minimal/Flat), the
Creative/Orbit camera switch, the render-distance slider (2-32 chunks), the
time-of-day slider (00:00-23:59), their Auto buttons, and Refresh SHA. Clicking
outside the menu or pressing Esc closes it.

The FOV slider applies live to both cameras and is stored in `localStorage`
(`voxelBuilderFov`), overriding `player.fov` from the config on later loads. The
**Mouse sensitivity** slider uses the Minecraft 0..1 setting shown as 0..200%
(default `0.5` = 100%), stored in `voxelBuilderMouseSensitivity`; the initial
value comes from `player.mouseSensitivity`. It can be set to the same displayed
percentage as Java Edition. The turn formula is copied from `MouseHandler` and
`Entity.turn`: `f = sensitivity*0.6 + 0.2`, then
`f*f*f * 8 * 0.15` degrees per mouse unit. The
reflection-strength slider scales all reflective materials and is stored in
`voxelBuilderReflectionStrength`; `render.reflectionStrength` sets its initial
value (0.5 = 50% default). The heightmap-resolution slider rebuilds the world
with freshly generated height textures and is stored in
`voxelBuilderHeightMapResolution`.

The **Render distance** slider selects 2-32 chunks manually (one chunk = 16
blocks; the camera far plane is `chunks * 16`). **Render distance: Auto** is
the default and is now bounded too: **8 chunks on touch devices and 12 chunks
on desktop**. The sky dome, sun, moon and stars are scaled to stay inside the
reduced far plane. Dragging the slider turns Auto off; the Auto button switches
it back on. The manual chunk count and Auto flag persist in
`voxelBuilderRenderDistance` and `voxelBuilderRenderDistanceAuto`; config
defaults are `player.renderDistance` (12) and `player.renderDistanceAuto`
(true).

**Fog is removed everywhere.** Manual and Auto distances do not add horizon
fog; `scene.fog` stays null, the custom Minecraft block/sky shaders get zero
fog alpha and very distant fog ramps, and the OIT overlay uses an unreachable
fog ramp. Fluid modes keep only their background tint/underwater bitmap.

The **Time of day** slider chooses a fixed 24-hour time from 00:00 through
23:59. The clock offset is derived from the configured
`dayCycle.startAnglePi` and cycle length, and moving the slider maps that time
onto the existing sun/moon/lighting angle while preserving the current day
number. Manual mode holds `dayElapsed` and the sky texture's state clock still,
so lighting, sun/moon and sky background remain at that time. Dragging the
slider turns Time Auto off; the **Time: Auto** button resumes the existing
automatic day cycle from the held time. The clock and Auto flag persist in
`voxelBuilderTimeOfDay` and `voxelBuilderTimeAuto`; config defaults are
`player.timeOfDayMinutes` (540 = 09:00) and `player.timeAuto` (true).
`window.__displayControls()` exposes the effective distance, time, fog and
far-plane values for diagnostics.

## Region (.mca) upload

**Upload .mca** opens a Java Edition region file from disk and builds it in the
normal viewer. The file is read and decompressed locally in the browser; it is
never sent to the server. The reader is `viewer/mca.js`:

- at upload start reads only the 8 KiB Anvil location table (the 32x32 chunk
  coordinate index); it does **not** decompress or decode any chunk NBT or
  block until a column is requested for the visible view/collision coverage;
- `indexRegionFile()` returns the location table and `readIndexedRegionChunk()`
  inflates/decodes one 16x16 column on demand; standard region filenames give
  the chunk coordinates, and a mismatch with NBT xPos/zPos is rejected;
- supports chunk compression 1 (gzip), 2 (zlib) and 3 (uncompressed);
- reads 26.3's palette forms (bare IDs, `{"": id}` for a simple entry in a
  mixed palette, `{id, properties}`) as well as older
  `{Name, Properties}` entries;
- decodes packed block-state longs with 4-bit minimum and no long-spanning,
  skips air, and maps palette properties to the viewer's block spec syntax
  (for example `oak_stairs[facing=east,half=bottom,...]`);
- uses chunk `xPos`/`zPos` and section `Y`, so negative world coordinates and
  negative section heights work.

Entities, block entities, lighting, biomes and fluid ticks are not loaded;
blocks with block entities appear as their normal block-state model. LZ4
region chunks (compression 4), pre-1.16 non-paletted sections and external
`.mcc` chunk payloads are not supported.

The upload replaces the commands as the build source and automatically
teleports the player to the centre of the uploaded bounds, above its top
surface, looking downward. **Build upload** rebuilds the same region;
**Use commands** clears it and rebuilds the textarea contents. The status line
shows the file name, columns read, loaded blocks and built/loaded sections.
Standard `r.X.Z.mca` uploads use the indexed lazy path and no longer need the
old 1,000,000-block prompt (nothing is fully parsed or built up front).
Non-matching filenames and `window.__mcaLazy = false` keep the legacy
full-parse fallback, including its `Load anyway` guard for over-limit files.
Uploaded regions are not persisted across page reloads; the indexed source
buffer remains available for reloading columns across render-distance/time
setting changes and Refresh SHA while the tab stays open.
`window.__regionUploadInfo()` returns the active upload summary for
diagnostics, and `window.__regionUploadPending()` reports a waiting large
upload.

### Section-aware MCA builder

MCA uploads now use a section-ordered build path instead of resolving every
block independently. The renderer already emits separate meshes per 16x16x16
section and material; this path makes the upload construction match that
layout:

- blocks are bucketed by their 16x16x16 section before Pass 2;
- resolved render models are cached per block state (and per selected variant
  for the small set of position-randomised blockstates);
- canonical collision-state lookups are cached per state;
- fully enclosed opaque cubes in a section are skipped during face emission.
  They cannot contribute a visible face; collision registration and physics
  block/state entries are still created, so walking and digging are unchanged.
  States with block-entity extra geometry are never skipped.
- material buckets still feed the existing per-material chunk mesh emitter, so
  frustum culling, occlusion queries and transparency behave as before.

This is not a greedy mesher or a full chunk-tile rework: `blockInfo`, physics
maps and collision entries remain per block for now. The command textarea
builder is unchanged. `window.__lastBuildInfo` reports the active builder
mode, section count, cached-model count, buried-block skip count and timings.
Before on-demand streaming, an eager section-builder upload of the reference
26.3 region (516,002 non-air blocks, 501 built sections) took about 14.2 s
including parsing, with 11.9 s in the build pass; 252,779 buried opaque blocks
were skipped.

### On-demand section streaming

MCA uploads now finish the initial build after only a small working set:

- **startup reads coordinates only.** The region location table supplies 85
  column coordinates for the r.-5.0.mca example; initial ready reads one spawn
  column plus a few visible columns (4/85 columns, 126,342 of 2,770,298 blocks
  in the measured upload), not the whole region;
- **columns are decoded on demand.** `loadIndexedLazyColumn()` inflates and
  parses one 16x16 column, groups its non-air blocks into 16³ sections and
  adds only those to `state.sections`. Geometry is then built only for
  sections intersecting the current camera frustum;
- **physics/collision are lazy too.** They are registered per loaded section;
  collision-only metadata covers the player's 3x3 columns. Startup waits only
  for the player's own column; the surrounding collision coverage is filled on
  idle callbacks and follows the player column;
- **outside the render distance is unloaded.** A column more than
  `activeRenderDistanceChunks()` from the player's column is evicted:
  its geometry ranges are removed/compacted from BatchedMesh pools, transparent
  meshes are removed and disposed, occlusion is reset, OIT face batches are
  pruned, physics/collision maps and decoded block/section entries are deleted.
  Evicted columns are decoded again if the camera/player later comes back;
- the upload spawn position and downward look angle are applied first, then
  only the nearest visible sections are built before the viewer becomes ready;
- once per idle callback, the scheduler picks the nearest visible unbuilt
  section, or decodes the nearest visible unloaded column. There is no
  nearby-column geometry build outside the view; collision coverage is the
  only deliberate non-visible read and stays within one column around the player;
- newly appended sections reset occlusion visibility and wait one frame for a
  fresh depth buffer before querying, avoiding false hiding of new geometry.

`Build upload` discards the lazy state and starts from the initial footprint;
`Use commands` waits for an in-flight section build/collision coverage and
switches back to the textarea builder. `window.__regionUploadInfo()` includes
`indexed`, `columnsTotal`, `columnsRead`, `columnsWithBlocks`, loaded blocks,
built/loaded sections and laziness. `window.__lastBuildInfo` reports
`mode: mca-indexed-lazy-builder`, `parseMs`, `collisionMs`, `collisionSections`,
`columnsRead`, `totalMs` and section counts.

Profiled on `r.-5.0.mca` (2,770,298 blocks, 85 columns, 777 sections) after a
fresh reload. Before this work, the eager path took 17.3 s to first frame
(3.2 s full parse, 9.5 s collision preload, 2.6 s geometry). With per-section
collision but still full-region reading it was 5.7 s, with 3.3 s parsing left.
The final indexed path first became ready in **2.2 s cold**, with `parseMs=0`
(no NBT decode at index time), `columnsRead=4`, `collisionMs=781 ms` and
`initialMs=2060 ms`; a warm upload was ~0.7-1.5 s. The biggest cold-start
improvement besides removing the parse was resolving distinct blockstate JSON
keys in parallel (serial awaits had taken 7.3 s for 17 collision sections).
After 5 s on the touch path with Auto=8 the same region had read 19/85 columns,
608,612 blocks and built 54 visible sections with no error overlay.

### Web Worker decoding and cooperative geometry

`viewer/mca-worker.js` is a reusable module worker. The main thread transfers
the region bytes once; the worker owns the location index and performs all
column inflate, NBT, palette, packed-long and block-map work off-thread.
`readIndexedColumnSource()` sends `{type:'read', readerId, entry}` requests and
receives the decoded column blocks by structured clone. Indexing and every
column read therefore have zero main-thread decompression/parse time.
Replacing/clearing an upload releases its worker reader. If Worker construction
or the worker script fails, `uploadedRegion.reader.localFallback` uses the
original `viewer/mca.js` functions on the main thread.

Geometry still needs the Three.js material/texture registry on the main
thread; ordinary JSON-model faces now run in the dedicated face worker below,
and model resolution plus shader/block-entity fallback remain cooperative:

- distinct block model specs for a section are preseeded together (cold JSON
  fetches stay parallel);
- cached base keys and position-hash model-variant keys are resolved
  synchronously, avoiding thousands of per-block Promise hops;
- visible block info, one-block neighbour info and fallback face emission run
  in <=5 ms turns with `setTimeout(0)` yields (normal-priority continuations);
  column-map merge yields every 2,048 blocks when over 4 ms. `yieldToMainThread`
  deliberately avoids `scheduler.yield()` inside requestIdleCallback because
  idle-priority continuations waited ~80 ms each in the benchmark;
- a section becomes atomically visible only after all its material buckets
  are emitted, so frames never show a half-built section.

Diagnostics: `__regionUploadInfo().regionWorker` is true for worker-decoded
regions. `__lastBuildInfo.phaseMs` gives `info/neighbor/emit/flush` wall totals
(including cooperative yields), `recentTimings` lists per-section slice/timing
data, and `window.__renderFrameStats` records `renderer.render` frames over
12 ms. `window.__mcaWorker = false` forces the local decode fallback.

Measured on the real `r.-5.0.mca` stream in headless Edge:

- before worker decode: indexed startup snapshot read 4 columns/126,342 blocks
  and 9 built sections; during continued streaming the run recorded **173
  long-task entries, many 90-115 ms, max 529 ms** and large requestAnimationFrame
  gaps;
- worker decode alone removed NBT/column decode from the main thread
  (`parseMs` 33 ms for the whole indexed upload, not per column) and the r.0
  stream had no >50 ms main tasks in a 4-second sample;
- with worker decode + time-sliced geometry, the final r.-5 5-second sample
  recorded **8 long-task entries (max 94 ms)** and `render` >12 ms only on the
  first few upload frames (77, 40, 63, 56 ms; texture/geometry GPU uploads);
  later streaming frames stayed below 12 ms in that sample. The streaming
  section count is lower than the unsliced burst because work is now shared
  with rendered frames (24 built sections / 11 columns / 351,438 blocks at
  the 5 s mark, ready in ~5.7 s cold or <1 s warm); the points are no 100 ms
  main-thread build bursts while the view stays responsive. A 1-second fresh
  r.0 sample had zero long tasks and reached 52 built sections after 3 s.

### Face meshing worker

`viewer/face-worker.js` now emits the geometry for ordinary JSON-model blocks
(stone, dirt, grass, leaves, stairs, doors, fluids, etc. — everything without
block-entity/shader extras). Main resolves the model entries once per state
and sends them to the worker as a shared model table (no per-block model JSON
duplication), plus compact block flags and neighbour opaque/fluid/id maps.
The worker applies the same culling, rotations, UV-lock, face/tangent/bitangent
math as `collectElementFaces`, and returns plain face records grouped by
material descriptor. Main creates the Three.js materials lazily and feeds the
records into the existing dedupe/flush/OIT/batching pipeline; block-entity and
shader blocks still use the main-thread path. A worker failure automatically
falls back per section, and `window.__faceWorker = false` forces the old path.

Measured on the same `r.-5.0.mca` stream after 5 s (final diagnostics):

```text
face-worker jobs:           47 sections
faces emitted off-main:     51,208
worker round-trip totals:   1,765 ms
fallbacks:                  0
main reply tasks:           5 over 50 ms (max 186 ms)
early render uploads:       61, 34, 47, 66 ms (first few frames)
```

For comparison the same 5-second sample before the face worker had 24 built
sections and 8 long tasks max 94 ms; with the face worker it reached 47 built
sections in the 5-second sample, with 99 loaded sections / 16 columns /
512,385 blocks. The worker takes the heavy per-element face loops away from
the main thread while rendering continues. Remaining spikes in the first few
frames are WebGL texture/buffer uploads from `renderer.render`, not NBT or
face emission; they are recorded by `window.__renderFrameStats`.

### Deferring fully buried sections

The lazy scheduler now keeps a coarse solid-surface map per loaded 16x16
column: while merging a decoded column, the topmost block with a solid
collision box per x/z cell is recorded (liquids, air, leaves, glass, slabs,
stairs, doors, plants, block entities, etc. are not occluders). For an unbuilt
section, the minimum cover across every loaded column in the surrounding 3x3
chunk-column neighbourhood is compared with the section's top:

- if the camera is above that cover and the whole section lies under it, the
  section is **deferred** rather than meshed; its blocks/physics memory stays
  loaded, so becoming visible costs no MCA re-read;
- a loaded lower neighbour (a cliff/valley exposing a side) lowers the cover
  and immediately makes the section eligible, so visible cliff faces are not
  removed;
- descending below the cover reveals all deferred sections again. This is a
  scheduling rule, not geometry/voxel deletion;
- `__lastBuildInfo.buriedSectionsDeferred` and `window.__lazyCoverageInfo()`
  report the per-column cover heights, unbuilt and deferred section counts.

Measured on r.-5 at 5 s after upload: 25 columns / 207 loaded sections /
739,668 blocks, but only **32 sections built** (164 of the 190 unbuilt sections
deferred) versus 47 built before this change when only 144 sections/16 columns
were loaded. Later when 72 columns / 662 sections / 2,358,363 blocks were
loaded, only 125 sections were built and **470 were deferred**. Teleporting
the player down to y=30 (below the cover) made `buriedSectionsDeferred=0`; the
scheduler then built 21 more underground sections in 3.5 s. The normal spawn
screenshot still showed complete terrain, trees, water and village with no
error overlay.

### Texture mipmaps

Block textures now use mipmaps by default (`render.mipmaps: true`, also
disable with `window.__mipmaps = false` before textures first load):

- magnification stays `NearestFilter` (crisp Minecraft-style nearby pixels);
- minification uses `NearestMipmapLinearFilter` with `generateMipmaps = true`;
- animated frame-strip textures (water/lava/fire etc.) are detected by image
  aspect and explicitly stay `NearestFilter` with mipmaps disabled, preventing
  adjacent animation frames from bleeding at lower mip levels;
- cutout leaf materials use `alphaTest = 0.25` instead of 0.5 so averaged
  alpha in distant mip levels does not erode the leaf silhouette;
- `window.__textureFiltering()` reports enabled, mipmapped and animated-excluded
  counts plus the renderer's max anisotropy.

On the r.-5 textured stream the diagnostic reported 25 mipmapped block
textures and 5 animated textures excluded; the rendered screenshot still
showed complete trees/terrain and FPS stayed at the 60 Hz vsync cap in
headless Edge. The benefit is primarily phone GPU fill-rate/memory-bandwidth
reduction (mip levels reduce the texture working set and alias shimmer); I
have not measured the physical phone yet. Mipmaps cost roughly one third more
texture storage for the small 16x16 block tiles.

### Memory reclamation measurements

On the flat `r.0.0.mca` region with Auto=12 the loaded state was 217 columns,
195,111 blocks, 186 built sections, 110 batches / 1,005 logical ranges and
`renderer.info.memory.geometries=113`, drawing 113 calls / 257,104 triangles.
Setting Render distance to 2 chunks (far 32) evicted out-of-range columns in
one pass: 15 columns, 15,360 blocks, 11 built sections, 8 batches / 55 ranges,
`memory.geometries=11`, 10 draw calls / 29,154 triangles. Widening again to 8
chunks reloaded columns from the retained region index: 107 columns, 104
loaded/100 built sections and a correct rendered screenshot with no error
overlay. This confirms eviction returns decoded, physics and GPU-pool memory,
not merely toggles visibility.

## Creative movement

The viewer opens in creative first-person mode by default (the last mode is
remembered in `localStorage`). Click the canvas to play — that enters
fullscreen, captures the mouse and locks Ctrl+W/Ctrl+A/Ctrl+D; Esc releases
everything. Use **Camera: Orbit** to go back to the orbit view.

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | walk / strafe |
| `Ctrl` (hold) | sprint while moving forward |
| `Space` | jump; while flying, fly up |
| `Shift` | sneak; while flying, fly down |
| double-tap `Space` | toggle creative flight (landing also cancels it) |
| double-tap `W` | sprint without holding Ctrl; also works in flight |
| `R` | respawn at the centre above the build |
| `Esc` | release the mouse and browser shortcuts |

On touch devices, the viewer switches to Pocket Edition-style controls: a
left-hand movement joystick, drag-to-look on the canvas, and Jump / Sneak /
Sprint buttons on the right. Pushing the joystick fully forward auto-sprints.
Flight is toggled by double-tapping Jump. Pointer lock and fullscreen capture are
skipped on touch; Sneak is hold-to-sneak and Sprint is a toggle. Jump and
Sneak capture their touch pointer (with a window-level release fallback) so
holding works while flying or moving other fingers. The controls are anchored
to `visualViewport`, with a 28px + safe-area bottom inset and an invisible
6px hit-area expansion, so rendered buttons and touch targets stay aligned when
Chrome's URL/gesture bars change the visible viewport. Tapping the game canvas
or joystick enters browser fullscreen; exiting fullscreen with the browser/back
control restores the editor/settings bar. Opening Settings hides the touch
controls.

Ctrl+W is a browser-reserved shortcut. Capturing it (and Ctrl+A select-all and
Ctrl+D bookmarks) uses the Keyboard Lock API, which Chrome only enables in
fullscreen, so clicking the canvas enters fullscreen, captures the mouse, and
locks `W`/`A`/`D`/Ctrl. Windows' Meta key is deliberately left unlocked so
Win+Shift+S (Snipping Tool) still reaches the OS; Cmd sprinting remains locked on
macOS. Ctrl/Cmd+S is prevented everywhere so it cannot open the browser save
dialog. If the browser denies the lock, Ctrl falls back to double-tap `W`
sprinting. Releasing the mouse (Esc) releases the keyboard lock too.
Movement is simulated at 20 ticks/second with render interpolation, using the
Java Edition constants:

| Mode | Acceleration | Drag | Terminal speed |
| --- | --- | --- | --- |
| walk | 0.098 | 0.546 | 4.317 m/s |
| sprint | 0.1274 | 0.546 | 5.612 m/s |
| sneak | 0.0294 | 0.546 | 1.295 m/s |
| fly | 0.049 | 0.91 | 10.89 m/s |
| sprint-flight | 0.098 | 0.91 | 21.78 m/s |

Gravity is 0.08 per tick with 0.98 vertical drag (terminal -3.92), jump velocity
is 0.42 (1.2522 blocks high) with the 0.2 sprint-jump boost, flight has a 0.15
vertical impulse with 0.6 drag, and the player auto-steps up 0.6 blocks. The
hitbox is 0.6x1.8 (1.5 when sneaking) with a 1.62 eye height (1.27 sneaking).
The crouch eye-height transition is smoothed at render rate instead of ticking
in 20 Hz steps. Sneaking backs away from ledges. FOV follows the 26.3 rendering
formula: the base option is truncated to an integer degree value, multiplied by
`lerp(partialTicks, oldFovModifier, fovModifier)`, then by the fluid factor
`lerp(fovEffectScale, 1, 0.85714287)` when the camera is in water or lava.
`AbstractClientPlayer.getFieldOfViewModifier` starts at 1, multiplies by 1.1
while flying, then multiplies by `(movementSpeed / walkingSpeed + 1) / 2`
using the movement-speed attribute (1.3 with sprinting's +30% modifier → 1.15),
and finally applies `lerp(fovEffectScale, 1, modifier)`. Creative flight can
sprint too, giving 1.265 combined at default effect scale. The modifier is
smoothed per tick by 0.5 and interpolated per frame. `getFluidInCamera` checks
water in the camera block up to its surface, then lava/powder-snow at the
near-plane center and four corners using the base FOV and aspect ratio.
A safety floor stops the player at 100 blocks below the lowest placed block,
so walking off the build cannot drop into an endless fall.

`viewer/block_properties.json` is generated from the 26.3 block registry and
drives per-block friction, speed factor, jump factor and liquid/climbable/web
flags. Blockstates with `uvlock` now rotate their UVs with the model, which keeps
stairs and other rotated models textured correctly. Blocks with no model
geometry fall back to a particle-texture box when they are block entities; this
is a generic visibility fallback, not a full banner renderer. Chests, shulker
boxes and skull/head blocks use extracted entity models; remaining block
entities still fall back.
Slime blocks bounce landing entities and bubble columns add upward velocity.

Block collision uses the block model element boxes, so slabs, stairs, fences,
walls, panes, chests and similar partial blocks have the right shape; plants,
liquids, torches and rails are non-solid. Full cubes are stored in a Set and
partial shapes in a Map, both rebuilt with the geometry. Fluid swimming and
ladder climbing are not implemented yet.

Config (`viewer/config.json` -> `player`):

```json
"player": {
  "fov": 70,
  "mouseSensitivity": 0.5,
  "startFlying": true
}
```

`mouseSensitivity` uses the same 0-1 scale as Minecraft (0.5 = default);
`startFlying` controls whether `R`/entry starts airborne. `fov` is the initial
field of view; the Settings slider overrides it and is remembered separately.

## Sun and moon

The celestial quads use the vanilla 32x textures with nearest filtering. Their
alpha is derived from the texture luminance with a black cutout threshold, so
the moon phases stay opaque instead of letting dark maria turn translucent.
They are positioned in a world-space circle around the camera (so they stay at
infinity as you move); depth testing still lets terrain occlude them. A real
sky body is drawn only while its centre is above the camera horizon, matching
the reflection probe and vanilla behaviour. Without that check the
below-horizon sun/moon sits under the world and becomes visible through lazy
MCA sections that have not been meshed yet (or through a region's outer
edge), which made the moon look like it was glowing through solid blocks.
Additive blending with a luminance alpha removes the black
texture background without a dark square or edge halo. The sun and moon are
opposite each other; the moon advances through the eight vanilla phase
textures once per day.
With **Time: Manual**, the clock, sky texture states, sun/moon and lighting all
hold at the slider's time; **Time: Auto** advances them from that position.
The celestial quads and sky dome are scaled to stay inside a manual render
distance's far plane, preserving their angular size.

## TODO

Currently broken or missing
1. Block entities with no JSON geometry
These still render as stone-textured cubes or empty:

Chests, trapped chests, ender chests

Beds

Signs (standing, wall, hanging)

Banners

Shulker boxes

Bells (we saw this earlier)

Lecterns, campfires with items, decorated pots, etc.

They need either custom geometry in your repo (like we did for end_portal.json), or viewer-side special handling that reads their underlying *_template.json (most exist, but many have no elements because they're block-entity rendered).

2. Render modes
Right now every face uses alphaTest: 0.5 and DoubleSide. That's wrong for:

Translucent blocks: water, glass, ice, slime, honey, stained glass. They should use transparent: true with no alphaTest, and ideally sorted for depth.

Cutout-mipless blocks: leaves, saplings, flowers. Leaves are alpha-cutout and
excluded from opaque face culling; they also skip coincident-face deduplication
so connected canopies keep every internal face.

Entity solid: chests, signs. Should use alphaTest: 0.1 (they don't have transparency).

Vanilla declares this in the model's render_type field (1.21+) or via hardcoded mappings. We can read the field or maintain a set of block-name prefixes.

3. Water and lava fluids
Fluids now get a synthetic full-cube fallback model using `water_still` / `lava_still` (water tinted blue and translucent, lava opaque). Faces between adjacent fluid cells are culled so pools do not double-blend. Still missing: the lowered fluid top surface, flowing direction based on neighbours, and special side textures in some states.

Shader-based blocks we haven't integrated
4. Beacon beam — a vertical column with rendertype_beacon_beam. Self-contained, similar to the end portal.

5. Glint overlay — the enchantment shimmer. Renders on top of items and some blocks.

6. Conduit — swirling water sphere, also shader-driven.

7. Cloud/sky — if you ever want a scene background.

Shape edge cases
8. Rotated cross models — torches, ladders, rails, tripwire, vines, chains. They mostly work already, but placement rotation (from facing) sometimes doubles up with the model rotation.

9. Redstone — dust connections, repeaters, comparators. Lots of tiny directional variants.

10. Doors, trapdoors, fence gates — open/closed states, hinge sides.

11. Custom tints per biome — grass/foliage colormaps are sampled with fixed
plains temperature/humidity. Without biome data this is a reasonable fixed
plains tint, not a per-position one.

Quality of life
12. URL sharing — encode the commands in location.hash so a link reproduces the scene.

13. Screenshot button — canvas.toDataURL, quick win.

14. Texture atlas — one big atlas instead of hundreds of individual PNG requests. Faster first load, fewer draw calls.

15. Sky background — a gradient or a cubemap instead of solid #071014. Simple but makes screenshots look nicer.

16. Merged geometry per block — currently every face is its own mesh. For a 20×20 fill that's thousands of meshes. Batching by material would be a nice perf upgrade.

17. Import/export world — copy-paste command sets to/from a text file.

Command parsing
18. /setblock … replace|keep|destroy — currently ignores the mode argument.

19. Block predicates in /fill … replace — no filter support.

20. Coordinates relative to origin (~) — not parsed.

21. /clone, /execute — bigger scope.
