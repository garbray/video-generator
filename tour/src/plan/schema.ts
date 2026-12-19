import { z } from 'zod'
import { difference, distanceToSegment, intersection, multiArea, pointInPolygon, union, type Vec2 } from './polygon'

export type { Vec2 } from './polygon'

const id = z.string().min(1)
const size = z.number().positive()
const vec2 = z.tuple([z.number(), z.number()])

const roomType = z.enum([
  'living', 'dining', 'kitchen', 'bedroom', 'bathroom', 'hall', 'entry', 'office', 'laundry', 'closet', 'balcony',
])
const wall = z.object({ id, a: vec2, b: vec2, thickness: size, exterior: z.boolean() })
const door = z.object({
  id, wall: id,
  /** Distance from wall end `a` to the centre of the opening. */
  at: z.number(),
  width: size,
  height: size.default(2.05),
  hinge: z.enum(['a', 'b']),
  opensInto: id,
})
const window = z.object({ id, wall: id, at: z.number(), width: size, sill: z.number().nonnegative(), height: size })
const eye = z.object({ x: z.number(), z: z.number(), yawDeg: z.number(), pitchDeg: z.number() })
const room = z.object({
  id, type: roomType, name: z.string().min(1), polygon: z.array(vec2).min(3), floor: z.enum(['wood', 'tile']), eye: eye.optional(),
})
const fixture = z.object({
  id, type: z.enum(['kitchen-run', 'fridge', 'toilet', 'vanity', 'bath']),
  x: z.number(), z: z.number(), w: size, d: size, rot: z.number(),
})
const planSchema = z.object({
  units: z.literal('m'),
  name: z.string().min(1),
  ceiling: size.default(2.6),
  /** Clockwise degrees from up-the-page to true north; null when unknown. */
  north: z.number().nullable().default(null),
  /** Door id of the front door. */
  entry: id,
  walls: z.array(wall).min(3),
  boundaries: z.array(z.object({ a: vec2, b: vec2 })).default([]),
  doors: z.array(door),
  windows: z.array(window),
  rooms: z.array(room).min(1),
  fixtures: z.array(fixture).default([]),
})

export type RoomType = z.infer<typeof roomType>
export type Wall = z.infer<typeof wall>
export type Door = z.infer<typeof door>
export type Window = z.infer<typeof window>
export type Eye = z.infer<typeof eye>
export type Room = z.infer<typeof room>
export type Fixture = z.infer<typeof fixture>
export type Plan = z.infer<typeof planSchema>

export const parsePlan = (json: unknown): Plan => planSchema.parse(json)

const AREA_TOLERANCE = 1e-4

export function validatePlan(plan: Plan): string[] {
  const problems = [...referenceProblems(plan), ...openingProblems(plan)]
  // Geometry checks assume the references resolve.
  return problems.length ? problems : [...roomProblems(plan), ...reachabilityProblems(plan)]
}

export const wallLength = (w: Wall) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])

/** Point on the wall's centreline, `along` metres from `a` and `offset` metres to its left-hand normal. */
export function wallPoint(w: Wall, along: number, offset = 0): Vec2 {
  const length = wallLength(w)
  const ux = (w.b[0] - w.a[0]) / length
  const uz = (w.b[1] - w.a[1]) / length
  return [w.a[0] + ux * along - uz * offset, w.a[1] + uz * along + ux * offset]
}

function referenceProblems(plan: Plan): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const { id } of [...plan.walls, ...plan.doors, ...plan.windows, ...plan.rooms, ...plan.fixtures]) {
    // A fixture or room may reuse its type as id, but ids must be unique across the plan.
    if (seen.has(id)) problems.push(`Id "${id}" is used more than once`)
    seen.add(id)
  }
  const walls = new Set(plan.walls.map(w => w.id))
  const rooms = new Set(plan.rooms.map(r => r.id))
  for (const o of [...plan.doors, ...plan.windows])
    if (!walls.has(o.wall)) problems.push(`"${o.id}" is on unknown wall "${o.wall}"`)
  for (const d of plan.doors)
    if (!rooms.has(d.opensInto)) problems.push(`Door "${d.id}" opens into unknown room "${d.opensInto}"`)
  if (!plan.doors.some(d => d.id === plan.entry)) problems.push(`Entry door "${plan.entry}" does not exist`)
  return problems
}

function openingProblems(plan: Plan): string[] {
  const problems: string[] = []
  for (const w of plan.walls) {
    const openings = [...plan.doors, ...plan.windows].filter(o => o.wall === w.id).sort((a, b) => a.at - b.at)
    openings.forEach((o, i) => {
      if (o.at - o.width / 2 < 0 || o.at + o.width / 2 > wallLength(w))
        problems.push(`"${o.id}" does not fit on wall "${w.id}"`)
      const next = openings[i + 1]
      if (next && o.at + o.width / 2 > next.at - next.width / 2)
        problems.push(`"${o.id}" and "${next.id}" overlap on wall "${w.id}"`)
    })
  }
  for (const d of plan.doors) if (d.height > plan.ceiling) problems.push(`Door "${d.id}" is taller than the ceiling`)
  for (const w of plan.windows)
    if (w.sill + w.height > plan.ceiling) problems.push(`Window "${w.id}" is taller than the ceiling`)
  return problems
}

/** Follows the exterior walls end to end; null when they do not close. */
function outline(plan: Plan): Vec2[] | null {
  const left = plan.walls.filter(w => w.exterior)
  const first = left.shift()
  if (!first) return null
  const near = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-3
  const ring: Vec2[] = [first.a]
  let end = first.b
  while (!near(end, first.a)) {
    const i = left.findIndex(w => near(w.a, end) || near(w.b, end))
    if (i < 0) return null
    const [w] = left.splice(i, 1)
    ring.push(end)
    end = near(w.a, end) ? w.b : w.a
  }
  return left.length ? null : ring
}

function roomProblems(plan: Plan): string[] {
  const problems: string[] = []
  plan.rooms.forEach((a, i) => {
    for (const b of plan.rooms.slice(i + 1))
      if (multiArea(intersection([[a.polygon]], [[b.polygon]])) > AREA_TOLERANCE)
        problems.push(`Rooms "${a.id}" and "${b.id}" overlap`)
  })
  const ring = outline(plan)
  if (!ring) problems.push('The exterior walls do not form a closed loop')
  else {
    const rooms = union(plan.rooms.map(r => r.polygon))
    if (multiArea(difference([[ring]], rooms)) > AREA_TOLERANCE) problems.push('Part of the flat is not covered by any room')
    if (multiArea(difference(rooms, [[ring]])) > AREA_TOLERANCE) problems.push('A room reaches outside the exterior walls')
  }
  const lines = [...plan.walls, ...plan.boundaries]
  for (const r of plan.rooms) {
    const open = r.polygon.some((a, i) => {
      const b = r.polygon[(i + 1) % r.polygon.length]
      const steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1))
      return Array.from({ length: steps }, (_, k) => (k + 0.5) / steps).some(t => {
        const p: Vec2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
        return lines.every(l => distanceToSegment(p, l.a, l.b) > 1e-3)
      })
    })
    if (open) problems.push(`Room "${r.id}" has an edge with no wall or boundary`)
  }
  return problems
}

/** The rooms on either side of a door or boundary. */
export function sides(plan: Plan, a: Vec2, b: Vec2, along: number, reach: number): (string | null)[] {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const ux = (b[0] - a[0]) / length
  const uz = (b[1] - a[1]) / length
  return [reach, -reach].map(offset => {
    const x = a[0] + ux * along - uz * offset
    const z = a[1] + uz * along + ux * offset
    return plan.rooms.find(r => pointInPolygon(r.polygon, x, z))?.id ?? null
  })
}

function reachabilityProblems(plan: Plan): string[] {
  const links = plan.doors.map(d => {
    const w = plan.walls.find(w => w.id === d.wall)!
    return { door: d.id, rooms: sides(plan, w.a, w.b, d.at, w.thickness / 2 + 0.05) }
  })
  for (const { a, b } of plan.boundaries)
    links.push({ door: '', rooms: sides(plan, a, b, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, 0.05) })
  const reached = new Set(links.find(l => l.door === plan.entry)!.rooms.filter(r => r !== null))
  for (let grown = true; grown; ) {
    grown = false
    for (const { rooms: [a, b] } of links)
      if (a && b && reached.has(a) !== reached.has(b)) {
        reached.add(a).add(b)
        grown = true
      }
  }
  return plan.rooms.filter(r => !reached.has(r.id)).map(r => `Room "${r.id}" cannot be reached from the front door`)
}
