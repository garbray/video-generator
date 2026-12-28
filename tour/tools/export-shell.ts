// Writes the building mesh and the bake job for one tour: tsx tools/export-shell.ts <tour>
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Document, NodeIO } from '@gltf-transform/core'
import { sunDirection } from '../src/lighting'
import { centroid, clearArea } from '../src/plan/geometry2d'
import { parsePlan, sides, validatePlan, wallPoint, type Plan } from '../src/plan/schema'
import { buildShell, LAMP, lampRooms } from '../src/shell/buildShell'
import { FINISHES } from '../src/shell/finishes'

interface SourceCondition {
  id: 'day' | 'golden'; label: string; sky: string; skyTurn: number; skyStrength: number; skyView: number; skyTint: number[]; exposure: number
  sun: { azimuth: number; elevation: number; color: string; intensity: number }
}
export interface LightingSource { conditions: SourceCondition[] }

const linear = (hex: string) =>
  [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))

/** Everything Blender needs to know that is not in the mesh. Axes are the viewer's: y up. */
export function bakeJob(plan: Plan, src: LightingSource) {
  const { north } = plan
  return {
    conditions: src.conditions.filter(c => north !== null || c.id === 'day').map(c => ({
      ...c,
      sun: north === null ? null : {
        direction: sunDirection(north, c.sun.azimuth, c.sun.elevation),
        color: c.sun.color, linear: linear(c.sun.color), intensity: c.sun.intensity,
      },
    })),
    portals: plan.windows.map(o => {
      const w = plan.walls.find(w => w.id === o.wall)!
      const [x, z] = wallPoint(w, o.at)
      const [left] = sides(plan, w.a, w.b, o.at, w.thickness / 2 + 0.05)
      const [nx, nz] = wallPoint(w, o.at, left ? 1 : -1)
      return { id: o.id, centre: [x, o.sill + o.height / 2, z], normal: [nx - x, 0, nz - z], width: o.width, height: o.height, inset: w.thickness / 2 }
    }),
    lamps: lampRooms(plan).map(r => {
      const [x, z] = centroid(r.polygon)
      return { room: r.id, position: [x, plan.ceiling - LAMP.depth - 0.01, z], radius: LAMP.radius, watts: 1.05 * clearArea(plan, r.id), linear: linear('#fff6ec') }
    }),
    probes: plan.rooms.map(r => {
      const [x, z] = centroid(r.polygon)
      return { room: r.id, position: [x, 1.4, z] }
    }),
  }
}

async function shellGlb(plan: Plan): Promise<Uint8Array> {
  const doc = new Document()
  const buffer = doc.createBuffer()
  const scene = doc.createScene()
  for (const part of buildShell(plan)) {
    if (part.material === 'glass') continue
    const { color, roughness, metalness = 0 } = FINISHES[part.material]
    const [r, g, b] = linear(color)
    // One material per part: its name is how the part is recognised after Blender joins the mesh.
    const material = doc.createMaterial([part.name, part.material, part.room ?? ''].join('|'))
      .setBaseColorFactor([r, g, b, 1]).setRoughnessFactor(roughness).setMetallicFactor(metalness)
    const accessor = (type: 'VEC2' | 'VEC3' | 'SCALAR', array: Float32Array | Uint32Array) =>
      doc.createAccessor().setType(type).setArray(array as Float32Array<ArrayBuffer>).setBuffer(buffer)
    const primitive = doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', accessor('VEC3', part.positions))
      .setAttribute('NORMAL', accessor('VEC3', part.normals))
      .setAttribute('TEXCOORD_0', accessor('VEC2', part.uvs))
      .setIndices(accessor('SCALAR', part.indices))
    scene.addChild(doc.createNode(part.name).setMesh(doc.createMesh(part.name).addPrimitive(primitive)))
  }
  return new NodeIO().writeBinary(doc)
}

async function fetchSky(id: string): Promise<string> {
  const file = `.cache/skies/${id}_8k.hdr`
  if (existsSync(file)) return file
  mkdirSync('.cache/skies', { recursive: true })
  const info = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()
  const { url, md5 } = info.hdri['8k'].hdr
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer())
  if (createHash('md5').update(data).digest('hex') !== md5) throw new Error(`${id}: download is damaged`)
  writeFileSync(file, data)
  return file
}

async function main(tour: string) {
  const read = (file: string) => JSON.parse(readFileSync(`tours/${tour}/${file}`, 'utf8'))
  const plan = parsePlan(read('plan.json'))
  const problems = validatePlan(plan)
  if (problems.length) throw new Error(problems.join('\n'))
  const job = bakeJob(plan, read('lighting.src.json'))
  const out = `.cache/${tour}`
  mkdirSync(out, { recursive: true })
  mkdirSync(`public/tours/${tour}`, { recursive: true })
  const skies: Record<string, string> = {}
  for (const c of job.conditions) skies[c.id] = await fetchSky(c.sky)
  writeFileSync(`${out}/shell-src.glb`, await shellGlb(plan))
  writeFileSync(`${out}/job.json`, JSON.stringify({ ...job, skies }, null, 2))
  copyFileSync(`tours/${tour}/plan.json`, `public/tours/${tour}/plan.json`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2] ?? 'demo')
