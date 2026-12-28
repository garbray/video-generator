import { expect, test } from 'vitest'
import { checkDesign, checkItem, designObstacles, findSpot, REASON_TEXT, snapToWall } from '../../src/design/placement'
import { demoPlan } from '../demo'
import { catalog, design, item } from './fixtures'

const plan = demoPlan()
const check = (...items: ReturnType<typeof item>[]) => checkItem(plan, catalog, design(items), items[0])

test('a sofa in the middle of the living room is fine', () => {
  expect(check(item('sofa-mid', 2.6, 3.0, 180))).toBeNull()
})
test('a piece must stay inside the room', () => {
  expect(check(item('sofa-mid', 0.5, 1.0))).toBe('outside')
  expect(check(item('sofa-mid', 2.6, 4.4))).toBe('outside')
})
test('floor pieces may not overlap each other or fixtures', () => {
  expect(check(item('sofa-mid', 2.6, 3.0), item('sofa-mid', 2.6, 2.7))).toBe('overlap')
  expect(check(item('dining-table', 1.6, 6.2))).toBe('overlap')
  // Touching within the 2 cm tolerance is allowed
  expect(check(item('sofa-mid', 2.6, 3.0), item('sofa-mid', 2.6, 3.0 - 0.88 + 0.015))).toBeNull()
})
test('doorways stay clear', () => {
  expect(check(item('dining-table', 4.7, 3.7))).toBe('door')
})
test('a row of cabinets cutting the living room in two blocks the way', () => {
  const row = [item('media-cabinet', 1.34, 2.2), item('media-cabinet', 3.78, 2.2)]
  expect(checkItem(plan, catalog, design(row), row[1])).toBe('route')
})
test('a rug may lie under a sofa', () => {
  const both = [item('rug-mid', 2.6, 2.6), item('sofa-mid', 2.6, 3.0, 180)]
  expect(checkDesign(plan, catalog, design(both))).toEqual([])
})
test('rugs only need to be inside the room', () => {
  // In front of the living room and bedroom doors: fine for a rug
  expect(check(item('rug-mid', 4.0, 3.4))).toBeNull()
  expect(check(item('rug-mid', 0.9, 1.0))).toBe('outside')
})
test('turned 45 degrees, pieces that only overlap by their bounding boxes are fine', () => {
  // Two 1.2 x 0.6 tables turned 45 degrees, side by side along their short sides
  const a = item('coffee-mid', 2.0, 2.0, 45)
  const b = item('coffee-mid', 2.0 + 0.66 * Math.SQRT1_2, 2.0 + 0.66 * Math.SQRT1_2, 45)
  expect(checkDesign(plan, catalog, design([a, b]))).toEqual([])
})
test('art snaps flush to the nearest wall at 1.5 m, facing into the room', () => {
  const spot = snapToWall(plan, catalog.get('art-1')!, { x: 1.0, z: 0.4 })!
  expect(spot).toEqual({ x: 1.0, z: expect.closeTo(0.12, 4), rot: expect.closeTo(0, 4), y: 1.5 })
  const east = snapToWall(plan, catalog.get('art-1')!, { x: 5.1, z: 2.0 })!
  expect(east.x).toBeCloseTo(5.34, 4)
  expect(Math.abs(((east.rot % 360) + 360) % 360 - 270)).toBeLessThan(1e-6)
  expect(snapToWall(plan, catalog.get('art-1')!, { x: 2.6, z: 2.2 })).toBeNull()
})
test('art may not cover a window or another picture', () => {
  const art = { id: 'a', piece: 'art-1', ...snapToWall(plan, catalog.get('art-1')!, { x: 2.6, z: 0.2 })! }
  expect(checkItem(plan, catalog, design([art]), art)).toBe('window')
  // Two prints side by side on the bedroom's east wall, then one moved over the other
  const one = { id: 'a', piece: 'art-1', ...snapToWall(plan, catalog.get('art-1')!, { x: 8.7, z: 1.5 })! }
  const two = { id: 'b', piece: 'art-2', ...snapToWall(plan, catalog.get('art-2')!, { x: 8.7, z: 2.5 })! }
  expect(checkItem(plan, catalog, design([one, two]), two)).toBeNull()
  const close = { ...one, id: 'c', z: one.z + 0.4 }
  expect(checkItem(plan, catalog, design([one, close]), close)).toBe('overlap')
})
test('a piece that is no longer in the catalogue is reported', () => {
  expect(check(item('gone', 2, 2))).toBe('unknown-piece')
  expect(REASON_TEXT['unknown-piece']).toBe('This piece is no longer available')
})
test('findSpot finds an allowed place, or none in a full room', () => {
  const near = { x: 2.6, z: 2.2 }
  const spot = findSpot(plan, catalog, design([]), 'arm-chair', near, 'living')!
  expect(checkItem(plan, catalog, design([spot]), spot)).toBeNull()
  const art = findSpot(plan, catalog, design([]), 'art-2', near, 'living')!
  expect(art.y).toBe(1.5)
  expect(checkItem(plan, catalog, design([art]), art)).toBeNull()
  const full = design([item('rug-min', 7.2, 2.2), ...[[6.6, 1.0], [7.8, 1.0], [6.6, 3.4], [7.8, 3.4]].map(([x, z]) => item('sofa-mid', x, z, 90))])
  expect(findSpot(plan, catalog, full, 'bed-mid', { x: 7.2, z: 2.2 }, 'bedroom')).toBeNull()
})
test('only floor pieces stop the walker', () => {
  const boxes = designObstacles(catalog, design([item('sofa-mid', 2.6, 3.0, 180), item('rug-mid', 2.6, 2.6), item('art-1', 1, 0.12, 0, 1.5)]))
  expect(boxes).toHaveLength(1)
  expect(boxes[0]).toMatchObject({ x: 2.6, z: 3.0, w: 2.1, d: 0.88, rot: 180 })
})
test('checking a furnished flat is quick', () => {
  const items = [
    ...[0.9, 1.8, 2.7, 3.6, 4.5].flatMap(x => [item('side-min', x, 0.5), item('plant-broad', x, 1.3)]),
    ...[0.9, 1.8, 2.7, 3.6, 4.5].map(x => item('side-mid', x, 2.6)),
    ...[6.0, 6.8, 7.6, 8.4].flatMap(x => [item('nightstand', x, 0.5), item('side-min', x, 3.9)]),
    ...[0.6, 1.4, 2.2].map(x => item('chair-min', x, 5.3)),
    item('rug-mid', 2.6, 2.0), item('art-1', 1.0, 4.28, 180, 1.5), item('art-2', 7.2, 4.34, 180, 1.5), item('art-3', 4.0, 4.28, 180, 1.5),
  ]
  expect(items.length).toBe(30)
  const d = design(items)
  checkDesign(plan, catalog, d)
  const start = performance.now()
  for (let i = 0; i < 5; i++) checkDesign(plan, catalog, d)
  expect((performance.now() - start) / 5).toBeLessThan(25)
})
test('in a layout that already blocks the way, a piece can still be added where it does no further harm', () => {
  const row = [item('media-cabinet', 1.34, 2.2), item('media-cabinet', 3.78, 2.2)]
  const spot = findSpot(plan, catalog, design(row), 'nightstand', { x: 7.2, z: 2.2 }, 'bedroom')
  expect(spot).not.toBeNull()
})
