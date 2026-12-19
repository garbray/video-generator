import { BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { FINISHES } from '../shell/finishes'
import type { MaterialKey, MeshPart } from '../shell/mesh'

export function toGeometry(part: MeshPart): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(part.positions, 3))
  g.setAttribute('normal', new BufferAttribute(part.normals, 3))
  g.setAttribute('uv', new BufferAttribute(part.uvs, 2))
  g.setIndex(new BufferAttribute(part.indices, 1))
  return g
}

export function makeMaterial(key: MaterialKey): MeshStandardMaterial {
  const { color, roughness, metalness = 0 } = FINISHES[key]
  const material = new MeshStandardMaterial({ color, roughness, metalness, name: key })
  if (key === 'glass') Object.assign(material, { transparent: true, opacity: 0.06, depthWrite: false, side: 2 })
  return material
}

/** The empty flat. Each mesh is named after its part and knows its room and material key. */
export class Building {
  readonly group = new Group()

  constructor(parts: MeshPart[]) {
    const materials = new Map<MaterialKey, MeshStandardMaterial>()
    for (const part of parts) {
      if (!materials.has(part.material)) materials.set(part.material, makeMaterial(part.material))
      const mesh = new Mesh(toGeometry(part), materials.get(part.material)!)
      mesh.name = part.name
      mesh.userData = { room: part.room, key: part.material }
      mesh.castShadow = part.material !== 'glass'
      mesh.receiveShadow = part.material !== 'glass'
      this.group.add(mesh)
    }
  }

  get meshes(): Mesh<BufferGeometry, MeshStandardMaterial>[] {
    return this.group.children as Mesh<BufferGeometry, MeshStandardMaterial>[]
  }

  setCeilingVisible(visible: boolean) {
    for (const mesh of this.meshes) if (mesh.name.startsWith('ceiling:')) mesh.visible = visible
  }
}
