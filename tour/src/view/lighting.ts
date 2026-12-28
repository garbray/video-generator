import {
  BackSide, CanvasTexture, Color, DirectionalLight, EquirectangularReflectionMapping, LinearFilter, Mesh, MeshBasicMaterial, PMREMGenerator,
  RepeatWrapping, SphereGeometry, SRGBColorSpace, TextureLoader, Vector3, type MeshStandardMaterial, type Texture,
} from 'three'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import type { Condition, Lighting } from '../lighting'
import type { Plan } from '../plan/schema'
import type { Stage } from './stage'

/** The shader line that adds ambient light from the panorama. Baked surfaces already have theirs. */
export const AMBIENT_FROM_PANORAMA = 'iblIrradiance += getIBLIrradiance( geometryNormal );'

/** Makes a baked material take only reflections from its panorama. */
export function reflectionsOnly(material: MeshStandardMaterial, chunk: string) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', chunk.replace(AMBIENT_FROM_PANORAMA, ''))
  }
  material.customProgramCacheKey = () => 'reflections-only'
}

/** Phones get the view at half size, a quarter of the memory. */
async function loadSky(url: string, small: boolean): Promise<Texture> {
  const texture = await new TextureLoader().loadAsync(url)
  if (!small) return texture
  const image = texture.image as HTMLImageElement
  const canvas = document.createElement('canvas')
  canvas.width = image.width / 2
  canvas.height = image.height / 2
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  texture.dispose()
  return new CanvasTexture(canvas)
}

interface Loaded { lightmap: Texture; sky: Texture; envs: Map<string, Texture> }

/** Owns the sun, the sky and the baked textures of each lighting condition. */
export class LightingRig {
  condition: Condition['id'] = 'day'
  /** Told when textures change: a new lightmap and its strength, and fresh panoramas. */
  onChange: (lightmap: Texture, intensity: number) => void = () => {}
  private sun = new DirectionalLight()
  private sky: Mesh<SphereGeometry, MeshBasicMaterial>
  private loaded = new Map<string, Promise<Loaded>>()
  private current: Loaded | null = null
  private pmrem: PMREMGenerator
  private sunWanted = true
  private room: string | null = null
  private turn = 0

  constructor(private stage: Stage, private plan: Plan, private lighting: Lighting, private url: (path: string) => string) {
    this.pmrem = new PMREMGenerator(stage.renderer)
    this.sky = new Mesh(new SphereGeometry(100, 48, 24), new MeshBasicMaterial({ side: BackSide, depthWrite: false }))
    this.sky.renderOrder = -1
    this.sky.frustumCulled = false
    this.sky.onBeforeRender = (_r, _s, camera) => {
      this.sky.position.setFromMatrixPosition(camera.matrixWorld)
      this.sky.updateMatrixWorld()
      this.sky.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, this.sky.matrixWorld)
    }
    this.sun.castShadow = true
    this.sun.shadow.normalBias = 0.015
    this.sun.shadow.bias = -0.0002
    this.sun.shadow.radius = 2.5
    this.sizeShadow()
    stage.scene.add(this.sky, this.sun, this.sun.target)
  }

  get conditions() { return this.lighting.conditions.map(({ id, label }) => ({ id, label })) }
  envFor(roomId: string): Texture | null { return this.current?.envs.get(roomId) ?? null }

  sizeShadow() {
    const size = this.stage.quality === 'low' ? 1024 : this.stage.phone ? 2048 : 4096
    this.sun.shadow.mapSize.set(size, size)
    this.sun.shadow.map?.dispose()
    this.sun.shadow.map = null
    this.stage.invalidateShadows()
  }

  setSunVisible(visible: boolean) {
    this.sunWanted = visible
    this.sky.visible = visible
    this.sun.visible = visible && this.active.sun !== null
    this.stage.invalidateShadows()
  }

  private exposureFor(room: string | null) {
    const c = this.active
    return c.exposure * (room ? c.roomExposure[room] ?? 1 : 1)
  }

  /** Eases exposure toward the room the viewer is in, like eyes adjusting. True while it changes. */
  adapt(room: string | null, dt: number): boolean {
    this.room = room ?? this.room
    const renderer = this.stage.renderer
    const target = this.exposureFor(this.room)
    const gap = target - renderer.toneMappingExposure
    if (Math.abs(gap) < 1e-4) return false
    renderer.toneMappingExposure = Math.abs(gap) < 2e-3 ? target : renderer.toneMappingExposure + gap * (1 - Math.exp(-dt / 0.35))
    return true
  }

  private get active(): Condition { return this.lighting.conditions.find(c => c.id === this.condition)! }

  async setCondition(id: Condition['id']): Promise<void> {
    const condition = this.lighting.conditions.find(c => c.id === id)
    if (!condition) return
    const turn = ++this.turn
    let pending = this.loaded.get(id)
    if (!pending) {
      pending = this.load(condition)
      this.loaded.set(id, pending)
      // A failed download may be tried again
      pending.catch(() => this.loaded.delete(id))
    }
    const loaded = await pending
    if (turn !== this.turn) return
    this.condition = id
    this.current = loaded
    this.sky.material.map = loaded.sky
    this.sky.material.color.setScalar(condition.skyScale)
    this.sky.material.needsUpdate = true
    this.stage.renderer.toneMappingExposure = this.exposureFor(this.room)
    this.sun.visible = this.sunWanted && condition.sun !== null
    if (condition.sun) {
      this.sun.color = new Color(condition.sun.color)
      this.sun.intensity = condition.sun.intensity
      this.aim(new Vector3(...condition.sun.direction))
    }
    // Blender's diffuse bake is light divided by pi; three.js divides by pi itself.
    this.onChange(loaded.lightmap, condition.lightmapScale * Math.PI)
    this.stage.invalidateShadows()
  }

  private async load(c: Condition): Promise<Loaded> {
    const images = new TextureLoader()
    const hdr = new HDRLoader()
    const [lightmap, sky, ...envs] = await Promise.all([
      images.loadAsync(this.url(c.lightmap)),
      loadSky(this.url(c.sky), this.stage.phone),
      ...Object.entries(c.envs).map(async ([room, path]) => {
        const image = await hdr.loadAsync(this.url(path))
        image.mapping = EquirectangularReflectionMapping
        const { texture } = this.pmrem.fromEquirectangular(image)
        image.dispose()
        return [room, texture] as const
      }),
    ])
    lightmap.channel = 1
    lightmap.flipY = false
    lightmap.colorSpace = SRGBColorSpace
    lightmap.generateMipmaps = false
    lightmap.minFilter = LinearFilter
    sky.colorSpace = SRGBColorSpace
    // A sphere's texture runs the other way round when seen from inside.
    sky.wrapS = RepeatWrapping
    sky.repeat.x = -1
    return { lightmap, sky, envs: new Map(envs) }
  }

  /** Points the sun and fits its shadow tightly around the flat. */
  private aim(direction: Vector3) {
    const corners = this.plan.walls.flatMap(w => [w.a, w.b]).flatMap(([x, z]) => [new Vector3(x, -0.1, z), new Vector3(x, this.plan.ceiling + 0.1, z)])
    const centre = corners.reduce((sum, c) => sum.add(c), new Vector3()).divideScalar(corners.length)
    this.sun.target.position.copy(centre)
    this.sun.position.copy(centre).addScaledVector(direction, 20)
    this.sun.updateMatrixWorld()
    this.sun.target.updateMatrixWorld()
    const camera = this.sun.shadow.camera
    camera.position.copy(this.sun.position)
    camera.lookAt(centre)
    camera.updateMatrixWorld()
    const seen = corners.map(c => c.applyMatrix4(camera.matrixWorldInverse.copy(camera.matrixWorld).invert()))
    const of = (pick: (v: Vector3) => number) => seen.map(pick)
    const margin = 0.3
    camera.left = Math.min(...of(v => v.x)) - margin
    camera.right = Math.max(...of(v => v.x)) + margin
    camera.bottom = Math.min(...of(v => v.y)) - margin
    camera.top = Math.max(...of(v => v.y)) + margin
    camera.near = Math.max(0.1, -Math.max(...of(v => v.z)) - margin)
    camera.far = -Math.min(...of(v => v.z)) + margin
    camera.updateProjectionMatrix()
  }
}
