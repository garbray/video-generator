import { expect, test } from 'vitest'
import { clearArea, eyeFor, planObstacles, roomAt } from '../../src/plan/geometry2d'
import { isFree } from '../../src/nav/collide'
import { demoPlan } from '../demo'

const demo = demoPlan()

test('clear area is measured between wall faces', () => {
  expect(clearArea(demo, 'bathroom')).toBeCloseTo(8.276, 2)
})
test('finds the room at a point', () => {
  expect(roomAt(demo, 2, 2)).toBe('living')
  expect(roomAt(demo, 1, 5)).toBe('kitchen')
  expect(roomAt(demo, -1, 2)).toBeNull()
})
test('doors are open, walls and windows are not', () => {
  const obs = planObstacles(demo)
  expect(isFree(obs, { x: 5.4, z: 3.7 })).toBe(true)
  expect(isFree(obs, { x: 5.4, z: 1.5 })).toBe(false)
  expect(isFree(obs, { x: 2.6, z: 0 })).toBe(false)
})
test('the front door is closed to the visitor', () => {
  expect(isFree(planObstacles(demo), { x: 4.3, z: 7 })).toBe(false)
})
test.each(demo.rooms.map(r => r.id))('default view of %s stands free inside it', id => {
  const eye = eyeFor(demo, demo.rooms.find(r => r.id === id)!)
  expect(roomAt(demo, eye.x, eye.z)).toBe(id)
  expect(isFree(planObstacles(demo), eye)).toBe(true)
})
/** A room as if it had not chosen its own view. */
const unset = (id: string) => ({ ...demo.rooms.find(r => r.id === id)!, eye: undefined })
test('default view looks at the room centre', () => {
  const eye = eyeFor(demo, unset('bedroom'))
  const yaw = (eye.yawDeg * Math.PI) / 180
  const to = [7.2 - eye.x, 2.2 - eye.z]
  const length = Math.hypot(to[0], to[1])
  expect((-Math.sin(yaw) * to[0] - Math.cos(yaw) * to[1]) / length).toBeCloseTo(1, 3)
})
test('a room can set its own view', () => {
  const eye = { x: 1, z: 1, yawDeg: 30, pitchDeg: 0 }
  expect(eyeFor(demo, { ...demo.rooms[0], eye })).toEqual(eye)
})
test('default view faces the windows', () => {
  // win-bed is on the top wall, so stand at the bottom and look up the plan
  const eye = eyeFor(demo, unset('bedroom'))
  expect(eye.z).toBeGreaterThan(2.2)
})
