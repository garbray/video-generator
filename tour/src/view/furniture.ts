import {
  BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, SRGBColorSpace, TextureLoader, Vector2,
  type Material, type MeshStandardMaterial, type Object3D, type Texture,
} from 'three'
import { SHADOW_MARGIN, type Catalog, type Piece } from '../catalog'
import type { Design, Item } from '../design/schema'
import { roomAt } from '../plan/geometry2d'
import type { Plan } from '../plan/schema'
import { gltfLoader } from './building'
import type { LightingRig } from './lighting'
import type { Stage } from './stage'

const RAD = Math.PI / 180
/** Just above a rug (12 mm), so a piece standing on one still shows its shadow. */
const SHADOW_HEIGHT = 0.014

/** Whether an object and everything above it is visible. */
function shown(o: Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false
  return true
}

interface Placed { item: Item; piece: Piece; object: Object3D; room: string | null }

/** The furniture of one layout. Models load once and are reused; changing a layout only touches what differs. */
export class FurnitureView {
  readonly group = new Group()
  /** Told the id of a piece whose model could not be loaded. */
  onError: (pieceId: string) => void = () => {}
  private models = new Map<string, Promise<Object3D>>()
  private shadows = new Map<string, Promise<Texture>>()
  /** One shadow plane geometry and material per piece, shared by every copy of it. */
  private planes = new Map<string, Promise<{ geometry: PlaneGeometry; material: MeshBasicMaterial }>>()
  private placed = new Map<string, Placed>()
  /** Materials copied per room, so each piece shows its own room's light. */
  private roomMaterials = new Map<string, { material: MeshStandardMaterial; room: string | null }>()
  private turn = 0
  private outline: LineLoop | null = null
  private wallVisible = true

  /** `share`: another view whose loaded models and shadows this one reuses, e.g. the second side of a comparison. */
  constructor(
    private stage: Stage, private rig: LightingRig | null, private plan: Plan, private cat: Catalog, private url: (path: string) => string,
    share?: FurnitureView,
  ) {
    if (share) {
      this.models = share.models
      this.shadows = share.shadows
      this.planes = share.planes
    }
  }

  objectFor(itemId: string): Object3D | null { return this.placed.get(itemId)?.object ?? null }

  /** Starts loading a layout's models without showing them. */
  preload(d: Design) {
    for (const i of d.items) {
      const piece = this.cat.get(i.piece)
      if (piece) this.model(piece).catch(() => {})
    }
  }

  async show(d: Design): Promise<void> {
    const turn = ++this.turn
    const pieces = new Map(d.items.flatMap(i => {
      const p = this.cat.get(i.piece)
      return p ? [[p.id, p] as const] : []
    }))
    const loaded = new Map<string, Object3D>()
    await Promise.all([...pieces.values()].map(async p => {
      try {
        const [model] = await Promise.all([this.model(p), p.shadow ? this.shadow(p) : null])
        loaded.set(p.id, model)
      } catch {
        this.onError(p.id)
      }
    }))
    // A later call has taken over
    if (turn !== this.turn) return
    const wanted = new Set(d.items.map(i => i.id))
    for (const [id, placed] of this.placed)
      if (!wanted.has(id) || d.items.find(i => i.id === id)!.piece !== placed.piece.id) this.remove(id)
    for (const item of d.items) {
      const piece = pieces.get(item.piece)
      const model = piece && loaded.get(piece.id)
      if (!piece || !model) continue
      let placed = this.placed.get(item.id)
      if (!placed) {
        const object = model.clone(true)
        object.userData = { itemId: item.id, piece: piece.id }
        if (piece.shadow) object.add(await this.shadowPlane(piece))
        if (turn !== this.turn) return
        object.visible = piece.mount !== 'wall' || this.wallVisible
        placed = { item, piece, object, room: null }
        this.placed.set(item.id, placed)
        this.group.add(object)
      }
      placed.item = item
      this.pose(placed, item)
    }
    this.stage.invalidateShadows()
  }

  /** The id of the piece under a point on screen (normalised device coordinates), or null. */
  pick(ndc: { x: number; y: number }): string | null {
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(ndc.x, ndc.y), this.stage.activeCamera)
    for (const hit of ray.intersectObject(this.group, true)) {
      // Raycasting ignores visibility; a hidden picture is not there to grab
      if (hit.object.userData.shadow || !shown(hit.object)) continue
      let o: Object3D | null = hit.object
      while (o && o.userData.itemId === undefined) o = o.parent
      if (o) return o.userData.itemId as string
    }
    return null
  }

  /** Shows a piece at a trial pose, tinted when it may not go there; null puts it back. */
  setGhost(itemId: string, pose: Item | null, ok: boolean) {
    const placed = this.placed.get(itemId)
    if (!placed) return
    this.pose(placed, pose ?? placed.item)
    placed.object.traverse(o => {
      if (!(o instanceof Mesh) || o.userData.shadow) return
      if (!pose) {
        if (o.userData.solid) o.material = o.userData.solid
        delete o.userData.solid
        return
      }
      o.userData.solid ??= o.material
      // Made once per mesh and reused for every move of the drag
      const ghosts = (o.userData.ghosts ??= {}) as Record<'ok' | 'bad', MeshStandardMaterial>
      const which = ok ? 'ok' : 'bad'
      if (!ghosts[which]) {
        const ghost = (o.userData.solid as MeshStandardMaterial).clone()
        ghost.transparent = true
        ghost.opacity = 0.8
        if (!ok) ghost.emissive.set('#b3261e').multiplyScalar(0.45)
        ghosts[which] = ghost
      }
      o.material = ghosts[which]
    })
    this.stage.invalidateShadows()
  }

  /** Shows or hides pictures and other wall pieces, e.g. hidden in the top-down plan. */
  setWallVisible(visible: boolean) {
    this.wallVisible = visible
    for (const { piece, object } of this.placed.values()) if (piece.mount === 'wall') object.visible = visible
    this.stage.invalidate()
  }

  /** Outlines the chosen piece's footprint (or, on a wall, its face); null clears it. */
  setSelected(itemId: string | null) {
    if (this.outline) {
      this.outline.removeFromParent()
      this.outline.geometry.dispose()
      ;(this.outline.material as LineBasicMaterial).dispose()
      this.outline = null
    }
    const placed = itemId ? this.placed.get(itemId) : undefined
    if (placed) {
      const { w, d, h } = placed.piece.size
      const m = 0.04
      const wall = placed.piece.mount === 'wall'
      const ring = wall
        ? [[-w / 2 - m, -h / 2 - m, 0.01], [w / 2 + m, -h / 2 - m, 0.01], [w / 2 + m, h / 2 + m, 0.01], [-w / 2 - m, h / 2 + m, 0.01]]
        : [[-w / 2 - m, 0.02, -d / 2 - m], [w / 2 + m, 0.02, -d / 2 - m], [w / 2 + m, 0.02, d / 2 + m], [-w / 2 - m, 0.02, d / 2 + m]]
      const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(ring.flat(), 3))
      const line = new LineLoop(geometry, new LineBasicMaterial({ color: '#3d6fd8', depthTest: false, toneMapped: false }))
      line.renderOrder = 3
      line.userData.shadow = true
      // A wall piece's anchor is its back, at the wall
      if (wall) line.position.z = d
      placed.object.add(line)
      this.outline = line
    }
    this.stage.invalidate()
  }

  /** Points every piece's materials at the current panoramas, after the light changed. */
  applyLight() {
    for (const { material, room } of this.roomMaterials.values()) {
      material.envMap = room && this.rig ? this.rig.envFor(room) : null
      material.needsUpdate = true
    }
    this.stage.invalidate()
  }

  private pose(placed: Placed, at: Item) {
    const { object, piece } = placed
    object.position.set(at.x, piece.mount === 'wall' ? at.y ?? 1.5 : 0, at.z)
    object.rotation.set(0, at.rot * RAD, 0)
    const room = roomAt(this.plan, at.x, at.z) ?? roomAt(this.plan, at.x + Math.sin(at.rot * RAD) * 0.1, at.z + Math.cos(at.rot * RAD) * 0.1)
    if (room !== placed.room) {
      placed.room = room
      object.traverse(o => {
        if (o instanceof Mesh && !o.userData.shadow) o.material = this.inRoom(o.userData.source ??= o.material, room)
      })
    }
  }

  private inRoom(source: Material, room: string | null): Material {
    const key = `${source.uuid}|${room}`
    let found = this.roomMaterials.get(key)
    if (!found) {
      const material = (source as MeshStandardMaterial).clone()
      material.envMap = room && this.rig ? this.rig.envFor(room) : null
      found = { material, room }
      this.roomMaterials.set(key, found)
    }
    return found.material
  }

  private remove(id: string) {
    const placed = this.placed.get(id)!
    this.group.remove(placed.object)
    this.placed.delete(id)
  }

  private model(piece: Piece): Promise<Object3D> {
    let found = this.models.get(piece.id)
    if (!found) {
      found = gltfLoader.loadAsync(this.url(piece.model)).then(({ scene }) => {
        scene.traverse(o => {
          if (o instanceof Mesh) o.castShadow = o.receiveShadow = true
        })
        return scene
      })
      this.models.set(piece.id, found)
      // A failed download may be tried again
      found.catch(() => this.models.delete(piece.id))
    }
    return found
  }

  private shadow(piece: Piece): Promise<Texture> {
    let found = this.shadows.get(piece.id)
    if (!found) {
      found = new TextureLoader().loadAsync(this.url(piece.shadow!)).then(t => ((t.colorSpace = SRGBColorSpace), t))
      this.shadows.set(piece.id, found)
      found.catch(() => this.shadows.delete(piece.id))
    }
    return found
  }

  private async shadowPlane(piece: Piece): Promise<Mesh> {
    let parts = this.planes.get(piece.id)
    if (!parts) {
      parts = this.shadow(piece).then(map => ({
        geometry: new PlaneGeometry(piece.size.w + 2 * SHADOW_MARGIN, piece.size.d + 2 * SHADOW_MARGIN),
        material: new MeshBasicMaterial({ map, transparent: true, depthWrite: false, color: '#ffffff', toneMapped: false }),
      }))
      this.planes.set(piece.id, parts)
      parts.catch(() => this.planes.delete(piece.id))
    }
    const { geometry, material } = await parts
    const plane = new Mesh(geometry, material)
    plane.rotation.x = -Math.PI / 2
    plane.position.y = SHADOW_HEIGHT
    plane.renderOrder = 1
    plane.userData.shadow = true
    return plane
  }
}
