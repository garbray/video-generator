import { expect, test, type Page } from '@playwright/test'
import { openTour, place, where } from './helpers'

const mode = (page: Page) => page.evaluate(() => window.__tour!.stage.mode)

async function openPlan(page: Page) {
  await openTour(page)
  await page.locator('.map-box').click()
  await expect.poll(() => mode(page)).toBe('plan')
}

/** How far the flat's corners reach on screen, in normalised device coordinates. */
const reach = (page: Page) =>
  page.evaluate(() => {
    const { stage, plan } = window.__tour!
    stage.render()
    const camera = stage.activeCamera
    const P = stage.camera.position.constructor as new (x: number, y: number, z: number) => typeof stage.camera.position
    const points = plan.rooms.flatMap(r => r.polygon).flatMap(([x, z]) => [new P(x, 0, z), new P(x, 1.2, z)])
    return Math.max(...points.map(p => { const v = p.clone().project(camera); return Math.max(Math.abs(v.x), Math.abs(v.y)) }))
  })

test('minimap click opens the plan, with each room named and measured', async ({ page }) => {
  await openPlan(page)
  await expect(page.getByRole('button', { name: 'Bathroom, 8.3 m²' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Living room, \d+\.\d m²$/ })).toBeVisible()
  expect(await page.evaluate(() => window.__tour!.stage.activeCamera.type)).toBe('OrthographicCamera')
})

test('clicking a label walks into that room', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'Bathroom, 8.3 m²' }).click()
  await expect.poll(() => mode(page)).toBe('walk')
  expect((await where(page)).room).toBe('bathroom')
  await expect(page.getByTestId('room-name')).toHaveText('Bathroom')
})

test('tilted view orbits by dragging and hides labels', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'Tilted' }).click()
  await expect(page.getByRole('button', { name: 'Bathroom, 8.3 m²' })).toBeHidden()
  expect(await page.evaluate(() => window.__tour!.stage.activeCamera.type)).toBe('PerspectiveCamera')
  const before = await page.evaluate(() => window.__tour!.planView!.orbit)
  await page.mouse.move(640, 400)
  await page.mouse.down()
  await page.mouse.move(800, 400, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.__tour!.planView!.orbit)).not.toBeCloseTo(before, 2)
  expect(await mode(page)).toBe('plan')
  await page.getByRole('button', { name: 'Top' }).click()
  await expect(page.getByRole('button', { name: 'Bathroom, 8.3 m²' })).toBeVisible()
})

test("the visitor's pin matches where they stand", async ({ page }) => {
  await openTour(page)
  await place(page, 2.2, 1.4)
  await page.locator('.map-box').click()
  const pin = await page.evaluate(() => window.__tour!.planView!.pin.position.toArray())
  expect(pin[0]).toBeCloseTo(2.2, 3)
  expect(pin[2]).toBeCloseTo(1.4, 3)
})

test('back to walking restores the place, the ceiling and the sun', async ({ page }) => {
  await openTour(page)
  await place(page, 2.2, 1.4, 0.7)
  const before = await where(page)
  const sky = () => page.evaluate(() => {
    const { scene } = window.__tour!.stage
    const clipped = scene.getObjectsByProperty('isMesh', true).some(m => ((m as any).material.clippingPlanes ?? []).length > 0)
    const sun = scene.getObjectsByProperty('isDirectionalLight', true)[0]
    return { clipped, sun: sun.visible }
  })
  const lit = await sky()
  await page.locator('.map-box').click()
  expect(await sky()).toEqual({ clipped: true, sun: false })
  await page.getByRole('button', { name: 'Back to walking' }).click()
  await expect.poll(() => mode(page)).toBe('walk')
  expect(await where(page)).toEqual(before)
  expect(await sky()).toEqual(lit)
  expect(await page.evaluate(() => window.__tour!.stage.activeCamera === window.__tour!.stage.camera)).toBe(true)
})

test('keys do not walk while the plan is open, and Esc goes back', async ({ page }) => {
  await openPlan(page)
  const before = await where(page)
  await page.keyboard.down('w')
  await page.waitForTimeout(500)
  await page.keyboard.up('w')
  expect(await where(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect.poll(() => mode(page)).toBe('walk')
})

test('Redesign drags work from the top view', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'Redesign' }).click()
  const side = await page.evaluate(() => window.__tour!.app!.design.items.find(i => i.id === 'side')!)
  const px = (x: number, z: number) => page.evaluate(([x, z]) => {
    const { stage } = window.__tour!
    const P = stage.camera.position.constructor as new (x: number, y: number, z: number) => typeof stage.camera.position
    const v = new P(x, 0.5, z).project(stage.activeCamera)
    const r = stage.canvas.getBoundingClientRect()
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }, [x, z])
  const from = await px(side.x, side.z)
  const to = await px(side.x, side.z - 0.45)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.__tour!.app!.design.items.find(i => i.id === 'side')!.z)).toBeLessThan(side.z - 0.3)
})

for (const [width, height] of [[1280, 800], [390, 844]] as const)
  test(`the whole flat fits at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openPlan(page)
    expect(await reach(page)).toBeLessThan(1)
    await page.getByRole('button', { name: 'Tilted' }).click()
    expect(await reach(page)).toBeLessThan(1)
  })

test('pictures hidden in the top view cannot be grabbed', async ({ page }) => {
  await openPlan(page)
  await page.getByRole('button', { name: 'Redesign' }).click()
  // The middle of the picture's frame, which is right under the camera's line of sight
  const at = await page.evaluate(() => {
    const { stage, furniture } = window.__tour!
    const art = furniture!.objectFor('art-living')!
    art.updateWorldMatrix(true, true)
    const P = stage.camera.position.constructor as new (x: number, y: number, z: number) => typeof stage.camera.position
    const sum = new P(0, 0, 0)
    let n = 0
    art.traverse(o => {
      const mesh = o as any
      if (!mesh.isMesh || mesh.userData.shadow) return
      mesh.geometry.computeBoundingBox()
      sum.add(mesh.geometry.boundingBox.getCenter(new P(0, 0, 0)).applyMatrix4(mesh.matrixWorld))
      n++
    })
    const v = sum.multiplyScalar(1 / n).project(stage.activeCamera)
    return { x: v.x, y: v.y }
  })
  // While visible it is what a press there picks, so the test aims at it
  await page.evaluate(() => window.__tour!.furniture!.setWallVisible(true))
  expect(await page.evaluate(at => window.__tour!.furniture!.pick(at), at)).toBe('art-living')
  await page.evaluate(() => window.__tour!.furniture!.setWallVisible(false))
  expect(await page.evaluate(at => window.__tour!.furniture!.pick(at), at)).not.toBe('art-living')
})
