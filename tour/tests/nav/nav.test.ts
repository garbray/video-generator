import { expect, test } from 'vitest'
import { isFree, moveCircle, nearestFree, type Box } from '../../src/nav/collide'
import { findPath, reachableRooms, reachableShare } from '../../src/nav/path'
import { planObstacles, roomAt } from '../../src/plan/geometry2d'
import { demoPlan } from '../demo'

const demo = demoPlan()
const obs = planObstacles(demo)

test('slides along a wall', () => {
  const p = moveCircle(obs, { x: 2, z: 0.5 }, 0.3, -1)
  expect(p.x).toBeCloseTo(2.3, 2)
  expect(p.z).toBeGreaterThanOrEqual(0.34 - 1e-6)
})
test('a long step cannot tunnel through a wall', () => {
  expect(moveCircle(obs, { x: 4, z: 1.5 }, 10, 0).x).toBeLessThan(5.34)
})
test('collides with a rotated box', () => {
  const box: Box = { id: 'b', x: 0, z: 0, w: 2, d: 0.2, rot: 45 }
  // rot 45 about +y turns the long axis toward (+x, -z)
  expect(isFree([box], { x: 0.6, z: -0.6 })).toBe(false)
  expect(isFree([box], { x: 0.6, z: 0.6 })).toBe(true)
})
test('every room is reachable', () => {
  expect(reachableRooms(demo, obs, { x: 4.3, z: 6 })).toEqual(new Set(['living', 'kitchen', 'hall', 'bedroom', 'bathroom']))
})
test('routes from the living room to the bathroom through the hall', () => {
  const to = { x: 7.2, z: 5.7 }
  const path = findPath(demo, obs, { x: 2, z: 2 }, to)!
  expect(path.at(-1)).toEqual(to)
  // sample along the straightened route, since corners alone may skip a room
  const rooms = path.flatMap((p, i) => {
    const q = path[i - 1] ?? { x: 2, z: 2 }
    return Array.from({ length: 40 }, (_, k) => ({ x: q.x + ((p.x - q.x) * k) / 39, z: q.z + ((p.z - q.z) * k) / 39 }))
  })
  expect(rooms.map(p => roomAt(demo, p.x, p.z))).toContain('hall')
  for (const p of rooms) expect(isFree(obs, p, 0.2)).toBe(true)
})
test('a blocked doorway has no route', () => {
  const plug: Box = { id: 'plug', x: 5.4, z: 5.7, w: 0.82, d: 0.82, rot: 0 }
  expect(findPath(demo, [...obs, plug], { x: 2, z: 2 }, { x: 7.2, z: 5.7 })).toBeNull()
  expect(reachableRooms(demo, [...obs, plug], { x: 4.3, z: 6 }).has('bathroom')).toBe(false)
})
test('nearestFree moves out of an obstacle and honours the filter', () => {
  const p = nearestFree(obs, { x: 5.4, z: 1.5 }, q => roomAt(demo, q.x, q.z) === 'bedroom')!
  expect(isFree(obs, p)).toBe(true)
  expect(roomAt(demo, p.x, p.z)).toBe('bedroom')
  expect(nearestFree(obs, { x: 5.4, z: 1.5 }, () => false, 1)).toBeNull()
})

test('reachable floor per room shrinks when furniture cuts a room off', () => {
  const plan = demo
  const from = { x: 4.3, z: 6.4 }
  const open = reachableShare(plan, planObstacles(plan), from)
  expect(open.get('living')!.reached / open.get('living')!.free).toBeGreaterThan(0.99)
  const wall = [{ id: 'x', x: 2.7, z: 2.2, w: 5.4, d: 0.5, rot: 0 }]
  const cut = reachableShare(plan, [...planObstacles(plan), ...wall], from)
  expect(cut.get('living')!.reached / cut.get('living')!.free).toBeLessThan(0.7)
})
