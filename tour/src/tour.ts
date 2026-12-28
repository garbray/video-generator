import { z } from 'zod'
import { parsePlan, type Plan } from './plan/schema'

const tourSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  plan: z.string(),
  shell: z.string().nullable(),
  lighting: z.string().nullable(),
  catalog: z.string().nullable(),
  layouts: z.array(z.object({ key: z.string(), label: z.string(), url: z.string(), thumb: z.string().nullable() })),
  photos: z.array(z.object({ room: z.string(), url: z.string() })),
})
export type Tour = z.infer<typeof tourSchema>

export async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.json()
}

export async function loadTour(id: string): Promise<{ tour: Tour; plan: Plan; url: (path: string) => string }> {
  if (!/^[\w-]+$/.test(id)) throw new Error(`Bad tour id "${id}"`)
  const base = new URL(`tours/${id}/`, document.baseURI)
  const url = (path: string) => new URL(path, base).href
  const tour = tourSchema.parse(await fetchJson(url('tour.json')))
  return { tour, plan: parsePlan(await fetchJson(url(tour.plan))), url }
}
