import { existsSync, readFileSync, statSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { getBounds } from '@gltf-transform/core'
import { MeshoptDecoder } from 'meshoptimizer'
import { beforeAll, expect, test } from 'vitest'
import { CATEGORIES, parseCatalog, STYLES, type Piece } from '../../src/catalog'

const dir = new URL('../../public/catalog/', import.meta.url).pathname
const file = (name: string) => dir + name
let pieces: Piece[] = []
const models = new Map<string, { min: number[]; max: number[]; triangles: number }>()

beforeAll(async () => {
  pieces = [...parseCatalog(JSON.parse(readFileSync(file('catalog.json'), 'utf8'))).values()]
  await MeshoptDecoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  for (const p of pieces) {
    const doc = await io.read(file(p.model))
    const root = doc.getRoot()
    const { min, max } = getBounds(root.getDefaultScene() ?? root.listScenes()[0])
    let triangles = 0
    for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives())
      triangles += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')!.getCount()) / 3
    models.set(p.id, { min, max, triangles })
  }
}, 120_000)

test('every listed file exists, with its source and licence', () => {
  expect(pieces.length).toBeGreaterThanOrEqual(25)
  for (const p of pieces) {
    for (const f of [p.model, p.thumb, p.shadow].filter(Boolean)) expect(existsSync(file(f!)), `${p.id}: ${f}`).toBe(true)
    expect(p.source.length, p.id).toBeGreaterThan(3)
  }
})

test('each model is the size the catalogue says, standing on its origin', () => {
  for (const p of pieces) {
    const { min, max } = models.get(p.id)!
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
    expect.soft(Math.abs(size[0] - p.size.w), `${p.id} width ${size[0].toFixed(3)}`).toBeLessThan(0.02)
    expect.soft(Math.abs(size[1] - p.size.h), `${p.id} height ${size[1].toFixed(3)}`).toBeLessThan(0.02)
    expect.soft(Math.abs(size[2] - p.size.d), `${p.id} depth ${size[2].toFixed(3)}`).toBeLessThan(0.02)
    expect.soft(Math.abs(min[0] + max[0]) / 2, `${p.id} centred across`).toBeLessThan(0.01)
    if (p.mount === 'wall') {
      // Hangs from the centre of its back, facing +z
      expect.soft(Math.abs(min[2]), `${p.id} back on the wall`).toBeLessThan(0.005)
      expect.soft(Math.abs(min[1] + max[1]) / 2, `${p.id} centred up and down`).toBeLessThan(0.01)
    } else {
      expect.soft(Math.abs(min[1]), `${p.id} on the floor`).toBeLessThan(0.005)
      expect.soft(Math.abs(min[2] + max[2]) / 2, `${p.id} centred front to back`).toBeLessThan(0.01)
    }
  }
})

test('floor pieces, and only they, cast a contact shadow', () => {
  for (const p of pieces) expect(p.shadow !== null, p.id).toBe(p.mount === 'floor')
})

test('each style can furnish every kind of room', () => {
  for (const style of STYLES) for (const category of CATEGORIES)
    expect(pieces.some(p => p.category === category && p.styles.includes(style)), `${style} ${category}`).toBe(true)
})

test('models stay within download and drawing budgets', () => {
  let total = 0
  for (const p of pieces) {
    const bytes = statSync(file(p.model)).size + (p.shadow ? statSync(file(p.shadow)).size : 0)
    total += bytes
    expect.soft(bytes, `${p.id} bytes`).toBeLessThanOrEqual(1.5e6)
    expect.soft(models.get(p.id)!.triangles, `${p.id} triangles`).toBeLessThanOrEqual(80_000)
  }
  expect(total).toBeLessThanOrEqual(22e6)
})

test('a piece listed twice is refused', async () => {
  const one = pieces[0]
  expect(() => parseCatalog([one, one])).toThrow(/twice/)
})
