import { roomAt } from '../plan/geometry2d'
import type { Plan } from '../plan/schema'
import { isFree, PLAYER_RADIUS, rotate, type Box, type Point } from './collide'

const CELL = 0.1
const MARGIN = 0.02

interface Grid { nx: number; nz: number; x0: number; z0: number; rooms: (string | null)[] }
const grids = new WeakMap<Plan, Grid>()

function gridFor(plan: Plan): Grid {
  let grid = grids.get(plan)
  if (grid) return grid
  const xs = plan.rooms.flatMap(r => r.polygon.map(p => p[0]))
  const zs = plan.rooms.flatMap(r => r.polygon.map(p => p[1]))
  const x0 = Math.min(...xs)
  const z0 = Math.min(...zs)
  const nx = Math.ceil((Math.max(...xs) - x0) / CELL)
  const nz = Math.ceil((Math.max(...zs) - z0) / CELL)
  const rooms = Array.from({ length: nx * nz }, (_, i) =>
    roomAt(plan, x0 + ((i % nx) + 0.5) * CELL, z0 + (Math.floor(i / nx) + 0.5) * CELL))
  grid = { nx, nz, x0, z0, rooms }
  grids.set(plan, grid)
  return grid
}

const centre = (g: Grid, i: number): Point => ({
  x: g.x0 + ((i % g.nx) + 0.5) * CELL,
  z: g.z0 + (Math.floor(i / g.nx) + 0.5) * CELL,
})

/** 1 where a walker can stand. Stamps each box onto the grid, so cost follows box size, not grid size. */
function walkable(g: Grid, obs: Box[]): Uint8Array {
  const free = Uint8Array.from(g.rooms, r => (r ? 1 : 0))
  const radius = PLAYER_RADIUS + MARGIN
  for (const b of obs) {
    const [ax, az] = rotate(b.w / 2, b.d / 2, b.rot)
    const [bx, bz] = rotate(b.w / 2, -b.d / 2, b.rot)
    const ex = Math.max(Math.abs(ax), Math.abs(bx)) + radius
    const ez = Math.max(Math.abs(az), Math.abs(bz)) + radius
    const i0 = Math.max(0, Math.floor((b.x - ex - g.x0) / CELL))
    const i1 = Math.min(g.nx - 1, Math.floor((b.x + ex - g.x0) / CELL))
    const j0 = Math.max(0, Math.floor((b.z - ez - g.z0) / CELL))
    const j1 = Math.min(g.nz - 1, Math.floor((b.z + ez - g.z0) / CELL))
    const one = [b]
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const cell = j * g.nx + i
        if (free[cell] && !isFree(one, centre(g, cell), radius)) free[cell] = 0
      }
  }
  return free
}

function nearestCell(g: Grid, free: Uint8Array, p: Point, reach = 0.35): number {
  let best = -1
  let bestDistance = reach
  const n = Math.ceil(reach / CELL)
  const ci = Math.floor((p.x - g.x0) / CELL)
  const cj = Math.floor((p.z - g.z0) / CELL)
  for (let j = Math.max(0, cj - n); j <= Math.min(g.nz - 1, cj + n); j++)
    for (let i = Math.max(0, ci - n); i <= Math.min(g.nx - 1, ci + n); i++) {
      const cell = j * g.nx + i
      if (!free[cell]) continue
      const c = centre(g, cell)
      const d = Math.hypot(c.x - p.x, c.z - p.z)
      if (d < bestDistance) [best, bestDistance] = [cell, d]
    }
  return best
}

/** Free neighbours; diagonals only when both cells beside them are free. */
function neighbours(g: Grid, free: Uint8Array, cell: number): number[] {
  const i = cell % g.nx
  const j = Math.floor(cell / g.nx)
  const ok = (di: number, dj: number) =>
    i + di >= 0 && i + di < g.nx && j + dj >= 0 && j + dj < g.nz && free[cell + di + dj * g.nx] === 1
  const out: number[] = []
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++)
      if ((di || dj) && ok(di, dj) && (!di || !dj || (ok(di, 0) && ok(0, dj)))) out.push(cell + di + dj * g.nx)
  return out
}

export function reachableRooms(plan: Plan, obs: Box[], from: Point): Set<string> {
  const g = gridFor(plan)
  const free = walkable(g, obs)
  const rooms = new Set<string>()
  const start = nearestCell(g, free, from)
  if (start < 0) return rooms
  const queue = [start]
  free[start] = 2
  while (queue.length) {
    const cell = queue.pop()!
    rooms.add(g.rooms[cell]!)
    for (const next of neighbours4(g, free, cell)) {
      free[next] = 2
      queue.push(next)
    }
  }
  return rooms
}

/** Per room: free floor cells, and how many of them a walker starting at `from` can reach. */
export function reachableShare(plan: Plan, obs: Box[], from: Point): Map<string, { reached: number; free: number }> {
  const g = gridFor(plan)
  const free = walkable(g, obs)
  const share = new Map(plan.rooms.map(r => [r.id, { reached: 0, free: 0 }]))
  free.forEach((f, cell) => { if (f) share.get(g.rooms[cell]!)!.free++ })
  const start = nearestCell(g, free, from)
  if (start < 0) return share
  const queue = [start]
  free[start] = 2
  while (queue.length) {
    const cell = queue.pop()!
    share.get(g.rooms[cell]!)!.reached++
    for (const next of neighbours4(g, free, cell)) {
      free[next] = 2
      queue.push(next)
    }
  }
  return share
}

function neighbours4(g: Grid, free: Uint8Array, cell: number): number[] {
  const i = cell % g.nx
  const out: number[] = []
  if (i > 0 && free[cell - 1] === 1) out.push(cell - 1)
  if (i < g.nx - 1 && free[cell + 1] === 1) out.push(cell + 1)
  if (cell >= g.nx && free[cell - g.nx] === 1) out.push(cell - g.nx)
  if (cell + g.nx < free.length && free[cell + g.nx] === 1) out.push(cell + g.nx)
  return out
}

function clearLine(obs: Box[], a: Point, b: Point): boolean {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.04)
  for (let i = 1; i < steps; i++)
    if (!isFree(obs, { x: a.x + ((b.x - a.x) * i) / steps, z: a.z + ((b.z - a.z) * i) / steps })) return false
  return true
}

/** Corner points to walk through, ending at `to`; null when there is no way. */
export function findPath(plan: Plan, obs: Box[], from: Point, to: Point): Point[] | null {
  if (!isFree(obs, to)) return null
  if (clearLine(obs, from, to)) return [to]
  const g = gridFor(plan)
  const free = walkable(g, obs)
  const start = nearestCell(g, free, from)
  const goal = nearestCell(g, free, to)
  if (start < 0 || goal < 0) return null
  const target = centre(g, goal)
  const cost = new Float64Array(free.length).fill(Infinity)
  const came = new Int32Array(free.length).fill(-1)
  const guess = (cell: number) => {
    const c = centre(g, cell)
    return Math.hypot(c.x - target.x, c.z - target.z) / CELL
  }
  cost[start] = 0
  const open = new Map([[start, guess(start)]])
  while (open.size) {
    let cell = -1
    let best = Infinity
    for (const [c, f] of open) if (f < best) [cell, best] = [c, f]
    if (cell === goal) break
    open.delete(cell)
    for (const next of neighbours(g, free, cell)) {
      const step = Math.abs(next - cell) === 1 || Math.abs(next - cell) === g.nx ? 1 : Math.SQRT2
      if (cost[cell] + step >= cost[next]) continue
      cost[next] = cost[cell] + step
      came[next] = cell
      open.set(next, cost[next] + guess(next))
    }
  }
  if (cost[goal] === Infinity) return null
  const points: Point[] = [to]
  for (let cell = goal; cell >= 0; cell = came[cell]) points.unshift(centre(g, cell))
  const route: Point[] = []
  let at = from
  for (let i = 0; i < points.length; ) {
    let far = i
    for (let k = points.length - 1; k > i; k--)
      if (clearLine(obs, at, points[k])) { far = k; break }
    route.push(points[far])
    at = points[far]
    i = far + 1
  }
  return route
}
