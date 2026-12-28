#!/bin/sh
# Bakes one tour's light. Usage: pnpm bake:tour <tour> [--res N] [--samples N]
set -e
tour=${1:-demo}
[ $# -gt 0 ] && shift
node_modules/.bin/tsx tools/export-shell.ts "$tour"
blender -b --python-exit-code 1 --factory-startup --python bake/bake.py -- ".cache/$tour/shell-src.glb" ".cache/$tour/job.json" ".cache/$tour" "$@"
node_modules/.bin/tsx tools/encode-lighting.ts "$tour"
