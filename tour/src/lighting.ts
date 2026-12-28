import { z } from 'zod'

const direction = z.tuple([z.number(), z.number(), z.number()])
const lightingSchema = z.object({
  defaultCondition: z.literal('day'),
  conditions: z.array(z.object({
    id: z.enum(['day', 'golden']),
    label: z.string(),
    exposure: z.number().positive(),
    lightmap: z.string(),
    lightmapScale: z.number().positive(),
    sky: z.string(),
    skyScale: z.number().positive(),
    /** `direction` is a unit vector toward the sun; null when north is unknown. */
    sun: z.object({ direction, color: z.string(), intensity: z.number() }).nullable(),
    envs: z.record(z.string(), z.string()),
    /** Extra exposure per room, so dim rooms are shown as a photographer would expose them. */
    roomExposure: z.record(z.string(), z.number().positive()).default({}),
  })).min(1),
})
export type Lighting = z.infer<typeof lightingSchema>
export type Condition = Lighting['conditions'][number]
export const parseLighting = (json: unknown): Lighting => lightingSchema.parse(json)

/**
 * Exposure boost per room from how bright each room looks (median panorama luminance): the brightest room
 * keeps 1; dimmer rooms are lifted by the square root of the difference, so they still read as dimmer, up to 1.6x.
 */
export function roomExposure(brightness: Record<string, number>): Record<string, number> {
  const ref = Math.max(...Object.values(brightness))
  return Object.fromEntries(Object.entries(brightness).map(([room, b]) => [room, Math.min(1.6, Math.max(1, Math.sqrt(ref / Math.max(b, 1e-6))))]))
}

const RAD = Math.PI / 180

/** Unit vector toward the sun in plan axes. Azimuth is clockwise from true north; `north` is true north's clockwise angle from up-the-page. */
export function sunDirection(north: number, azimuthDeg: number, elevationDeg: number): [number, number, number] {
  const a = (north + azimuthDeg) * RAD
  const e = elevationDeg * RAD
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)]
}

/** Linear light to an 8-bit sRGB value, with `scale` as white. */
export function encodeLight(value: number, scale: number): number {
  const v = Math.min(1, Math.max(0, value / scale))
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
}

export function decodeLight(byte: number, scale: number): number {
  const v = byte / 255
  return scale * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
}
