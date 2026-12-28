import type { Design } from './schema'

/** Undo and redo over whole layouts. A commit equal to the current layout adds no step. */
export class History {
  private past: Design[] = []
  private future: Design[] = []

  constructor(public current: Design) {}

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  commit(d: Design) {
    if (JSON.stringify(d) === JSON.stringify(this.current)) return
    this.past.push(this.current)
    this.future = []
    this.current = d
  }

  undo(): Design {
    const d = this.past.pop()
    if (d) {
      this.future.push(this.current)
      this.current = d
    }
    return this.current
  }

  redo(): Design {
    const d = this.future.pop()
    if (d) {
      this.past.push(this.current)
      this.current = d
    }
    return this.current
  }
}
