// Downloads the Poly Haven models and fabric textures the catalogue uses: tsx tools/fetch-pieces.ts
// Files are checked against the md5 Poly Haven publishes and kept in .cache/pieces, so a second run downloads nothing.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const API = 'https://api.polyhaven.com'
const HEADERS = { 'User-Agent': 'staged-home-tour/0.1' }
export const CACHE = '.cache/pieces'
/** The fabric and wood sets that pieces made by script are dressed in. */
export const TEXTURES = { wood: 'white_oak_veneer', linen: 'rough_linen', boucle: 'curly_teddy_natural', plaster: 'clay_plaster' }

interface FileRef { url: string; md5: string }

const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('hex')

async function get(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: HEADERS })
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

async function save(ref: FileRef, path: string) {
  if (existsSync(path) && md5(readFileSync(path)) === ref.md5) return
  const bytes = await get(ref.url)
  if (md5(bytes) !== ref.md5) throw new Error(`${ref.url}: checksum does not match`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
}

const files = async (id: string) => JSON.parse(new TextDecoder().decode(await get(`${API}/files/${id}`)))

/** Fetches a model's 1k glTF with its buffer and textures; returns the .gltf path. */
export async function fetchModel(asset: string): Promise<string> {
  const gltf = (await files(asset)).gltf['1k'].gltf as FileRef & { include: Record<string, FileRef> }
  const dir = `${CACHE}/models/${asset}`
  const main = `${dir}/${gltf.url.split('/').at(-1)}`
  await save(gltf, main)
  for (const [path, ref] of Object.entries(gltf.include)) await save(ref, `${dir}/${path}`)
  return main
}

export async function fetchTextures(): Promise<string> {
  const dir = `${CACHE}/textures`
  for (const [name, id] of Object.entries(TEXTURES)) {
    const info = await files(id)
    await save(info.Diffuse['1k'].jpg, `${dir}/${name}-color.jpg`)
    await save(info.nor_gl['1k'].jpg, `${dir}/${name}-normal.jpg`)
  }
  return dir
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pieces: { asset: string | null }[] = JSON.parse(readFileSync('catalog/pieces.json', 'utf8'))
  for (const { asset } of pieces) if (asset) console.log(await fetchModel(asset))
  console.log(await fetchTextures())
}
