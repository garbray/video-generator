import { openingPolygon, wallPolygon } from '../plan/geometry2d'
import type { Plan, Vec2 } from '../plan/schema'
import type { Box } from '../nav/collide'

const NS = 'http://www.w3.org/2000/svg'
const path = (ring: Vec2[]) => `M${ring.map(p => p.map(v => v.toFixed(3)).join(' ')).join('L')}Z`

/** A small plan with the visitor's position and heading. */
export class Minimap {
  readonly svg = document.createElementNS(NS, 'svg')
  private pin = document.createElementNS(NS, 'g')
  private furniture = this.add('path', { class: 'map-furniture' })

  constructor(plan: Plan) {
    const xs = plan.rooms.flatMap(r => r.polygon.map(p => p[0]))
    const zs = plan.rooms.flatMap(r => r.polygon.map(p => p[1]))
    const [x0, z0] = [Math.min(...xs) - 0.3, Math.min(...zs) - 0.3]
    this.svg.setAttribute('viewBox', `${x0} ${z0} ${Math.max(...xs) + 0.3 - x0} ${Math.max(...zs) + 0.3 - z0}`)
    this.svg.setAttribute('aria-hidden', 'true')
    const wallOf = (id: string) => plan.walls.find(w => w.id === id)!
    this.svg.append(
      this.add('path', { class: 'map-floor', d: plan.rooms.map(r => path(r.polygon)).join('') }),
      this.add('path', { class: 'map-wall', d: plan.walls.map(w => path(wallPolygon(w))).join('') }),
      this.add('path', { class: 'map-floor', d: plan.doors.map(d => path(openingPolygon(wallOf(d.wall), d))).join('') }),
      this.add('path', { class: 'map-window', d: plan.windows.map(w => path(openingPolygon(wallOf(w.wall), w))).join('') }),
      this.furniture,
      this.pin,
    )
    this.pin.append(
      this.add('path', { class: 'map-view', d: 'M0 0L-.95 -1.5A1.8 1.8 0 0 1 .95 -1.5Z' }),
      this.add('circle', { class: 'map-dot', r: '.2' }),
    )
  }

  private add(tag: string, attributes: Record<string, string>) {
    const node = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v)
    return node
  }

  place(x: number, z: number, yaw: number) {
    this.pin.setAttribute('transform', `translate(${x.toFixed(3)} ${z.toFixed(3)}) rotate(${((-yaw * 180) / Math.PI).toFixed(1)})`)
  }

  setFurniture(boxes: Box[], corners: (b: Box) => Vec2[]) {
    this.furniture.setAttribute('d', boxes.map(b => path(corners(b))).join(''))
  }
}
