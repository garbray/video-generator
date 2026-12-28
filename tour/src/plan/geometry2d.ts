import { nearestFree, type Box } from '../nav/collide'
import { difference, multiArea, pointInPolygon, signedArea, union, type MultiPolygon, type Polygon } from './polygon'
import { sides, wallLength, wallPoint, type Door, type Eye, type Plan, type Room, type Vec2, type Wall, type Window } from './schema'

/** The wall's footprint, extended half a thickness at both ends so corners close. */
export function wallPolygon(w: Wall): Vec2[] {
  const h = w.thickness / 2
  const length = wallLength(w)
  return [wallPoint(w, -h, -h), wallPoint(w, length + h, -h), wallPoint(w, length + h, h), wallPoint(w, -h, h)]
}

/** Footprint of a door or window opening, slightly deeper than its wall. */
export function openingPolygon(w: Wall, o: Door | Window): Vec2[] {
  const h = w.thickness / 2 + 0.001
  const [from, to] = [o.at - o.width / 2, o.at + o.width / 2]
  return [wallPoint(w, from, -h), wallPoint(w, to, -h), wallPoint(w, to, h), wallPoint(w, from, h)]
}

export const roomAt = (plan: Plan, x: number, z: number): string | null =>
  plan.rooms.find(r => pointInPolygon(r.polygon, x, z))?.id ?? null

/** The room's floor between wall faces. */
export const clearShape = (plan: Plan, roomId: string): MultiPolygon =>
  difference([[plan.rooms.find(r => r.id === roomId)!.polygon]], union(plan.walls.map(wallPolygon)))

export const clearArea = (plan: Plan, roomId: string): number => multiArea(clearShape(plan, roomId))

export function centroid(ring: Polygon): Vec2 {
  let x = 0
  let z = 0
  ring.forEach(([x0, z0], i) => {
    const [x1, z1] = ring[(i + 1) % ring.length]
    const cross = x0 * z1 - x1 * z0
    x += (x0 + x1) * cross
    z += (z0 + z1) * cross
  })
  const k = 6 * signedArea(ring)
  return [x / k, z / k]
}

export const doorSides = (plan: Plan, d: Door) => {
  const w = plan.walls.find(w => w.id === d.wall)!
  return sides(plan, w.a, w.b, d.at, w.thickness / 2 + 0.05)
}

/** Everything fixed that stops a walker. Doors between rooms are open; a door to the outside is shut. */
export function planObstacles(plan: Plan): Box[] {
  const boxes: Box[] = []
  for (const w of plan.walls) {
    const open = plan.doors
      .filter(d => d.wall === w.id && doorSides(plan, d).every(room => room !== null))
      .sort((a, b) => a.at - b.at)
    const rot = (-Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI
    let from = -w.thickness / 2
    const add = (to: number) => {
      const [x, z] = wallPoint(w, (from + to) / 2)
      boxes.push({ id: `${w.id}:${boxes.length}`, x, z, w: to - from, d: w.thickness, rot })
    }
    for (const d of open) {
      add(d.at - d.width / 2)
      from = d.at + d.width / 2
    }
    add(wallLength(w) + w.thickness / 2)
  }
  for (const f of plan.fixtures) boxes.push({ id: f.id, x: f.x, z: f.z, w: f.w, d: f.d, rot: f.rot })
  return boxes
}

/** Where a visitor stands on arriving in a room: the corner farthest from its windows, looking at the centre. */
export function eyeFor(plan: Plan, room: Room): Eye {
  if (room.eye) return room.eye
  const [cx, cz] = centroid(room.polygon)
  const windows = plan.windows.flatMap(o => {
    const w = plan.walls.find(w => w.id === o.wall)!
    return sides(plan, w.a, w.b, o.at, w.thickness / 2 + 0.05).includes(room.id) ? [{ at: wallPoint(w, o.at), size: o.width * o.height }] : []
  })
  const glass = windows.reduce((sum, w) => sum + w.size, 0)
  const score = (p: Vec2) =>
    glass ? windows.reduce((sum, w) => sum + (Math.hypot(p[0] - w.at[0], p[1] - w.at[1]) * w.size) / glass, 0) : Math.hypot(p[0] - cx, p[1] - cz)
  const far = room.polygon.reduce((best, p) => (score(p) > score(best) + 1e-6 ? p : best))
  const inset = { x: far[0] + Math.sign(cx - far[0]) * 0.5, z: far[1] + Math.sign(cz - far[1]) * 0.5 }
  const at = nearestFree(planObstacles(plan), inset, p => roomAt(plan, p.x, p.z) === room.id) ?? inset
  return { ...at, yawDeg: (Math.atan2(at.x - cx, at.z - cz) * 180) / Math.PI, pitchDeg: -4 }
}
