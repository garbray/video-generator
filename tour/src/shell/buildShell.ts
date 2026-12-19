import { centroid, doorSides, openingPolygon, wallPolygon } from '../plan/geometry2d'
import { difference, intersection, multiArea, pointInPolygon, union, type MultiPolygon } from '../plan/polygon'
import { sides, wallPoint, type Door, type Plan, type RoomType, type Vec2, type Wall, type Window } from '../plan/schema'
import { buildFixture } from './fixtures'
import { MeshBuilder, orientedRings, superellipse, type MaterialKey, type MeshPart, type V3 } from './mesh'

export type { MaterialKey, MeshPart } from './mesh'

const SKIRTING = { height: 0.09, depth: 0.014 }
const CASING = { width: 0.06, depth: 0.018 }
const FRAME = { width: 0.05, depth: 0.06 }
const MAX_PANE = 1.1
const DOOR_LEAF = 0.04
const DOOR_ANGLE = 88

/** Rooms that rarely have daylight of their own. */
const LAMP_ROOMS: RoomType[] = ['hall', 'entry', 'bathroom', 'laundry', 'closet']
export const LAMP = { radius: 0.17, depth: 0.07 }
export const lampRooms = (plan: Plan) => plan.rooms.filter(r => LAMP_ROOMS.includes(r.type))

/** One straight stretch of wall face, seen from a single room (null: from outside). */
interface Face { a: Vec2; b: Vec2; normal: Vec2; room: string | null }

/**
 * Builds the empty flat. Walls are sliced at every sill, head and door top; each slice is the
 * union of wall footprints minus its openings, so no two faces ever overlap.
 */
export function buildShell(plan: Plan, { cutHeight }: { cutHeight?: number } = {}): MeshPart[] {
  const top = Math.min(cutHeight ?? Infinity, plan.ceiling)
  const cut = top < plan.ceiling
  const parts = new Map<string, MeshBuilder>()
  const part = (name: string, material: MaterialKey, room: string | null) => {
    let b = parts.get(name)
    if (!b) parts.set(name, (b = new MeshBuilder(name, material, room)))
    return b
  }
  const wallPart = (room: string | null) => part(`wall:${room ?? 'exterior'}`, 'wall', room)

  const openings = [
    ...plan.doors.map(d => ({ shape: opening(plan, d), from: 0, to: d.height })),
    ...plan.windows.map(w => ({ shape: opening(plan, w), from: w.sill, to: w.sill + w.height })),
  ]
  const solid = union(plan.walls.map(wallPolygon))
  const heights = [...new Set([0, top, ...openings.flatMap(o => [o.from, o.to])])].filter(y => y <= top).sort((a, b) => a - b)
  const slices = heights.slice(1).map((to, i) => {
    const from = heights[i]
    const active = openings.filter(o => o.from < (from + to) / 2 && o.to > (from + to) / 2)
    return { from, to, shape: difference(solid, union(active.map(o => o.shape))) }
  })

  const sliced = slices.map(slice => faces(plan, slice.shape))
  const ends = sliced.flat().flatMap(f => [f.a, f.b])
  slices.forEach((slice, i) => {
    for (const face of sliced[i].flatMap(f => splitFace(f, ends)))
      wallPart(face.room).quad(
        [face.a[0], slice.from, face.a[1]], [face.b[0], slice.from, face.b[1]],
        [face.b[0], slice.to, face.b[1]], [face.a[0], slice.to, face.a[1]], [face.normal[0], 0, face.normal[1]])
    const above = slices[i + 1]
    const below = slices[i - 1]
    if (above) ledges(plan, difference(slice.shape, above.shape), (room, shape) => wallPart(room).flat(shape, slice.to, true))
    if (below) ledges(plan, difference(slice.shape, below.shape), (room, shape) => wallPart(room).flat(shape, slice.from, false))
  })
  if (cut) part('cut', 'cut', null).flat(slices.at(-1)!.shape, top, true)

  for (const r of plan.rooms) {
    part(`floor:${r.id}`, r.floor, r.id).flat(difference([[r.polygon]], slices[0].shape), 0, true)
    if (!cut) part(`ceiling:${r.id}`, 'ceiling', r.id).flat(difference([[r.polygon]], slices.at(-1)!.shape), plan.ceiling, false)
  }

  if (!cut) for (const r of lampRooms(plan)) {
    const [x, z] = centroid(r.polygon)
    const ring = (radius: number, drop: number) => superellipse(x, z, radius, radius, plan.ceiling - drop)
    part(`lamp:${r.id}`, 'lamp', r.id).loft(
      [ring(0.16, 0), ring(LAMP.radius, 0.012), ring(LAMP.radius, 0.04), ring(0.15, 0.058), ring(0.09, 0.068), ring(0.03, LAMP.depth)].reverse())
  }

  addSkirting(plan, slices[0].shape, room => part(`trim:${room}`, 'trim', room))
  const found = [...parts.values()]
  for (const d of plan.doors) found.push(...doorParts(plan, d, top))
  for (const w of plan.windows) if (w.sill + w.height <= top || !cut) found.push(...windowParts(plan, w))

  const fixtures = plan.fixtures.flatMap(f =>
    buildFixture(f, plan.rooms.find(r => pointInPolygon(r.polygon, f.x, f.z))?.id ?? null))
  const all = [...found.filter(b => !b.empty).map(b => b.build()), ...fixtures]
  return cut ? all.filter(p => !overshoots(p, top)) : all
}

/** A slightly smaller copy of the walls, floor and ceiling. Hidden inside them, it stops hairline gaps from showing the sky. */
export function buildCore(plan: Plan, gap = 0.01): MeshPart[] {
  const parts = buildShell({
    ...plan,
    fixtures: [],
    walls: plan.walls.map(w => ({ ...w, thickness: w.thickness - 2 * gap })),
    doors: plan.doors.map(d => ({ ...d, width: d.width + 2 * gap, height: d.height + gap })),
    windows: plan.windows.map(w => ({ ...w, width: w.width + 2 * gap, sill: w.sill - gap, height: w.height + 2 * gap })),
  }).filter(p => p.material === 'wall')
  const slab = new MeshBuilder('slab', 'wall', null)
  const outline = union([...plan.walls.map(wallPolygon), ...plan.rooms.map(r => r.polygon)])
  slab.flat(outline, -gap, true)
  slab.flat(outline, plan.ceiling + gap, false)
  return [...parts, slab.build()]
}

const wallOf = (plan: Plan, o: Door | Window): Wall => plan.walls.find(w => w.id === o.wall)!
const opening = (plan: Plan, o: Door | Window) => openingPolygon(wallOf(plan, o), o)

/** Cuts a face wherever another slice's face ends on its line, so the slices share whole edges and no hairline gaps open. */
function splitFace(face: Face, points: Vec2[]): Face[] {
  const [dx, dz] = [face.b[0] - face.a[0], face.b[1] - face.a[1]]
  const length = Math.hypot(dx, dz)
  const stops: { t: number; p: Vec2 }[] = []
  for (const p of points) {
    const [x, z] = [p[0] - face.a[0], p[1] - face.a[1]]
    const t = (x * dx + z * dz) / length
    if (t < 1e-4 || t > length - 1e-4 || Math.abs(x * dz - z * dx) / length > 1e-5) continue
    if (!stops.some(s => Math.abs(s.t - t) < 1e-4)) stops.push({ t, p })
  }
  const corners = [face.a, ...stops.sort((m, n) => m.t - n.t).map(s => s.p), face.b]
  return corners.slice(1).map((b, i) => ({ ...face, a: corners[i], b }))
}

function overshoots(part: MeshPart, top: number) {
  for (let i = 1; i < part.positions.length; i += 3) if (part.positions[i] > top + 1e-5) return true
  return false
}

/** Splits a shape's outline wherever the room it faces changes. */
function faces(plan: Plan, shape: MultiPolygon): Face[] {
  const out: Face[] = []
  for (const ring of orientedRings(shape))
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 1e-6) return
      const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
      const normal: Vec2 = [u[1], -u[0]]
      const at = (t: number): Vec2 => [a[0] + u[0] * t, a[1] + u[1] * t]
      const probe = (t: number): Vec2 => [a[0] + u[0] * t + normal[0] * 0.05, a[1] + u[1] * t + normal[1] * 0.05]
      const stops = [0, length]
      const p = probe(0)
      for (const room of plan.rooms)
        room.polygon.forEach((c, k) => {
          const d = room.polygon[(k + 1) % room.polygon.length]
          const e: Vec2 = [d[0] - c[0], d[1] - c[1]]
          const denominator = u[0] * e[1] - u[1] * e[0]
          if (Math.abs(denominator) < 1e-9) return
          const t = ((c[0] - p[0]) * e[1] - (c[1] - p[1]) * e[0]) / denominator
          const s = ((c[0] - p[0]) * u[1] - (c[1] - p[1]) * u[0]) / denominator
          if (t > 1e-6 && t < length - 1e-6 && s > -1e-6 && s < 1 + 1e-6) stops.push(t)
        })
      stops.sort((x, y) => x - y)
      let last: { from: number; room: string | null } | null = null
      for (let k = 0; k + 1 < stops.length; k++) {
        if (stops[k + 1] - stops[k] < 1e-6) continue
        const [x, z] = probe((stops[k] + stops[k + 1]) / 2)
        const room = plan.rooms.find(r => pointInPolygon(r.polygon, x, z))?.id ?? null
        if (last && last.room !== room) {
          out.push({ a: at(last.from), b: at(stops[k]), normal, room: last.room })
          last = null
        }
        last ??= { from: stops[k], room }
      }
      if (last) out.push({ a: at(last.from), b, normal, room: last.room })
    })
  return out
}

/** Hands each room its share of a horizontal surface; what lies in no room is outside. */
function ledges(plan: Plan, shape: MultiPolygon, emit: (room: string | null, shape: MultiPolygon) => void) {
  let rest = shape
  for (const r of plan.rooms) {
    const share = intersection(shape, [[r.polygon]])
    if (multiArea(share) < 1e-6) continue
    emit(r.id, share)
    rest = difference(rest, [[r.polygon]])
  }
  if (multiArea(rest) > 1e-6) emit(null, rest)
}

function addSkirting(plan: Plan, footprint: MultiPolygon, trim: (room: string) => MeshBuilder) {
  const { height: h, depth } = SKIRTING
  const jambs = plan.doors.map(d => {
    const wall = wallOf(plan, d)
    return (p: Vec2) => {
      // Inside the doorway, between its two wall faces
      const dx = wall.b[0] - wall.a[0]
      const dz = wall.b[1] - wall.a[1]
      const length = Math.hypot(dx, dz)
      const along = ((p[0] - wall.a[0]) * dx + (p[1] - wall.a[1]) * dz) / length
      const across = ((p[0] - wall.a[0]) * dz - (p[1] - wall.a[1]) * dx) / length
      return Math.abs(along - d.at) < d.width / 2 + 0.005 && Math.abs(across) < wall.thickness / 2 - 1e-4
    }
  })
  const run = faces(plan, footprint).filter(f => f.room && !jambs.some(j => j([(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2])))
  const same = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-5
  for (const f of run) {
    const before = run.find(o => o !== f && same(o.b, f.a))
    const after = run.find(o => o !== f && same(o.a, f.b))
    const mitre = (p: Vec2, other?: Face): Vec2 => {
      const n = f.normal
      const m = other?.normal ?? n
      const k = depth / Math.max(0.2, 1 + n[0] * m[0] + n[1] * m[1])
      return [p[0] + (n[0] + m[0]) * k, p[1] + (n[1] + m[1]) * k]
    }
    const [a1, b1] = [mitre(f.a, before), mitre(f.b, after)]
    const at = (p: Vec2, y: number): V3 => [p[0], y, p[1]]
    const t = trim(f.room!)
    t.quad(at(a1, 0), at(b1, 0), at(b1, h), at(a1, h), [f.normal[0], 0, f.normal[1]])
    t.quad(at(f.a, h), at(f.b, h), at(b1, h), at(a1, h), [0, 1, 0])
    const u: Vec2 = [-f.normal[1], f.normal[0]]
    if (!before) t.quad(at(f.a, 0), at(a1, 0), at(a1, h), at(f.a, h), [-u[0], 0, -u[1]])
    if (!after) t.quad(at(f.b, 0), at(b1, 0), at(b1, h), at(f.b, h), [u[0], 0, u[1]])
  }
}

/** Local frame on a wall: x from `a` to `b` with 0 at the opening's centre, +z on the wall's normal side. */
function wallPose(w: Wall, at: number) {
  const [x, z] = wallPoint(w, at)
  return { x, y: 0, z, rot: (-Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI }
}

function doorParts(plan: Plan, d: Door, top: number): MeshBuilder[] {
  const wall = wallOf(plan, d)
  const pose = wallPose(wall, d.at)
  const t = wall.thickness / 2
  const [plus, minus] = doorSides(plan, d)
  const out: MeshBuilder[] = []
  const w = d.width / 2

  for (const [room, s] of [[plus, 1], [minus, -1]] as const) {
    if (!room || d.height > top) continue
    const casing = new MeshBuilder(`trim:${room}:${d.id}`, 'trim', room, pose)
    const slab = (x0: number, x1: number, y0: number, y1: number) => {
      const z = [s * t, s * (t + CASING.depth)].sort((a, b) => a - b)
      casing.box([x0, y0, z[0]], [x1, y1, z[1]], 0.003)
    }
    slab(-w - CASING.width, -w, 0, d.height)
    slab(w, w + CASING.width, 0, d.height)
    slab(-w - CASING.width, w + CASING.width, d.height, d.height + CASING.width)
    out.push(casing)
  }

  // The leaf, hung on the face of the room it opens into
  const side = d.opensInto === plus ? 1 : -1
  const outside = plus === null || minus === null
  const end = d.hinge === 'a' ? -1 : 1
  const hinge: Vec2 = wallPoint(wall, d.at + end * w, side * t)
  const closed = pose.rot + (end === 1 ? 180 : 0)
  // Opening swings the free end toward `side`; the sense depends on which end is hinged.
  const rot = closed + (outside ? 0 : DOOR_ANGLE * (end === 1 ? side : -side))
  const leafPose = { x: hinge[0], y: 0, z: hinge[1], rot }
  // Thickness lies on the wall side when closed, so the open leaf sits beside the doorway.
  const inward = end === 1 ? side : -side
  const z = [0, inward * DOOR_LEAF].sort((a, b) => a - b)
  const leaf = new MeshBuilder(`door:${d.id}`, 'door', d.opensInto, leafPose)
  leaf.box([0.003, 0.008, z[0]], [d.width - 0.003, d.height - 0.004, z[1]], 0.002)
  const handle = new MeshBuilder(`door:${d.id}:handle`, 'metal', d.opensInto, leafPose)
  for (const [face, n] of [[z[0], -1], [z[1], 1]] as const) {
    const x = d.width - 0.06
    handle.tube([[x, 1, face], [x, 1, face + n * 0.045], [x - 0.11, 1, face + n * 0.045]], 0.008)
    handle.box([x - 0.022, 0.91, Math.min(face, face + n * 0.005)], [x + 0.022, 1.05, Math.max(face, face + n * 0.005)], 0.002)
  }
  return d.height > top ? out : [...out, leaf, handle]
}

function windowParts(plan: Plan, o: Window): MeshBuilder[] {
  const wall = wallOf(plan, o)
  const pose = wallPose(wall, o.at)
  const [plus, minus] = sides(plan, wall.a, wall.b, o.at, wall.thickness / 2 + 0.05)
  const room = plus ?? minus
  const s = plus ? 1 : -1
  const t = wall.thickness / 2
  // Everything below is measured from the outside face inward.
  const slab = (b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, in0: number, in1: number, bevel = 0) => {
    const z = [s * (in0 - t), s * (in1 - t)].sort((p, q) => p - q)
    b.box([x0, y0, z[0]], [x1, y1, z[1]], bevel)
  }
  const w = o.width / 2
  const [bottom, head] = [o.sill, o.sill + o.height]
  const near = 0.05
  const far = near + FRAME.depth
  const trim = new MeshBuilder(`trim:${room}:${o.id}`, 'trim', room, pose)
  const bar = (x0: number, x1: number, y0: number, y1: number) => slab(trim, x0, x1, y0, y1, near, far, 0.003)
  bar(-w, w, bottom, bottom + FRAME.width)
  bar(-w, w, head - FRAME.width, head)
  bar(-w, -w + FRAME.width, bottom + FRAME.width, head - FRAME.width)
  bar(w - FRAME.width, w, bottom + FRAME.width, head - FRAME.width)
  const panes = Math.ceil(o.width / MAX_PANE)
  for (let i = 1; i < panes; i++) {
    const x = -w + (o.width * i) / panes
    bar(x - FRAME.width / 2, x + FRAME.width / 2, bottom + FRAME.width, head - FRAME.width)
  }
  // Sill board, 3 cm into the room
  slab(trim, -w, w, bottom, bottom + 0.022, far, wall.thickness)
  slab(trim, -w - 0.03, w + 0.03, bottom - 0.003, bottom + 0.022, wall.thickness, wall.thickness + 0.03, 0.004)

  const glass = new MeshBuilder(`glass:${o.id}`, 'glass', room, pose)
  const z = s * ((near + far) / 2 - t)
  glass.quad([-w, bottom, z], [w, bottom, z], [w, head, z], [-w, head, z], [0, 0, s])
  return [trim, glass]
}
