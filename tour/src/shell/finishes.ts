import type { MaterialKey } from './mesh'

/** Base look of each material. The bake uses the same colours, so bounced light has the right tint. */
export const FINISHES: Record<MaterialKey, { color: string; roughness: number; metalness?: number }> = {
  wall: { color: '#f3f1ed', roughness: 0.92 },
  ceiling: { color: '#f7f6f3', roughness: 0.95 },
  wood: { color: '#9c8164', roughness: 0.5 },
  tile: { color: '#ac9986', roughness: 0.35 },
  trim: { color: '#f4f2ee', roughness: 0.55 },
  door: { color: '#efece6', roughness: 0.5 },
  glass: { color: '#ffffff', roughness: 0 },
  cabinet: { color: '#e4e0d6', roughness: 0.5 },
  counter: { color: '#d9d6d0', roughness: 0.22 },
  ceramic: { color: '#f5f5f3', roughness: 0.1 },
  metal: { color: '#b9b6b0', roughness: 0.28, metalness: 1 },
  black: { color: '#17181a', roughness: 0.2 },
  lamp: { color: '#fff3e0', roughness: 0.6 },
  cut: { color: '#33363b', roughness: 1 },
}
