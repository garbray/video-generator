import earcut from 'earcut'
import { rotate } from '../nav/collide'
import { signedArea, type MultiPolygon } from '../plan/polygon'

export type MaterialKey =
  | 'wall' | 'ceiling' | 'wood' | 'tile' | 'trim' | 'door' | 'glass' | 'cabinet' | 'counter' | 'ceramic' | 'metal' | 'black' | 'lamp' | 'cut'

export interface MeshPart {
  name: string
  material: MaterialKey
  room: string | null
  positions: Float32Array
  normals: Float32Array
  /** Metres. */
  uvs: Float32Array
  indices: Uint32Array
}

export type V3 = [x: number, y: number, z: number]
export interface Pose { x: number; y: number; z: number; rot: number }
const ORIGIN: Pose = { x: 0, y: 0, z: 0, rot: 0 }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(...a) || 1))

/** Collects triangles for one part, in a local frame placed by `pose`. */
export class MeshBuilder {
  private positions: number[] = []
  private normals: number[] = []
  private uvs: number[] = []
  private indices: number[] = []
  private seen = new Map<string, number>()

  constructor(readonly name: string, readonly material: MaterialKey, readonly room: string | null, private pose = ORIGIN) {}

  get empty() { return this.indices.length === 0 }

  private vertex(p: V3, n: V3): number {
    // Project along the dominant axis, so UVs are metres on every face.
    const [ax, ay, az] = n.map(Math.abs)
    const uv = ay >= ax && ay >= az ? [p[0], p[2]] : ax > az ? [p[2], p[1]] : [p[0], p[1]]
    const [px, pz] = rotate(p[0], p[2], this.pose.rot)
    const [nx, nz] = rotate(n[0], n[2], this.pose.rot)
    const at: V3 = [px + this.pose.x, p[1] + this.pose.y, pz + this.pose.z]
    const key = [...at, nx, n[1], nz].map(v => Math.round(v * 1e5)).join()
    const known = this.seen.get(key)
    if (known !== undefined) return known
    this.seen.set(key, this.positions.length / 3)
    this.positions.push(...at)
    this.normals.push(nx, n[1], nz)
    this.uvs.push(uv[0], uv[1])
    return this.positions.length / 3 - 1
  }

  /** Adds a triangle, turning it to face the way its normals point. Slivers are dropped. */
  tri(a: V3, b: V3, c: V3, na: V3, nb = na, nc = na) {
    const face = cross(sub(b, a), sub(c, a))
    if (Math.hypot(...face) < 1e-10) return
    const [i, j, k] = [this.vertex(a, na), this.vertex(b, nb), this.vertex(c, nc)]
    if (dot(face, add(add(na, nb), nc)) > 0) this.indices.push(i, j, k)
    else this.indices.push(i, k, j)
  }

  quad(a: V3, b: V3, c: V3, d: V3, n: V3) {
    this.tri(a, b, c, n)
    this.tri(a, c, d, n)
  }

  /** A flat floor-plan shape at height y, facing up or down. */
  flat(shape: MultiPolygon, y: number, up: boolean) {
    const n: V3 = [0, up ? 1 : -1, 0]
    for (const rings of shape) {
      const points = rings.flat()
      const holes: number[] = []
      rings.slice(0, -1).reduce((at, ring) => (holes.push(at + ring.length), at + ring.length), 0)
      const at = (i: number): V3 => [points[i][0], y, points[i][1]]
      const index = earcut(points.flat(), holes)
      for (let i = 0; i < index.length; i += 3) this.tri(at(index[i]), at(index[i + 1]), at(index[i + 2]), n)
    }
  }

  /** A box from min to max corner. A bevel rounds its edges; the faces stay flat-lit. */
  box(min: V3, max: V3, bevel = 0) {
    const centre = scale(add(min, max), 0.5)
    const half = scale(sub(max, min), 0.5)
    const r = Math.min(bevel, ...half.map(h => h * 0.49))
    const axis = (i: number, s: number): V3 => [i === 0 ? s : 0, i === 1 ? s : 0, i === 2 ? s : 0]
    // The corner of face `i` at signs `s`: pulled in by r on the two other axes.
    const corner = (s: V3, i: number): V3 => add(centre, [0, 1, 2].map(k => s[k] * (half[k] - (k === i ? 0 : r))) as V3)
    for (let i = 0; i < 3; i++)
      for (const s of [-1, 1]) {
        const [j, k] = [(i + 1) % 3, (i + 2) % 3]
        const at = (a: number, b: number) => {
          const signs = axis(i, s)
          signs[j] = a
          signs[k] = b
          return corner(signs, i)
        }
        this.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), axis(i, s))
      }
    if (!r) return
    for (let k = 0; k < 3; k++) {
      const [i, j] = [(k + 1) % 3, (k + 2) % 3]
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          const at = (c: number, face: number) => {
            const signs = axis(k, c)
            signs[i] = a
            signs[j] = b
            return corner(signs, face)
          }
          const [ni, nj] = [axis(i, a), axis(j, b)]
          this.tri(at(-1, i), at(1, i), at(1, j), ni, ni, nj)
          this.tri(at(-1, i), at(1, j), at(-1, j), ni, nj, nj)
        }
    }
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) {
      const s: V3 = [a, b, c]
      this.tri(corner(s, 0), corner(s, 1), corner(s, 2), axis(0, a), axis(1, b), axis(2, c))
    }
  }

  /**
   * Skins a stack of closed rings (same point count), smooth-shaded, and closes the last one.
   * Rings must run so that the surface's outside is on their right-hand side going up;
   * `superellipse` does, and going down inside a cavity flips it naturally.
   */
  loft(rings: V3[][], cap = true) {
    const n = rings[0].length
    const normals = rings.map((ring, r) => ring.map((p, i) => {
      const around = sub(ring[(i + 1) % n], ring[(i + n - 1) % n])
      const up = r + 1 < rings.length ? unit(sub(rings[r + 1][i], p)) : [0, 0, 0] as V3
      const down = r > 0 ? unit(sub(p, rings[r - 1][i])) : [0, 0, 0] as V3
      return unit(cross(add(up, down), around))
    }))
    for (let r = 0; r + 1 < rings.length; r++)
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const [a, b, c, d] = [rings[r][i], rings[r][j], rings[r + 1][j], rings[r + 1][i]]
        const [na, nb, nc, nd] = [normals[r][i], normals[r][j], normals[r + 1][j], normals[r + 1][i]]
        this.smooth(a, b, c, na, nb, nc)
        this.smooth(a, c, d, na, nc, nd)
      }
    if (!cap) return
    const last = rings.at(-1)!
    const middle = scale(last.reduce(add), 1 / n)
    last.forEach((p, i) => this.tri(p, last[(i + 1) % n], middle, [0, 1, 0]))
  }

  /** Like `tri`, but falls back to the face normal where a shared normal would point away from the face. */
  private smooth(a: V3, b: V3, c: V3, na: V3, nb: V3, nc: V3) {
    let face = unit(cross(sub(b, a), sub(c, a)))
    if (dot(face, add(add(na, nb), nc)) < 0) face = scale(face, -1)
    const fix = (n: V3) => (dot(n, face) > 0.05 ? n : face)
    this.tri(a, b, c, fix(na), fix(nb), fix(nc))
  }

  /** A round bar along a path. */
  tube(path: V3[], radius: number, sides = 10) {
    path.slice(1).forEach((to, i) => {
      const from = path[i]
      const along = unit(sub(to, from))
      const u = unit(cross(along, Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]))
      const v = cross(along, u)
      const rim = (k: number) => {
        const a = (2 * Math.PI * k) / sides
        return add(scale(u, Math.cos(a)), scale(v, Math.sin(a)))
      }
      for (let k = 0; k < sides; k++) {
        const [p, q] = [rim(k), rim(k + 1)]
        const at = (end: V3, n: V3) => add(end, scale(n, radius))
        this.tri(at(from, p), at(from, q), at(to, q), p, q, q)
        this.tri(at(from, p), at(to, q), at(to, p), p, q, p)
        this.tri(at(from, p), at(from, q), from, scale(along, -1))
        this.tri(at(to, p), at(to, q), to, along)
      }
    })
  }

  build(): MeshPart {
    return {
      name: this.name, material: this.material, room: this.room,
      positions: new Float32Array(this.positions), normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs), indices: new Uint32Array(this.indices),
    }
  }
}

/** A rounded rectangle ring at height y; power 2 is an ellipse, larger is squarer. */
export function superellipse(cx: number, cz: number, rx: number, rz: number, y: number, power = 2, n = 40): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n
    const [c, s] = [Math.cos(a), Math.sin(a)]
    const p = 2 / power
    return [cx + rx * Math.sign(c) * Math.abs(c) ** p, y, cz + rz * Math.sign(s) * Math.abs(s) ** p]
  })
}

/** Rings ordered so solid is on one known side: outer rings positive, holes negative. */
export function orientedRings(shape: MultiPolygon) {
  return shape.flatMap(rings => rings.map((ring, i) => (signedArea(ring) > 0 === (i === 0) ? ring : [...ring].reverse())))
}
