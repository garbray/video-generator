import { z } from 'zod'

export const CATEGORIES = ['sofa', 'chair', 'coffee-table', 'side-table', 'dining-table', 'dining-chair', 'storage', 'bed', 'nightstand', 'plant', 'rug', 'art'] as const
export const STYLES = ['midcentury', 'minimalist'] as const

const pieceSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  category: z.enum(CATEGORIES),
  /** Floor pieces stand and block the way; rugs lie under them; wall pieces hang. */
  mount: z.enum(['floor', 'rug', 'wall']),
  /** Metres: width (x), depth (z, front is +z) and height. */
  size: z.object({ w: z.number().positive(), d: z.number().positive(), h: z.number().positive() }),
  styles: z.array(z.enum(STYLES)).min(1),
  model: z.string(),
  /** Soft contact shadow under a floor piece, 0.3 m wider than it on every side. */
  shadow: z.string().nullable(),
  thumb: z.string(),
  source: z.string().min(1),
  licence: z.enum(['CC0', 'own']),
})
export type Piece = z.infer<typeof pieceSchema>
export type Category = Piece['category']
export type Style = (typeof STYLES)[number]
export type Catalog = Map<string, Piece>

/** How far a contact shadow reaches past the footprint. */
export const SHADOW_MARGIN = 0.3

export function parseCatalog(json: unknown): Catalog {
  const pieces = z.array(pieceSchema).parse(json)
  const catalog: Catalog = new Map()
  for (const p of pieces) {
    if (catalog.has(p.id)) throw new Error(`Piece ${p.id} is listed twice`)
    catalog.set(p.id, p)
  }
  return catalog
}
