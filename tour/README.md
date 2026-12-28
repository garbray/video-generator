# Staged home tour

Walk through a flat in the browser, in daylight or at golden hour.

| Command | What it does |
|---|---|
| `pnpm dev` | Opens the tour while you work on it |
| `pnpm test` | Unit tests |
| `pnpm e2e` | Browser tests |
| `pnpm bake:tour demo` | Rebuilds the flat and its light with Blender |
| `pnpm bake:tour demo --res 1024 --samples 64 --draft` | A rough bake, for trying out light settings |

A full bake (both lights, 2048 px, 128 samples) took **20 minutes** on a Ryzen 7 6800H without a graphics card; a draft took 3 to 4. Run one bake at a time.

Bake tests: `blender -b --python-exit-code 1 --factory-startup --python bake/test_bake.py`, after a bake or `pnpm exec tsx tools/export-shell.ts demo`.
Review stills: `pnpm exec tsx e2e/shots.ts <folder> 1600 1000 '' golden`, with `pnpm dev` running (set PORT if it is not on 5173).
