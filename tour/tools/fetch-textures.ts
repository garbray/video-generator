// Downloads the floor textures (Poly Haven, CC0) and prints each one's average colour: tsx tools/fetch-textures.ts
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import sharp from 'sharp'

const TEXTURES = { wood: 'laminate_floor_02', tile: 'interior_tiles' }
const MAPS = { color: 'Diffuse', normal: 'nor_gl', rough: 'Rough' }
const out = 'public/textures'
mkdirSync(out, { recursive: true })
const sizes = (await (await fetch('https://api.polyhaven.com/assets?t=textures')).json()) as Record<string, { dimensions: number[] }>
const info: Record<string, unknown> = {}
for (const [key, id] of Object.entries(TEXTURES)) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()
  for (const [name, map] of Object.entries(MAPS)) {
    const { url, md5 } = files[map]['1k'].jpg
    const data = Buffer.from(await (await fetch(url)).arrayBuffer())
    if (createHash('md5').update(data).digest('hex') !== md5) throw new Error(`${url}: download is damaged`)
    await sharp(data).webp({ quality: name === 'color' ? 88 : 90 }).toFile(`${out}/${key}-${name}.webp`)
    if (name !== 'color') continue
    // Average in linear light, which is what bounces
    const { data: px } = await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const sum = [0, 0, 0]
    px.forEach((v, i) => { const c = v / 255; sum[i % 3] += c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
    const hex = sum.map(s => s / (px.length / 3)).map(v => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0')).join('')
    info[key] = { source: `https://polyhaven.com/a/${id}`, licence: 'CC0', metres: sizes[id].dimensions[0] / 1000, average: `#${hex}` }
  }
}
writeFileSync(`${out}/textures.json`, JSON.stringify(info, null, 2) + '\n')
console.log(info)
