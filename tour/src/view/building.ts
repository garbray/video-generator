import {
  BufferAttribute, BufferGeometry, Group, Mesh, MeshStandardMaterial, RepeatWrapping, ShaderChunk, SRGBColorSpace, TextureLoader,
  MeshBasicMaterial, type Material, type Object3D, type Plane, type Texture,
} from 'three'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FINISHES } from '../shell/finishes'
import type { MaterialKey, MeshPart } from '../shell/mesh'
import { reflectionsOnly, type LightingRig } from './lighting'

type Surface = Mesh<BufferGeometry, MeshStandardMaterial>

export function toGeometry(part: MeshPart): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(part.positions, 3))
  g.setAttribute('normal', new BufferAttribute(part.normals, 3))
  g.setAttribute('uv', new BufferAttribute(part.uvs, 2))
  g.setIndex(new BufferAttribute(part.indices, 1))
  return g
}

export const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)

/** Surfaces shiny enough to show their room's panorama. */
const GLOSSY = new Set<MaterialKey>(['wood', 'tile', 'counter', 'ceramic', 'metal', 'black', 'cabinet', 'door', 'glass'])
/** Width of one texture repeat in metres; see public/textures/textures.json. */
const TEXTURED: Partial<Record<MaterialKey, number>> = { wood: 1.7, tile: 1.9 }

/** The empty flat. Each mesh is named after its part and knows its room and material key. */
export class Building {
  readonly group = new Group()
  private surfaces: Surface[] = []
  private core: Mesh[] = []
  private materials = new Map<string, MeshStandardMaterial>()

  /** Built in the browser from the plan; unlit. */
  static fromParts(parts: MeshPart[]): Building {
    const building = new Building()
    for (const part of parts) building.add(new Mesh(toGeometry(part)), part.name, part.material, part.room)
    return building
  }

  /** The same flat as baked by Blender, with lightmap coordinates. Glass comes from the plan. */
  static async fromBake(url: string, glass: MeshPart[]): Promise<Building> {
    const building = Building.fromParts(glass)
    const { scene } = await gltfLoader.loadAsync(url)
    const found: Mesh[] = []
    scene.updateMatrixWorld(true)
    scene.traverse((o: Object3D) => { if (o instanceof Mesh) found.push(o) })
    for (const mesh of found) {
      const [name, key, room] = (mesh.material as MeshStandardMaterial).name.split('|')
      const copy = new Mesh(mesh.geometry)
      copy.applyMatrix4(mesh.matrixWorld)
      building.add(copy, name, key as MaterialKey, room || null)
    }
    return building
  }

  get meshes(): Surface[] { return this.surfaces }

  private add(mesh: Mesh, name: string, key: MaterialKey, room: string | null) {
    mesh.name = name
    mesh.userData = { room, key }
    mesh.material = this.material(key, room)
    mesh.castShadow = mesh.receiveShadow = key !== 'glass'
    if (key === 'glass') mesh.renderOrder = 2
    this.surfaces.push(mesh as Surface)
    this.group.add(mesh)
  }

  /** Backing that stops hairline gaps between wall pieces from showing the sky. */
  addCore(parts: MeshPart[]) {
    const material = new MeshBasicMaterial({ color: '#77736c' })
    for (const part of parts) {
      const mesh = new Mesh(toGeometry(part), material)
      mesh.castShadow = true
      this.core.push(mesh)
      this.group.add(mesh)
    }
  }

  private material(key: MaterialKey, room: string | null): MeshStandardMaterial {
    const id = GLOSSY.has(key) ? `${key}|${room}` : key
    let material = this.materials.get(id)
    if (material) return material
    const { color, roughness, metalness = 0 } = FINISHES[key]
    material = new MeshStandardMaterial({ color, roughness, metalness, name: key })
    if (key === 'lamp') { material.emissive.set(color); material.emissiveIntensity = 0.9 }
    if (key === 'glass') Object.assign(material, { transparent: true, opacity: 0.05, depthWrite: false, side: 2 })
    else if (GLOSSY.has(key)) reflectionsOnly(material, ShaderChunk.lights_fragment_maps)
    material.userData = { key, room }
    this.materials.set(id, material)
    return material
  }

  async loadTextures(url: (path: string) => string, anisotropy: number) {
    const loader = new TextureLoader()
    await Promise.all(Object.entries(TEXTURED).map(async ([key, metres]) => {
      const [color, normal, rough] = await Promise.all(['color', 'normal', 'rough'].map(map => loader.loadAsync(url(`${key}-${map}.webp`))))
      for (const map of [color, normal, rough]) {
        map.wrapS = map.wrapT = RepeatWrapping
        map.repeat.setScalar(1 / metres)
        map.anisotropy = anisotropy
      }
      color.colorSpace = SRGBColorSpace
      for (const material of this.materials.values())
        if (material.userData.key === key) {
          Object.assign(material, { map: color, normalMap: normal, roughnessMap: rough, roughness: 1 })
          material.color.set('#ffffff')
          material.normalScale.setScalar(0.6)
          material.needsUpdate = true
        }
    }))
  }

  applyLight(rig: LightingRig, lightmap: Texture, intensity: number) {
    for (const material of this.materials.values()) {
      const { key, room } = material.userData
      if (key !== 'glass' && key !== 'lamp') Object.assign(material, { lightMap: lightmap, lightMapIntensity: intensity })
      if (GLOSSY.has(key) && room) material.envMap = rig.envFor(room)
      material.needsUpdate = true
    }
  }

  /** Cuts every surface off above a level plane (the floor plan view); null puts them back. */
  setCut(plane: Plane | null) {
    const planes = plane ? [plane] : []
    for (const material of [...this.materials.values(), ...this.core.map(m => m.material as Material)]) {
      material.clippingPlanes = planes
      material.needsUpdate = true
    }
  }

  setCeilingVisible(visible: boolean) {
    for (const mesh of this.core) mesh.visible = visible
    for (const mesh of this.meshes) if (mesh.userData.key === 'lamp') mesh.visible = visible
    for (const mesh of this.meshes) if (mesh.name.startsWith('ceiling:')) mesh.visible = visible
  }
}
