import { Vector2 } from 'three'
import type { App } from '../app'
import type { Design } from '../design/schema'
import { el, icon } from '../ui/dom'
import type { FurnitureView } from './furniture'
import type { Stage } from './stage'

export interface Choice { id: string; label: string; design: Design }

/**
 * Two layouts in one view, split by a divider. One camera, two scissored passes: the main furniture
 * view draws the left side and a second view, sharing its models, the right. Nothing in the app changes.
 */
export class Compare {
  split = 0.5
  isOpen = false
  /** True once both sides are loaded and drawn. */
  ready = false
  /** Told when the comparison opens or closes. */
  onChange: (open: boolean) => void = () => {}
  private root: HTMLElement
  private line: HTMLElement
  private range: HTMLInputElement
  private sides: [HTMLSelectElement, HTMLSelectElement]
  private picked: [string, string] = ['', '']
  private options: Choice[] = []
  private turn = 0

  constructor(private stage: Stage, private app: App, private left: FurnitureView, private right: FurnitureView, layer: HTMLElement) {
    right.group.visible = false
    stage.scene.add(right.group)
    this.range = el('input', {
      type: 'range', min: '0', max: '100', step: '1', value: '50', 'aria-label': 'Divider', class: 'compare-range',
      oninput: () => this.setSplit(Number(this.range.value) / 100),
    })
    this.sides = (['Left side', 'Right side'] as const).map((label, i) =>
      el('select', { 'aria-label': label, onchange: (e: Event) => this.choose(i, (e.target as HTMLSelectElement).value) })) as [HTMLSelectElement, HTMLSelectElement]
    const handle = el('div', { class: 'compare-handle', 'data-testid': 'compare-handle', 'aria-hidden': 'true' }, el('i'), el('i'))
    this.line = el('div', { class: 'compare-line' }, handle)
    handle.addEventListener('pointerdown', e => {
      handle.setPointerCapture(e.pointerId)
      const follow = (m: PointerEvent) => {
        const r = stage.canvas.getBoundingClientRect()
        this.setSplit((m.clientX - r.left) / r.width)
      }
      const end = () => {
        handle.removeEventListener('pointermove', follow)
        handle.removeEventListener('pointerup', end)
        handle.removeEventListener('pointercancel', end)
      }
      handle.addEventListener('pointermove', follow)
      handle.addEventListener('pointerup', end)
      handle.addEventListener('pointercancel', end)
    })
    this.root = el('div', { class: 'compare', hidden: true },
      this.line,
      el('div', { class: 'compare-bar card', role: 'group', 'aria-label': 'Comparison' },
        this.sides[0], this.range, this.sides[1],
        el('button', { class: 'icon-button', 'aria-label': 'Close comparison', title: 'Close comparison', onclick: () => this.stop() }, icon('close'))))
    layer.append(this.root)
  }

  /** Each published style, and "Your …" for a style that has been redesigned. */
  choices(): Choice[] {
    const app = this.app
    return app.styles.flatMap(s => {
      const own = app.draftOf(s.key)
      return [{ id: s.key, label: s.label, design: s.design }, ...(own ? [{ id: `own:${s.key}`, label: `Your ${s.label.toLowerCase()}`, design: own }] : [])]
    })
  }

  /** The style on show on the left; on the right your version of it, or else the next style. */
  defaults(): [string, string] {
    const key = this.app.styleKey
    const choices = this.choices()
    const own = choices.find(c => c.id === `own:${key}`)
    return [key, own?.id ?? choices.find(c => !c.id.endsWith(key))?.id ?? key]
  }

  async start(left: string, right: string): Promise<void> {
    this.options = this.choices()
    for (const select of this.sides)
      select.replaceChildren(...this.options.map(o => el('option', { value: o.id }, o.label)))
    this.isOpen = true
    this.ready = false
    this.root.hidden = false
    this.setSplit(0.5)
    this.stage.draw = this.draw
    this.onChange(true)
    await Promise.all([this.choose(0, left), this.choose(1, right)])
    this.ready = this.isOpen
  }

  stop() {
    if (!this.isOpen) return
    this.isOpen = false
    this.ready = false
    this.turn++
    this.root.hidden = true
    this.stage.draw = null
    this.right.group.visible = false
    this.left.group.visible = true
    void this.left.show(this.app.design)
    this.stage.invalidateShadows()
    this.onChange(false)
  }

  setSplit(split: number) {
    this.split = Math.max(0, Math.min(1, split))
    this.range.value = String(Math.round(this.split * 100))
    this.line.style.left = `${this.split * 100}%`
    this.stage.invalidate()
  }

  private async choose(side: number, id: string) {
    const choice = this.options.find(o => o.id === id) ?? this.options[0]
    this.picked[side] = choice.id
    this.sides[side].value = choice.id
    const turn = this.turn
    await (side === 0 ? this.left : this.right).show(choice.design)
    if (turn === this.turn && this.isOpen) this.stage.invalidateShadows()
  }

  private draw = () => {
    const { renderer, scene } = this.stage
    const camera = this.stage.activeCamera
    // In CSS pixels of the drawing buffer, which a saved photo makes larger than the canvas on screen
    const buffer = renderer.getDrawingBufferSize(new Vector2())
    const width = buffer.x / renderer.getPixelRatio()
    const height = buffer.y / renderer.getPixelRatio()
    const at = Math.round(width * this.split)
    renderer.setScissorTest(true)
    for (const [view, x, w] of [[this.left, 0, at], [this.right, at, width - at]] as const) {
      if (w <= 0) continue
      this.left.group.visible = view === this.left
      this.right.group.visible = view === this.right
      // Each side casts its own shadows
      renderer.shadowMap.needsUpdate = true
      renderer.setScissor(x, 0, w, height)
      renderer.render(scene, camera)
    }
    renderer.setScissorTest(false)
    this.left.group.visible = true
    this.right.group.visible = false
  }
}
