import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { decodeLight, encodeLight, parseLighting, roomExposure, sunDirection } from '../../src/lighting'
import { bakeJob } from '../../tools/export-shell'
import { demoPlan } from '../demo'

const src = JSON.parse(readFileSync(new URL('../../tours/demo/lighting.src.json', import.meta.url), 'utf8'))

test('sun direction follows true north', () => {
  const d = sunDirection(90, 200, 40)
  expect(d[0]).toBeCloseTo(-0.72, 2)
  expect(d[1]).toBeCloseTo(0.643, 2)
  expect(d[2]).toBeCloseTo(-0.262, 2)
})
test('unknown north means daylight only, without direct sun', () => {
  const job = bakeJob({ ...demoPlan(), north: null }, src)
  expect(job.conditions.map(c => c.id)).toEqual(['day'])
  expect(job.conditions[0].sun).toBeNull()
})
test('the job lists window portals facing in and a probe per room', () => {
  const job = bakeJob(demoPlan(), src)
  const north = job.portals.find(p => p.id === 'win-living-n')!
  expect(north.centre).toEqual([2.6, 1.4, 0])
  expect(north.normal[2]).toBeCloseTo(1)
  expect(job.lamps.map(l => l.room)).toEqual(['hall', 'bathroom'])
  expect(job.lamps[0].position[1]).toBeLessThan(2.6)
  expect(job.probes.map(p => p.room)).toEqual(['living', 'kitchen', 'hall', 'bedroom', 'bathroom'])
})
test('light survives encoding', () => {
  const scale = 5
  for (const v of [0, 0.18, 1, scale]) {
    const back = decodeLight(encodeLight(v, scale), scale)
    expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(0.02 * v, 1e-6))
  }
  expect(encodeLight(99, scale)).toBe(255)
})

test('dim rooms get more exposure, as a photographer would give them, within limits', () => {
  const k = roomExposure({ living: 0.8, bedroom: 0.4, hall: 0.01 })
  expect(k.living).toBe(1)
  expect(k.bedroom).toBeCloseTo(Math.SQRT2, 3)
  expect(k.hall).toBe(1.6)
})
test('lighting files without room exposure still load', () => {
  const old = { defaultCondition: 'day', conditions: [{ id: 'day', label: 'Daylight', exposure: 1, lightmap: 'l', lightmapScale: 1, sky: 's', skyScale: 1, sun: null, envs: {} }] }
  expect(parseLighting(old).conditions[0].roomExposure).toEqual({})
})
