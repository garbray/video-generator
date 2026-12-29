// Packs the normalised pieces for the web and writes the catalogue: tsx tools/pack-pieces.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { getBounds, NodeIO, type Document } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { parseCatalog, type Piece } from '../src/catalog'
import { writeCredits } from './credits'
import { TEXTURES } from './fetch-pieces'

const from = '.cache/pieces/out'
/** Most triangles a piece may have; denser models are simplified to fit. */
const MAX_TRIANGLES = 75_000
const to = 'public/catalog'

interface Source { id: string; label: string; category: Piece['category']; mount: Piece['mount']; size: Piece['size']; styles: Piece['styles']; asset: string | null }

const sourceOf = (p: Source) => p.asset
  ? `Poly Haven, "${p.asset}", https://polyhaven.com/a/${p.asset}`
  : `Modelled for this project by bake/make_pieces.py; fabric and wood textures from Poly Haven (${Object.values(TEXTURES).join(', ')})`

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready])
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
const sources: Source[] = JSON.parse(readFileSync('catalog/pieces.json', 'utf8'))
const sizes: Record<string, Piece['size']> = JSON.parse(readFileSync(`${from}/sizes.json`, 'utf8'))
mkdirSync(to, { recursive: true })

/** Puts the anchor back on the origin (centre of the base; wall pieces: centre of the back) and returns the size. */
function anchor(doc: Document, mount: Piece['mount']): Piece['size'] {
  const scene = doc.getRoot().listScenes()[0]
  const { min, max } = getBounds(scene)
  const shift = [-(min[0] + max[0]) / 2, mount === 'wall' ? -(min[1] + max[1]) / 2 : -min[1], mount === 'wall' ? -min[2] : -(min[2] + max[2]) / 2]
  for (const node of scene.listChildren()) {
    const t = node.getTranslation()
    node.setTranslation([t[0] + shift[0], t[1] + shift[1], t[2] + shift[2]])
  }
  const mm = (v: number) => Math.round(v * 1000) / 1000
  return { w: mm(max[0] - min[0]), d: mm(max[2] - min[2]), h: mm(max[1] - min[1]) }
}

const pieces: Piece[] = []
for (const p of sources) {
  const doc = await io.read(`${from}/${p.id}.glb`)
  let triangles = 0
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) triangles += (prim.getIndices()?.getCount() ?? 0) / 3
  const lighter = triangles > MAX_TRIANGLES ? [simplify({ simplifier: MeshoptSimplifier, ratio: (0.95 * MAX_TRIANGLES) / triangles, error: 0.01 })] : []
  if (lighter.length) console.log(`${p.id}: simplifying ${triangles} triangles`)
  await doc.transform(
    dedup(), prune(), weld(), ...lighter,
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  )
  const size = anchor(doc, p.mount)
  await io.write(`${to}/${p.id}.glb`, doc)
  await sharp(`${from}/${p.id}.png`).webp({ quality: 82 }).toFile(`${to}/${p.id}.webp`)
  let shadow: string | null = null
  if (p.mount === 'floor') {
    shadow = `${p.id}-shadow.webp`
    await sharp(`${from}/${p.id}-shadow.png`).webp({ quality: 80, alphaQuality: 80 }).toFile(`${to}/${shadow}`)
  }
  // Simplifying can trim a few millimetres, so the size is measured on the packed model. It must stay close to the source.
  for (const k of ['w', 'd', 'h'] as const)
    if (Math.abs(size[k] - sizes[p.id][k]) > 0.02) throw new Error(`${p.id}: packing changed ${k} from ${sizes[p.id][k]} to ${size[k]}`)
  pieces.push({
    id: p.id, label: p.label, category: p.category, mount: p.mount, size, styles: p.styles,
    model: `${p.id}.glb`, shadow, thumb: `${p.id}.webp`, source: sourceOf(p), licence: p.asset ? 'CC0' : 'own',
  })
}
parseCatalog(pieces)
writeFileSync(`${to}/catalog.json`, JSON.stringify(pieces, null, 1) + '\n')
writeCredits()
console.log(`packed ${pieces.length} pieces`)
