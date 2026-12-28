import { expect, test } from 'vitest'
import { History } from '../../src/design/history'
import { design, item } from './fixtures'

const a = design([])
const b = design([item('sofa-mid', 2.6, 3.0)])
const c = design([item('sofa-mid', 2.0, 3.0)])

test('undo and redo walk through the commits', () => {
  const h = new History(a)
  expect(h.canUndo).toBe(false)
  h.commit(b)
  h.commit(c)
  expect(h.undo()).toEqual(b)
  expect(h.canRedo).toBe(true)
  expect(h.redo()).toEqual(c)
  expect(h.undo()).toEqual(b)
  h.commit(a)
  expect(h.canRedo).toBe(false)
  expect(h.current).toEqual(a)
})
test('committing the same layout adds no step', () => {
  const h = new History(a)
  h.commit(structuredClone(a))
  expect(h.canUndo).toBe(false)
})
test('undo with nothing to undo keeps the layout', () => {
  const h = new History(a)
  expect(h.undo()).toEqual(a)
  expect(h.redo()).toEqual(a)
})
