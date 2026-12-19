import { describe, expect, test } from 'vitest'
import { parsePlan, validatePlan, type Plan } from '../../src/plan/schema'
import { demoJson, demoPlan } from '../demo'

const broken = (change: (p: Plan) => void) => {
  const plan = demoPlan()
  change(plan)
  return validatePlan(plan).join('\n')
}

describe('parsePlan', () => {
  test('rejects other units', () => {
    expect(() => parsePlan({ ...demoJson(), units: 'ft' })).toThrow()
  })
  test('fills ceiling, door height and north defaults', () => {
    const json = demoJson()
    delete json.ceiling
    delete json.north
    delete json.doors[0].height
    const plan = parsePlan(json)
    expect(plan.ceiling).toBe(2.6)
    expect(plan.north).toBeNull()
    expect(plan.doors[0].height).toBe(2.05)
  })
})

describe('validatePlan', () => {
  test('accepts the demo flat', () => expect(validatePlan(demoPlan())).toEqual([]))

  test('opening past the wall end', () => {
    expect(broken(p => { p.doors.find(d => d.id === 'd-bed')!.at = 4.3 })).toContain('d-bed')
  })
  test('overlapping openings name both', () => {
    const message = broken(p => { p.windows.find(w => w.id === 'win-bed')!.at = 4.5 })
    expect(message).toContain('win-bed')
    expect(message).toContain('win-living-n')
  })
  test('missing boundary names both rooms', () => {
    const message = broken(p => { p.boundaries = [] })
    expect(message).toContain('living')
    expect(message).toContain('kitchen')
  })
  test('unreachable room', () => {
    const message = broken(p => { p.doors = p.doors.filter(d => d.id !== 'd-bath') })
    expect(message).toContain('bathroom')
    expect(message).toContain('cannot be reached')
  })
  test('overlapping rooms', () => {
    const message = broken(p => {
      p.rooms[0].polygon = [[0, 0], [5.9, 0], [5.9, 4.4], [3.2, 4.4], [0, 4.4]]
    })
    expect(message).toContain('overlap')
  })
  test('unknown references and duplicate ids', () => {
    expect(broken(p => { p.windows[0].wall = 'nope' })).toContain('nope')
    expect(broken(p => { p.entry = 'nope' })).toContain('nope')
    expect(broken(p => { p.walls[1].id = 'w-n' })).toContain('w-n')
  })
  test('a gap between rooms is reported', () => {
    expect(broken(p => { p.rooms = p.rooms.filter(r => r.id !== 'bathroom'); p.doors = p.doors.filter(d => d.id !== 'd-bath') }))
      .toContain('not covered')
  })
})
