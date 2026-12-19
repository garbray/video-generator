# Staged Home Tour, Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One hand-written flat you can walk through in the browser, with baked day and golden-hour light, two styles, working Redesign, comparison and a 3D floor plan, at a quality comparable to the Petal Row reference.

**Architecture:** A JSON plan feeds one TypeScript geometry generator, used by the viewer and exported to Blender. Blender bakes a building lightmap (sky light plus bounced sun, no direct sun) and one panorama per room; the viewer adds a live sun with shadows and lights furniture from its room's panorama, so nothing baked depends on furniture position. Layouts are plain data checked by a pure validator shared by the styles, Redesign and (Phase 3) automatic staging.

**Tech Stack:** TypeScript 7.1.2, Vite 8.4.4, three 0.187.0, zod 4.6.7, polygon-clipping 0.15.7, Vitest 5.1.2, Playwright 1.66.1, @gltf-transform/core and /functions 4.5.1, sharp 0.35.6, tsx 4.23.16, Blender 5.3 (Python), pnpm.

**Spec:** `docs/superpowers/specs/2026-12-14-staged-home-tour-design.md`

## Global Constraints

- All code lives in `tour/`. Do not touch the video script generator's files. Commands below run from `tour/`.
- Units are metres. Plan axes: x right, z down the page; world y is up. three.js uses the same x and z.
- Rotations in data are degrees about +y, three.js sense. At `rot: 0` a piece's or fixture's front faces +z and its back faces −z.
- Player yaw is radians: 0 looks toward −z, positive turns left.
- `src/plan`, `src/shell`, `src/design` and `src/nav` are pure: no three.js, no DOM.
- No UI framework. The UI is DOM plus CSS.
- Ceiling default 2.6 m, door height default 2.05 m, eye height 1.6 m, player radius 0.22 m.
- Walk 1.5 m/s; Shift 2.65 m/s.
- Door clear zone: opening width × max(0.8 m, door width), on both sides of the wall.
- Assets are CC0 or made here. Every catalogue entry records source and licence.
- First load ≤ 40 MB. 60 fps desktop, 30 fps mid-range phone.
- The viewer always shows the text "Virtually staged".
- Do not copy Petal Row's name, logo, floor plan, artwork, code or asset files.
- Baking must work CPU-only. Run one bake at a time: each already uses every core.

## Review Focus

1. **Window loses focus while W is held** (alt-tab): walking stops, rather than carrying on into a wall. Test: Task 4 `blur clears held keys`.
2. **Switching style, undoing or moving a sofa onto the spot where the visitor stands**: they are shifted to the nearest free spot, not trapped. Test: Task 9 `player is freed when a layout covers them`.
3. **Saved draft is corrupt or names a piece that no longer exists**: the published layout loads and the tour still opens. Test: Task 8 `bad draft falls back`.
4. **A tour file fails to load, or WebGL 2 is missing**: a readable message with a retry button, not a blank page. Test: Task 4 `missing tour shows an error`.
5. **A drag is interrupted** (Esc, touch cancelled, second finger): the piece returns to where it started and no undo step is added. Test: Task 10 `cancelled drag restores the piece`.

---

## File Structure

```
tour/
  package.json  tsconfig.json  vite.config.ts  playwright.config.ts  index.html
  tours/demo/{plan.json,lighting.src.json,layouts/midcentury.json,layouts/minimalist.json}
  src/plan/schema.ts          # zod types, parsePlan, validatePlan
  src/plan/geometry2d.ts      # wall footprints, roomAt, clear area, default eye
  src/shell/buildShell.ts     # plan -> MeshPart[]
  src/shell/fixtures.ts       # kitchen and bathroom MeshPart[]
  src/nav/collide.ts          # circle vs oriented boxes
  src/nav/path.ts             # grid A*, reachability
  src/design/{schema,placement,history,store}.ts
  src/view/{stage,building,lighting,furniture,player,input,planView,compare}.ts
  src/ui/{chrome,redesign}.ts  src/ui/style.css
  src/main.ts                 # load tour, wire modules, window.__tour in dev/test
  tools/{export-shell,encode-lighting,fetch-pieces,pack-pieces}.ts
  bake/{bake,make_pieces,piece_extras}.py
  catalog/pieces.json         # source of truth for pieces
  public/{tours/demo,catalog}/  # generated, committed
  .cache/                     # downloads and EXRs, git-ignored
  tests/**  e2e/**
```

---

### Task 1: Project scaffold, plan schema and demo flat

**Files:** Create the configs, `index.html`, `.gitignore`, `src/plan/schema.ts`, `tours/demo/plan.json`. Test: `tests/plan/schema.test.ts`.

**Interfaces, produces:**

```ts
type Vec2 = [x: number, z: number]
type RoomType = 'living'|'dining'|'kitchen'|'bedroom'|'bathroom'|'hall'|'entry'|'office'|'laundry'|'closet'|'balcony'
interface Wall { id: string; a: Vec2; b: Vec2; thickness: number; exterior: boolean }
interface Door { id: string; wall: string; at: number; width: number; height: number; hinge: 'a'|'b'; opensInto: string }
interface Window { id: string; wall: string; at: number; width: number; sill: number; height: number }
interface Eye { x: number; z: number; yawDeg: number; pitchDeg: number }
interface Room { id: string; type: RoomType; name: string; polygon: Vec2[]; floor: 'wood'|'tile'; eye?: Eye }
interface Fixture { id: string; type: 'kitchen-run'|'fridge'|'toilet'|'vanity'|'bath'; x: number; z: number; w: number; d: number; rot: number }
interface Plan { units: 'm'; name: string; ceiling: number; north: number|null; entry: string /* door id */;
  walls: Wall[]; boundaries: {a: Vec2; b: Vec2}[]; doors: Door[]; windows: Window[]; rooms: Room[]; fixtures: Fixture[] }
function parsePlan(json: unknown): Plan          // throws ZodError on bad shape; fills defaults
function validatePlan(plan: Plan): string[]      // [] when valid
```

`at` is the distance from wall end `a` to the opening's **centre**. `north` is the clockwise angle in degrees from up-the-page to true north.

- [ ] **Step 1: Scaffold.** Pin the header's exact versions. Scripts: `dev` (vite), `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `e2e` (`playwright test`). TypeScript strict. Playwright runs Chromium with `--use-angle=swiftshader --enable-unsafe-swiftshader`.

- [ ] **Step 2: Write `tours/demo/plan.json`** with exactly this geometry. `ceiling` 2.6, `north` 90, `entry` `d-front`.

| Wall | a → b | Thickness |
|---|---|---|
| w-n (exterior) | 0,0 → 9,0 | 0.24 |
| w-e (exterior) | 9,0 → 9,7 | 0.24 |
| w-s (exterior) | 9,7 → 0,7 | 0.24 |
| w-w (exterior) | 0,7 → 0,0 | 0.24 |
| w-bed | 5.4,0 → 5.4,4.4 | 0.12 |
| w-bathdoor | 5.4,4.4 → 5.4,7 | 0.12 |
| w-bedbath | 5.4,4.4 → 9,4.4 | 0.12 |
| w-hall | 3.2,4.4 → 5.4,4.4 | 0.12 |
| w-kit | 3.2,4.4 → 3.2,7 | 0.12 |

Boundary: 0,4.4 → 3.2,4.4 (living / kitchen).

| Room | Polygon | Floor |
|---|---|---|
| living | 0,0 · 5.4,0 · 5.4,4.4 · 3.2,4.4 · 0,4.4 | wood |
| kitchen | 0,4.4 · 3.2,4.4 · 3.2,7 · 0,7 | wood |
| hall | 3.2,4.4 · 5.4,4.4 · 5.4,7 · 3.2,7 | wood |
| bedroom | 5.4,0 · 9,0 · 9,4.4 · 5.4,4.4 | wood |
| bathroom | 5.4,4.4 · 9,4.4 · 9,7 · 5.4,7 | tile |

| Opening | Wall | at | Width | Sill | Height |
|---|---|---|---|---|---|
| d-front (into hall) | w-s | 4.7 | 0.9 | | 2.05 |
| d-living (into hall) | w-hall | 1.1 | 0.82 | | 2.05 |
| d-bed (into bedroom) | w-bed | 3.7 | 0.82 | | 2.05 |
| d-bath (into bathroom) | w-bathdoor | 1.3 | 0.82 | | 2.05 |
| win-living-n | w-n | 2.6 | 3.2 | 0.5 | 1.8 |
| win-bed | w-n | 7.2 | 2.0 | 0.9 | 1.4 |
| win-living-w | w-w | 4.8 | 2.0 | 0.5 | 1.8 |
| win-kitchen | w-w | 1.3 | 1.2 | 1.1 | 1.2 |
| win-bath | w-s | 1.8 | 0.8 | 1.3 | 0.9 |

| Fixture | x, z | w × d | rot |
|---|---|---|---|
| kitchen-run | 1.63, 6.58 | 3.02 × 0.6 | 180 |
| toilet | 6.1, 6.54 | 0.38 × 0.68 | 180 |
| vanity | 7.2, 6.65 | 1.0 × 0.46 | 180 |
| bath | 8.505, 5.31 | 1.7 × 0.75 | 90 |

- [ ] **Step 3: Write failing tests.** Each mutates a clone of the demo plan:

```ts
expect(validatePlan(demo)).toEqual([])
// opening past the wall end (d-bed at = 4.3)        -> message contains 'd-bed'
// two openings overlapping on one wall              -> message contains both ids
// living/kitchen boundary removed                   -> message contains 'living' and 'kitchen'
// d-bath removed                                    -> message contains 'bathroom' and 'cannot be reached'
// living polygon pushed 0.5 m into the bedroom      -> message contains 'overlap'
expect(() => parsePlan({ ...demo, units: 'ft' })).toThrow()
```

- [ ] **Step 4: Run `pnpm test`.** Expected: FAIL, module not found.
- [ ] **Step 5: Implement `schema.ts`.** Checks: ids unique and references resolve; openings within their wall and not overlapping; room polygons do not overlap and tile the area enclosed by exterior walls (1 cm² tolerance, via polygon-clipping); every polygon edge lies on a wall or boundary; every room reachable from the entry through doors and boundaries.
- [ ] **Step 6: Run `pnpm test`.** Expected: PASS.
- [ ] **Step 7: Commit** `feat(tour): add plan schema and demo flat`.

---

### Task 2: 2D geometry, collision and path-finding

**Files:** Create `src/plan/geometry2d.ts`, `src/nav/collide.ts`, `src/nav/path.ts`. Tests: `tests/plan/geometry2d.test.ts`, `tests/nav/nav.test.ts`.

**Interfaces, consumes:** Task 1 types. **Produces:**

```ts
interface Box { x: number; z: number; w: number; d: number; rot: number; id: string }  // centre, full size, degrees
interface Point { x: number; z: number }
function wallPolygon(w: Wall): Vec2[]                              // extended half a thickness at both ends
function roomAt(plan: Plan, x: number, z: number): string | null
function clearArea(plan: Plan, roomId: string): number             // room polygon minus wall polygons
function eyeFor(plan: Plan, room: Room): Eye
function planObstacles(plan: Plan): Box[]                          // walls split at doors (windows block), plus fixtures
function isFree(obs: Box[], p: Point, radius?: number): boolean    // radius default 0.22
function moveCircle(obs: Box[], from: Point, dx: number, dz: number, radius?: number): Point
function nearestFree(obs: Box[], p: Point, accept?: (p: Point) => boolean, maxDist?: number): Point | null
function findPath(plan: Plan, obs: Box[], from: Point, to: Point): Point[] | null
function reachableRooms(plan: Plan, obs: Box[], from: Point): Set<string>
```

- [ ] **Step 1: Write failing tests.**

```ts
expect(clearArea(demo, 'bathroom')).toBeCloseTo(8.276, 2)          // 3.42 x 2.42
expect(roomAt(demo, 2, 2)).toBe('living'); expect(roomAt(demo, 1, 5)).toBe('kitchen'); expect(roomAt(demo, -1, 2)).toBeNull()
const obs = planObstacles(demo)
expect(isFree(obs, {x:5.4, z:3.7})).toBe(true)                     // bedroom doorway
expect(isFree(obs, {x:5.4, z:1.5})).toBe(false)                    // wall
expect(isFree(obs, {x:2.6, z:0})).toBe(false)                      // window blocks
// sliding: walking diagonally into w-n keeps x motion and never enters the wall
const p = moveCircle(obs, {x:2, z:0.5}, 0.3, -1)
expect(p.x).toBeCloseTo(2.3, 2); expect(p.z).toBeGreaterThanOrEqual(0.34 - 1e-6)
// a 10 m step in one call cannot tunnel through w-bed
expect(moveCircle(obs, {x:4, z:1.5}, 10, 0).x).toBeLessThan(5.34)
expect(reachableRooms(demo, obs, {x:4.3, z:6})).toEqual(new Set(['living','kitchen','hall','bedroom','bathroom']))
const path = findPath(demo, obs, {x:2, z:2}, {x:7.2, z:5.7})!
expect(path.map(p => roomAt(demo, p.x, p.z))).toContain('hall')
// a 0.82 m box in the bathroom doorway -> findPath returns null
// eyeFor: for every demo room the eye is inside that room and free
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** `moveCircle` moves in sub-steps of at most 0.05 m and pushes out along the shortest axis of each oriented box. `findPath` is 8-way A* on a 0.1 m grid, diagonals only when both neighbours are free, then straightened by line-of-sight. `eyeFor` returns `room.eye` when set; otherwise it takes the free point nearest to 0.5 m in from the corner farthest from the centroid and looks at the centroid with pitch −4°.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(tour): add plan geometry, collision and path-finding`.

---

### Task 3: Building geometry

**Files:** Create `src/shell/buildShell.ts`, `src/shell/fixtures.ts`. Test: `tests/shell/buildShell.test.ts`.

**Interfaces, consumes:** Tasks 1 and 2. **Produces:**

```ts
interface MeshPart { name: string; material: MaterialKey; room: string | null
  positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array }
type MaterialKey = 'wall'|'ceiling'|'wood'|'tile'|'trim'|'door'|'glass'|'cabinet'|'counter'|'ceramic'|'metal'|'cut'
function buildShell(plan: Plan, opts?: { cutHeight?: number }): MeshPart[]
function buildFixture(f: Fixture): MeshPart[]
```

Part names: `floor:<room>`, `ceiling:<room>`, `wall:<room>`, `wall:exterior`, `trim:<room>`, `door:<id>`, `glass:<window>`, `fixture:<id>`. With `cutHeight` there are no ceilings, openings above the cut vanish, and wall tops are closed by a part named `cut`. UVs are in metres.

**Method (fixed):** Slice the wall height at every sill, head and door top. In each slice take the 2D union of `wallPolygon`s minus openings active there, and extrude it. Emit a horizontal cap only where a slice's footprint differs from the one above or below. Split vertical faces at room polygon corners and assign each to `roomAt(face centre + 5 cm along its normal)`. This gives no overlapping faces, which the lightmap needs.

- [ ] **Step 1: Write failing tests.**

```ts
// volume of all wall:* parts via the divergence theorem, x component only:
//   V = sum over triangles of area * nx * (centroid x)
expect(wallVolume(buildShell(demo))).toBeCloseTo(20.101, 2)
// bounds of wall parts: x -0.12..9.12, y 0..2.6, z -0.12..7.12
// floor:bathroom area is 9.36; its material is 'tile'
// a ray through (2.6, 1.4) along z hits no wall part; through (2.6, 0.3) hits one
// every wall:<room> triangle's centre, moved 5 cm along its normal, is in that room
// all normals are unit length and agree with triangle winding
// cutHeight 1.2: max y is 1.2, a 'cut' part exists, no ceiling:* parts
// each fixture stays inside its w x d footprint and touches y = 0
```

- [ ] **Step 2: Run the tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** Details: skirting 0.09 × 0.014 m, skipped at doors and behind fixtures; window frames 0.05 m wide, 0.06 m deep, with a mullion every ≤ 1.1 m; sill board projecting 0.03 m; door leaves 0.04 m thick, standing open at 88° into `opensInto`; kitchen run with 0.6 m doors, handles, 0.04 m counter at 0.9 m, sink and hob; simple ceramic toilet, vanity and bath. Round visible hard edges on fixtures with 4 mm bevels.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(tour): generate building geometry from a plan`.

---

### Task 4: Walkable viewer

**Files:** Create `src/view/{stage,building,player,input}.ts`, `src/ui/{chrome.ts,style.css}`, `src/main.ts`, `public/tours/demo/tour.json`. Tests: `tests/view/input.test.ts`, `e2e/walk.spec.ts`.

**Interfaces, consumes:** Tasks 1 to 3. **Produces:**

```ts
interface Tour { version: 1; id: string; plan: string; shell: string|null; lighting: string|null; catalog: string|null
  layouts: { key: string; label: string; url: string; thumb: string|null }[]; photos: { room: string; url: string }[] }
class Stage { renderer; scene; camera; mode: 'walk'|'plan'; quality: 'high'|'low'
  invalidate(): void; onFrame(cb: (dt: number) => void): void; snapshot(width: number): Promise<Blob> }
class Building { group: Group; setCeilingVisible(v: boolean): void }
class Player { pos: Point; yaw: number; pitch: number; room: string|null
  goTo(roomId: string): void; walkTo(p: Point): boolean; stop(): void; setObstacles(obs: Box[]): void }
class Input { readonly move: { x: number; y: number; run: boolean; turn: number }; clear(): void }
window.__tour = { stage, player, plan }   // dev and test builds only; later tasks add to it
```

- [ ] **Step 1: Write failing tests.**

```ts
// Vitest (jsdom)
test('blur clears held keys')            // keydown KeyW, window blur -> input.move.y === 0
test('keys typed in a form field do not move the player')
// Playwright
test('W walks forward and stops at the wall')   // hold W facing w-n: z decreases, never below 0.34
test('choosing Bathroom moves the player')      // player.room === 'bathroom', chrome shows 'Bathroom'
test('walk-to follows a route to the bathroom') // room becomes 'hall' before 'bathroom'
test('clicking the floor walks there; dragging only looks')
test('missing tour shows an error')             // ?tour=nope -> visible 'could not be loaded' + 'Try again'
test('no WebGL 2 shows an error')               // getContext stubbed to null -> visible 'WebGL 2'
test('always shows Virtually staged')
test('phone viewport shows the joystick')       // 390 x 844, touch
```

- [ ] **Step 2: Run both suites.** Expected: FAIL.
- [ ] **Step 3: Implement.** Temporary light until Task 6: hemisphere plus sun. Render only when something changed. Vertical FOV 60°, wheel and pinch 35 to 75°. `NeutralToneMapping`. Pixel ratio capped at 2 desktop, 1.5 phone. If the mean frame time passes 28 ms for 2 s, switch `quality` to `low` (pixel ratio 1, 1024 px shadows). Controls: WASD and arrows, Q/E turn, drag to look, Shift to run, tap the floor to walk. Any movement key cancels a walk.
- [ ] **Step 4: Chrome.** Flat name and room list (top left, each room with "go" and "walk" buttons and its clear area in m²), view mode switch (top centre), photo save (3840 px JPEG) and full screen (top right), minimap with position and heading (bottom left), "Virtually staged" (bottom right), joystick on touch. Own colours and type: do not reproduce Petal Row's branding. All buttons have accessible names.
- [ ] **Step 5: Run both suites.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(tour): add walkable viewer`.

---

### Task 5: Light baking pipeline

**Files:** Create `tours/demo/lighting.src.json`, `tools/export-shell.ts`, `bake/bake.py`, `tools/encode-lighting.ts`. Add script `bake:tour`. Tests: `tests/tools/lighting.test.ts`, `bake/test_bake.py`.

**Interfaces, consumes:** `buildShell`. **Produces** in `public/tours/demo/`: `shell.glb` (second UV set as `TEXCOORD_1`), `lightmap-{day,golden}.webp`, `env-{day,golden}-<room>.hdr`, `sky-{day,golden}.webp`, and `lighting.json`:

```ts
interface Lighting { defaultCondition: 'day'; conditions: {
  id: 'day'|'golden'; label: string; exposure: number; lightmap: string; lightmapScale: number; sky: string
  sun: { direction: [number, number, number]; color: string; intensity: number } | null   // unit vector toward the sun
  envs: Record<string, string> }[] }
function sunDirection(north: number, azimuthDeg: number, elevationDeg: number): [number, number, number]
```

Values: day is sky `docklands_01`, azimuth 200°, elevation 40°, colour `#fff4e5`, intensity 4. Golden hour is sky `sunset_jhbcentral`, azimuth 265°, elevation 8°, colour `#ffb072`, intensity 3. Skies come from Poly Haven at 4k, cached in `.cache/`.

- [ ] **Step 1: Write failing tests.**

```ts
// page azimuth = north + azimuth; direction = (sin a cos e, sin e, -cos a cos e)
const d = sunDirection(90, 200, 40)
expect(d[0]).toBeCloseTo(-0.720, 2); expect(d[1]).toBeCloseTo(0.643, 2); expect(d[2]).toBeCloseTo(-0.262, 2)
// plan.north null -> only 'day' is produced and its sun is null
// encode then decode of 0, 0.18, 1 and lightmapScale returns each within 2%
```

`bake/test_bake.py`, run inside Blender at 128 px and 16 samples, asserts on the demo shell:
- UV2 islands do not overlap, and every non-glass face has UV2 area.
- In the sky pass, the living room floor near `win-living-n` is brighter than the hall floor.
- The sun pass has **no** direct sun: its brightest floor texel is at least 5× dimmer than in a reference bake of the same scene with `DIRECT` enabled.
- A panorama's centre column looks along +x.

- [ ] **Step 2: Run `pnpm test` and `blender -b --python-exit-code 1 --factory-startup --python bake/test_bake.py`.** Expected: FAIL.
- [ ] **Step 3: Implement `export-shell.ts`.** Write the glTF with `@gltf-transform/core` from `buildShell(plan)`, one node per part, base colours per material so bounced light has the right tint. Mark glass in node extras.
- [ ] **Step 4: Implement `bake.py -- <shell.glb> <lighting.src.json> <out> --res 2048 --samples 256`.** For each condition run two `DIFFUSE` bakes with the colour pass off: (A) sky on, sun off, `{'DIRECT','INDIRECT'}`; (B) sky off, sun on, `{'INDIRECT'}`. Sum them, denoise with the compositor's Denoise node through `scene.compositing_node_group`, and dilate 8 px. Glass is hidden from the bake. Then render each room's 512 × 256 equirectangular panorama at its centroid, 1.4 m up, sun on, camera rotation `(90°, 0, −90°)` so the image centre is +x as three.js expects. Export the mesh with both UV sets. This method was run successfully on this machine on 2026-12-19 (see the spec's Constraints for timings).
- [ ] **Step 5: Implement `encode-lighting.ts`.** `lightmapScale` is the 99.9th percentile; store `clamp(value / scale)` as sRGB WebP, quality 92. Sky images become 4096 px wide sRGB WebP.
- [ ] **Step 6: Run the tests.** Expected: PASS.
- [ ] **Step 7: Run `pnpm bake:tour demo`** in the background, with nothing else heavy running. Record the time in `tour/README.md`. Expected: all files listed above exist, combined size under 8 MB. Estimate about 10 min.
- [ ] **Step 8: Commit** `feat(tour): bake building light with Blender`, including generated files.

---

### Task 6: Baked light in the viewer, then look gate 1

**Files:** Create `src/view/lighting.ts`. Modify `building.ts`, `chrome.ts`, `main.ts`, `tour.json`. Tests: `tests/view/lighting.test.ts`, `e2e/light.spec.ts`.

**Interfaces, consumes:** Task 5 files. **Produces:**

```ts
class LightingRig { condition: 'day'|'golden'; setCondition(id): Promise<void>
  envFor(roomId: string): Texture | null; setSunVisible(v: boolean): void }   // sun hidden in plan view
```

- [ ] **Step 1: Write failing tests.** Vitest: `ShaderChunk.lights_fragment_maps` still contains the line this task removes, so a three.js upgrade fails loudly. Playwright: the golden-hour button changes the living room's average colour toward red and back; the button is absent when only `day` exists; without `lighting` the viewer still opens with the Task 4 light.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Building: `lightMap.channel = 1`, `flipY = false`, sRGB, `lightMapIntensity = lightmapScale * Math.PI`. Floors, counters, ceramic and metal also use their room's panorama for reflections only: remove the `iblIrradiance += getIBLIrradiance(...)` line through `onBeforeCompile`, or the ambient light is counted twice.
  - Sun: one `DirectionalLight` at the given intensity; 4096 px soft shadow fitted to the flat (2048 on phones); ceiling and walls cast shadows, glass does not. Shadow map updates only when the layout or condition changes.
  - Panoramas go through `PMREMGenerator`. Sky image is `scene.background`.
  - Floor textures: Poly Haven `laminate_floor_02` (wood) and `interior_tiles` (tile), 1k, colour, normal and roughness.
  - Living room mirror: skip in Phase 1.
- [ ] **Step 4: Calibration check (Playwright).** With tone mapping off, compare a wall point that gets no direct sun with the Blender render of the same point. Expected: within 10% per channel. Fix units, not `exposure`, if it misses.
- [ ] **Step 5: Run all tests.** Expected: PASS.
- [ ] **Step 6: LOOK GATE 1. Stop for the user.** Save 1600 × 1000 shots of every room, day and golden hour, to `tour/review/gate1/`. Ask: "Does the empty flat look like a real, well-lit apartment?" Known levers: exposure, samples, plaster normal map, sun angle, sky. Do not start Task 7 until approved.
- [ ] **Step 7: Commit** `feat(tour): show baked light with day and golden hour`.

---

### Task 7: Furniture catalogue

**Files:** Create `catalog/pieces.json`, `tools/{fetch-pieces,pack-pieces}.ts`, `bake/{make_pieces,piece_extras}.py`. Add script `build:catalog`. Test: `tests/catalog/catalog.test.ts`.

**Interfaces, produces:** `public/catalog/catalog.json` plus, per piece, `<id>.glb`, `<id>-shadow.webp`, `<id>.webp`:

```ts
type Category = 'sofa'|'chair'|'coffee-table'|'side-table'|'dining-table'|'dining-chair'|'storage'|'bed'|'nightstand'|'plant'|'rug'|'art'
interface Piece { id: string; label: string; category: Category; mount: 'floor'|'rug'|'wall'
  size: { w: number; d: number; h: number }; styles: ('midcentury'|'minimalist')[]
  model: string; shadow: string|null; thumb: string; source: string; licence: 'CC0'|'own' }
```

Every GLB: metres, front +z, origin at the centre of the base (wall pieces: centre of the back). The rendered size equals `size`.

**Downloaded pieces** (Poly Haven, CC0; sizes are theirs, w × d × h):

| Id | Category | Style |
|---|---|---|
| mid_century_lounge_chair (1.01 × 1.19 × 1.17) | chair | midcentury |
| modern_arm_chair_01 (0.82 × 0.99 × 1.02) | chair | both |
| modern_coffee_table_01 (1.2 × 0.6 × 0.39) | coffee-table | midcentury |
| coffee_table_round_01 (1.3 × 1.3 × 0.49) | coffee-table | minimalist |
| modern_wooden_cabinet (2.44 × 0.52 × 0.68) | storage | midcentury |
| drawer_cabinet (1.14 × 0.49 × 1.88) | storage | midcentury |
| wooden_display_shelves_01 (1.08 × 0.37 × 1.56) | storage | minimalist |
| side_table_01 (0.55 × 0.45 × 0.55) | nightstand | both |
| side_table_tall_01 (0.38 × 0.38 × 0.76) | side-table | midcentury |
| wooden_table_02 (1.13 × 0.71 × 0.8) | dining-table | both |
| potted_plant_01, potted_plant_02 | plant | both |

**Made by script** in `make_pieces.py`, using Poly Haven fabric and wood textures:

| Id | Size | Notes |
|---|---|---|
| sofa-mid | 2.1 × 0.88 × 0.80 | rust fabric, tapered walnut legs, two seat cushions, bolsters |
| sofa-min | 2.3 × 0.95 × 0.72 | off-white bouclé, low block form, three cushions, two pillows |
| bed-mid | 1.66 × 2.10 × 1.00 | walnut headboard, mattress, duvet with folds, two pillows |
| bed-min | 1.70 × 2.10 × 0.85 | upholstered frame, linen bedding |
| chair-mid, chair-min | 0.48 × 0.52 × 0.80 | wood frame with fabric seat; pale shell on slim legs |
| side-min | 0.42 × 0.42 × 0.50 | round plaster drum |
| rug-mid, rug-min | 2.6 × 1.8 × 0.012 | own geometric weave; plain wool with border |
| art-1 to art-4 | 0.9 × 0.03 × 0.7 | original abstract prints generated in code, thin frame; both styles |

- [ ] **Step 1: Write failing tests** over the built catalogue: ids unique; every file exists; GLB bounds match `size` within 2 cm and the origin rule holds; floor pieces and only floor pieces have a shadow; each style has at least one piece in every category except `side-table` and `plant`, where `both` counts; each GLB ≤ 1.5 MB and ≤ 80k triangles; all GLBs together ≤ 22 MB; source and licence filled in.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `fetch-pieces.ts`.** `https://api.polyhaven.com/files/<id>` → `gltf.1k.gltf` with its `include` list; verify each md5; cache. Generic client name only, no personal details in requests.
- [ ] **Step 4: Implement `make_pieces.py`.** Soft parts use bevel plus subdivision and a short cloth or noise displacement so cushions are not boxes. Apply modifiers before export.
- [ ] **Step 5: Implement `piece_extras.py` and `pack-pieces.ts`.** Normalise orientation from a `frontYaw` field in `pieces.json`, set by looking at each thumbnail. Contact shadow: bake AO on a ground plane reaching 0.3 m past the footprint, 512 px, stored as black with alpha = 1 − AO. Thumbnail: 320 × 240, neutral backdrop. Pack with `dedup`, `prune`, `weld`, WebP textures and meshopt.
- [ ] **Step 6: Run `pnpm build:catalog`, then the tests.** Expected: PASS.
- [ ] **Step 7: Show the user a contact sheet** (`tour/review/catalog.png`) and continue unless they object. Redo any piece that looks like a placeholder; sofas and beds matter most.
- [ ] **Step 8: Commit** `feat(tour): add furniture catalogue`.

---

### Task 8: Layout data, placement rules, undo and drafts

**Files:** Create `src/design/{schema,placement,history,store}.ts`. Tests: one file each in `tests/design/`.

**Interfaces, consumes:** Task 2 geometry, Task 7 `Piece`. **Produces:**

```ts
interface Item { id: string; piece: string; x: number; z: number; rot: number; y?: number }  // y: wall pieces, centre height
interface Design { version: 1; key: string; items: Item[] }
type Reason = 'outside'|'overlap'|'door'|'route'|'window'|'unknown-piece'
type Catalog = Map<string, Piece>
function parseDesign(json: unknown): Design
function checkItem(plan: Plan, cat: Catalog, design: Design, item: Item): Reason | null   // ignores the item with the same id
function checkDesign(plan: Plan, cat: Catalog, design: Design): { id: string; reason: Reason }[]
function snapToWall(plan: Plan, piece: Piece, p: Point): Pick<Item, 'x'|'z'|'rot'|'y'> | null
function findSpot(plan: Plan, cat: Catalog, design: Design, pieceId: string, near: Point, roomId: string): Item | null
function designObstacles(cat: Catalog, design: Design): Box[]       // floor pieces only
const REASON_TEXT: Record<Reason, string>
class History { constructor(initial: Design); current: Design; canUndo: boolean; canRedo: boolean
  commit(d: Design): void; undo(): Design; redo(): Design }
class DraftStore { constructor(tourId: string, storage?: Storage); load(key: string, published: Design, cat: Catalog): Design
  save(d: Design): boolean; clear(key: string): void }
```

Rules: a floor piece's footprint lies in one room's clear polygon; floor pieces do not overlap each other or fixtures (2 cm tolerance); none enters a door clear zone; every room stays reachable from the entry at player radius. Rugs check only `outside`. Wall pieces hang at 1.5 m, flush to the nearest wall face, and may not overlap an opening or another wall piece.

`REASON_TEXT`: outside "Keep the piece inside the room"; overlap "Something is already there"; door "Leave the doorway clear"; route "This would block the way through"; window "Keep the window clear"; unknown-piece "This piece is no longer available".

- [ ] **Step 1: Write failing tests.**

```ts
// sofa-mid at (2.6, 3.0) rot 180 in an empty design            -> null
// same sofa at (0.5, 1.0)                                      -> 'outside'
// two sofas 0.3 m apart                                        -> 'overlap'
// wooden_table_02 at (4.7, 3.7), beside d-bed                  -> 'door'
// a row of cabinets cutting the living room in two             -> 'route'
// rug under a sofa                                             -> null for both
// art snapped near (2.6, 0.2) overlaps win-living-n            -> 'window'
// rotated 45 degrees: footprints that overlap only by bounding box -> null
// findSpot in a full room -> null; otherwise checkItem(result) is null
// history: commit, commit, undo, commit -> redo unavailable; identical commit adds no step
test('bad draft falls back')   // invalid JSON, wrong version, unknown piece, failing checkDesign -> published returned, no throw
// storage.setItem throws -> save returns false, no throw
// drafts are separate per tour id and per style key
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Use the separating-axis test for rotated footprints. `checkItem` runs the reachability check last, since it is the slow one; a full check must stay under 8 ms for a 30-piece design (assert it with a generous 25 ms test limit).
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(tour): add layout rules, undo and drafts`.

---

### Task 9: Two styles in the flat, then look gate 2

**Files:** Create `src/view/furniture.ts`, `tours/demo/layouts/{midcentury,minimalist}.json`. Modify `player.ts`, `chrome.ts`, `main.ts`. Tests: `tests/design/layouts.test.ts`, `e2e/styles.spec.ts`.

**Interfaces, consumes:** Tasks 6 to 8. **Produces:**

```ts
class FurnitureView { group: Group; constructor(stage: Stage, rig: LightingRig, plan: Plan, cat: Catalog)
  show(d: Design): Promise<void>                       // reuses loaded models, changes only what differs
  objectFor(itemId: string): Object3D | null
  pick(ndc: { x: number; y: number }): string | null   // item id under the pointer
  setGhost(itemId: string, pose: Item | null, ok: boolean): void }
interface App { design: Design; styleKey: string; setStyle(key: string): Promise<void>; setDesign(d: Design): Promise<void> }
```

`App.setDesign` is the only way a layout changes: it updates the view, player obstacles, shadow map and minimap together.

- [ ] **Step 1: Write failing tests.**

```ts
// for both layouts: checkDesign(...) equals []
// both furnish living, kitchen-side dining and bedroom: sofa, chair, coffee-table, rug, storage, dining-table,
//   2+ dining-chairs, bed, 2 nightstands, plant, 3+ art
// Playwright: clicking 'Minimalist' swaps sofa-mid for sofa-min and marks the button pressed
test('player is freed when a layout covers them')   // stand where the other style's sofa goes, switch -> isFree(player.pos)
// rapid clicks Minimalist, Mid-century, Minimalist end on Minimalist
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `FurnitureView`.** Materials are cloned per room so `envMap` is that room's panorama, and updated when a piece changes room or the condition changes. Pieces cast and receive sun shadows. The contact shadow is a child plane at y = 0.014, multiplied, no depth write. Load the active style first, the other when idle. If one model fails to load, show the rest and a toast.
- [ ] **Step 4: Compose both layouts.** Sofa facing the windows or the cabinet; front legs on the rug; chairs angled 15 to 30° into the group; nightstands either side of the bed; nothing pushed flat into a corner. Use `checkDesign` as the guard.
- [ ] **Step 5: Style switcher** (bottom centre): two thumbnails captured from the living room eye, keys 1 and 2. Transition is a 250 ms fade, or none when reduced motion is requested.
- [ ] **Step 6: Run all tests.** Expected: PASS.
- [ ] **Step 7: LOOK GATE 2. Stop for the user.** Shots of living, kitchen and bedroom in both styles, day and golden hour, to `tour/review/gate2/`. Ask: "Is this close enough to Petal Row to build on?" Check three things first: pieces look grounded, do not glow against the walls, and fabric reads as fabric. If pieces look pasted in, use the spec's fallback (3D light grid) as a new task before continuing.
- [ ] **Step 8: Commit** `feat(tour): add mid-century and minimalist styles`.

---

### Task 10: Redesign

**Files:** Create `src/ui/redesign.ts`. Modify `input.ts`, `furniture.ts`, `chrome.ts`, `main.ts`, `style.css`. Test: `e2e/redesign.spec.ts`.

**Interfaces, consumes:** `App`, `FurnitureView`, `checkItem`, `findSpot`, `snapToWall`, `History`, `DraftStore`. **Produces:** `class Redesign { open(): void; close(): void; selected: string | null; isOpen: boolean }`, plus `app.history`. One `History` per style.

- [ ] **Step 1: Write failing Playwright tests.**

```ts
test('drag moves a piece and undo puts it back')
test('dropping in a doorway refuses with the reason')    // text 'Leave the doorway clear', pose unchanged, no undo step
test('cancelled drag restores the piece')                // Esc mid-drag, and pointercancel
test('rotate turns 15 degrees; an invalid turn is refused')
test('swap keeps position and offers only the same category')
test('remove, then undo')
test('add places a free spot in the current room; a full room says so')
test('edits survive a reload and stay within their style')
test('reset returns the published layout and can be undone')
test('moving a piece onto the player frees the player')
test('keyboard only: select from the list, nudge with arrows, rotate with R, delete with Delete')
test('phone: panel is a bottom sheet and the selected piece stays visible')
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the panel.** 340 px on the right, bottom sheet under 720 px. Tabs: "In this room" (pieces with thumbnail, select, remove) and "Add" (by category, current style first). With a selection: name and real size in cm, rotate left and right, swap, remove, done. Header: undo, redo, reset, close. Ctrl/Cmd+Z and Shift+Ctrl/Cmd+Z.
- [ ] **Step 4: Implement dragging.** In Redesign, press on a piece drags it across the floor plane (wall pieces along walls through `snapToWall`); press elsewhere looks around. The ghost turns red when `checkItem` returns a reason. On release, commit if valid; otherwise restore and show the reason. Arrow keys nudge 5 cm while a piece is selected, instead of walking. Works from the floor plan view as well.
- [ ] **Step 5: Run all tests.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(tour): add Redesign`.

---

### Task 11: 3D floor plan

**Files:** Create `src/view/planView.ts`. Modify `stage.ts`, `chrome.ts`, `main.ts`. Test: `e2e/plan.spec.ts`.

**Interfaces, consumes:** `buildShell(plan, { cutHeight: 1.2 })`, `Stage.mode`, `LightingRig.setSunVisible`. **Produces:** `class PlanView { enter(): void; leave(): void; tilted: boolean; setTilted(v: boolean): void }`.

- [ ] **Step 1: Write failing tests.** Minimap click opens the plan; labels show each room's name and clear area (bathroom "8.3 m²"); clicking a label enters walk mode in that room; tilted view orbits by dragging and hides labels; the visitor's pin matches `player.pos`; returning to walk mode restores the earlier position, ceiling and sun; the whole flat fits at 1280 × 800 and 390 × 844.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Cut-wall mesh with dark caps, ceiling hidden, sun off, current furniture shown. Top view is orthographic; tilted is perspective at 55° down. Wall art is hidden in the top view.
- [ ] **Step 4: Run all tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(tour): add 3D floor plan`.

---

### Task 12: Comparison

**Files:** Create `src/view/compare.ts`. Modify `chrome.ts`, `main.ts`, `style.css`. Test: `e2e/compare.spec.ts`.

**Interfaces, consumes:** `FurnitureView`, `App`. **Produces:** `class Compare { start(left: string, right: string): Promise<void>; stop(): void; split: number }`. Choices: each published style, plus "Your version" for a style with a draft.

- [ ] **Step 1: Write failing tests.** Starts with the published style left and the current layout right (the other style when there is no draft); pixels left of the divider match the left layout and those right of it the right; the divider works by drag and by arrow keys on a labelled range input; walking and Redesign are off while comparing; closing restores layout, undo history and position; repeating open and close 10 times does not grow `renderer.info.memory.geometries`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Two `FurnitureView`s, one camera, two scissored passes, with the shadow map refreshed before each pass. Looking around stays on. Render only on change.
- [ ] **Step 4: Run all tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(tour): add layout comparison`.

---

### Task 13: Photos, budgets and acceptance

**Files:** Create `e2e/budget.spec.ts`, `tour/README.md` (extend), `public/credits.html`. Modify `chrome.ts`.

**Interfaces, consumes:** everything above.

- [ ] **Step 1: Write failing tests.** Photos panel lists `tour.photos` by room, starts at the current room, and its button is absent when there are none. Transferred bytes on first load of the production build ≤ 40 MB. No console errors through a scripted visit: walk, both styles, both lights, move a piece, compare, floor plan. Credits link opens and lists every catalogue source.
- [ ] **Step 2: Run them, then implement until they pass.**
- [ ] **Step 3: README.** How to run; how to hand-write a plan from a drawing (walls, openings, checking one known dimension); how to bake; how to add a piece.
- [ ] **Step 4: Final checks.** Run `pnpm build && pnpm test && pnpm e2e`. Expected: all pass. Then, with nothing else running, record desktop frame times in living, bedroom and plan view. Expected: 16.7 ms or less at the 95th percentile.
- [ ] **Step 5: Phone check with the user.** `pnpm vite preview --host`, opened on their phone over the local network: joystick, Redesign by touch, golden hour, no visible stutter.
- [ ] **Step 6: The user's own flat** (needs their floor plan, one real dimension and a few photos). Add `tours/<name>/`, confirm `validatePlan` returns `[]`, compare one room's clear size with the known dimension (within 2 cm), bake, and lay out both styles. If the material has not arrived, the demo flat closes the phase and this step stays open.
- [ ] **Step 7: Commit** `feat(tour): finish phase 1`.

---

## Out of scope (Phase 2 or 3)

Other three styles, recolouring, palettes, per-room restyle, scaling pieces, named saved versions, layout import/export, buyer-tour download, avatar, window-view choice, own art, GLB export, live mirrors, uploads, automatic plan reading and staging.
