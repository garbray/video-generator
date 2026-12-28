import { NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer, type Camera } from 'three'

type Tick = (dt: number) => void

/** Owns the canvas, the camera and the render loop. Draws only when something changed. */
export class Stage {
  readonly renderer: WebGLRenderer
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(60, 1, 0.05, 200)
  mode: 'walk' | 'plan' = 'walk'
  quality: 'high' | 'low' = 'high'
  /** Replaces the normal draw, e.g. while comparing two layouts. */
  draw: (() => void) | null = null
  /** Camera used instead of the walking one, e.g. in the floor plan. */
  planCamera: Camera | null = null
  onQuality: () => void = () => {}

  private ticks: Tick[] = []
  private resizes: (() => void)[] = []
  private dirty = true
  private last = 0
  private slow = { time: 0, frames: 0 }
  private drewLast = false

  constructor(readonly canvas: HTMLCanvasElement, readonly phone: boolean) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.toneMapping = NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.camera.rotation.order = 'YXZ'
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!)
    this.resize()
  }

  get activeCamera(): Camera { return this.planCamera ?? this.camera }
  get size() { return { width: this.canvas.clientWidth, height: this.canvas.clientHeight } }

  invalidate() { this.dirty = true }
  /** Call after anything that casts a shadow moved. */
  invalidateShadows() {
    this.renderer.shadowMap.needsUpdate = true
    this.dirty = true
  }
  onFrame(tick: Tick) { this.ticks.push(tick) }
  onResize(run: () => void) { this.resizes.push(run) }

  start() {
    this.renderer.setAnimationLoop(now => {
      const gap = this.last ? (now - this.last) / 1000 : 0
      this.last = now
      // A long gap means a hidden tab or a slow frame: move at most a quarter second.
      const dt = Math.min(gap, 0.25)
      for (const tick of this.ticks) tick(dt)
      if (this.drewLast) this.watchSpeed(gap)
      this.drewLast = this.dirty
      if (this.dirty) this.render()
    })
  }

  render() {
    this.dirty = false
    if (this.draw) this.draw()
    else this.renderer.render(this.scene, this.activeCamera)
  }

  /** A still at the given width, in the current view's proportions. */
  async snapshot(width: number): Promise<Blob> {
    const { width: w, height: h } = this.size
    const ratio = this.renderer.getPixelRatio()
    const most = this.renderer.capabilities.maxTextureSize
    const to = Math.min(width, most, Math.floor((most * w) / h))
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(to, Math.round((to * h) / w), false)
    this.render()
    try {
      return await new Promise<Blob>((done, fail) =>
        this.canvas.toBlob(b => (b ? done(b) : fail(new Error('No image'))), 'image/jpeg', 0.94))
    } finally {
      this.renderer.setPixelRatio(ratio)
      this.resize()
    }
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas.parentElement!
    if (!width || !height) return
    const most = this.quality === 'low' ? 1 : this.phone ? 1.5 : 2
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, most))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    for (const run of this.resizes) run()
    this.render()
  }

  /** Drops to low quality after two seconds of drawing slower than 28 ms a frame. */
  private watchSpeed(gap: number) {
    if (this.quality === 'low' || gap > 1) return
    this.slow.time += gap
    this.slow.frames++
    if (this.slow.time < 2) return
    const mean = this.slow.time / this.slow.frames
    this.slow = { time: 0, frames: 0 }
    if (mean < 0.028) return
    this.quality = 'low'
    this.onQuality()
    this.resize()
  }
}
