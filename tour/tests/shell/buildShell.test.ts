import { expect, test } from 'vitest'
import { buildCore, buildShell, type MeshPart } from '../../src/shell/buildShell'
import { buildFixture } from '../../src/shell/fixtures'
import { roomAt } from '../../src/plan/geometry2d'
import { rotate } from '../../src/nav/collide'
import { demoPlan } from '../demo'

type V = [number, number, number]
const demo = demoPlan()
const shell = buildShell(demo)
const walls = (parts: MeshPart[]) => parts.filter(p => p.name.startsWith('wall:'))

function* triangles(part: MeshPart) {
  const at = (a: Float32Array, i: number): V => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]
  for (let t = 0; t < part.indices.length; t += 3) {
    const [i, j, k] = part.indices.subarray(t, t + 3)
    const [a, b, c] = [at(part.positions, i), at(part.positions, j), at(part.positions, k)]
    const u = b.map((v, n) => v - a[n])
    const w = c.map((v, n) => v - a[n])
    const cross: V = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const twice = Math.hypot(...cross)
    yield {
      area: twice / 2, normal: cross.map(v => v / twice) as V, points: [a, b, c],
      centre: a.map((v, n) => (v + b[n] + c[n]) / 3) as V, shading: [i, j, k].map(v => at(part.normals, v)),
    }
  }
}
const area = (part: MeshPart) => [...triangles(part)].reduce((s, t) => s + t.area, 0)
const bounds = (parts: MeshPart[], axis: number) => {
  const v = parts.flatMap(p => [...p.positions].filter((_, i) => i % 3 === axis))
  return [Math.min(...v), Math.max(...v)]
}
/** Does a ray along +z from (x, y, -5) meet any of the parts? */
const hits = (parts: MeshPart[], x: number, y: number, maxZ: number) =>
  parts.some(p => [...triangles(p)].some(({ points: [a, b, c] }) => {
    const side = (p: V, q: V) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
    const s = [side(a, b), side(b, c), side(c, a)]
    return Math.min(a[2], b[2], c[2]) < maxZ && (s.every(v => v > 1e-9) || s.every(v => v < -1e-9))
  }))

test('walls enclose exactly the planned volume', () => {
  let volume = 0
  for (const part of walls(shell)) for (const t of triangles(part)) volume += t.area * t.normal[0] * t.centre[0]
  expect(volume).toBeCloseTo(20.101, 2)
})
test('walls fill the planned extent', () => {
  const close = (got: number[], want: number[]) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 4))
  close(bounds(walls(shell), 0), [-0.12, 9.12])
  close(bounds(walls(shell), 1), [0, 2.6])
  close(bounds(walls(shell), 2), [-0.12, 7.12])
})
test('floors stop at the walls and carry the room finish', () => {
  const floor = shell.find(p => p.name === 'floor:bathroom')!
  expect(area(floor)).toBeCloseTo(8.2764 + 0.82 * 0.06, 2)
  expect(floor.material).toBe('tile')
  expect(shell.find(p => p.name === 'floor:living')!.material).toBe('wood')
})
test('windows are holes with a wall below', () => {
  expect(hits(walls(shell), 2.61, 1.4, 0.2)).toBe(false)
  expect(hits(walls(shell), 2.61, 0.3, 0.2)).toBe(true)
})
test('wall faces belong to the room they face', () => {
  for (const part of walls(shell)) {
    if (!part.room) continue
    for (const { centre, normal } of triangles(part))
      if (Math.abs(normal[1]) < 0.5)
        expect(roomAt(demo, centre[0] + normal[0] * 0.05, centre[2] + normal[2] * 0.05)).toBe(part.room)
  }
  expect(new Set(walls(shell).map(p => p.room))).toEqual(new Set([null, ...demo.rooms.map(r => r.id)]))
})
test('normals are unit length and match the winding', () => {
  for (const part of [...shell, ...buildShell(demo, { cutHeight: 1.2 })])
    for (const t of triangles(part)) {
      expect(t.area).toBeGreaterThan(0)
      for (const n of t.shading) {
        expect(Math.hypot(...n)).toBeCloseTo(1, 4)
        expect(n[0] * t.normal[0] + n[1] * t.normal[1] + n[2] * t.normal[2]).toBeGreaterThan(0)
      }
    }
})
test('doors, glass, trim and fixtures are present', () => {
  const names = shell.map(p => p.name)
  for (const name of ['door:d-bed', 'glass:win-bed', 'trim:living', 'ceiling:hall', 'fixture:bath'])
    expect(names.some(n => n === name || n.startsWith(name + ':')), name).toBe(true)
})
test('cutting the walls leaves dark caps and no ceiling', () => {
  const cut = buildShell(demo, { cutHeight: 1.2 })
  expect(cut.some(p => p.name.startsWith('ceiling:'))).toBe(false)
  expect(cut.find(p => p.name === 'cut')!.material).toBe('cut')
  expect(bounds(walls(cut), 1)[1]).toBeCloseTo(1.2, 5)
  expect(bounds(cut, 1)[1]).toBeLessThanOrEqual(1.2 + 1e-5)
})
test.each(demo.fixtures)('$id stays in its footprint and on the floor', f => {
  const parts = buildFixture(f)
  expect(bounds(parts, 1)[0]).toBeCloseTo(0, 4)
  for (const p of parts)
    for (let i = 0; i < p.positions.length; i += 3) {
      const [x, z] = rotate(p.positions[i] - f.x, p.positions[i + 2] - f.z, -f.rot)
      expect(Math.abs(x)).toBeLessThanOrEqual(f.w / 2 + 1e-4)
      expect(Math.abs(z)).toBeLessThanOrEqual(f.d / 2 + 1e-4)
    }
})
test('neighbouring triangles share vertices, so the lightmap keeps faces whole', () => {
  const floor = shell.find(p => p.name === 'floor:living')!
  const keys = Array.from({ length: floor.positions.length / 3 }, (_, i) => floor.positions.slice(i * 3, i * 3 + 3).join())
  expect(new Set(keys).size).toBe(keys.length)
})

test('rooms without daylight of their own get a ceiling lamp', () => {
  const lamps = shell.filter(p => p.material === 'lamp').map(p => p.name)
  expect(lamps).toEqual(['lamp:hall', 'lamp:bathroom'])
  expect(bounds(shell.filter(p => p.name === 'lamp:hall'), 1)[1]).toBeCloseTo(2.6, 4)
})
test('the core stays inside the walls and leaves openings clear', () => {
  const core = buildCore(demo)
  expect(bounds(core, 0)[0]).toBeGreaterThan(-0.12)
  expect(hits(core.filter(p => p.name.startsWith('wall:')), 2.61, 1.4, 0.2)).toBe(false)
  expect(hits(core.filter(p => p.name.startsWith('wall:')), 2.61, 0.3, 0.2)).toBe(true)
})
test('each wall face is one connected surface, so its baked light has no seams', () => {
  // Two triangles belong together only when they share a whole edge, as in Blender's unwrap.
  const p = shell.find(p => p.name === 'wall:bedroom')!
  const root = Array.from({ length: p.indices.length / 3 }, (_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])))
  const edges = new Map<string, number>()
  root.forEach((_, t) => {
    const v = p.indices.subarray(t * 3, t * 3 + 3)
    for (let k = 0; k < 3; k++) {
      const edge = [v[k], v[(k + 1) % 3]].sort((a, b) => a - b).join()
      const other = edges.get(edge)
      if (other === undefined) edges.set(edge, t)
      else root[find(t)] = find(other)
    }
  })
  const planes = new Map<string, { islands: Set<number>; along: number[] }>()
  root.forEach((_, t) => {
    for (const v of p.indices.subarray(t * 3, t * 3 + 3)) {
      const [x, , z] = p.positions.subarray(v * 3, v * 3 + 3)
      const [nx, ny, nz] = p.normals.subarray(v * 3, v * 3 + 3)
      if (Math.abs(ny) > 0.5) continue
      const key = [nx, nz, x * nx + z * nz].map(n => n.toFixed(3)).join()
      const plane = planes.get(key) ?? { islands: new Set(), along: [] }
      planes.set(key, plane)
      plane.islands.add(find(t))
      plane.along.push(x * nz - z * nx)
    }
  })
  const long = [...planes.values()].filter(({ along }) => Math.max(...along) - Math.min(...along) > 1)
  expect(long).toHaveLength(4)
  for (const { islands } of long) expect(islands.size).toBe(1)
})
