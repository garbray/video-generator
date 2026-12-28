import { expect, test } from 'vitest'
import { parseDesign } from '../../src/design/schema'

test('a layout parses', () => {
  const d = parseDesign({ version: 1, key: 'minimalist', items: [{ id: 'a', piece: 'sofa-min', x: 1, z: 2, rot: 90 }] })
  expect(d.items[0].rot).toBe(90)
})
test('bad layouts are refused', () => {
  expect(() => parseDesign({ version: 2, key: 'x', items: [] })).toThrow()
  expect(() => parseDesign({ version: 1, key: 'x', items: [{ id: 'a', piece: 'p', x: Number.NaN, z: 0, rot: 0 }] })).toThrow()
  const twice = { id: 'a', piece: 'p', x: 0, z: 0, rot: 0 }
  expect(() => parseDesign({ version: 1, key: 'x', items: [twice, twice] })).toThrow(/twice/)
})
