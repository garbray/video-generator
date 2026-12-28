import type { Catalog, Piece } from '../catalog'
import { rotate, type Box, type Point } from '../nav/collide'
import { reachableShare } from '../nav/path'
import { clearShape, planObstacles, roomAt, wallPolygon } from '../plan/geometry2d'
import { difference, multiArea, pointInPolygon, type MultiPolygon } from '../plan/polygon'
import { wallLength, wallPoint, type Plan, type Vec2, type Wall } from '../plan/schema'
import type { Design, Item } from './schema'

export type Reason = 'outside' | 'overlap' | 'door' | 'route' | 'window' | 'unknown-piece'

export const REASON_TEXT: Record<Reason, string> = {
  outside: 'Keep the piece inside the room',
  overlap: 'Something is already there',
  door: 'Leave the doorway clear',
  route: 'This would block the way through',
  window: 'Keep the window clear',
  'unknown-piece': 'This piece is no longer available',
}

/** Pieces may touch or overlap by this much: models are never exact to the millimetre. */
const TOLERANCE = 0.02
/** Height of a wall piece's centre. */
export const HANG = 1.5
/** How far from a wall a pointer may be and still snap a picture to it. */
const SNAP_REACH = 0.6
/** Share of each room's free floor that must stay reachable from the entrance. */
const REACHABLE = 0.7
/** Frames and casings reach a little past an opening. */
const OPENING_MARGIN = 0.05

const boxOf = (item: Item, piece: Piece): Box => ({ id: item.id, x: item.x, z: item.z, w: piece.size.w, d: piece.size.d, rot: item.rot })

/** The four corners of a box on the floor, pulled in by `inset`. */
export function corners(b: Box, inset = 0): Vec2[] {
  const [hw, hd] = [b.w / 2 - inset, b.d / 2 - inset]
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as const).map(([x, z]) => {
    const [dx, dz] = rotate(x, z, b.rot)
    return [b.x + dx, b.z + dz]
  })
}

/** How deep two rotated boxes overlap along their least-overlapping axis; zero or less when they are apart. */
function overlapDepth(a: Box, b: Box): number {
  const ca = corners(a)
  const cb = corners(b)
  let depth = Infinity
  for (const rot of [a.rot, b.rot]) for (const axis of [rotate(1, 0, rot), rotate(0, 1, rot)]) {
    const project = (cs: Vec2[]) => cs.map(([x, z]) => x * axis[0] + z * axis[1])
    const pa = project(ca)
    const pb = project(cb)
    depth = Math.min(depth, Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)))
  }
  return depth
}

// --- Things that depend on the plan only, worked out once per plan -------------------------------------------

interface Fixed {
  clear: Map<string, MultiPolygon>
  /** Rooms whose clear floor is one convex outline: corners alone tell whether a footprint fits. */
  convex: Set<string>
  walls: Vec2[][]
  doorZones: Box[]
  fixtures: Box[]
  obstacles: Box[]
  entry: Point
  rooms: string[]
}
const fixedFor = new WeakMap<Plan, Fixed>()

const wallRot = (w: Wall) => (-Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI

function fixed(plan: Plan): Fixed {
  let f = fixedFor.get(plan)
  if (f) return f
  const doorZones = plan.doors.map(d => {
    const w = plan.walls.find(w => w.id === d.wall)!
    const [x, z] = wallPoint(w, d.at)
    return { id: d.id, x, z, w: d.width, d: w.thickness + 2 * Math.max(0.8, d.width), rot: wallRot(w) }
  })
  const door = plan.doors.find(d => d.id === plan.entry) ?? plan.doors[0]
  const wall = plan.walls.find(w => w.id === door.wall)!
  const inside = [1, -1].map(s => wallPoint(wall, door.at, s * (wall.thickness / 2 + 0.3))).find(([x, z]) => roomAt(plan, x, z))!
  const obstacles = planObstacles(plan)
  const entry = { x: inside[0], z: inside[1] }
  const base = reachableShare(plan, obstacles, entry)
  f = {
    clear: new Map(plan.rooms.map(r => [r.id, clearShape(plan, r.id)])),
    convex: new Set(plan.rooms.filter(r => isConvex(clearShape(plan, r.id))).map(r => r.id)),
    walls: plan.walls.map(wallPolygon),
    doorZones,
    fixtures: plan.fixtures.map(x => ({ id: x.id, x: x.x, z: x.z, w: x.w, d: x.d, rot: x.rot })),
    obstacles,
    entry,
    rooms: [...base].filter(([, s]) => s.reached > 0).map(([id]) => id),
  }
  fixedFor.set(plan, f)
  return f
}

function isConvex(shape: MultiPolygon): boolean {
  if (shape.length !== 1 || shape[0].length !== 1) return false
  const ring = shape[0][0].slice(0, -1)
  let sign = 0
  return ring.every((p, i) => {
    const [q, r] = [ring[(i + 1) % ring.length], ring[(i + 2) % ring.length]]
    const cross = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])
    if (Math.abs(cross) < 1e-9) return true
    sign ||= Math.sign(cross)
    return Math.sign(cross) === sign
  })
}

/** Is the box's footprint (less the tolerance) on one room's clear floor? */
function inside(plan: Plan, b: Box): boolean {
  const room = roomAt(plan, b.x, b.z)
  if (!room) return false
  const f = fixed(plan)
  const footprint = corners(b, TOLERANCE)
  const onFloor = ([x, z]: Vec2) => roomAt(plan, x, z) === room && !f.walls.some(w => pointInPolygon(w, x, z))
  if (!footprint.every(onFloor)) return false
  return f.convex.has(room) || multiArea(difference([[footprint]], f.clear.get(room)!)) < 1e-6
}

// --- Wall pieces ---------------------------------------------------------------------------------------------

interface Hung { wall: Wall; side: number; along: number }

/** The wall face a wall piece hangs on, from its position and the way it faces. */
function hungOn(plan: Plan, item: Item): Hung | null {
  const [fx, fz] = rotate(0, 1, item.rot)
  for (const wall of plan.walls) {
    const length = wallLength(wall)
    const [ux, uz] = [(wall.b[0] - wall.a[0]) / length, (wall.b[1] - wall.a[1]) / length]
    const [px, pz] = [item.x - wall.a[0], item.z - wall.a[1]]
    const along = px * ux + pz * uz
    const offset = -px * uz + pz * ux
    if (along < -1e-3 || along > length + 1e-3 || Math.abs(Math.abs(offset) - wall.thickness / 2) > 0.01) continue
    const side = Math.sign(offset)
    if ((-uz * fx + ux * fz) * side > 0.99) return { wall, side, along }
  }
  return null
}

function wallReason(plan: Plan, cat: Catalog, design: Design, item: Item, piece: Piece): Reason | null {
  const hung = hungOn(plan, item)
  const y = item.y ?? HANG
  if (!hung || y - piece.size.h / 2 < 0.05 || y + piece.size.h / 2 > plan.ceiling - 0.05) return 'outside'
  const { wall, side, along } = hung
  const [from, to] = [along - piece.size.w / 2, along + piece.size.w / 2]
  const f = fixed(plan)
  const room = roomAt(plan, ...wallPoint(wall, along, side * (wall.thickness / 2 + 0.05)))
  for (const at of [from, along, to]) {
    const [x, z] = wallPoint(wall, at, side * (wall.thickness / 2 + 0.02))
    if (!room || roomAt(plan, x, z) !== room || f.walls.some(w => pointInPolygon(w, x, z))) return 'outside'
  }
  const crosses = (a0: number, a1: number, y0: number, y1: number, margin: number) =>
    Math.min(to, a1 + margin) - Math.max(from, a0 - margin) > 0 && Math.min(y + piece.size.h / 2, y1 + margin) - Math.max(y - piece.size.h / 2, y0 - margin) > 0
  for (const d of plan.doors) if (d.wall === wall.id && crosses(d.at - d.width / 2, d.at + d.width / 2, 0, d.height, OPENING_MARGIN)) return 'door'
  for (const w of plan.windows) if (w.wall === wall.id && crosses(w.at - w.width / 2, w.at + w.width / 2, w.sill, w.sill + w.height, OPENING_MARGIN)) return 'window'
  for (const other of design.items) {
    const p = other.id !== item.id && cat.get(other.piece)
    if (!p || p.mount !== 'wall') continue
    const h = hungOn(plan, other)
    if (!h || h.wall !== wall || h.side !== side) continue
    const oy = other.y ?? HANG
    if (crosses(h.along - p.size.w / 2 + TOLERANCE, h.along + p.size.w / 2 - TOLERANCE, oy - p.size.h / 2 + TOLERANCE, oy + p.size.h / 2 - TOLERANCE, 0)) return 'overlap'
  }
  return null
}

/** Where a wall piece hangs if dropped near `p`: flush to the nearest wall face in reach, facing into the room. */
export function snapToWall(plan: Plan, piece: Piece, p: Point): Pick<Item, 'x' | 'z' | 'rot' | 'y'> | null {
  const room = roomAt(plan, p.x, p.z)
  let best: { distance: number; spot: Pick<Item, 'x' | 'z' | 'rot' | 'y'> } | null = null
  for (const wall of plan.walls) {
    const length = wallLength(wall)
    if (length < piece.size.w) continue
    const [ux, uz] = [(wall.b[0] - wall.a[0]) / length, (wall.b[1] - wall.a[1]) / length]
    const [px, pz] = [p.x - wall.a[0], p.z - wall.a[1]]
    const along = Math.min(length - piece.size.w / 2, Math.max(piece.size.w / 2, px * ux + pz * uz))
    for (const side of [1, -1]) {
      const offset = (-px * uz + pz * ux) * side - wall.thickness / 2
      if (offset < -1e-6) continue
      const [x, z] = wallPoint(wall, along, side * (wall.thickness / 2))
      const distance = Math.hypot(p.x - x, p.z - z)
      if (distance > SNAP_REACH || (best && distance >= best.distance)) continue
      const front = wallPoint(wall, along, side * (wall.thickness / 2 + 0.05))
      if (room && roomAt(plan, front[0], front[1]) !== room) continue
      const [fx, fz] = [-uz * side, ux * side]
      best = { distance, spot: { x, z, rot: (Math.atan2(fx, fz) * 180) / Math.PI, y: HANG } }
    }
  }
  return best?.spot ?? null
}

// --- Checks --------------------------------------------------------------------------------------------------

/** Every rule but the way through, which is slow and checked once per layout. */
function quickReason(plan: Plan, cat: Catalog, design: Design, item: Item): Reason | null {
  const piece = cat.get(item.piece)
  if (!piece) return 'unknown-piece'
  if (piece.mount === 'wall') return wallReason(plan, cat, design, item, piece)
  const box = boxOf(item, piece)
  if (!inside(plan, box)) return 'outside'
  if (piece.mount === 'rug') return null
  const f = fixed(plan)
  if (f.fixtures.some(x => overlapDepth(box, x) > TOLERANCE)) return 'overlap'
  for (const other of design.items) {
    const p = other.id !== item.id && cat.get(other.piece)
    if (p && p.mount === 'floor' && overlapDepth(box, boxOf(other, p)) > TOLERANCE) return 'overlap'
  }
  if (f.doorZones.some(zone => overlapDepth(box, zone) > 1e-3)) return 'door'
  return null
}

/** Per room with a way in: the share of its free floor reachable from the entrance. */
function shareOf(plan: Plan, cat: Catalog, items: Item[]): number[] {
  const f = fixed(plan)
  const share = reachableShare(plan, [...f.obstacles, ...designObstacles(cat, { version: 1, key: '', items })], f.entry)
  return f.rooms.map(id => {
    const s = share.get(id)!
    return s.free === 0 ? 1 : s.reached / s.free
  })
}

/** True when every room that has a way in keeps most of its free floor reachable from the entrance. */
const wayThrough = (plan: Plan, cat: Catalog, items: Item[]) => shareOf(plan, cat, items).every(s => s >= REACHABLE)
const noWorse = (before: number[], after: number[]) => after.every((s, i) => s >= REACHABLE || s >= before[i] - 0.02)

/** Why `item` may not go where it is, or null. Another item with the same id is ignored, so a moved piece is checked against the rest. */
export function checkItem(plan: Plan, cat: Catalog, design: Design, item: Item): Reason | null {
  const rest = design.items.filter(i => i.id !== item.id)
  const reason = quickReason(plan, cat, { ...design, items: rest }, item)
  if (reason) return reason
  if (cat.get(item.piece)!.mount !== 'floor') return null
  return wayThrough(plan, cat, [...rest, item]) ? null : 'route'
}

export function checkDesign(plan: Plan, cat: Catalog, design: Design): { id: string; reason: Reason }[] {
  const problems = design.items.flatMap(item => {
    const reason = quickReason(plan, cat, design, item)
    return reason ? [{ id: item.id, reason }] : []
  })
  const placed = design.items.filter(i => cat.get(i.piece)?.mount === 'floor' && !problems.some(p => p.id === i.id))
  if (!wayThrough(plan, cat, placed)) {
    // Blame the pieces whose removal opens the way; failing that, the last one placed
    const blocking = placed.filter(i => wayThrough(plan, cat, placed.filter(o => o !== i)))
    for (const i of blocking.length ? blocking : placed.slice(-1)) problems.push({ id: i.id, reason: 'route' })
  }
  return problems
}

export function designObstacles(cat: Catalog, design: Design): Box[] {
  return design.items.flatMap(i => {
    const p = cat.get(i.piece)
    return p?.mount === 'floor' ? [boxOf(i, p)] : []
  })
}

/** The nearest allowed place for a new piece in a room, or null when there is none. */
export function findSpot(plan: Plan, cat: Catalog, design: Design, pieceId: string, near: Point, roomId: string): Item | null {
  const piece = cat.get(pieceId)
  const room = plan.rooms.find(r => r.id === roomId)
  if (!piece || !room) return null
  const used = new Set(design.items.map(i => i.id))
  let n = 1
  while (used.has(`${pieceId}-${n}`)) n++
  const id = `${pieceId}-${n}`
  const xs = room.polygon.map(p => p[0])
  const zs = room.polygon.map(p => p[1])
  const step = 0.1
  const points: Point[] = []
  for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step)
    for (let z = Math.min(...zs) + step / 2; z < Math.max(...zs); z += step)
      if (roomAt(plan, x, z) === roomId) points.push({ x, z })
  points.sort((a, b) => Math.hypot(a.x - near.x, a.z - near.z) - Math.hypot(b.x - near.x, b.z - near.z))
  // When the layout already blocks the way, a new piece is only refused for making it worse
  const before = shareOf(plan, cat, designObstacleItems(cat, design))
  const tried = new Set<string>()
  for (const p of points) {
    const spots = piece.mount === 'wall'
      ? [snapToWall(plan, piece, p)].filter(s => s !== null)
      : [0, 90, 180, 270].map(rot => ({ x: p.x, z: p.z, rot }))
    for (const spot of spots) {
      const key = `${spot.x.toFixed(3)},${spot.z.toFixed(3)},${spot.rot}`
      if (tried.has(key)) continue
      tried.add(key)
      const item: Item = { id, piece: pieceId, ...spot }
      if (!quickReason(plan, cat, design, item) && (piece.mount !== 'floor' || noWorse(before, shareOf(plan, cat, [...designObstacleItems(cat, design), item])))) return item
    }
  }
  return null
}

const designObstacleItems = (cat: Catalog, design: Design) => design.items.filter(i => cat.get(i.piece)?.mount === 'floor')
