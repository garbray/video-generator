import { ShaderChunk } from 'three'
import { expect, test } from 'vitest'
import { AMBIENT_FROM_PANORAMA } from '../../src/view/lighting'

test('three.js still has the shader line we remove from baked surfaces', () => {
  expect(ShaderChunk.lights_fragment_maps.split(AMBIENT_FROM_PANORAMA)).toHaveLength(2)
})
