import type { Catalog } from '../catalog'
import type { Plan } from '../plan/schema'
import { checkDesign } from './placement'
import { parseDesign, type Design } from './schema'

/** A visitor's unpublished redesigns, one per tour and style, kept in the browser. */
export class DraftStore {
  constructor(private tourId: string, private storage: Storage | null = defaultStorage()) {}

  private name(key: string) { return `staged-tour:${this.tourId}:draft:${key}` }

  /** The saved draft for a style, or the published layout when there is none or it no longer fits. */
  load(key: string, published: Design, cat: Catalog, plan: Plan): Design {
    try {
      const text = this.storage?.getItem(this.name(key))
      if (!text) return published
      const d = parseDesign(JSON.parse(text))
      if (d.key !== key || d.items.some(i => !cat.has(i.piece)) || checkDesign(plan, cat, d).length) return published
      return d
    } catch {
      return published
    }
  }

  /** False when the browser would not keep it (private mode, storage full). */
  save(d: Design): boolean {
    try {
      if (!this.storage) return false
      this.storage.setItem(this.name(d.key), JSON.stringify(d))
      return true
    } catch {
      return false
    }
  }

  clear(key: string) {
    try { this.storage?.removeItem(this.name(key)) } catch { /* nothing kept, nothing to clear */ }
  }
}

function defaultStorage(): Storage | null {
  try { return globalThis.localStorage ?? null } catch { return null }
}
