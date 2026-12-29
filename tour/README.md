# Staged home tour

Walk through a flat in the browser, in daylight or at golden hour. Switch between furnished styles, rearrange the
furniture, compare two layouts side by side and look at the whole flat from above. It is always labelled
"Virtually staged".

## Commands

Run these from `tour/`.

| Command | What it does |
|---|---|
| `pnpm install` | Installs everything once. Blender 5.3 must be on the `PATH` for baking and for building pieces |
| `pnpm dev` | Opens the tour while you work on it, at http://localhost:5173 |
| `pnpm build` | Type-checks and builds the site into `dist/` |
| `pnpm vite preview --host` | Serves `dist/` on your network, to try the tour on a phone |
| `pnpm test` | Unit tests |
| `pnpm e2e` | Browser tests. They start their own server on port 5183 |
| `pnpm exec tsx tools/check-plan.ts demo` | Checks a plan and prints each room's clear size |
| `pnpm bake:tour demo` | Rebuilds the flat and its light with Blender |
| `pnpm bake:tour demo --res 1024 --samples 64 --draft` | A rough bake, for trying out light settings |
| `pnpm build:catalog [id …]` | Downloads, makes and packs furniture into `public/catalog` |

Add `?tour=<id>` to the address to open a tour other than `demo`.

Review stills: run `pnpm exec tsx e2e/shots.ts <folder> 1600 1000 '' golden minimalist` while `pnpm dev` is running.
Set `PORT` if the dev server is not on 5173.

## Writing a plan from a drawing

A tour lives in `tours/<id>/`: `plan.json`, `lighting.src.json`, `styles.json` and `layouts/<style>.json`. Copy
`tours/demo` as a starting point.

1. **Choose the axes.** Units are metres. Put the drawing's top-left corner at `[0, 0]`. `x` runs to the right, `z`
   runs down the page. `north` is the clockwise angle, in degrees, from up-the-page to true north. Use `null` if you
   don't know it; the tour then has no direct sun and no golden hour.
2. **Walls** are centrelines from `a` to `b`, with a `thickness` and `exterior: true` for outside walls. Measure
   along the middle of each wall, not along its faces. Let walls meet end to end; the junctions are joined for you.
3. **Doors and windows** sit on a wall. `at` is the distance from the wall's `a` end to the middle of the opening.
   Doors need `width`, `hinge` (`a` or `b`, the end the hinge is nearest) and `opensInto` (a room id). Windows need
   `width`, `sill` and `height`. `entry` names the front door.
4. **Rooms** are polygons along the wall centrelines, listed clockwise or anticlockwise. Each has a `type`, a `name`
   and a `floor` (`wood` or `tile`). An open-plan kitchen is its own room with no wall on the shared side.
5. **Fixtures** are the kitchen run, toilet, vanity, bath and fridge: a centre `x, z`, a size `w × d` and a
   rotation `rot` in degrees. At `rot: 0` the front faces `+z`, down the page.
6. **Viewpoints** are optional. Without `eye`, a room is entered from the corner farthest from its windows, looking at
   the middle. Once the room is furnished, set `eye: { x, z, yawDeg, pitchDeg }` if that view is poor. A test checks
   that every view is clear of the furniture in every style.
7. **Check it.** Run `pnpm exec tsx tools/check-plan.ts <id>`. It lists any problems: openings off their wall,
   overlapping rooms, a room you can't reach from the front door. Then it prints each room's clear size between wall
   faces. Compare one room with a dimension you measured or read off the drawing. It should agree within 2 cm. If it
   doesn't, the drawing's scale is off, so fix it before anything else.
8. **Publish and bake.** `pnpm bake:tour <id>` exports the shell, bakes it in Blender and writes everything the viewer
   needs into `public/tours/<id>/`. That takes about 10 minutes per light. Without a bake the tour still opens, under
   a plain preview light.

## Light

`tours/<id>/lighting.src.json` lists the lights (`day`, and `golden` if north is known): the Poly Haven sky to use and
its turn, strength and tint, the sun's colour and strength, and the exposure. Use a `--draft` bake while you adjust
them. Room brightness is evened out automatically: dim rooms get a gentle exposure boost when you walk in.

Bake checks: `blender -b --python-exit-code 1 --factory-startup --python bake/test_bake.py`, after a bake or after
`pnpm exec tsx tools/export-shell.ts <id>`.

## Styles and layouts

`tours/<id>/styles.json` lists the styles in switcher order: `[{ "key": "midcentury", "label": "Mid-century" }]`.
Each style has `layouts/<key>.json`, a list of items `{ id, piece, x, z, rot }` (wall pieces also take `y`, the height
of their centre). The tests check every layout against the same rules Redesign uses:

- each piece stays inside one room;
- pieces don't overlap;
- doorways and windows stay clear;
- at least 70% of the free floor can be reached on foot.

Run `pnpm exec tsx tools/publish-tour.ts <id>` after editing layouts. It copies them into `public/` and rewrites
`tour.json` and the credits.

## Adding a piece of furniture

1. Add an entry to `catalog/pieces.json`: `id`, `label`, `category`, `mount` (`floor`, `rug` or `wall`), its real
   `size` in metres (`w` across its front, `d` front to back, `h` tall), the `styles` it belongs to, and either
   `asset`, a CC0 Poly Haven model id, or `asset: null` for a piece made in `bake/make_pieces.py`.
2. For a made piece, add a function to `MAKERS` in `bake/make_pieces.py`. Model it at its real size with the front
   facing Blender's `-y`. `finish()` fits it to the catalogue size and refuses anything more than 12% off.
3. Run `pnpm build:catalog <id>`. It downloads and checks the model, makes a contact shadow and a thumbnail, packs the
   model and writes `public/catalog/catalog.json` and `public/credits.html`. If a downloaded model faces the wrong
   way, set `frontYaw` (degrees) and run it again.
4. Look at the thumbnail in `public/catalog/<id>.webp`. Then use the piece in a layout, or add it in Redesign.

Every piece records its source and licence; only CC0 or self-made assets are allowed. The first load must stay under
40 MB (`pnpm e2e` checks this against the production build). It is about 12 MB today.
