import { expect, test } from 'vitest'
import { DraftStore } from '../../src/design/store'
import { demoPlan } from '../demo'
import { catalog, design, item } from './fixtures'

const plan = demoPlan()
const published = design([item('sofa-mid', 2.6, 3.0, 180)])
const edited = design([item('sofa-mid', 2.0, 3.0, 180)])

class Memory implements Storage {
  data = new Map<string, string>()
  get length() { return this.data.size }
  clear() { this.data.clear() }
  getItem(k: string) { return this.data.get(k) ?? null }
  key(i: number) { return [...this.data.keys()][i] ?? null }
  removeItem(k: string) { this.data.delete(k) }
  setItem(k: string, v: string) { this.data.set(k, v) }
}

test('a saved draft comes back', () => {
  const store = new DraftStore('demo', new Memory())
  expect(store.save(edited)).toBe(true)
  expect(store.load('midcentury', published, catalog, plan)).toEqual(edited)
  store.clear('midcentury')
  expect(store.load('midcentury', published, catalog, plan)).toEqual(published)
})
test('bad draft falls back', () => {
  const memory = new Memory()
  const store = new DraftStore('demo', memory)
  const key = (memory.setItem('probe', ''), store.save(edited), [...memory.data.keys()].find(k => k !== 'probe')!)
  for (const bad of [
    '{not json',
    JSON.stringify({ ...edited, version: 2 }),
    JSON.stringify(design([item('no-such-piece', 2, 2)])),
    JSON.stringify(design([item('sofa-mid', 0.5, 1.0)])),
    JSON.stringify(design([], 'minimalist')),
  ]) {
    memory.setItem(key, bad)
    expect(store.load('midcentury', published, catalog, plan)).toEqual(published)
  }
})
test('a full or blocked storage does not break saving', () => {
  const storage = new Memory()
  storage.setItem = () => { throw new Error('QuotaExceededError') }
  expect(new DraftStore('demo', storage).save(edited)).toBe(false)
  const broken = new Memory()
  broken.getItem = () => { throw new Error('SecurityError') }
  expect(new DraftStore('demo', broken).load('midcentury', published, catalog, plan)).toEqual(published)
})
test('drafts are kept apart per tour and per style', () => {
  const memory = new Memory()
  new DraftStore('demo', memory).save(edited)
  expect(new DraftStore('other', memory).load('midcentury', published, catalog, plan)).toEqual(published)
  expect(new DraftStore('demo', memory).load('minimalist', design([], 'minimalist'), catalog, plan)).toEqual(design([], 'minimalist'))
})
