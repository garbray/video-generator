import type { Catalog } from './catalog'
import { corners, designObstacles } from './design/placement'
import { History } from './design/history'
import type { Design } from './design/schema'
import type { DraftStore } from './design/store'
import type { Plan } from './plan/schema'
import type { Chrome } from './ui/chrome'
import type { FurnitureView } from './view/furniture'
import type { Player } from './view/player'
import type { Stage } from './view/stage'

export interface Style { key: string; label: string; design: Design }

/**
 * The furnished flat. `setDesign` is the only way a layout changes, so the view, collisions, shadows and map stay in step.
 * Each style keeps its own undo history and its own saved draft.
 */
export class App {
  design: Design
  styleKey: string
  /** Told the chosen style, however it was chosen. */
  onStyle: (key: string) => void = () => {}
  /** Told after every layout change. */
  onDesign: (d: Design) => void = () => {}
  private histories = new Map<string, History>()
  private turn = 0
  private warned = false

  constructor(
    private stage: Stage, private player: Player, private chrome: Chrome, private furniture: FurnitureView,
    readonly cat: Catalog, readonly plan: Plan, readonly styles: Style[], private drafts: DraftStore,
  ) {
    for (const s of styles) this.histories.set(s.key, new History(drafts.load(s.key, s.design, cat, plan)))
    this.styleKey = styles[0].key
    this.design = this.history.current
  }

  /** Undo and redo for the style on show. */
  get history(): History { return this.histories.get(this.styleKey)! }

  /** A style's redesigned layout, or null when it is as published. */
  draftOf(key: string): Design | null {
    const current = this.histories.get(key)?.current
    const published = this.styles.find(s => s.key === key)?.design
    return current && JSON.stringify(current) !== JSON.stringify(published) ? current : null
  }

  get published(): Design { return this.styles.find(s => s.key === this.styleKey)!.design }

  async setDesign(d: Design): Promise<void> {
    this.design = d
    const boxes = designObstacles(this.cat, d)
    this.player.setObstacles(boxes)
    this.chrome.minimap.setFurniture(boxes, b => corners(b))
    await this.furniture.show(d)
    if (this.design === d) this.onDesign(d)
  }

  /** A visitor's change: one undo step, saved on this device. */
  edit(d: Design): Promise<void> {
    this.history.commit(d)
    return this.keep()
  }

  undo(): Promise<void> {
    this.history.undo()
    return this.keep()
  }

  redo(): Promise<void> {
    this.history.redo()
    return this.keep()
  }

  /** Back to the published layout, as a step that can be undone. */
  reset(): Promise<void> { return this.edit(this.published) }

  async setStyle(key: string): Promise<void> {
    const style = this.styles.find(s => s.key === key)
    if (!style) return
    const turn = ++this.turn
    this.styleKey = key
    this.onStyle(key)
    const fade = !matchMedia('(prefers-reduced-motion: reduce)').matches
    if (fade) await this.stage.canvas.animate([{ opacity: 1 }, { opacity: 0.35 }], { duration: 125, fill: 'forwards' }).finished
    if (turn !== this.turn) return
    await this.setDesign(this.history.current)
    if (fade && turn === this.turn) this.stage.canvas.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 125, fill: 'forwards' })
  }

  private keep(): Promise<void> {
    const d = this.history.current
    if (JSON.stringify(d) === JSON.stringify(this.published)) this.drafts.clear(d.key)
    else if (!this.drafts.save(d) && !this.warned) {
      this.warned = true
      this.chrome.toast('This browser will not keep your changes after you leave')
    }
    return this.setDesign(d)
  }
}
