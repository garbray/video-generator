// Turns Blender's output into web files: tsx tools/encode-lighting.ts <tour>
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { dedup, meshopt, prune } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import sharp from 'sharp'
import { FloatType } from 'three'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { encodeLight, parseLighting, roomExposure, type Condition, type Lighting } from '../src/lighting'

const tour = process.argv[2] ?? 'demo'
const from = `.cache/${tour}`
const to = `public/tours/${tour}`
const job = JSON.parse(readFileSync(`${from}/job.json`, 'utf8'))

/** The level that only `share` of the values exceed; brighter texels are clipped. */
function level(values: Float32Array, share: number): number {
  return Float32Array.from(values).sort()[Math.floor(values.length * (1 - share))]
}

async function writeWebp(values: Float32Array, width: number, height: number, scale: number, quality: number, file: string) {
  const bytes = Uint8Array.from(values, v => encodeLight(v, scale))
  await sharp(bytes, { raw: { width, height, channels: 3 } }).webp(quality === 100 ? { lossless: true, effort: 5 } : { quality, smartSubsample: true, effort: 5 }).toFile(`${to}/${file}`)
}

const conditions: Condition[] = []
for (const c of job.conditions) {
  const raw = readFileSync(`${from}/lightmap-${c.id}.f32`)
  const light = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  const side = Math.sqrt(light.length / 3)
  const lightmapScale = level(light, 0.001)
  await writeWebp(light, side, side, lightmapScale, 100, `lightmap-${c.id}.webp`)

  const hdr = new HDRLoader().setDataType(FloatType).parse(new Uint8Array(readFileSync(`${from}/sky-${c.id}.hdr`)).buffer)!
  const rgba = hdr.data as Float32Array
  const sky = new Float32Array((rgba.length / 4) * 3)
  for (let i = 0; i < rgba.length / 4; i++) sky.set(rgba.subarray(i * 4, i * 4 + 3), i * 3)
  const skyScale = level(sky, 0.005)
  await writeWebp(sky, hdr.width!, hdr.height!, skyScale, 86, `sky-${c.id}.webp`)

  const envs: Record<string, string> = {}
  const brightness: Record<string, number> = {}
  for (const { room } of job.probes) {
    envs[room] = `env-${c.id}-${room}.hdr`
    copyFileSync(`${from}/${envs[room]}`, `${to}/${envs[room]}`)
    const env = new HDRLoader().setDataType(FloatType).parse(new Uint8Array(readFileSync(`${from}/${envs[room]}`)).buffer)!
    const d = env.data as Float32Array
    const lum = new Float32Array(d.length / 4).map((_, i) => 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2])
    brightness[room] = level(lum, 0.5)
  }
  conditions.push({
    id: c.id, label: c.label, exposure: c.exposure, lightmap: `lightmap-${c.id}.webp`, lightmapScale, sky: `sky-${c.id}.webp`, skyScale: skyScale * c.skyView,
    sun: c.sun && { direction: c.sun.direction, color: c.sun.color, intensity: c.sun.intensity }, envs,
    roomExposure: roomExposure(brightness),
  })
}
const lighting: Lighting = parseLighting({ defaultCondition: 'day', conditions })
writeFileSync(`${to}/lighting.json`, JSON.stringify(lighting, null, 2) + '\n')

await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
const doc = await io.read(`${from}/shell.glb`)
await doc.transform(dedup({ propertyTypes: ['Accessor'] as never }), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeTexcoord: 16 }))
await io.write(`${to}/shell.glb`, doc)

if (existsSync(`${to}/tour.json`)) {
  const info = JSON.parse(readFileSync(`${to}/tour.json`, 'utf8'))
  writeFileSync(`${to}/tour.json`, JSON.stringify({ ...info, shell: 'shell.glb', lighting: 'lighting.json' }, null, 2) + '\n')
}
