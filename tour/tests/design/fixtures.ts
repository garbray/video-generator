import { readFileSync } from 'node:fs'
import { parseCatalog } from '../../src/catalog'
import type { Design, Item } from '../../src/design/schema'

export const catalog = parseCatalog(JSON.parse(readFileSync(new URL('../../public/catalog/catalog.json', import.meta.url), 'utf8')))
export const design = (items: Item[], key = 'midcentury'): Design => ({ version: 1, key, items })
let n = 0
export const item = (piece: string, x: number, z: number, rot = 0, y?: number): Item => ({ id: `i${++n}`, piece, x, z, rot, ...(y === undefined ? {} : { y }) })
