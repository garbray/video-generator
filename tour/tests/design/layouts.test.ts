import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { checkDesign, designObstacles } from '../../src/design/placement'
import { parseDesign } from '../../src/design/schema'
import { isFree } from '../../src/nav/collide'
import { eyeFor, planObstacles, roomAt } from '../../src/plan/geometry2d'
import { demoPlan } from '../demo'
import { catalog } from './fixtures'

const plan = demoPlan()
const layout = (key: string) => parseDesign(JSON.parse(readFileSync(new URL(`../../tours/demo/layouts/${key}.json`, import.meta.url), 'utf8')))

for (const key of ['midcentury', 'minimalist']) {
  test(`${key}: every room's view is clear of furniture, so the view chosen is the view seen`, () => {
    const obs = [...planObstacles(plan), ...designObstacles(catalog, layout(key))]
    for (const r of plan.rooms) expect(isFree(obs, eyeFor(plan, r)), r.id).toBe(true)
  })
  test(`${key}: every piece is allowed where it is`, () => {
    expect(checkDesign(plan, catalog, layout(key))).toEqual([])
  })
  test(`${key}: living room, dining and bedroom are furnished, all in this style`, () => {
    const d = layout(key)
    expect(d.key).toBe(key)
    const count = (category: string, room?: string) =>
      d.items.filter(i => catalog.get(i.piece)!.category === category && (!room || roomAt(plan, i.x, i.z) === room)).length
    for (const i of d.items) expect(catalog.get(i.piece)!.styles, i.piece).toContain(key)
    for (const c of ['sofa', 'chair', 'coffee-table', 'rug']) expect(count(c, 'living'), c).toBeGreaterThanOrEqual(1)
    expect(count('storage')).toBeGreaterThanOrEqual(1)
    expect(count('dining-table', 'kitchen')).toBe(1)
    expect(count('dining-chair', 'kitchen')).toBeGreaterThanOrEqual(2)
    expect(count('bed', 'bedroom')).toBe(1)
    expect(count('nightstand', 'bedroom')).toBe(2)
    expect(count('plant')).toBeGreaterThanOrEqual(1)
    expect(count('art')).toBeGreaterThanOrEqual(3)
  })
}
