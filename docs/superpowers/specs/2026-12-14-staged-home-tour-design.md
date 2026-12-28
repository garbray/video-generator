# Staged Home Tour — Design

Date: 2026-12-14
Updated: 2026-12-19 (Redesign added to v1; lighting, catalogue and build order revised)
Status: direction agreed; Phase 1 plan awaiting review

## Intent

Someone listing a home uploads its **floor plan** and **a few photos** of the
rooms. The system produces a **walkable, virtually staged 3D apartment** that a
buyer opens from a link in the browser: walk room to room, look around, switch
between staging styles, rearrange the furniture, see the floor plan. The experience should feel like
the Petal Row reference (`https://petal-row-studio.openai.chatgpt.site/`).

The reason: let buyers tour a home online without a 3D scanning visit. A plan
and a handful of phone photos are things every listing already has.

**Generic staging is the agreed fidelity.** The layout (walls, doors, windows,
room sizes) must be true to the plan. Furniture and décor are stock pieces
arranged in curated styles, not a copy of what is in the photos. Photos inform
finishes and context, not geometry.

### What the reference actually does (from teardown, 2026-12-14)

- One static page, three.js (r163+) on WebGL 2, no framework, no backend.
- The floor plan is **hand-transcribed into code** as metre rectangles: floor
  areas, wall boxes, window and door segments, a point-to-room function, a
  camera pose per room. Geometry is generated from those numbers.
- Furniture is a catalog in code (footprint, form, parts); only two real
  `.glb` models (Poly Haven), the rest procedural / instanced.
- Styles = palette (wall, main, accent, wood, rug…) + furniture set.
- Realism comes from **offline-baked lighting** stored as two small 3D grids
  (gzipped; building light and sun reflections, day and golden hour), plus a
  live furniture-occupancy grid so pieces darken what is around them **and can
  be moved**. Also Poly Haven PBR textures, an HDR environment, live sun
  shadows and mirror reflections.
- Window views are flat images (skyline, brownstones, leaves).
- Walking is a custom controller: WASD/arrows, drag-to-look, mobile joystick,
  2D box collision, "walk to room" routes. Views: first person, third person
  (MakeHuman avatar with procedural walk), floor plan.
- The room photos are shown as "Photos & plan" references only.
- **Redesign** is the main button: add, move, rotate, scale, recolour, swap or
  remove furniture and art, with undo/redo, per-room restyle and palettes.
- Also: saved versions, layout import/export, a downloadable single-file buyer
  tour, side-by-side comparison, golden hour, a tilted 3D floor plan, a live
  minimap, photo save, GLB export.
- Weight: about 22 MB of assets plus a 1 MB page (measured 2026-12-19).

Our product automates the part the reference did by hand: plan → geometry,
and adds staging and lighting generation per listing.

## Goals

1. **Upload**: floor plan (PNG/JPG/PDF, one level) + 2–15 room photos + at
   least one known real dimension (or a scale read from the plan's dimension
   text, confirmed by the user).
2. **Plan reading**: produce a structured plan (walls with thickness, doors
   with swing, windows, room polygons with type and name) in metres.
3. **Plan review**: the uploader corrects the automatic reading in a 2D editor
   before anything 3D is generated. Generation never starts from an
   unconfirmed plan.
4. **Photo reading**: assign each photo to a room; extract finishes (floor
   material and tone, wall colour, kitchen cabinet and counter colour, bath
   tile tone) and outside context (urban / trees / suburban) for window views.
5. **Generation**: build the 3D shell from the plan, apply finishes, stage each
   room in every style, bake architecture lighting, package for the web.
6. **Redesign**: anyone viewing can move, rotate, add, swap and remove
   furniture, with undo. Bad placements are refused with a reason. Edits stay
   on that viewer's device and never change the published listing.
7. **Viewer**: shareable link; first-person walk, floor-plan view, room list
   with "go to room", style switcher, comparison, day / golden hour, tilted 3D
   floor plan, uploaded photos alongside the 3D, a
   "Virtually staged" label. Works on desktop and phone.
8. **Turnaround**: plan reading in under a minute; full generation in roughly
   10–20 minutes, with progress shown.

## Non-goals (v1)

- Faithful reconstruction of the actual furniture or décor in the photos.
- Photogrammetry / Gaussian splats (a few photos cannot support it).
- Multi-storey homes, stairs, sloped ceilings, exteriors, gardens.
- Moving walls, doors, windows or fitted kitchens and bathrooms in Redesign.
- Sharing a buyer's redesign by link (a downloaded tour covers this).
- VR / WebXR.
- Accounts, billing, team management beyond what's needed to own a listing.

## Anti-goals

- **Wrong proportions.** A room that reads bigger or smaller than it is
  misleads buyers. Scale errors are worse than plain furniture.
- **Hiding that it is staged.** The viewer always says "Virtually staged" and
  shows the real photos one tap away.
- **Furniture blocking doors or walkways**, floating, or clipping walls.
- **A viewer that stutters** on a mid-range phone.

## Constraints

- Plans vary widely (agent brochures, CAD exports, hand-drawn scans). Automatic
  reading will be wrong sometimes; the human review step is mandatory.
- glTF has no lightmap slot. Baked light ships as separate images on a second
  UV set and is wired up in the viewer (the reference does the equivalent with
  its own data fields).
- Lighting bakes run in headless Blender. Measured 2026-12-19 on the dev machine
  (Ryzen 7 6800H, CPU only; Blender finds no usable GPU): a 1024 px two-pass
  bake of a 9 x 7 m test shell took 44 s at 256 samples, and a 512 x 256 room
  panorama 12.5 s. Measured about 10 min per lighting condition at 2048 px, so
  no GPU is needed for Phase 1.
- Free furniture is the thin spot. Poly Haven has usable chairs, tables,
  cabinets and plants, but its sofas are ornate period pieces and it has no
  modern beds, rugs, kitchens or bathrooms. Those are modelled by script.
- Asset licences: only CC0 (Poly Haven, ambientCG, Kenney/KayKit/Quaternius
  where quality fits) or assets we have rights to.

## Approaches considered

| Approach | How | Trade-off |
|---|---|---|
| **A. Plan-driven procedural + baked staging (chosen)** | Plan → structured JSON → generated shell; catalog furniture placed per style; Blender bakes lighting; three.js viewer | Layout guaranteed true to plan; realism comes from bake quality; needs a furniture catalog and placement logic |
| B. Image-to-3D reconstruction | Feed photos to few-view reconstruction / world-generation models | Few photos give partial, hallucinated rooms; scale unreliable; can't walk between rooms coherently |
| C. Real-time only (no bake) | Same as A but lighting purely in-browser | Fast and cheap, but looks flat and "game-like", which loses the reference's appeal |

A was picked because generic staging was accepted, and it's the only approach
that keeps proportions honest. C stays available as the instant preview while
a bake runs.

## Design

### Pipeline

```
Upload ─► Plan reading ─► Plan review (human) ─► Photo reading ─►
Scene assembly ─► Staging (per style) ─► Bake ─► Package ─► Publish link
```

1. **Upload** — files stored in object storage; a listing record is created.
2. **Plan reading** — a vision model reads the plan image and returns the plan
   schema (below) as structured output, including scale evidence (dimension
   labels it read). If the user gave a known dimension, scale is fixed from
   it. Output goes straight to the editor.
3. **Plan review** — 2D editor over the plan image: drag wall endpoints, add or
   delete doors and windows, set room type/name, set one dimension to rescale.
   Validation before confirm: walls form closed rooms, every room reachable
   through a door, room areas within sane bounds, the known dimension matches.
4. **Photo reading** — a vision model tags each photo with room type, then is
   matched to a plan room (by type; user confirms when ambiguous). It returns
   finishes per room and outside context. Missing photos → style defaults.
5. **Scene assembly** — from confirmed plan: extrude walls (default 2.6 m
   ceiling, user-editable), cut openings, add door leaves, window frames and
   glass, skirting, floors and ceilings per room. Generate the second UV set
   for lightmaps. Window views: pick a backdrop image from a small set by
   outside context.
6. **Staging** — for each style × room: choose a furniture set for the room
   type and size, place it. Placement = rules (anchor the bed/sofa to the
   longest free wall, keep door swing and 0.8 m walkways clear, rug under
   seating group, etc.) with an LLM proposing arrangements as JSON and a
   geometric validator rejecting overlaps, blocked doors and out-of-room
   pieces. Rejected → retry or fall back to the rule-only layout. The **same
   validator** runs in the browser for Redesign.
7. **Bake** — because furniture can move, nothing baked may depend on where it
   stands. Per lighting condition (day, golden hour), once per listing:
   - **Building:** a lightmap holding sky light and bounced sun, *not* direct
     sun. Fitted kitchens and bathrooms count as building.
   - **Direct sun:** real-time, with shadows, so sun patches and furniture
     shadows stay correct after any move.
   - **Furniture:** lit by a panorama rendered at the centre of its room, which
     also supplies reflections.
   - **Grounding:** each catalogue piece carries its own soft contact-shadow
     image, baked once, which travels with the piece.

   Accepted trade-off: furniture does not tint nearby walls, and all pieces in
   a room share one ambient light. If that looks flat at the Phase 1 look gate,
   the fallback is the reference's 3D light grid.
8. **Package** — shell as glTF (Draco/Meshopt), lightmaps as KTX2/WebP,
   furniture referenced from the shared catalog (cached across listings), a
   `tour.json` with plan, rooms, camera poses, styles and placements.
9. **Publish** — static bundle on a CDN under a share link; listing page
   shows status while generating, then the viewer.
   *(my call)* Links are unguessable and public to whoever has them; the
   owner can unpublish at any time (link stops resolving). Bundles are
   immutable and versioned; regenerating after a plan fix publishes a new
   version and the same share link points to the latest.

### Plan schema (sketch)

```json
{
  "units": "m",
  "ceiling": 2.6,
  "walls":   [{ "id": "w1", "a": [0, 0], "b": [4.2, 0], "thickness": 0.12, "exterior": true }],
  "doors":   [{ "wall": "w3", "at": 1.1, "width": 0.82, "height": 2.05, "hinge": "a", "opensInto": "living" }],
  "windows": [{ "wall": "w1", "at": 0.7, "width": 2.0, "sill": 0.9, "height": 1.4 }],
  "rooms":   [{ "id": "living", "type": "living", "name": "Living room", "polygon": [[0,0],[4.2,0],[4.2,3.8],[0,3.8]] }],
  "fixtures": [{ "type": "kitchen-run", "x": 1.6, "z": 6.6, "w": 3.0, "d": 0.6, "rot": 180 }],
  "scale_evidence": [{ "label": "18'3\"", "wall": "w1" }]
}
```

Coordinates: metres, x right and z down the plan. Walls are centrelines; `at` is
the distance from wall end `a` to the **centre** of the opening; `hinge` names
the wall end the hinge is nearest. Room polygons follow wall centrelines, but
any size shown to a user is the clear area between wall faces.

Room types: living, dining, kitchen, bedroom, bathroom, hall, entry, office,
laundry, closet, balcony.

**Open-plan spaces** *(my call)*: rooms are polygons independent of walls.
Where two rooms share space with no wall (living/dining/kitchen), the plan
holds a `boundaries` entry — a virtual segment that splits room polygons for
typing, staging and camera poses but generates no geometry. Validation checks
that room polygons tile the interior (walls + virtual boundaries close every
room), not that real walls do.

```json
"boundaries": [{ "a": [4.2, 3.8], "b": [4.2, 8.0] }]
```

**Orientation** *(my call)*: optional `north` angle (degrees). Read from the
plan's north arrow when present, otherwise asked in review, optional. When
known, the bake puts the sun on the true side; when unknown, a neutral
overcast-sky bake is used so no flat looks sunnier than it is.

### Furniture catalog

- Two sources: CC0 models where they suit the style, and pieces modelled by
  script (sofas, beds, rugs, dining chairs, art). Phase 1 ships about 25; Phase
  2 grows to 40+, matching the reference. Each has metadata: category, real size
  (w × d × h), floor / rug / wall mount, style tags, contact-shadow image,
  thumbnail, source and licence. Swapping offers the same category.
- **Styles** (start with 4–5, mirroring the reference): palette (wall,
  accent, wood, textiles, rug) + allowed pieces per category. "Original"
  style uses the finishes read from the photos with neutral furniture.

### Viewer

- three.js on WebGL 2, Vite + TypeScript; app chrome in a light UI layer.
- Loads `tour.json`, shell glTF, lightmaps, catalog models for the active
  style; lazy-loads other styles.
- **First person**: eye height 1.6 m; WASD/arrows, drag to look, Shift to
  run, mobile joystick; collision against wall and furniture footprints
  (2D boxes from the plan, as the reference does); click floor to walk there
  (grid path-finding through doors).
- **Floor plan view**: top-down render with room labels; tap a room to go.
- **Room list** with "go to room" (camera pose per room computed at
  generation: corner looking at the room's centroid, tweakable in review).
- **Redesign**: drag to move, rotate in 15° steps, swap, add, remove, undo/redo,
  reset. A piece turns red where it cannot go and returns to its last good spot
  on release, with the reason. Rules: inside one room, no overlap, doors clear,
  every room still reachable on foot. Each style keeps its own draft in browser
  storage.
- **Comparison**: one camera, two layouts, draggable divider.
- **Day / golden hour** switch. With no known north there is no direct sun and
  no golden hour.
- **Tilted 3D floor plan** with walls cut at 1.2 m; **minimap** with position.
- **Style switcher**, **photos panel** (real photos per room), **snapshot**
  (save an image), "Virtually staged" badge.
- Real-time preview mode (no bake) used while the bake is pending.
- Budget: ~20–40 MB per tour first load, 60 fps desktop / 30 fps mid phone.

### Stack (builder's calls unless noted)

- Web app + viewer: TypeScript, Vite, three.js; UI framework at builder's
  choice (React suggested for the uploader/editor).
- API: TypeScript or Python; Postgres for listings/jobs; S3-compatible
  storage; CDN for published tours.
- Building geometry has **one** implementation, in TypeScript, used by the viewer
  and exported for Blender, so baked light always matches the mesh.
- Workers: Python (Blender's `bpy` is Python) for bakes; plan reading, photo
  reading and staging join them in Phase 3 behind a job queue.
- Code lives in `tour/`, independent of the video script generator.
- Vision/LLM: a hosted vision model with structured output for plan reading,
  photo tagging and placement proposals (Claude suggested). Dedicated
  floor-plan detectors (e.g. CubiCasa5k-trained, 2DPlan2Strct) are worth
  benchmarking against it in Phase 3; keep the reader swappable.

### Build order

Each phase ends with something you can open and judge.

**Phase 1 — Match the experience with one hand-made flat.** Hand-written plan,
generated building, baked day and golden-hour light, two styles, Redesign
(move, rotate, swap, add, remove, undo), comparison, 3D floor plan, desktop and
phone. Two look gates: the empty lit flat, then the furnished one. If the look
fails, nothing later is worth building.
Plan: `docs/superpowers/plans/2026-12-19-staged-home-tour-phase-1.md`.

**Phase 2 — Complete the reference's features.** Three more styles and a 40+
piece catalogue, recolouring, palettes and per-room restyle, saved versions,
downloadable buyer tour, third-person avatar, choice of window views, own art,
GLB export.

**Phase 3 — Automate it.** In order:
1. Plan reading + 2D review editor. Test set of ~30 varied plans. Target: room
   count and types right on ≥90% of plans, wall positions within 10 cm after
   scale on ≥80% of walls, under 5 minutes of fixing on average. Below that,
   benchmark a dedicated detector.
2. Automatic staging (rules plus LLM proposals, same validator).
3. Photo reading: room matching, finishes, window context.
4. Upload-to-link flow: upload, job status, publish, share link.

## Left to the builder

- UI framework, API language, queue and hosting choices.
- Exact placement rules and LLM prompt design.
- Lightmap resolution, UV unwrap method, compression settings.
- Catalog sourcing within the licence constraint.
- Path-finding method for click-to-walk.
