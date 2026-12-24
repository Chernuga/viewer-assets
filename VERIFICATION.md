# Verification — Minecraft 26.3 UI

## Version lock

Minecraft Java Edition `26.3` (latest release at implementation time).

## Source hashes

See [`SOURCE.md`](SOURCE.md). GUI backgrounds and `textures/font/ascii.png` are byte-identical to the 26.3 client jar. `font/include/default.json` was restored from the jar after a mismatched repository copy was found.

`glyph_sizes.bin` does not exist in the 26.3 client assets. Glyph advances are measured from the alpha bounds of `ascii.png`:

- advance = rightmost opaque column + 2
- space = 4
- expected total advance for `abcdefghijklmnopqrstuvwxyz0123456789` = **205 logical pixels**

## Layout contract

The canvas renderer uses `CREATIVE_LAYOUTS` as its only coordinate source:

- creative panel: `195 × 136`
- slot grid: `9 × 5`, origin `(9, 18)`, slot `18`
- hotbar: origin `(9, 112)`
- search: `(82, 6, 80, 9)`
- scrollbar: `(175, 18, 12, 112)`, thumb `12 × 15`
- tabs: `26 × 32`, spacing `27`
- standard inventory: `176 × 166`
- inventory player: `(26, 8, 49 × 70)`
- crafting grid: `(98, 18)`, result `(154, 28)`
- inventory main: `(8, 84)`, hotbar `(8, 142)`

The canvas transform is `scale(scale, scale)` with no browser layout or CSS positions for slots.

## Scale

Auto scale:

```text
max(1, min(floor(windowWidth / 320), floor(windowHeight / 240)))
```

Manual override: `window.setCreativeGuiScale(n)`.

Screenshots captured at scale 1, 2 and 3:

- `C:\Users\save_\AppData\Local\Temp\mcv\canvas_scale1.png`
- `C:\Users\save_\AppData\Local\Temp\mcv\canvas_scale2.png`
- `C:\Users\save_\AppData\Local\Temp\mcv\canvas_scale3.png`

## Movement/camera engine QA

Browser QA against `http://127.0.0.1:8210/index.html` after applying the
engines:

- page loaded with `window.__viewerReady === true` and no `window.__loadError`
- creative decision: first airborne jump edge produced `gliding=true, flying=false, timer=6`; second edge within 7 ticks produced `flying=true, gliding=false, timer=0`
- creative decision: while flying, the first edge only armed the timer and did not glide; the second toggled flight off; the next edge started gliding
- elytra: toggling on while airborne did not start gliding; a jump edge then entered `fallFlying=true` with `fallFlyTicks` increasing
- elytra pose: `height=0.6`, eye target `0.4`, smoothed camera eye reached `0.402`; after toggling off, height restored to `1.8`
- elytra start: after 300 ms, y fell from 40.00 to 39.69 with forward glide
- elytra pitch: with forward speed, looking up produced `+2.69` y and `vy=0.265`; looking down produced `-3.78` y and `vy=-0.438`
- OIT lighting uses full scene ambient + sun/moon intensity; the earlier 0.55 gain was removed because it made honey visibly darker than adjacent lit blocks
- glass/ice: at day with full lighting, glass keeps transparent panes with white frame pixels and ice stays pale blue; light peak normalization prevents pale textures clipping to white
- culling: a 2x2x2 stone cube emits 24 faces (was 36 with half the random 180-degree variants excluded from opaque neighbour checks); a 2x2x2 grass block cube emits 40 base+overlay faces
- culling: rotated blockstate and element cullface directions are transformed before neighbour lookup
- mobile controls: with ?touch=1 the control overlay rect equals visualViewport (500x320); elementFromPoint at jump top/center/bottom all returns mobileJump
- mobile controls: synthetic sneak pointerdown/up gives sneak=true then false (hold, not toggle); jump pointerdown/up gives jump=true then false; 6px invisible hit expansion on buttons
- resolution: at emulated devicePixelRatio 4 the renderer uses pixelRatio=4 and a 3200x1056 canvas for an 800x360 CSS viewport; no DPR cap or adaptive scale
- mobile performance: stock Lambert block materials skip heightmap/reflection shaders and translucent sorting is throttled to 15 Hz; leaves keep all faces on mobile
- chunk occlusion: a 32x32x32 stone block test produced 8 chunks; after the camera stopped, the budgeted query pass settled at `hidden=3, queries=0, pending=0, needs=0, stable=true` with the closed/padded hull; a water-over-stone test kept all chunks visible so transparent water did not occlude the floor
- chunk occlusion: with the camera continuously rotating (`yaw += 0.02` every 16 ms), stats stayed `hidden=0, queries=0, pending=0, stable=false`; after stopping they settled again at a new view's `hidden=4, queries=0, pending=0, needs=0, stable=true`
- chunk occlusion: query budget is 16 per still frame; movement, FOV changes and world clears invalidate cached visibility and delete pending queries; chunks not fully inside the central viewport are never occlusion-hidden
- chunk occlusion drift regression: with the camera stable and `hidden=3`, adding `yaw += 0.0008` rad every 16 ms (each step below the per-frame threshold, accumulating to 0.16 rad over 200 steps) now produced 49 invalidating resets from hidden to visible and ended at `hidden=0, stable=false`; previously the per-frame comparison could keep the outdated cached visibility forever during such a slow touch pan
- chunk occlusion: the 64x64 stone plane with the player at its centre still reports hidden=0 and renders fully
- render cost diagnostics, full 516,002-block upload at one still view: `renderer.info.render` reported 889 calls / 227,948 triangles, 928 geometries and 256 textures, with only 15 of 501 chunks occlusion-hidden; DPR was 1 in this 500x214 test canvas. This shows the remaining mobile cost is mostly ordinary draw/fill work, not only culling
- opaque batching (same flat region, same forward/down view, 198/501 lazy sections built): `BatchedMesh` pools + `WEBGL_multi_draw` reduced `renderer.info.render.calls` from 889 to **151**, geometries from 928 to **152**, while triangles stayed essentially the same (227,948 -> 227,244). `__opaqueBatchStats()` reported 138 batches, 948 batched chunk/material geometries, 84 materials, 59 occlusion-hidden ranges, multiDraw=true; the batched screenshot matched the village/grass composition
- opaque batching correctness: the 32x32x32 stone cube test settled at occlusion `hidden=3` and `__opaqueBatchStats().hiddenGeometries=3` (occlusion visibility reaches BatchedMesh ranges); one-chunk chunks/pools were 5/5 and rendered correctly; the desktop heightmap-shader toggle rebuilt with no error overlay; the `?touch=1` mobile path rendered a one-chunk upload with 5 batches / 5 geometries. Clearing the upload disposed batches and returned to command-build batching (2 pools, 8 geometries)
- opaque batching capacity: pools cap at 8,192 vertices / 12,288 indices / 128 geometries and create another pool when full (an oversized single geometry gets a larger pool). Before shrinking capacity from 32,768 to 8,192, 187 built sections used 94 pools / 108 calls; at the final 8,192 cap, 198 built sections used 138 pools / 151 calls with much less preallocated vertex memory
- draw visibility follows render distance: with the 516,002-block region loaded (198 built sections) at auto distance, `renderer.info.render` reported 151 calls / 227,244 triangles; setting the manual render distance to 2 chunks (far 32) dropped the very next frame to 14 calls / 29,570 triangles. Geometry outside the current camera frustum/far plane is therefore not drawn; loaded sections remain cached and return without rebuilding when the distance/view returns
- FPS counter: visible in the game viewport; `window.__fps()` and the HUD both reported 60 at 60 Hz
- mobile hardware input: with `?touch=1`, synthetic 50 px mouse drag changed yaw by -0.1309 rad at sensitivity 0.5, clicking/blurring released the command textarea, and keyboard W produced forward=true then false; mobile controls stay visible
- OIT lighting: honey is shaded from the current sun/moon direction plus ambient light; at night it darkens instead of staying self-lit
- overlay context: page has one canvas only; BlockOverlay uses Three's context and the main drawing-buffer size; no engine-canvas element
- player model: front/back views show an upright Steve face, teal shoulders with skin forearms, and blue trouser legs with shoes at the bottom; left limbs use their own texture regions
- player model: model scale, head pitch, crouch offset and shoulder/hip pivots are applied in third person
- player animation (26.3 port): model part origins match the decompiled `HumanoidModel` (`head/body y=24`, arms `±5,22`, legs `±1.9,12`); idle uses the source `AnimationUtils.bobModelPart` values, running samples advance `WalkAnimationState` position/speed and produce opposing ±0.922 rad arm and ∓1.293 rad leg swing at full speed
- player animation (26.3 port): crouch-walking showed body `xRot=0.5`, body/arm y offset 3.2, head y offset 4.2, leg z offset 4 and leg y offset 0.2 in mapped model space; landing/falling use the source walk/idle formulas (the source has no special falling arm spread, so the previous custom version was removed)
- player animation (26.3 port): swimming reached `swimAmount=1.0` with the `AvatarRenderer` target X rotation; fall-flying reached `fallingScale=1.0`, root X 1.571 rad, with the source `speedValue` damping and `flyingYRot` path present; creative flight no longer adds the custom flight lean
- elytra animation: after routing the glide early-return through the animation-state helper, `ElytraAnimationState` reached `[x=0.343, y=0, z=-1.477]` and the wing pivots matched; idle wings reached `[0.262, 0, -0.262]`; the 12x22x4 wing geometry with the 64x32 elytra texture rendered folded at idle and spread while gliding
- elytra wing visibility is driven by the equipped glider toggle; wing symmetry and crouch y offset follow `ElytraModel.setupAnim`
- overlay culling: stone-only scene -> overlay visible=false; honey in view -> visible=true; honey behind camera -> visible=false; main canvas remains visible throughout
- shared-context rendering: honey/slime composite blends over the Three scene; glass/ice/water still render through Three when no OIT batch is visible
- OIT depth: honey remains visible from front, close side and far corner views after resetting depthMask before the target clear
- transparency: only honey/slime enter the OIT batch; water/lava, glass, ice, stained/tinted glass and portals use Three's transparent path
- glass culling: a 9x5 glass wall shows a single cleaned front grid with no OIT double-layer wash; ice renders on the same Three path
- water texture: `water_still.png` is 16x512 (32 frames); the Three path crops/animated it instead of sampling the full strip
- fluid FOV sampling: a one-block pool with the player's body in water but eye above it kept FOV `70`; a three-block pool with the eye underwater applied the `0.85714287` factor (`60`)
- swimming: looking straight up and holding W+Ctrl raised the player to `y=3.051`; looking straight down reached the pool floor
- shift while swimming: player stayed `swimming=true`, `height=0.6`, `sprinting=true`; y fell from `1.000` to `-0.083` (`vy=-0.114`) and `sneaking=false`
- non-swimming water: Space raised the player from y=1.000 to y=2.469; Shift sank to y=-0.424 (500 ms each)
- swim formula: pitch `-0.5`, fluid at head → `v=-0.04075117078135726`, exactly `sin(-0.5)*0.085`
- swim assist suppressed above water when looking up and not jumping (`v=0`), and active when jumping (`v=0.0287655`)
- mouse: `LookEngine.turn(player, 500, 0, 0.5)` now applies the full 500 px and produces yaw `-1.3089969` rad (`-75°`, expected `500 * 0.15°/px`); the previous 120 px cap would only have produced `-18°`
- mouse: only the first move after pointer capture is ignored, matching `MouseHandler.onMove`; `window.__mouseStats` now has `ignoredFirst`, `applied` and `lastRaw`, with no spike/long-gap/clamp branches left
- look: 100 px at sensitivity 0.5 produces `-0.261799` rad (`-15°`), matching `f^3*8*0.15` degrees/pixel
- mouse sensitivity UI: setting the slider to 86% stored `0.43`, displayed `86%`, and `degreesPerPixel(0.43)` returned `0.1152862944` exactly matching `(0.43*0.6+0.2)^3*8*0.15`; restoring the slider returned to `100%` / `0.5` / `0.15°/px`
- raw mouse capture: pointer lock requests `unadjustedMovement: true` (with a normal pointer-lock fallback when the browser rejects the option) so OS pointer acceleration does not inflate the Minecraft sensitivity at 100%
- display controls: fresh state shows Render distance `Auto` at camera far `5000`, and Time `Auto` advancing (09:00 at dayElapsed 0; 14:00 after ~16.7 s); the new sliders and Auto buttons were visible in the settings panel
- time slider: setting 12:00 produced `dayElapsed=10`, `skyElapsed=10`, `skyState=1`, label `12:00` and `Time: Manual`; after 500 ms both elapsed values were still 10, then `Time: Auto` resumed them at 10.35 s (label advanced to 12:08 shortly after)
- time persistence: after reload the manual noon state returned with label `12:00`, `Time: Manual`, `dayElapsed=10`, `skyElapsed=10`, and `skyState=1`; the rendered sky was daylight
- render distance slider: 2 chunks gave `camera.far=32` with fog near 21.76/far 32; 32 chunks gave far 512 with fog near 348.16/far 512; sky-horizon palette sampled successfully and the fog colour was `c8f2ff`/`c8f1ff`; the Auto button restored far 5000 with `fog=null`
- render distance persistence: setting 4 chunks, reloading, and reading the UI gave `4 chunks` / `Render distance: Manual` / far 64 and fog near 43.52/far 64; switching Auto back on restored far 5000 and cleared fog
- render distance lighting: manual 4-chunk 129x129 stone plane rendered with sky, sun/moon scaling and a fog-faded horizon; no runtime error and the sky dome/celestial objects stayed in view
- MCA parser (real 26.3 region): `r.0.0.mca` parsed 959 readable chunks / 516,002 non-air blocks in about 1.2 s in Node; bounds `x 0..383, y -64..-49, z 0..335`, compression type 2; the 26.3 palette forms were present (bare IDs, `{"": id}`, and `{id, properties}`) and were all decoded
- MCA upload UI (real 26.3 single-chunk extraction): uploading through `#regionFileInput` showed `Building test-one.mca: 1,024 blocks…`, then status `test-one.mca · 1 chunk · 1,024 blocks`, `Build upload`, `regionUploadInfo` chunks=1/blocks=1024/bounds `x,z 0..15, y -64..-61`; the camera moved to the region spawn (`y=-58.50`) and a grass chunk rendered
- MCA upload UI (block properties): uploading a village chunk (`test-rich.mca`) built 1,298 blocks with 0 warnings; block specs included `oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]`, `oak_trapdoor[...]`, `glass_pane[...]`, `oak_log[axis=x]`, `yellow_bed[...]`; the rendered view showed placed planks/stairs and reported no error overlay content
- MCA upload UI: **Use commands** cleared the upload (`regionUploadInfo() == null`, status hidden, `Build` restored) and rebuilt the textarea world; a non-region `.mca` was rejected with the readable error `This is too small to be a region (.mca) file` without replacing the active build
- MCA load-anyway flow: with the diagnostic test limit lowered via `window.__mcaBlockLimit=1000`, the 1,298-block village upload showed the warning and `Load anyway` button, kept `regionUploadPending()` at that file, and did not replace the active world; clicking it rebuilt the region, cleared pending/hid the button, and ended with lazy `1/1 sections` plus the `loaded anyway` status suffix and no error overlay; the normal limit remains 1,000,000
- MCA section builder: on a 64-chunk, 51,009-block region (warm page), the old per-block upload path logged Pass 1 1,737 ms + Pass 2 361 ms and a 2,364 ms build; the new section-aware path logged Pass 1 159 ms + Pass 2 307 ms and a 694 ms build, skipped 22,330 fully buried opaque blocks, and produced the same 466 meshes / 38,847 faces with the same 3,558 deduplicated faces. First build after reload was 1,063 ms (Pass 1 342 ms)
- MCA section builder, full 26.3 region: uploading `r.0.0.mca` (516,002 non-air blocks) completed the request in 14.18 s including the ~2.3 s parse; `__lastBuildInfo` reported `mode=mca-section-builder`, 501 sections, 163 cached models, 252,779 buried-opaque skips, Pass 1 2,738 ms, Pass 2 5,547 ms, total build 11,881 ms; 1,694 chunk/material meshes with 280,137 faces rendered (village screenshot); no error overlay
- MCA section builder collision: on the one-chunk test region the new path skipped 392 buried opaque blocks and `__collisionDump().solids.length` was still exactly 1,024; the rich-property village chunk still rendered with its stairs, doors, trapdoors and glass panes after the builder change
- MCA lazy streaming, initial window: full 516,002-block region upload returned with `busy=false` in about 2.1-2.8 s including MCA parsing, at `9/501 sections built`; the initial state was paused until initial sections finished, preventing a duplicate-section build (`builtSections` had been 2 for a 1-section region before the pause fix)
- MCA lazy streaming, visible-only: after the spawn/look-down pose is applied, the first nine built sections are chosen only from that camera frustum. With the forward/down view, stats settled at `198/501 built, 303 waiting` (the old immediate-column prebuild had made 201/300); rotating to `yaw=Math.PI, pitch=-0.15` loaded 22 more sections in 3 s (`220/501`), with no error overlay. The unbuilt far region is dark until its section enters the frustum; built terrain renders without central holes
- MCA lazy occlusion: while streaming, occlusion queries are deferred for one frame after `worldChunks` changes; before that, a screenshot with occlusion enabled (and with `?noocc` for comparison) showed central chunks false-hidden; after deferral, screenshots at 24 and 121 built sections showed the center ground visible while the remaining unbuilt area stayed dark
- MCA lazy single-chunk regression: after per-section lazy collision, the one-chunk test reports 1/1 section, `collisionDump().solids.length=1024`, 5 meshes / 832 faces, collisionMs=1, preloadMs=0; the rich-property chunk reports 1/1, 31 meshes / 2,023 faces and no error. Clearing the upload returns `command-builder` and the textarea world
- below-horizon moon fix: `window.__celestialState()` at dayElapsed 0 reports sun visible with y +494.97 and moon hidden with y -494.97; at dayElapsed 50 the sun is hidden (y -700) and the moon visible (y +700); at the exact horizon (dayElapsed 70) both are hidden. Before this fix the real-sky moon was always visible, so its underside showed through unmeshed lazy sections (the user's r.-5.0.mca view at y=79.85 had the white moon texture scattered over terrain); after the fix a low-angle reproduction at those coordinates while 381/777 sections were built showed no below-horizon moon patches
- lazy collision profiling on the real r.-5.0.mca (2,770,298 non-air blocks, 777 non-air sections, Load anyway): before the change, a fresh reload took 17.3 s to first ready, with parseMs 3,234, collisionMs 9,492 (88 collision-covered sections) and initialMs 12,117 for ten visible sections. After building collision only for used sections and the player's own column synchronously, first ready was 5.7 s: parseMs 3,309, collisionMs 270 (19 sections), initialMs 377, ten visible sections; the 3x3 collision coverage continued on idle callbacks (after 3 s: 68 geometry-built sections, 143 collision-built sections, no error overlay)
- lazy collision correctness: after disabling flight in the loaded r.-5 region, the player fell from spawn and landed at y=71.5 with `onGround=true`; moving the player 96 blocks into another column increased collision-covered sections by 14 and geometry-built sections also advanced. This confirms collision coverage follows the player while geometry loading remains frustum-only
- eye smoothing: sneaking target `1.27`, camera eye reached `1.27004`; after
  release it moved back toward `1.62` (`1.60906`)
- sprint modifier: exact `((0.1 * 1.3) / 0.1 + 1) / 2 = 1.15`; camera FOV interpolation reaches `1.15` at base 70
- creative-flight sprint FOV: after cache-busting the camera module, flying+sprinting reached modifier `1.265` and FOV `88.5496` at base 70; non-sprinting flight stayed at `1.1`; ground sprinting stayed at `1.15`
- FOV formula: base option is truncated to an integer, `fovEffectScale=0.5` produced target `lerp(0.5,1,1.265)=1.1325` and FOV `79.2758` at base 70, then restoring scale 1 returned to `1.265`; the camera module now implements source `getFluidInCamera` water-surface and near-plane lava checks
- third-person boom: distance `4.0` without obstruction; `2.0` when a stone
  wall sat behind the player
- front/back third person screenshots rendered the avatar from the expected
  side
- input test: 1 second of forward flight advanced from `z=6.00` to `z=0.24`
- `window.__cameraEngine`, `window.__movementEngine` and `window.__lookEngine`
  are exposed for diagnostics

## Reference client

A real Minecraft 26.3 client was launched against a local flat creative server and connected successfully using the NVIDIA renderer. It was not a browser approximation.

Reference capture is **not yet accepted**: the client window was moved offscreen and the process exited before F2/key input produced a screenshot. A hidden desktop or virtual display is required for a stable reference loop.

## Indexed lazy region loading, eviction and fog removal (2026-12-24)

- **coordinates-only startup:** Node `indexRegionFile(r.-5.0.mca,{regionX:-5,regionZ:0})` returned 85 entries with zero warnings in `0 ms`; `readIndexedRegionChunk` decoded sample columns (slot 412: 36,348 blocks in ~104 ms, slot 540: 34,220 in ~36 ms, slot 638: 32,210 in ~42 ms). Header slot-to-NBT coordinate mapping matched for all 959 r.0.0 entries and all 85 r.-5.0 entries.
- **initial working set:** indexed `r.-5.0.mca` became ready with `indexed=true`, `columnsRead=4/85`, `totalBlocks=126,342` (not 2,770,298), `builtSections=9-10`, `mode=mca-indexed-lazy-builder`, no error overlay. Warm upload snapshot: elapsed 0.65-1.8 s, parseMs=0, collision 51-781 ms, initialMs 475-2060 ms depending on cache state. After 5 s touch Auto=8: 19/85 columns read, 608,612 blocks loaded, 54 visible sections built, 83 calls / 112,122 triangles.
- **cold state-key resolution:** before parallelising distinct blockstate-key fetches, fresh-reload r.-5.0 startup was 10.13 s with `collisionMs=7325`, `initialMs=9989`, 9 built / 36 loaded sections. After resolving the section's distinct block specs with `mapWithConcurrency(state.concurrency)`, the fresh-reload snapshot became 2.22 s with `collisionMs=781`, `initialMs=2060`, 9 built / 36 loaded sections. This was the serial 150-300 ms local HTTP latency of blockstate JSON requests; geometry/model loading now shares those resolved keys.
- **fog removed:** `__displayControls().fog === null` and `skyFogPalette` is false on the reloaded viewer with Auto enabled (far=192 desktop, far=128 touch from `AUTO_RENDER_DISTANCE_CHUNKS` 12/8). Scene fog is always null in `updateEnvironmentEffects`; custom block/sky shader fog uniforms get alpha 0 and unreachable ramps; the WebGL2 OIT overlay receives near 1e9/far 2e9; water/lava keep only background colour/tint/underwater bitmap. Screenshot `indexed-r0.png` and touch `touch-indexed-r0.png` show the crisp no-fog horizon.
- **eviction actually releases memory:** flat `r.0.0.mca`, Auto 12, after settling: 217 columns read, 195,111 loaded blocks, 186 built/190 loaded sections, 110 batches / 1,005 logical ranges, `renderer.info.memory.geometries=113`, render 113 calls / 257,104 triangles. Setting Render distance 2 (far 32) and waiting 2.2 s gave 15 columns, 15,360 blocks, 11 built/15 loaded sections, 8 batches / 55 ranges, `memory.geometries=11`, render 10 calls / 29,154 triangles, no error. The `renderer.info.memory.textures` count also fell from 259 to 157 as evicted transparent/OIT materials were freed.
- **reload after eviction:** widening the same r.0 region from 2 to 8 chunks after eviction reloaded from the retained region index: 107 columns read, 106,496 blocks, 104 loaded/100 built sections, 41 batches / 500 ranges, no error; screenshot `indexed-r0-reload8.png` is complete and clean. Moving the player from z=240 to z=420 in the real r.-5 region also evicted old columns (columns 59→50, loaded blocks 1,904,585→1,590,500 within touch Auto=8) and continued building around the new player column with no error.
- **touch path:** `?touch=1` reload showed Auto far=128 (8 chunks); indexed r0 upload became ready in 1.12 s with `columnsRead=9`, `builtSections=9`; after 2.5 s: 107 columns/106,496 blocks/100 built sections, 39 calls / 137,250 triangles, `renderer.info.memory.geometries=39`, textures=44. A 120-frame requestAnimationFrame sample reported avg 16.66 ms, p95 17.70 ms, max 18.10 ms on the headless Chrome/Edge renderer (not a physical-phone benchmark).
- **fallback compatibility:** non-`r.X.Z.mca` rich test file still takes the legacy full-parse lazy path and rendered 31 meshes / 2,023 faces with 1,298 blocks, no error; `test-one.mca` likewise. A mismatched standard filename detected after decode now throws a coordinate-mismatch error instead of placing geometry far from the spawn; actual standard region files r.0.0 and r.-5.0 match every indexed coordinate.

## Web Worker column decoding and cooperative geometry (2026-12-24)

- **worker active:** indexed r0/r.-5 snapshots report `regionWorker=true`; `parseMs` dropped from 1,554-3,309 ms (full parse era) / 33-66 ms index roundtrip; worker-held reader is used for every column read; standard screenshots show complete terrain with no error overlay. Worker targets appear in CDP alongside the page, and `viewer/mca-worker.js` imports the same `viewer/mca.js` index/read functions.
- **decode off main:** with worker column decode only (before slicing), r0 stream over 4 s had `__longTasks=[]`; the r.-5 baseline had 173 long-task entries (many 90-115 ms, max 529 ms) with sections taking ~100 ms tasks. `window.__renderFrameStats` showed render spikes up to 98 ms from GPU/texture uploads during initial frames.
- **preseed / fast cache:** model preseed populated cached per-state objects; after adding positional model cache-key fast path, typical 4,096-block sections reported `infoSync=4096, infoAsync=0` and per-128-batch work ≤1 ms (earlier cache misses were stone/dirt/sand positional arrays). `phaseMs` and `recentTimings` diagnostics confirm per-phase accounting.
- **time slicing:** final budget 5 ms with normal-priority `setTimeout(0)` yields on r.-5: 5-second sample had 24 built sections, 11 columns, 351,438 blocks after ~5.7 s cold ready; 8 long-task entries max 94 ms. render >12 ms only 77/40/63/56 ms on the first few upload frames, later streaming below 12 ms in that sample. r0 final sample: no long tasks, 52 built/3 s. Time slicing lowers throughput versus an unsliced burst because CPU turns share frames with rendering, but removes the long main-thread build bursts; worker decode + all render/UI visuals verified (touch/desktop, no error overlay).
- **coordinate/fallback regressions:** standard r0 and r.-5 regions report `indexed=true, regionWorker=true`; rich nonstandard test file still uses legacy full-parse lazy path (1,298 blocks, 31 meshes, 2,023 faces); mismatched filename-coordinate guard remains; clearing uploads/releasing reader and switching regions produced no worker error.
- **diagnostics:** `__lastBuildInfo.phaseMs`, `recentTimings`, `infoSync/infoAsync`, `window.__renderFrameStats` and `__regionUploadInfo().regionWorker` are available for profiling. These are diagnostic only and do not affect rendering.

## Face meshing worker (2026-12-24)

- **worker meshing active:** `viewer/face-worker.js` imported the shared pure face math with Three math helpers; after fixing missing `_qn`/`_qc*`/`AXIS_*` worker globals, r0 produced `faceWorkerJobs=25, faceWorkerFaces=17,840, faceWorkerFallbacks=0`; real r.-5 produced `faceWorkerJobs=15, faceWorkerFaces=18,207, faceWorkerFallbacks=0` in a 3-second sample, then `47 jobs / 51,208 faces / 1,765 ms / 0 fallbacks` in the final 5-second sample. Console logs were empty and a screenshot (`faceworker-r5.png`) showed terrain, trees, water and village matching the prior appearance.
- **face worker parity:** worker input deduplicates models by object identity and sends block id/pos/properties/model index/flags; worker runs the copied `collectElementFaces` with culling skip sets and outputs material descriptor buckets `(texPath, tintIndex, translucent, flat, noDedup, faces)`. Main calls `getBlockMaterial`, feeds buckets into existing `flushBuckets` (dedupe, OIT, batching); shader/block-entity blocks stay main-thread; worker exceptions fall back per section. r0 final short sample: ready ~0.69 s, 25 built sections after 1.5 s, no long tasks, no error overlay.
- **final r.-5 5-second sample with face worker:** ready 1.99 s, 47 built sections / 99 loaded sections / 16 of 85 columns / 512,385 blocks; `phaseMs` info 929, neighbor 278, emit 2,143 (overlaps worker RTT), flush 415; long tasks 5 (max 186 ms — one non-render task; renderFrameStats showed no >12 ms render after the first 1.6 s); early render upload spikes 61/34/47/66 ms. Compared with the prior no-face-worker 5 s sample (24 built, 8 long tasks max 94 ms), worker meshing roughly doubled streamed throughput while maintaining responsiveness.
- **fallback:** existing `collectBlockFaces` path remains for `window.__faceWorker=false`, unsupported block-entity/shader blocks, and worker failure. Diagnostics: `__lastBuildInfo.faceWorkerJobs`, `faceWorkerFaces`, `faceWorkerMs`, `faceWorkerFallbacks`.

### Follow-up GPU upload profiling (goal round 2)

- reset `window.__renderFrameStats` immediately before upload (avoid counting the viewer's pre-existing command-world initialization): r.-5 face-worker stream over 5 s showed only two render frames over 12 ms: **44 ms at t=2426 and 53 ms at t=3505**; it reached 34 built sections / 14 columns / 414,739 blocks with 5 long tasks (max 100 ms). Later sections rendered under 12 ms. The residual spikes are first-use WebGL texture/buffer uploads, not NBT or face-generation CPU.
- tested frame-spaced per-material cooperative flush (`flushBucketsCooperative`, one material bucket per requestAnimationFrame): only 26 built sections in 5 s, flush phase 4,373 ms, long tasks up to 263 ms and render >12 ms at 59/33/30/22 ms. Reverted; per-material rAF waiting hurt throughput and did not eliminate hitches.
- tested calling `renderer.initTexture(loadedTex)` immediately in the texture onload callback: moved work into async load callbacks but long tasks remained (max 257 ms) and render spikes were 69/37/50/79 ms; reverted.
- conclusion: face emission + MCA decoding are complete off-main; remaining GPU upload smoothing needs a different architecture (e.g. smaller/ring-buffer upload batches or renderer-side texture residency control), not simple yielding or per-texture pre-upload.

## Buried-section surface-cover deferral (2026-12-24)

- **cover map validation:** `window.__lazyCoverageInfo()` on r.-5 after 3 s showed loaded columns with `minTopSurface` values 44-64 (player camera y≈79.1), all `hasSolidSurface=true`; 69 unbuilt sections initially had no complete 3x3 neighbourhood so deferred count was 0. After using all loaded columns in the 3x3 cover check (unloaded neighbours cannot lower cover; loaded lower neighbours/cliffs do lower it), the same stream reported `columnsRead=25`, loaded sections=207, blocks=739,668, `unbuilt=190`, `buried=164`, and `built=32` after 5 s. Before this change the face-worker sample at 5 s had 47 built from only 144 loaded/16 columns; the normal spawn screenshot after deferral (`buried-r5.png`) still showed all terrain, trees, water, village, no error overlay.
- **deferral updates dynamically:** with 72 columns / 662 loaded sections / 2,358,363 blocks, `__lastBuildInfo` was `sections=125` built and `buriedSectionsDeferred=470`. Teleporting the flying player from y=77.5 to y=30 (camera below cover) after 3.5 s gave `sections=146`, `buriedSectionsDeferred=0`, `__lazyCoverageInfo().buried=0`, no error overlay; the scheduler started building formerly hidden underground sections. No block/physics/collision state was deleted by deferral.
- **classification:** occluder cache is per clean block id; liquid, air, leaves, transparent, glass, ice, slabs/stairs/fences/doors/plants/block entities etc. return false; solid terrain (`collisionBoxes>0`, `class` Block/GrassBlock/SandBlock/etc.) returns true. Columns are reinitialized per load; `minTopSurface` is cached after merging. `__lastBuildInfo.buriedSectionsDeferred` and `window.__lazyCoverageInfo()` are diagnostics.

## Texture mipmaps (2026-12-24)

- implemented `render.mipmaps` default true: `tex.magFilter=NearestFilter`, `tex.minFilter=NearestMipmapLinearFilter`, `tex.generateMipmaps=true`; animated frame strips detected via `image.height > image.width && height % width === 0` switch back to `NearestFilter` with mipmaps false; leaf cutout materials use `alphaTest=0.25` when mipmaps are enabled. Disable with `render.mipmaps:false` or `window.__mipmaps=false` before first texture load. Verified via `window.__textureFiltering()` after reloading r.-5: `enabled:true, mipmapped:25, animatedExcluded:5, maxAnisotropy:16`, no error overlay/logs.
- visual check: screenshot after alphaTest adjustment (`mipmap-r5b.png`) shows full trees/terrain with no obvious holes; before adjustment (`mipmap-r5.png`) mipmapped leaves looked noticeably sparser so the lower alpha threshold was added. Headless render remained at the 60 FPS cap and streaming still deferred buried sections; phone GPU fill-rate benefit is expected (fewer texels/filter work and lower texture cache pressure) but not yet measured on the physical device.
- no changes to texture atlas/layout: 16x16 block tiles get full mip chains; animated strips remain unfiltered. This is a rendering-quality/fill-rate optimization, independent of MCA/face workers and section deferral/eviction.

## Not yet verified

- Pixel diff against real client screenshots.
- Tooltip nine-slice rendering.
- Exact hotbar selector at every scale.
- Full slot/quick-move/crafting behavior.
- Per-glyph assertion inside the browser (the Python/alpha metric is measured; the canvas assertion still needs to be exported).

No claim of completion is made while these remain open.
