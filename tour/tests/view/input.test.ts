// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'
import { Input } from '../../src/view/input'

let input: Input
const key = (type: string, code: string, target: EventTarget = document.body) =>
  target.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }))

beforeEach(() => {
  input?.dispose()
  document.body.innerHTML = '<canvas></canvas><input>'
  input = new Input(document.querySelector('canvas')!)
})

test('WASD and arrows give a direction', () => {
  key('keydown', 'KeyW')
  key('keydown', 'KeyD')
  expect(input.move).toMatchObject({ x: 1, y: 1 })
  key('keyup', 'KeyD')
  expect(input.move).toMatchObject({ x: 0, y: 1 })
})
test('blur clears held keys', () => {
  key('keydown', 'KeyW')
  window.dispatchEvent(new Event('blur'))
  expect(input.move.y).toBe(0)
})
test('keys typed in a form field do not move the player', () => {
  key('keydown', 'KeyW', document.querySelector('input')!)
  expect(input.move.y).toBe(0)
})
test('browser shortcuts do not move the player', () => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', ctrlKey: true, bubbles: true }))
  expect(input.move.y).toBe(0)
})
