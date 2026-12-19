import type { Move } from './player'

const KEYS: Record<string, [axis: 'x' | 'y' | 'turn', sign: number]> = {
  KeyW: ['y', 1], ArrowUp: ['y', 1], KeyS: ['y', -1], ArrowDown: ['y', -1],
  KeyD: ['x', 1], ArrowRight: ['x', 1], KeyA: ['x', -1], ArrowLeft: ['x', -1],
  KeyQ: ['turn', 1], KeyE: ['turn', -1],
}
const CLICK_SLOP = 6

/** A pointer grab that takes over from looking around, e.g. dragging a sofa. */
export interface Grab { move(ndc: Ndc): void; drop(): void; cancel(): void }
export interface Ndc { x: number; y: number }

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable)

/** Turns keys, mouse, touch and the joystick into movement and look events. */
export class Input {
  onLook: (dx: number, dy: number) => void = () => {}
  onTap: (at: Ndc) => void = () => {}
  onZoom: (factor: number) => void = () => {}
  /** Return a grab to claim the pointer. */
  onPress: (at: Ndc) => Grab | null = () => null
  /** False while keys belong to something else, e.g. nudging furniture. */
  walkKeys = true
  joystick = { x: 0, y: 0 }

  private held = new Set<string>()
  private pointers = new Map<number, { x: number; y: number }>()
  private press: { id: number; x: number; y: number; moved: boolean; grab: Grab | null } | null = null
  private pinch = 0
  private off = new AbortController()

  constructor(private canvas: HTMLCanvasElement) {
    const on = (target: EventTarget, type: string, run: (e: any) => void, options: AddEventListenerOptions = {}) =>
      target.addEventListener(type, run, { ...options, signal: this.off.signal })
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || !this.walkKeys) return
      if (e.code.startsWith('Arrow') && KEYS[e.code]) e.preventDefault()
      this.held.add(e.code)
    })
    on(window, 'keyup', (e: KeyboardEvent) => this.held.delete(e.code))
    on(window, 'blur', () => this.clear())
    on(document, 'visibilitychange', () => document.hidden && this.clear())

    on(canvas, 'pointerdown', this.down)
    on(canvas, 'pointermove', this.move_)
    on(canvas, 'pointerup', this.up)
    on(canvas, 'pointercancel', this.lost)
    on(canvas, 'lostpointercapture', this.lost)
    on(canvas, 'wheel', (e: WheelEvent) => {
      e.preventDefault()
      this.onZoom(Math.exp(Math.max(-0.3, Math.min(0.3, e.deltaY * (e.deltaMode === 1 ? 0.03 : 0.0012)))))
    }, { passive: false })
  }

  get move(): Move {
    const move: Move = { x: 0, y: 0, turn: 0, run: this.held.has('ShiftLeft') || this.held.has('ShiftRight') }
    for (const code of this.held) {
      const key = KEYS[code]
      if (key) move[key[0]] = Math.max(-1, Math.min(1, move[key[0]] + key[1]))
    }
    move.x += this.joystick.x
    move.y += this.joystick.y
    return move
  }

  clear() {
    this.held.clear()
    this.joystick = { x: 0, y: 0 }
    this.cancelGrab()
  }

  /** Abandons a drag in progress. Returns false when there was none. */
  cancelGrab(): boolean {
    const grab = this.press?.grab
    if (this.press) this.press.grab = null
    this.press = null
    grab?.cancel()
    return !!grab
  }

  dispose() { this.off.abort() }

  private ndc(e: PointerEvent): Ndc {
    const r = this.canvas.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.top) / r.height) * 2 }
  }

  private spread() {
    const [a, b] = [...this.pointers.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  private down = (e: PointerEvent) => {
    if (e.button !== 0) return
    this.canvas.focus({ preventScroll: true })
    this.canvas.setPointerCapture(e.pointerId)
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (this.pointers.size === 1) {
      this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, grab: this.onPress(this.ndc(e)) }
    } else {
      // A second finger means pinch, not drag.
      this.cancelGrab()
      this.pinch = this.spread()
    }
  }

  private move_ = (e: PointerEvent) => {
    const at = this.pointers.get(e.pointerId)
    if (!at) return
    const [dx, dy] = [e.clientX - at.x, e.clientY - at.y]
    Object.assign(at, { x: e.clientX, y: e.clientY })
    if (this.pointers.size === 2) {
      const now = this.spread()
      if (this.pinch && now) this.onZoom(this.pinch / now)
      this.pinch = now
      return
    }
    const press = this.press
    if (press?.id !== e.pointerId) return
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < CLICK_SLOP) return
    press.moved = true
    if (press.grab) press.grab.move(this.ndc(e))
    else this.onLook(dx, dy)
  }

  private up = (e: PointerEvent) => {
    const press = this.press
    if (!this.pointers.delete(e.pointerId) || press?.id !== e.pointerId) return
    this.press = null
    if (press.grab) press.moved ? press.grab.drop() : press.grab.cancel()
    if (!press.moved) this.onTap(this.ndc(e))
  }

  private lost = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId)
    if (this.press?.id === e.pointerId) this.cancelGrab()
  }
}
