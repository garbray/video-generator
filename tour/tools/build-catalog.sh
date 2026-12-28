#!/bin/sh
# Builds the furniture catalogue into public/catalog. Usage: pnpm build:catalog [id ...]
set -e
node_modules/.bin/tsx tools/fetch-pieces.ts
blender -b --python-exit-code 1 --factory-startup --python bake/make_pieces.py -- catalog/pieces.json .cache/pieces/textures .cache/pieces/made "$@"
blender -b --python-exit-code 1 --factory-startup --python bake/piece_extras.py -- catalog/pieces.json .cache/pieces .cache/pieces/out "$@"
node_modules/.bin/tsx tools/pack-pieces.ts
