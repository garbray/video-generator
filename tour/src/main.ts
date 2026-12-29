import { DirectionalLight, HemisphereLight, Plane, Raycaster, Vector2, Vector3 } from 'three'
import { App } from './app'
import { parseCatalog, type Piece } from './catalog'
import { parseDesign } from './design/schema'
import { DraftStore } from './design/store'
import { buildCore, buildShell } from './shell/buildShell'
import type { Plan } from './plan/schema'
import { parseLighting } from './lighting'
import { fetchJson, loadTour, type Tour } from './tour'
import { Chrome, showError } from './ui/chrome'
import { Redesign } from './ui/redesign'
import { el, icon, save } from './ui/dom'
import './ui/style.css'
import { Building } from './view/building'
import { Compare } from './view/compare'
import { FurnitureView } from './view/furniture'
import { Input, type Ndc } from './view/input'
import { LightingRig } from './view/lighting'
import { PlanView } from './view/planView'
import { Player } from './view/player'
import { Stage } from './view/stage'

declare global {
  interface Window { __tour?: { stage: Stage; player: Player; plan: Plan; rig: LightingRig | null; app: App | null; furniture: FurnitureView | null; redesign: Redesign | null; planView: PlanView; compare: Compare | null } }
}

const FOV = { min: 35, max: 75 }
const root = document.querySelector<HTMLElement>('#app')!

async function main() {
  const loading = el('div', { class: 'loading', role: 'status' }, 'Opening the tour…')
  root.append(loading)
  if (!document.createElement('canvas').getContext('webgl2')) {
    showError(root, 'This browser cannot show the tour', 'It needs WebGL 2. Turn on hardware acceleration or open the link in another browser.')
    return
  }
  const { tour, plan, url } = await loadTour(new URLSearchParams(location.search).get('tour') ?? 'demo')

  const touch = matchMedia('(pointer: coarse)').matches
  const canvas = el('canvas', { tabindex: 0, 'aria-label': `3D walkthrough of ${plan.name}. Move with W A S D, drag to look around.` })
  root.prepend(el('div', { class: 'view' }, canvas))
  const stage = new Stage(canvas, touch)
  const { building, rig } = await openBuilding(stage, plan, tour, url)

  const player = new Player(plan)
  const input = new Input(canvas)
  const roomName = (id: string | null) => plan.rooms.find(r => r.id === id)?.name ?? ''
  const chrome = new Chrome(plan, {
    goTo: room => { planView.leave(); player.goTo(room); stage.invalidate() },
    walkTo: room => {
      planView.leave()
      if (!player.walkToRoom(room)) chrome.toast(`There is no clear way to the ${roomName(room).toLowerCase()}`)
    },
    photo: async () => {
      try {
        save(await stage.snapshot(3840), `${plan.name} - ${roomName(player.room)}.jpg`)
      } catch {
        chrome.toast('The photo could not be saved')
      }
    },
    joystick: (x, y) => (input.joystick = { x, y }),
  }, touch)
  root.append(chrome.root)

  const perPixel = () => ((stage.camera.fov * Math.PI) / 180 / stage.size.height) * (touch ? 1.6 : 1.1)
  input.onLook = (dx, dy) => {
    if (planView.isOpen) planView.look(dx)
    else player.look(dx * perPixel(), dy * perPixel())
    stage.invalidate()
  }
  input.onZoom = factor => {
    if (planView.isOpen) return planView.zoomBy(factor)
    stage.camera.fov = Math.max(FOV.min, Math.min(FOV.max, stage.camera.fov * factor))
    stage.camera.updateProjectionMatrix()
    stage.invalidate()
  }
  input.onTap = at => {
    if (compare?.isOpen || redesign?.tap(at) || planView.isOpen) return
    const p = floorPoint(stage, building, at)
    if (p) player.walkTo({ x: p.x, z: p.z })
  }
  if (rig) addLightSwitch(chrome, rig)
  chrome.photos(tour.photos.map(p => ({ room: p.room, url: url(p.url) })), () => player.room)
  const furnished = await furnish(stage, plan, tour, url, rig, player, chrome)
  const redesign = furnished && new Redesign(furnished.app, furnished.furniture, stage, player, input, chrome, furnished.thumb)
  input.onPress = at => redesign?.grab(at) ?? null
  const planView = new PlanView(stage, plan, building, rig, furnished?.furniture ?? null, player, chrome.root, room => {
    planView.leave()
    player.goTo(room)
    stage.invalidate()
  })
  const showPlan = chrome.planControls({
    open: () => planView.enter(),
    tilted: v => planView.setTilted(v),
    back: () => planView.leave(),
  })
  planView.onChange = open => {
    showPlan(open, planView.tilted)
    // Keys held on the way in or out would walk the visitor on their own
    input.clear()
  }
  const compare = furnished?.compare ?? null
  if (compare) {
    const button = chrome.button('compare', 'Compare', () => {
      planView.leave()
      redesign?.close()
      void compare.start(...compare.defaults())
    })
    chrome.topRight.prepend(button)
    compare.onChange = open => {
      chrome.root.classList.toggle('comparing', open)
      button.disabled = open
      input.clear()
      if (!open) canvas.focus({ preventScroll: true })
    }
  }
  const tilted = planView.setTilted.bind(planView)
  planView.setTilted = v => { tilted(v); showPlan(planView.isOpen, v) }
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || chrome.closeMenus() || redesign?.escape()) return
    if (compare?.isOpen) compare.stop()
    else if (planView.isOpen) planView.leave()
    else player.stop()
  })

  stage.onFrame(dt => {
    if (!planView.isOpen && !compare?.isOpen && player.update(dt, input.move)) stage.invalidate()
    if (rig?.adapt(player.room, dt)) stage.invalidate()
    player.apply(stage.camera)
    chrome.place(player.pos.x, player.pos.z, player.yaw, player.room)
    redesign?.frame()
    planView.frame()
  })

  player.goTo(plan.rooms.find(r => r.type === 'living')?.id ?? plan.rooms[0].id)
  if (import.meta.env.DEV) window.__tour = { stage, player, plan, rig, app: furnished?.app ?? null, furniture: furnished?.furniture ?? null, redesign, planView, compare }
  stage.start()
  loading.remove()
  root.dataset.ready = ''
}

/** The baked flat when there is one; otherwise the same geometry under a simple light. */
async function openBuilding(stage: Stage, plan: Plan, tour: Tour, url: (path: string) => string) {
  const parts = buildShell(plan)
  if (!tour.shell || !tour.lighting) {
    const building = Building.fromParts(parts)
    stage.scene.add(building.group)
    addPreviewLight(stage)
    return { building, rig: null }
  }
  const [building, lighting] = await Promise.all([
    Building.fromBake(url(tour.shell), parts.filter(p => p.material === 'glass')),
    fetchJson(url(tour.lighting)).then(parseLighting),
  ])
  building.addCore(buildCore(plan))
  const textures = building.loadTextures(path => new URL(`textures/${path}`, document.baseURI).href, stage.phone ? 4 : 8)
  const rig = new LightingRig(stage, plan, lighting, url)
  rig.onChange = (lightmap, intensity) => building.applyLight(rig, lightmap, intensity)
  stage.onQuality = () => rig.sizeShadow()
  await Promise.all([textures, rig.setCondition(lighting.defaultCondition)])
  stage.scene.add(building.group)
  return { building, rig }
}

/** The tour's styles: the first one is shown on opening, the rest load while the visitor looks around. */
async function furnish(stage: Stage, plan: Plan, tour: Tour, url: (path: string) => string, rig: LightingRig | null, player: Player, chrome: Chrome) {
  if (!tour.catalog || !tour.layouts.length) return null
  const catalogUrl = url(tour.catalog)
  const [cat, designs] = await Promise.all([
    fetchJson(catalogUrl).then(parseCatalog),
    Promise.all(tour.layouts.map(l => fetchJson(url(l.url)).then(parseDesign))),
  ])
  const pieceUrl = (path: string) => new URL(path, catalogUrl).href
  const furniture = new FurnitureView(stage, rig, plan, cat, pieceUrl)
  const missing = new Set<string>()
  furniture.onError = id => {
    if (missing.has(id)) return
    missing.add(id)
    chrome.toast(`The ${cat.get(id)?.label.toLowerCase() ?? 'piece'} could not be loaded`)
  }
  stage.scene.add(furniture.group)
  // The second side of a comparison, reusing the models already loaded
  const other = new FurnitureView(stage, rig, plan, cat, pieceUrl, furniture)
  if (rig) {
    const light = rig.onChange
    rig.onChange = (lightmap, intensity) => { light(lightmap, intensity); furniture.applyLight(); other.applyLight() }
  }
  const app = new App(stage, player, chrome, furniture, cat, plan, tour.layouts.map((l, i) => ({ key: l.key, label: l.label, design: designs[i] })), new DraftStore(tour.id))
  app.onStyle = chrome.styleSwitcher(tour.layouts.map(l => ({ ...l, thumb: l.thumb && url(l.thumb) })), key => { if (!compare.isOpen) void app.setStyle(key) })
  const compare = new Compare(stage, app, furniture, other, chrome.root)
  app.onStyle(app.styleKey)
  await app.setDesign(app.design)
  const rest = () => app.styles.slice(1).forEach(s => furniture.preload(s.design))
  'requestIdleCallback' in window ? requestIdleCallback(rest) : setTimeout(rest, 1000)
  return { app, furniture, compare, thumb: (p: Piece) => pieceUrl(p.thumb) }
}

/** One button that offers whichever light is not showing. */
function addLightSwitch(chrome: Chrome, rig: LightingRig) {
  if (rig.conditions.length < 2) return
  const next = () => rig.conditions.find(c => c.id !== rig.condition)!
  const button = chrome.button('sunset', next().label, async () => {
    button.disabled = true
    try {
      await rig.setCondition(next().id)
      const label = next().label
      button.replaceChildren(icon(rig.condition === 'day' ? 'sunset' : 'sun'))
      button.setAttribute('aria-label', label)
      button.title = label
    } catch {
      chrome.toast('That light could not be loaded. Try again.')
    } finally {
      button.disabled = false
    }
  })
  chrome.topRight.prepend(button)
}

/** Where a click meets the floor, unless a wall is in the way. */
function floorPoint(stage: Stage, building: Building, at: Ndc): Vector3 | null {
  const ray = new Raycaster()
  ray.setFromCamera(new Vector2(at.x, at.y), stage.activeCamera)
  const p = ray.ray.intersectPlane(new Plane(new Vector3(0, 1, 0)), new Vector3())
  if (!p) return null
  const hit = ray.intersectObjects(building.meshes.filter(m => m.visible))[0]
  return hit && hit.distance < ray.ray.origin.distanceTo(p) - 0.05 ? null : p
}

function addPreviewLight(stage: Stage) {
  const sun = new DirectionalLight('#fff2e0', 2.5)
  sun.position.set(-6, 8, -4)
  sun.target.position.set(4, 0, 3)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, far: 30 })
  sun.shadow.normalBias = 0.02
  stage.scene.add(new HemisphereLight('#f4f7ff', '#cdbfae', 2.4), sun, sun.target)
  stage.invalidateShadows()
}

main().catch(error => {
  console.error(error)
  showError(root, 'The tour could not be loaded', 'Check your connection and try again. If it keeps failing, the link may no longer be valid.')
})
