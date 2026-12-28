/** An oriented rectangle on the floor: centre, full size, degrees about +y (three.js sense). */
export interface Box { id: string; x: number; z: number; w: number; d: number; rot: number }
export interface Point { x: number; z: number }

export const PLAYER_RADIUS = 0.22
const EPSILON = 1e-6
const RAD = Math.PI / 180

/** World offset of a local (x, z) vector under rotation `rot`. */
export function rotate(x: number, z: number, rot: number): [number, number] {
  const c = Math.cos(rot * RAD)
  const s = Math.sin(rot * RAD)
  return [x * c + z * s, -x * s + z * c]
}

/** Vector to add to `p` so a circle there no longer touches the box; null when it is already clear. */
function pushOut(box: Box, p: Point, radius: number): [number, number] | null {
  const [lx, lz] = rotate(p.x - box.x, p.z - box.z, -box.rot)
  const hw = box.w / 2
  const hd = box.d / 2
  const ox = lx - Math.max(-hw, Math.min(hw, lx))
  const oz = lz - Math.max(-hd, Math.min(hd, lz))
  const gap = Math.hypot(ox, oz)
  if (gap >= radius - EPSILON) return null
  if (gap > 0) return rotate((ox / gap) * (radius - gap), (oz / gap) * (radius - gap), box.rot)
  const px = hw - Math.abs(lx) + radius
  const pz = hd - Math.abs(lz) + radius
  return px < pz ? rotate(lx < 0 ? -px : px, 0, box.rot) : rotate(0, lz < 0 ? -pz : pz, box.rot)
}

export const isFree = (obs: Box[], p: Point, radius = PLAYER_RADIUS) => obs.every(b => !pushOut(b, p, radius))

/** Moves a circle by (dx, dz), sliding along whatever it meets. */
export function moveCircle(obs: Box[], from: Point, dx: number, dz: number, radius = PLAYER_RADIUS): Point {
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05))
  let at: Point = { x: from.x, z: from.z }
  for (let i = 0; i < steps; i++) {
    const next = { x: at.x + dx / steps, z: at.z + dz / steps }
    // Corners may need a few rounds, as leaving one box can enter its neighbour.
    for (let round = 0; round < 4; round++) {
      let moved = false
      for (const box of obs) {
        const push = pushOut(box, next, radius)
        if (!push) continue
        next.x += push[0]
        next.z += push[1]
        moved = true
      }
      if (!moved) break
    }
    if (!isFree(obs, next, radius - 1e-4)) break
    at = next
  }
  return at
}

export function nearestFree(obs: Box[], p: Point, accept: (p: Point) => boolean = () => true, maxDist = 3): Point | null {
  if (isFree(obs, p) && accept(p)) return { x: p.x, z: p.z }
  for (let r = 0.05; r <= maxDist + EPSILON; r += 0.05) {
    const count = Math.ceil((2 * Math.PI * r) / 0.1)
    for (let i = 0; i < count; i++) {
      const a = (2 * Math.PI * i) / count
      const q = { x: p.x + r * Math.cos(a), z: p.z + r * Math.sin(a) }
      if (isFree(obs, q) && accept(q)) return q
    }
  }
  return null
}
