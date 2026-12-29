import { Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { App } from '../app'
import { CATEGORIES, type Piece } from '../catalog'
import { checkItem, findSpot, HANG, REASON_TEXT, snapToWall, type Reason } from '../design/placement'
import type { Design, Item } from '../design/schema'
import { roomAt } from '../plan/geometry2d'
import type { FurnitureView } from '../view/furniture'
import type { Grab, Input, Ndc } from '../view/input'
import type { Player } from '../view/player'
import type { Stage } from '../view/stage'
import type { Chrome } from './chrome'
import { el, icon, type Icon } from './dom'

const NUDGE = 0.05
const TURN = 15
const EYE = 1.6
const CATEGORY_NAME: Record<Piece['category'], string> = {
  sofa: 'Sofas', chair: 'Chairs', 'coffee-table': 'Coffee tables', 'side-table': 'Side tables', 'dining-table': 'Dining tables',
  'dining-chair': 'Dining chairs', storage: 'Storage', bed: 'Beds', nightstand: 'Nightstands', plant: 'Plants', rug: 'Rugs', art: 'Art',
}

/** Rearranging the furniture: a panel of pieces and actions, dragging in the view, and keys. Edits go through the app. */
export class Redesign {
  isOpen = false
  selected: string | null = null
  private panel: HTMLElement
  private undoButton: HTMLButtonElement
  private redoButton: HTMLButtonElement
  private selection = el('section', { class: 'rd-selection', 'aria-label': 'Selected piece', hidden: true })
  private roomList = el('div', { class: 'rd-list' })
  private addList = el('div', { class: 'rd-list' })
  private tabs: HTMLButtonElement[] = []
  private swapping = false
  private shownRoom: string | null = null
  private opener: HTMLButtonElement

  constructor(
    private app: App, private furniture: FurnitureView, private stage: Stage, private player: Player,
    private input: Input, private chrome: Chrome, private thumb: (piece: Piece) => string,
  ) {
    this.undoButton = this.iconButton('undo', 'Undo', () => void app.undo())
    this.redoButton = this.iconButton('redo', 'Redo', () => void app.redo())
    const panels = [
      el('div', { role: 'tabpanel', id: 'rd-room', 'aria-labelledby': 'rd-room-tab' }, this.roomList),
      el('div', { role: 'tabpanel', id: 'rd-add', 'aria-labelledby': 'rd-add-tab', hidden: true }, this.addList),
    ]
    this.tabs = [['rd-room', 'In this room'], ['rd-add', 'Add']].map(([id, label], i) =>
      el('button', {
        role: 'tab', id: `${id}-tab`, 'aria-controls': id, 'aria-selected': String(i === 0), tabindex: i === 0 ? 0 : -1,
        onclick: () => this.showTab(i, panels),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          const next = (i + 1) % 2
          this.showTab(next, panels)
          this.tabs[next].focus()
        },
      }, label))
    this.panel = el('aside', { class: 'redesign card', role: 'dialog', 'aria-label': 'Redesign', hidden: true },
      el('header', { class: 'rd-head' },
        el('h2', {}, 'Redesign'),
        el('div', { class: 'rd-tools' },
          this.undoButton, this.redoButton,
          this.iconButton('reset', 'Reset', () => void app.reset()),
          this.iconButton('close', 'Close Redesign', () => this.close()))),
      this.selection,
      el('div', { class: 'rd-tabs', role: 'tablist', 'aria-label': 'Pieces' }, ...this.tabs),
      ...panels)
    this.opener = el('button', { class: 'primary rd-open', onclick: () => this.open() }, icon('edit'), 'Redesign')
    chrome.topCentre.append(this.opener)
    chrome.root.append(this.panel)

    app.onDesign = () => this.refresh()
    const style = app.onStyle
    // A drag cannot carry a piece from one style into another
    app.onStyle = key => { style(key); this.input.cancelGrab(); this.select(null); this.refresh() }
    addEventListener('keydown', this.keys)
  }

  open() {
    if (this.isOpen) return
    this.isOpen = true
    this.panel.hidden = false
    this.opener.hidden = true
    this.chrome.root.classList.add('redesigning')
    this.refresh()
    this.tabs[0].focus()
  }

  close() {
    if (!this.isOpen) return
    this.input.cancelGrab()
    this.select(null)
    this.isOpen = false
    this.panel.hidden = true
    this.opener.hidden = false
    this.chrome.root.classList.remove('redesigning')
    this.opener.focus()
  }

  /** Called every frame: the room list follows the visitor. */
  frame() {
    if (this.isOpen && this.player.room !== this.shownRoom) this.refresh()
  }

  /** Esc: drop a drag, then the selection, then the panel. False when Redesign had nothing to close. */
  escape(): boolean {
    if (!this.isOpen) return false
    if (this.input.cancelGrab()) return true
    if (this.selected) this.select(null)
    else this.close()
    return true
  }

  /** A click in the view while Redesign is open. True when it landed on a piece. */
  tap(at: Ndc): boolean {
    if (!this.isOpen) return false
    const id = this.furniture.pick(at)
    this.select(id)
    return id !== null
  }

  /** Pressing on a piece drags it; anywhere else the view looks around as usual. */
  grab(at: Ndc): Grab | null {
    if (!this.isOpen) return null
    const id = this.furniture.pick(at)
    const start = id && this.itemOf(id)
    if (!id || !start) return null
    const piece = this.app.cat.get(start.piece)!
    const wall = piece.mount === 'wall'
    const under = this.floorAt(at, wall ? start.y ?? HANG : 0)
    const offset = under && !wall ? { x: start.x - under.x, z: start.z - under.z } : { x: 0, z: 0 }
    let trial: Item | null = null
    let reason: Reason | null = null
    const key = this.app.design.key
    this.select(id)
    return {
      move: ndc => {
        const p = this.floorAt(ndc, wall ? start.y ?? HANG : 0)
        if (!p) return
        const at = { x: p.x + offset.x, z: p.z + offset.z }
        const snapped = wall ? snapToWall(this.app.plan, piece, at) : { x: at.x, z: at.z }
        trial = snapped ? { ...start, ...snapped } : { ...start, ...at }
        reason = snapped ? checkItem(this.app.plan, this.app.cat, this.app.design, trial) : 'outside'
        this.furniture.setGhost(id, trial, !reason)
      },
      drop: () => {
        this.furniture.setGhost(id, null, true)
        if (!trial) return
        // The layout may have changed under the drag (an undo, say): check against the one there now
        const now = this.itemOf(id)
        if (this.app.design.key !== key || !now || now.piece !== start.piece) return
        // 'outside' means no wall to hang on, which no change elsewhere can fix
        if (reason !== 'outside') reason = checkItem(this.app.plan, this.app.cat, this.app.design, trial)
        if (reason) this.chrome.toast(REASON_TEXT[reason])
        else void this.app.edit(this.replace(trial))
      },
      cancel: () => this.furniture.setGhost(id, null, true),
    }
  }

  select(id: string | null) {
    if (id === this.selected) return
    this.selected = id
    this.swapping = false
    this.input.walkKeys = !id
    this.furniture.setSelected(id)
    this.refresh()
  }

  private keys = (e: KeyboardEvent) => {
    if (!this.isOpen || (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      void (e.shiftKey ? this.app.redo() : this.app.undo())
      return
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      void this.app.redo()
      return
    }
    const it = this.selected && this.itemOf(this.selected)
    if (!it || mod || e.altKey) return
    const yaw = this.player.yaw
    const forward = { x: -Math.sin(yaw), z: -Math.cos(yaw) }
    const right = { x: Math.cos(yaw), z: -Math.sin(yaw) }
    const step: Record<string, [number, number]> = {
      ArrowUp: [forward.x, forward.z], ArrowDown: [-forward.x, -forward.z], ArrowRight: [right.x, right.z], ArrowLeft: [-right.x, -right.z],
    }
    if (step[e.key]) {
      e.preventDefault()
      const [dx, dz] = step[e.key]
      this.move(it, { x: it.x + dx * NUDGE, z: it.z + dz * NUDGE })
    } else if (e.key === 'r' || e.key === 'R') {
      this.turn(it, e.shiftKey ? -TURN : TURN)
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      this.remove(it.id)
    }
  }

  private move(it: Item, to: { x: number; z: number }) {
    const piece = this.app.cat.get(it.piece)!
    const spot = piece.mount === 'wall' ? snapToWall(this.app.plan, piece, to) : to
    this.tryEdit(spot ? { ...it, ...spot } : null)
  }

  private turn(it: Item, by: number) {
    if (this.app.cat.get(it.piece)!.mount === 'wall') return
    this.tryEdit({ ...it, rot: (((it.rot + by) % 360) + 360) % 360 })
  }

  private swap(it: Item, piece: Piece) {
    this.swapping = false
    this.tryEdit({ ...it, piece: piece.id })
  }

  private remove(id: string) {
    if (this.selected === id) this.select(null)
    void this.app.edit({ ...this.app.design, items: this.app.design.items.filter(i => i.id !== id) })
  }

  private add(piece: Piece) {
    const room = this.player.room
    const name = this.app.plan.rooms.find(r => r.id === room)?.name.toLowerCase()
    const spot = room && findSpot(this.app.plan, this.app.cat, this.app.design, piece.id, this.player.pos, room)
    if (!spot) {
      this.chrome.toast(`There is no free spot for the ${piece.label.toLowerCase()}${name ? ` in the ${name}` : ''}`)
      return
    }
    void this.app.edit({ ...this.app.design, items: [...this.app.design.items, spot] }).then(() => this.select(spot.id))
  }

  /** Commits a change to one piece, or says why it cannot be made. */
  private tryEdit(next: Item | null) {
    const reason = next ? checkItem(this.app.plan, this.app.cat, this.app.design, next) : 'outside'
    if (reason || !next) this.chrome.toast(REASON_TEXT[reason ?? 'outside'])
    else void this.app.edit(this.replace(next))
  }

  private replace(next: Item): Design {
    return { ...this.app.design, items: this.app.design.items.map(i => (i.id === next.id ? next : i)) }
  }

  private itemOf(id: string): Item | undefined { return this.app.design.items.find(i => i.id === id) }

  /** Where a point on screen meets a level plane, or null when it looks above it. */
  private floorAt(ndc: Ndc, height: number): Vector3 | null {
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(ndc.x, ndc.y), this.stage.activeCamera)
    return ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -height), new Vector3())
  }

  private showTab(index: number, panels: HTMLElement[]) {
    this.tabs.forEach((t, i) => {
      t.setAttribute('aria-selected', String(i === index))
      t.tabIndex = i === index ? 0 : -1
      panels[i].hidden = i !== index
    })
  }

  private iconButton(name: Icon, label: string, onclick: () => void) {
    return el('button', { class: 'icon-button', 'aria-label': label, title: label, onclick }, icon(name))
  }

  private refresh() {
    if (!this.isOpen) return
    const { app } = this
    if (this.selected && !this.itemOf(this.selected)) this.select(null)
    this.undoButton.disabled = !app.history.canUndo
    this.redoButton.disabled = !app.history.canRedo
    this.shownRoom = this.player.room
    this.furniture.setSelected(this.selected)
    this.renderSelection()
    this.renderRoom()
    this.renderAdd()
  }

  private renderSelection() {
    const it = this.selected && this.itemOf(this.selected)
    this.selection.hidden = !it
    if (!it) return this.selection.replaceChildren()
    const piece = this.app.cat.get(it.piece)!
    const cm = (m: number) => Math.round(m * 100)
    const action = (name: Icon, label: string, run: () => void, disabled = false) =>
      el('button', { class: 'rd-action', onclick: run, disabled }, icon(name), label)
    const wall = piece.mount === 'wall'
    const swaps = [...this.app.cat.values()].filter(p => p.category === piece.category && p.id !== piece.id)
    this.selection.replaceChildren(
      el('div', { class: 'rd-picked' },
        el('img', { src: this.thumb(piece), alt: '' }),
        el('div', {},
          el('strong', { 'data-testid': 'selected-name' }, piece.label),
          el('small', {}, `${cm(piece.size.w)} × ${cm(piece.size.d)} × ${cm(piece.size.h)} cm`))),
      el('div', { class: 'rd-actions' },
        action('turnLeft', 'Turn left', () => this.turn(it, TURN), wall),
        action('turnRight', 'Turn right', () => this.turn(it, -TURN), wall),
        action('swap', 'Swap', () => { this.swapping = !this.swapping; this.renderSelection() }, !swaps.length),
        action('trash', 'Remove', () => this.remove(it.id)),
        el('button', { class: 'rd-done', onclick: () => this.select(null) }, 'Done')),
      ...(this.swapping
        ? [el('ul', { class: 'rd-swaps', 'aria-label': 'Swap for' },
          ...swaps.map(p => el('li', {}, el('button', { class: 'rd-piece', onclick: () => this.swap(it, p) },
            el('img', { src: this.thumb(p), alt: '' }), el('span', {}, p.label)))))]
        : []))
  }

  private renderRoom() {
    const room = this.player.room
    const items = this.app.design.items.filter(i => {
      const piece = this.app.cat.get(i.piece)
      return piece && roomAt(this.app.plan, i.x + Math.sin((i.rot * Math.PI) / 180) * 0.1 * +(piece.mount === 'wall'), i.z + Math.cos((i.rot * Math.PI) / 180) * 0.1 * +(piece.mount === 'wall')) === room
    })
    const name = this.app.plan.rooms.find(r => r.id === room)?.name
    this.roomList.replaceChildren(
      items.length
        ? el('ul', { 'aria-label': `Pieces in the ${name?.toLowerCase() ?? 'room'}` }, ...items.map(i => {
          const piece = this.app.cat.get(i.piece)!
          return el('li', { class: i.id === this.selected ? 'rd-row selected' : 'rd-row' },
            el('button', { class: 'rd-piece', 'aria-label': `Select ${piece.label}`, 'aria-pressed': String(i.id === this.selected), onclick: () => this.pick(i.id) },
              el('img', { src: this.thumb(piece), alt: '' }), el('span', {}, piece.label)),
            this.iconButton('trash', `Remove ${piece.label}`, () => this.remove(i.id)))
        }))
        : el('p', { class: 'rd-empty' }, name ? `Nothing in the ${name.toLowerCase()} yet. Add a piece.` : 'Step into a room to see its pieces.'))
  }

  private renderAdd() {
    const style = this.app.styleKey
    const pieces = [...this.app.cat.values()]
    this.addList.replaceChildren(...CATEGORIES.flatMap(c => {
      const list = pieces.filter(p => p.category === c).sort((a, b) => +b.styles.includes(style as never) - +a.styles.includes(style as never))
      return list.length ? [el('section', { class: 'rd-category' }, el('h3', {}, CATEGORY_NAME[c]),
        el('ul', {}, ...list.map(p => el('li', {}, el('button', { class: 'rd-piece', 'aria-label': `Add ${p.label}`, onclick: () => this.add(p) },
          el('img', { src: this.thumb(p), alt: '' }), el('span', {}, p.label))))))] : []
    }))
  }

  /** Chosen from the list: on a phone, turn so the piece shows above the sheet. */
  private pick(id: string) {
    this.select(id)
    const it = this.itemOf(id)
    if (!it || !matchMedia('(max-width: 720px)').matches) return
    const piece = this.app.cat.get(it.piece)!
    const height = piece.mount === 'wall' ? it.y ?? HANG : piece.size.h / 2
    const { x, z } = this.player.pos
    const distance = Math.hypot(it.x - x, it.z - z)
    if (distance < 0.05) return
    const camera = this.stage.camera
    // The sheet covers the lower part of the screen; centre the piece in what is left
    const covered = this.panel.getBoundingClientRect().height / this.stage.size.height
    const lift = Math.atan(covered * Math.tan((camera.fov * Math.PI) / 360))
    this.player.stop()
    this.player.yaw = Math.atan2(x - it.x, z - it.z)
    this.player.pitch = Math.max(-1.2, Math.atan2(height - EYE, distance) - lift)
    this.stage.invalidate()
  }
}
