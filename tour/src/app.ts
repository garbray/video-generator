import type { Catalog } from './catalog'
import { corners, designObstacles } from './design/placement'
import type { Design } from './design/schema'
import type { Chrome } from './ui/chrome'
import type { FurnitureView } from './view/furniture'
import type { Player } from './view/player'
import type { Stage } from './view/stage'

export interface Style { key: string; label: string; design: Design }

/** The furnished flat. `setDesign` is the only way a layout changes, so the view, collisions, shadows and map stay in step. */
export class App {
  design: Design
  styleKey: string
  /** Told the chosen style, however it was chosen. */
  onStyle: (key: string) => void = () => {}
  private turn = 0

  constructor(
    private stage: Stage, private player: Player, private chrome: Chrome, private furniture: FurnitureView,
    private cat: Catalog, readonly styles: Style[],
  ) {
    this.styleKey = styles[0].key
    this.design = styles[0].design
  }

  async setDesign(d: Design): Promise<void> {
    this.design = d
    const boxes = designObstacles(this.cat, d)
    this.player.setObstacles(boxes)
    this.chrome.minimap.setFurniture(boxes, b => corners(b))
    await this.furniture.show(d)
  }

  async setStyle(key: string): Promise<void> {
    const style = this.styles.find(s => s.key === key)
    if (!style) return
    const turn = ++this.turn
    this.styleKey = key
    this.onStyle(key)
    const fade = !matchMedia('(prefers-reduced-motion: reduce)').matches && this.stage.canvas.animate
    if (fade) await this.stage.canvas.animate([{ opacity: 1 }, { opacity: 0.35 }], { duration: 125, fill: 'forwards' }).finished
    if (turn !== this.turn) return
    await this.setDesign(style.design)
    if (fade && turn === this.turn) this.stage.canvas.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 125, fill: 'forwards' })
  }
}
