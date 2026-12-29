import { clearArea } from '../plan/geometry2d'
import type { Plan } from '../plan/schema'
import { el, icon } from './dom'
import { Minimap } from './minimap'

export interface ChromeActions {
  goTo(room: string): void
  walkTo(room: string): void
  photo(): void
  joystick(x: number, y: number): void
}

const HELP: [string, string][] = [
  ['Move', 'W A S D or arrows'],
  ['Look around', 'Drag'],
  ['Turn', 'Q  E'],
  ['Walk faster', 'Shift'],
  ['Walk to a spot', 'Click the floor'],
  ['Zoom', 'Scroll or pinch'],
]

/** The controls around the view. Holds no tour state of its own beyond which menu is open. */
export class Chrome {
  readonly root: HTMLElement
  readonly topCentre = el('div', { class: 'top-centre' })
  readonly topRight = el('div', { class: 'top-right bar' })
  readonly bottomCentre = el('div', { class: 'bottom-centre' })
  readonly minimap: Minimap
  readonly mapBox = el('div', { class: 'map-box card' })
  private roomName = el('span', { 'data-testid': 'room-name' })
  private rooms: HTMLElement
  private roomsButton: HTMLButtonElement
  private help: HTMLElement
  private photoPanel: HTMLElement | null = null
  private toastBox = el('div', { class: 'toast', role: 'status', hidden: true })
  private toastTimer = 0
  private shownRoom: string | null | undefined

  constructor(private plan: Plan, actions: ChromeActions, touch: boolean) {
    this.minimap = new Minimap(plan)
    this.mapBox.append(this.minimap.svg)
    this.rooms = el('div', { class: 'menu card', id: 'rooms-menu', hidden: true },
      ...plan.rooms.map(r => el('div', { class: 'menu-row' },
        el('button', { class: 'menu-go', 'aria-label': `Go to ${r.name}`, onclick: () => { this.closeMenus(); actions.goTo(r.id) } },
          r.name, el('small', {}, `${clearArea(plan, r.id).toFixed(1)} m²`)),
        el('button', { class: 'icon-button', title: `Walk to ${r.name}`, 'aria-label': `Walk to ${r.name}`, onclick: () => { this.closeMenus(); actions.walkTo(r.id) } }, icon('steps')))))
    this.roomsButton = el('button', {
      class: 'place card', 'aria-label': 'Rooms', 'aria-expanded': 'false', 'aria-controls': 'rooms-menu',
      onclick: () => this.toggle(this.rooms, this.roomsButton),
    }, el('span', { class: 'place-text' }, el('strong', {}, plan.name), this.roomName), icon('chevron'))

    this.help = el('div', { class: 'help card', id: 'help', hidden: true },
      ...HELP.map(([what, how]) => el('div', { class: 'help-row' }, el('span', {}, what), el('kbd', {}, how))))
    const helpButton = el('button', {
      class: 'icon-button card', 'aria-label': 'Controls', title: 'Controls', 'aria-expanded': 'false', 'aria-controls': 'help',
      onclick: () => this.toggle(this.help, helpButton),
    }, icon('help'))

    this.topRight.append(
      this.button('camera', 'Save a photo', () => actions.photo()),
      ...(document.fullscreenEnabled ? [this.button('expand', 'Full screen', () => {
        if (document.fullscreenElement) void document.exitFullscreen()
        else document.documentElement.requestFullscreen().catch(() => this.toast('Full screen is not available here'))
      })] : []),
    )
    this.root = el('div', { class: touch ? 'chrome touch' : 'chrome' },
      el('div', { class: 'top-left' }, this.roomsButton, this.rooms),
      this.topCentre, this.topRight, this.mapBox,
      this.bottomCentre,
      el('div', { class: 'bottom-right' }, this.help,
        el('div', { class: 'bottom-right-row' },
          el('a', { class: 'credits', href: 'credits.html', target: '_blank', rel: 'noopener' }, 'Credits'),
          el('span', { class: 'badge' }, 'Virtually staged'), !touch && helpButton)),
      touch && this.stick(actions),
      this.toastBox)
    addEventListener('pointerdown', e => {
      if (!(e.target as Element).closest?.('.menu, .place, .help, .photos, [aria-controls]')) this.closeMenus()
    })
  }

  button(name: Parameters<typeof icon>[0], label: string, onclick: () => void) {
    return el('button', { class: 'icon-button', 'aria-label': label, title: label, onclick }, icon(name))
  }

  /** Closes open menus; false when none was open. */
  closeMenus(): boolean {
    const open = [this.rooms, this.help, this.photoPanel].filter((m): m is HTMLElement => !!m && !m.hidden)
    for (const menu of open) {
      menu.hidden = true
      this.root.querySelector(`[aria-controls="${menu.id}"]`)?.setAttribute('aria-expanded', 'false')
    }
    return open.length > 0
  }

  private toggle(menu: HTMLElement, button: HTMLElement) {
    const show = menu.hidden
    this.closeMenus()
    menu.hidden = !show
    button.setAttribute('aria-expanded', String(show))
  }

  /** Buttons that switch between styles, with a picture of each when there is one. */
  styleSwitcher(styles: { key: string; label: string; thumb: string | null }[], choose: (key: string) => void) {
    const buttons = styles.map(({ key, label, thumb }, i) =>
      el('button', { class: 'style card', 'aria-pressed': 'false', title: `${label} (${i + 1})`, onclick: () => choose(key) },
        thumb ? el('img', { src: thumb, alt: '' }) : null, el('span', {}, label)))
    this.bottomCentre.replaceChildren(el('div', { class: 'styles', role: 'group', 'aria-label': 'Style' }, ...buttons))
    addEventListener('keydown', e => {
      const target = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || target.closest('input, textarea, [contenteditable]')) return
      const style = styles[Number(e.key) - 1]
      if (style) choose(style.key)
    })
    return (key: string) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(styles[i].key === key)))
  }

  /** The minimap opens the floor plan; inside it, top and tilted views and a way back. Returns a function that shows the plan state. */
  planControls(actions: { open(): void; tilted(v: boolean): void; back(): void }) {
    Object.assign(this.mapBox, { role: 'button', tabIndex: 0, title: 'Floor plan' })
    this.mapBox.setAttribute('aria-label', 'Floor plan')
    this.mapBox.addEventListener('click', () => actions.open())
    this.mapBox.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.open() } })
    const view = (label: string, tilted: boolean) =>
      el('button', { class: 'segment', 'aria-pressed': String(!tilted), onclick: () => actions.tilted(tilted) }, label)
    const top = view('Top', false)
    const tilt = view('Tilted', true)
    const bar = el('div', { class: 'plan-bar bar', hidden: true },
      el('div', { class: 'segments', role: 'group', 'aria-label': 'Floor plan view' }, top, tilt),
      el('button', { class: 'segment back', onclick: () => actions.back() }, 'Back to walking'))
    this.topCentre.prepend(bar)
    return (open: boolean, tilted: boolean) => {
      bar.hidden = !open
      this.root.classList.toggle('planning', open)
      top.setAttribute('aria-pressed', String(!tilted))
      tilt.setAttribute('aria-pressed', String(tilted))
    }
  }

  /** Real photos of the flat, one room at a time, opening on the room the visitor is in. No photos, no button. */
  photos(photos: { room: string; url: string }[], currentRoom: () => string | null) {
    if (!photos.length) return
    const rooms = this.plan.rooms.filter(r => photos.some(p => p.room === r.id))
    const panel = el('div', { class: 'photos card', id: 'photos', role: 'dialog', 'aria-label': 'Photos', hidden: true })
    const strip = el('div', { class: 'photo-strip', role: 'tabpanel' })
    const tabs = rooms.map(r => el('button', { role: 'tab', 'aria-selected': 'false', onclick: () => show(r.id) }, r.name))
    const show = (room: string) => {
      tabs.forEach((t, i) => t.setAttribute('aria-selected', String(rooms[i].id === room)))
      const name = this.plan.rooms.find(r => r.id === room)!.name
      strip.replaceChildren(...photos.filter(p => p.room === room).map((p, i) =>
        el('a', { href: p.url, target: '_blank', rel: 'noopener' }, el('img', { src: p.url, alt: `${name}, photo ${i + 1}`, loading: 'lazy' }))))
    }
    panel.append(
      el('div', { class: 'photos-head' }, el('strong', {}, 'Photos'),
        el('div', { class: 'rd-tabs', role: 'tablist', 'aria-label': 'Rooms' }, ...tabs)),
      strip)
    this.photoPanel = panel
    const button = el('button', {
      class: 'icon-button', 'aria-label': 'Photos', title: 'Photos', 'aria-expanded': 'false', 'aria-controls': 'photos',
      onclick: () => {
        const room = currentRoom()
        if (panel.hidden) show(rooms.some(r => r.id === room) ? room! : rooms[0].id)
        this.toggle(panel, button)
      },
    }, icon('photo'))
    this.topRight.prepend(button)
    this.root.append(panel)
  }

  toast(text: string) {
    this.toastBox.textContent = text
    this.toastBox.hidden = false
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => (this.toastBox.hidden = true), 3200)
  }

  place(x: number, z: number, yaw: number, room: string | null) {
    this.minimap.place(x, z, yaw)
    if (room === this.shownRoom || !room) return
    this.shownRoom = room
    this.roomName.textContent = this.plan.rooms.find(r => r.id === room)!.name
  }

  private stick(actions: ChromeActions) {
    const knob = el('i')
    const pad = el('div', { class: 'joystick', 'data-testid': 'joystick', 'aria-label': 'Move', role: 'application' }, knob)
    let id: number | null = null
    const set = (x: number, y: number) => {
      const k = Math.max(1, Math.hypot(x, y))
      const [nx, ny] = [x / k, y / k]
      knob.style.translate = `${nx * 34}px ${ny * 34}px`
      actions.joystick(nx, -ny)
    }
    const track = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect()
      set((e.clientX - r.left - r.width / 2) / 40, (e.clientY - r.top - r.height / 2) / 40)
    }
    pad.addEventListener('pointerdown', e => { id = e.pointerId; pad.setPointerCapture(id); track(e) })
    pad.addEventListener('pointermove', e => { if (e.pointerId === id) track(e) })
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      pad.addEventListener(end, e => { if (e.pointerId === id) { id = null; set(0, 0) } })
    return pad
  }
}

export function showError(app: HTMLElement, title: string, detail: string) {
  app.replaceChildren(el('div', { class: 'failure', role: 'alert' },
    el('h1', {}, title), el('p', {}, detail),
    el('button', { class: 'primary', onclick: () => location.reload() }, 'Try again')))
}
