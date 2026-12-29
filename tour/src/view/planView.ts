import {
  CircleGeometry, Color, Group, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Plane, ShapeGeometry, Shape, Vector3,
} from 'three'
import { buildShell } from '../shell/buildShell'
import { centroid, clearArea } from '../plan/geometry2d'
import type { Plan } from '../plan/schema'
import { el } from '../ui/dom'
import { toGeometry, type Building } from './building'
import type { FurnitureView } from './furniture'
import type { LightingRig } from './lighting'
import type { Player } from './player'
import type { Stage } from './stage'

export const CUT = 1.2
const TILT = (55 * Math.PI) / 180
const MARGIN = 0.4
/** Screen kept clear at the top and bottom for the controls, in pixels. */
const CONTROLS = 84
const BACKGROUND = new Color('#e9e8e5')

/** The flat seen from above with its walls cut at 1.2 m: straight down with room labels, or tilted and orbiting. */
export class PlanView {
  tilted = false
  /** Turn of the tilted view about the flat's centre, in radians. */
  orbit = 0
  readonly pin = new Group()
  /** Told when the view opens or closes. */
  onChange: (open: boolean) => void = () => {}
  private zoom = 1
  private top = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  private tilt = new PerspectiveCamera(40, 1, 0.1, 200)
  private caps: Mesh
  private labels: HTMLElement
  private label: { el: HTMLElement; at: Vector3 }[] = []
  private bounds: { x0: number; x1: number; z0: number; z1: number }
  private saved: { background: unknown } | null = null

  constructor(
    private stage: Stage, plan: Plan, private building: Building, private rig: LightingRig | null,
    private furniture: FurnitureView | null, private player: Player, layer: HTMLElement, go: (room: string) => void,
  ) {
    const xs = plan.rooms.flatMap(r => r.polygon.map(p => p[0]))
    const zs = plan.rooms.flatMap(r => r.polygon.map(p => p[1]))
    this.bounds = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }

    const cap = buildShell(plan, { cutHeight: CUT }).find(p => p.material === 'cut')!
    this.caps = new Mesh(toGeometry(cap), new MeshBasicMaterial({ color: '#34373d' }))
    this.caps.visible = false
    stage.scene.add(this.caps)

    const accent = new MeshBasicMaterial({ color: '#27406e', depthTest: false, transparent: true })
    const wedge = new Shape().moveTo(0, 0).lineTo(-0.5, -0.9).absarc(0, 0, 1.03, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5, false).lineTo(0, 0)
    const view = new Mesh(new ShapeGeometry(wedge), new MeshBasicMaterial({ color: '#27406e', depthTest: false, transparent: true, opacity: 0.25 }))
    const ring = new Mesh(new CircleGeometry(0.24, 32), new MeshBasicMaterial({ color: '#ffffff', depthTest: false }))
    const dot = new Mesh(new CircleGeometry(0.17, 32), accent)
    view.rotation.z = Math.PI
    ring.position.z = 0.001
    dot.position.z = 0.002
    const flat = new Group()
    // Shapes are drawn in x/y; lay them on the floor, the wedge pointing the way the visitor looks (-z at yaw 0)
    flat.rotation.x = -Math.PI / 2
    flat.add(view, ring, dot)
    for (const m of [view, ring, dot]) m.renderOrder = 10
    this.pin.add(flat)
    this.pin.visible = false
    stage.scene.add(this.pin)

    this.labels = el('div', { class: 'plan-labels', hidden: true })
    for (const r of plan.rooms) {
      const [x, z] = centroid(r.polygon)
      const area = clearArea(plan, r.id).toFixed(1)
      const button = el('button', { class: 'plan-label', 'aria-label': `${r.name}, ${area} m²`, onclick: () => go(r.id) },
        el('strong', {}, r.name), el('small', {}, `${area} m²`))
      this.label.push({ el: button, at: new Vector3(x, 0, z) })
      this.labels.append(button)
    }
    layer.append(this.labels)
    stage.onResize(() => this.fit())
  }

  get isOpen() { return this.stage.mode === 'plan' }

  enter() {
    if (this.isOpen) return
    this.stage.mode = 'plan'
    this.stage.renderer.localClippingEnabled = true
    this.building.setCut(new Plane(new Vector3(0, -1, 0), CUT))
    this.building.setCeilingVisible(false)
    this.caps.visible = true
    this.rig?.setSunVisible(false)
    this.saved = { background: this.stage.scene.background }
    this.stage.scene.background = BACKGROUND
    this.pin.visible = true
    this.show()
    this.onChange(true)
  }

  leave() {
    if (!this.isOpen) return
    this.stage.mode = 'walk'
    this.building.setCut(null)
    this.stage.renderer.localClippingEnabled = false
    this.building.setCeilingVisible(true)
    this.caps.visible = false
    this.rig?.setSunVisible(true)
    this.stage.scene.background = (this.saved?.background ?? null) as Color | null
    this.pin.visible = false
    this.labels.hidden = true
    this.furniture?.setWallVisible(true)
    this.stage.planCamera = null
    this.stage.invalidateShadows()
    this.onChange(false)
  }

  setTilted(tilted: boolean) {
    this.tilted = tilted
    if (this.isOpen) this.show()
  }

  /** Dragging turns the tilted view; the top view stays put. */
  look(dx: number) {
    if (!this.tilted) return
    this.orbit -= dx * 0.006
    this.fit()
  }

  zoomBy(factor: number) {
    this.zoom = Math.max(0.45, Math.min(1.4, this.zoom * factor))
    this.fit()
  }

  /** Keeps the pin and labels in place; call every frame. */
  frame() {
    if (!this.isOpen) return
    const { x, z } = this.player.pos
    this.pin.position.set(x, CUT + 0.05, z)
    this.pin.rotation.y = this.player.yaw
    if (this.tilted) return
    const { width, height } = this.stage.size
    for (const { el, at } of this.label) {
      const v = at.clone().project(this.top)
      el.style.translate = `${((v.x + 1) / 2) * width}px ${((1 - v.y) / 2) * height}px`
    }
  }

  private show() {
    this.stage.planCamera = this.tilted ? this.tilt : this.top
    this.labels.hidden = this.tilted
    this.furniture?.setWallVisible(this.tilted)
    this.fit()
    this.frame()
    this.stage.invalidateShadows()
  }

  private fit() {
    const { x0, x1, z0, z1 } = this.bounds
    const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2]
    const { width, height } = this.stage.size
    const aspect = width / Math.max(1, height)
    // A wide flat on a tall screen is turned a quarter, so it fills the screen
    const turned = aspect < 1 && x1 - x0 > z1 - z0
    const [hw, hd] = turned ? [(z1 - z0) / 2 + MARGIN, (x1 - x0) / 2 + MARGIN] : [(x1 - x0) / 2 + MARGIN, (z1 - z0) / 2 + MARGIN]
    // Leave the controls their strips, so the flat sits between them
    const free = Math.max(0.5, 1 - (2 * CONTROLS) / Math.max(1, height))
    const half = (Math.max(hd, hw / aspect) / free) * this.zoom
    Object.assign(this.top, { left: -half * aspect, right: half * aspect, top: half, bottom: -half })
    this.top.position.set(cx, 30, cz)
    this.top.up.set(turned ? 1 : 0, 0, turned ? 0 : -1)
    this.top.lookAt(cx, 0, cz)
    this.top.updateProjectionMatrix()

    const camera = this.tilt
    camera.aspect = aspect
    const vertical = (camera.fov * Math.PI) / 180
    const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect)
    const radius = Math.hypot(x1 - x0, z1 - z0, CUT) / 2 + 0.3
    const distance = (radius / Math.sin(Math.min(vertical * free, horizontal) / 2)) * this.zoom * 0.88
    const target = new Vector3(cx, CUT / 2, cz)
    camera.position.set(
      cx + Math.sin(this.orbit) * Math.cos(TILT) * distance,
      target.y + Math.sin(TILT) * distance,
      cz + Math.cos(this.orbit) * Math.cos(TILT) * distance)
    camera.up.set(0, 1, 0)
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    this.stage.invalidate()
  }
}
