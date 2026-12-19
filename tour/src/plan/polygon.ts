import pc from 'polygon-clipping'

export type Vec2 = [x: number, z: number]
export type Polygon = Vec2[]
/** Polygons with holes, as returned by the boolean operations. */
export type MultiPolygon = Vec2[][][]

export function signedArea(ring: Polygon): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i]
    const [x1, z1] = ring[(i + 1) % ring.length]
    sum += x0 * z1 - x1 * z0
  }
  return sum / 2
}

export function multiArea(shape: MultiPolygon): number {
  let sum = 0
  for (const [outer, ...holes] of shape) {
    sum += Math.abs(signedArea(outer))
    for (const hole of holes) sum -= Math.abs(signedArea(hole))
  }
  return sum
}

/** Boolean results close each ring by repeating its first point; drop it. */
const open = (shape: MultiPolygon): MultiPolygon =>
  shape.map(polygon => polygon.map(ring => ring.slice(0, -1) as Vec2[]))

export const union = (polygons: Polygon[]): MultiPolygon =>
  polygons.length ? open(pc.union([polygons[0]], ...polygons.slice(1).map(p => [p])) as MultiPolygon) : []
export const difference = (from: MultiPolygon, remove: MultiPolygon): MultiPolygon =>
  from.length === 0 ? [] : remove.length === 0 ? from : open(pc.difference(from, remove) as MultiPolygon)
export const intersection = (a: MultiPolygon, b: MultiPolygon): MultiPolygon =>
  a.length && b.length ? open(pc.intersection(a, b) as MultiPolygon) : []

export function pointInPolygon(ring: Polygon, x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]
    const [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const length2 = dx * dx + dz * dz
  const t = length2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length2)) : 0
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz)
}
