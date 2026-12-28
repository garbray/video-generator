import { z } from 'zod'

const item = z.object({
  id: z.string().min(1),
  piece: z.string().min(1),
  x: z.number().finite(),
  z: z.number().finite(),
  /** Degrees about +y; at 0 the piece's front faces +z. */
  rot: z.number().finite(),
  /** Wall pieces only: height of the centre above the floor. */
  y: z.number().finite().optional(),
})
const designSchema = z.object({ version: z.literal(1), key: z.string().min(1), items: z.array(item) }).superRefine((d, ctx) => {
  const seen = new Set<string>()
  for (const { id } of d.items) {
    if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `Item ${id} is listed twice` })
    seen.add(id)
  }
})
export type Item = z.infer<typeof item>
/** One furnished layout: a style's published design, or a visitor's redesign of it. */
export type Design = z.infer<typeof designSchema>
export const parseDesign = (json: unknown): Design => designSchema.parse(json)
