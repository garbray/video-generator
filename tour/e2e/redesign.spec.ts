import { expect, test, type Page } from '@playwright/test'
import { isFree } from '../src/nav/collide'
import { designObstacles } from '../src/design/placement'
import { planObstacles, roomAt } from '../src/plan/geometry2d'
import { openTour, place, where } from './helpers'

type Pose = { x: number; z: number; rot: number; piece: string; y?: number }

/** The current layout's item, or null when it is gone. */
const item = (page: Page, id: string) =>
  page.evaluate(id => window.__tour!.app!.design.items.find(i => i.id === id) ?? null, id) as Promise<Pose | null>
const undoable = (page: Page) => page.evaluate(() => window.__tour!.app!.history.canUndo)

/** Opens Redesign standing in the living room, looking across it. */
async function openRedesign(page: Page, at: [number, number, number, number] = [4.5, 0.5, (135 * Math.PI) / 180, -0.1]) {
  await openTour(page)
  await page.evaluate(([x, z, yaw, pitch]) => {
    const { player, stage } = window.__tour!
    player.stop()
    Object.assign(player, { pos: { x, z }, yaw, pitch })
    stage.invalidate()
  }, at)
  await page.getByRole('button', { name: 'Redesign' }).click()
  await expect(page.getByRole('dialog', { name: 'Redesign' })).toBeVisible()
}

/**
 * Where to press on a piece and where to let go so that its centre lands on `to`.
 * The grab keeps the offset between the piece and the floor under the pointer, so the drop point carries it too.
 */
const dragPoints = (page: Page, id: string, to: { x: number; z: number }) =>
  page.evaluate(([id, to]) => {
    const { stage, furniture, app } = window.__tour!
    const object = furniture!.objectFor(id)!
    const it = app!.design.items.find(i => i.id === id)!
    const size = app!.cat.get(it.piece)!.size
    const camera = stage.camera
    const rect = stage.canvas.getBoundingClientRect()
    const px = (v: { x: number; y: number }) => ({ x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height })
    const P = object.position.constructor as new (x: number, y: number, z: number) => typeof object.position
    // The middle of the top, which a standing visitor sees over the pieces around it
    const press = new P(it.x, size.h - 0.02, it.z).project(camera)
    // The floor under the press point
    const eye = camera.position
    const through = new P(press.x, press.y, 0.5).unproject(camera).sub(eye)
    const t = -eye.y / through.y
    const floor = { x: eye.x + through.x * t, z: eye.z + through.z * t }
    const drop = new P(floor.x + to.x - it.x, 0, floor.z + to.z - it.z).project(camera)
    return { from: px(press), to: px(drop) }
  }, [id, to] as const)

async function drag(page: Page, id: string, to: { x: number; z: number }, end: 'drop' | 'escape' | 'cancel' = 'drop') {
  const { from, to: at } = await dragPoints(page, id, to)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move((from.x + at.x) / 2, (from.y + at.y) / 2, { steps: 4 })
  await page.mouse.move(at.x, at.y, { steps: 4 })
  // The piece is following the pointer, so the drag really took hold of it
  await expect.poll(() => page.evaluate(id => {
    const it = window.__tour!.app!.design.items.find(i => i.id === id)!
    const p = window.__tour!.furniture!.objectFor(id)!.position
    return Math.hypot(p.x - it.x, p.z - it.z)
  }, id)).toBeGreaterThan(0.1)
  if (end === 'escape') await page.keyboard.press('Escape')
  if (end === 'cancel') await page.locator('canvas').dispatchEvent('pointercancel', { pointerId: 1 })
  await page.mouse.up()
}

async function select(page: Page, label: string) {
  await page.getByRole('tab', { name: 'In this room' }).click()
  await page.getByRole('button', { name: `Select ${label}` }).first().click()
  await expect(page.getByTestId('selected-name')).toHaveText(label)
}

test('drag moves a piece and undo puts it back', async ({ page }) => {
  await openRedesign(page)
  const before = (await item(page, 'side'))!
  await drag(page, 'side', { x: 1.25, z: 2.95 })
  await expect.poll(async () => (await item(page, 'side'))!.z).toBeLessThan(before.z - 0.2)
  expect(await undoable(page)).toBe(true)
  await page.getByRole('button', { name: 'Undo' }).click()
  expect(await item(page, 'side')).toEqual(before)
})

test('dropping in a doorway refuses with the reason', async ({ page }) => {
  await openRedesign(page)
  const before = await item(page, 'side')
  await drag(page, 'side', { x: 4.3, z: 4.1 })
  await expect(page.getByRole('status').filter({ hasText: 'Leave the doorway clear' })).toBeVisible()
  expect(await item(page, 'side')).toEqual(before)
  expect(await undoable(page)).toBe(false)
  // The piece is drawn back where it was
  const shown = await page.evaluate(() => window.__tour!.furniture!.objectFor('side')!.position.toArray())
  expect(shown[0]).toBeCloseTo(before!.x, 5)
  expect(shown[2]).toBeCloseTo(before!.z, 5)
})

test('cancelled drag restores the piece', async ({ page }) => {
  await openRedesign(page)
  const before = await item(page, 'side')
  for (const end of ['escape', 'cancel'] as const) {
    await drag(page, 'side', { x: 1.25, z: 2.95 }, end)
    expect(await item(page, 'side')).toEqual(before)
    const shown = await page.evaluate(() => window.__tour!.furniture!.objectFor('side')!.position.toArray())
    expect(shown[2]).toBeCloseTo(before!.z, 5)
  }
  expect(await undoable(page)).toBe(false)
  await expect(page.getByRole('dialog', { name: 'Redesign' })).toBeVisible()
})

test('rotate turns 15 degrees; an invalid turn is refused', async ({ page }) => {
  await openRedesign(page)
  await select(page, 'Inlaid coffee table')
  await page.getByRole('button', { name: 'Turn left' }).click()
  expect((await item(page, 'coffee'))!.rot).toBe(15)
  await page.getByRole('button', { name: 'Turn right' }).click()
  expect((await item(page, 'coffee'))!.rot).toBe(0)
  const cabinet = (await item(page, 'cabinet'))!
  await select(page, 'Slatted cabinet')
  await page.getByRole('button', { name: 'Turn left' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Keep the piece inside the room' })).toBeVisible()
  expect(await item(page, 'cabinet')).toEqual(cabinet)
})

test('swap keeps position and offers only the same category', async ({ page }) => {
  await openRedesign(page)
  const before = (await item(page, 'lounge'))!
  await select(page, 'Leather lounge chair')
  await page.getByRole('button', { name: 'Swap' }).click()
  const choices = page.getByRole('list', { name: 'Swap for' }).getByRole('button')
  await expect(choices).toHaveText(['Oak armchair'])
  await choices.first().click()
  expect(await item(page, 'lounge')).toEqual({ ...before, piece: 'arm-chair' })
  await expect.poll(() => page.evaluate(() => window.__tour!.furniture!.objectFor('lounge')?.userData.piece)).toBe('arm-chair')
})

test('remove, then undo', async ({ page }) => {
  await openRedesign(page)
  await select(page, 'Tall potted plant')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  expect(await item(page, 'plant')).toBeNull()
  await expect.poll(() => page.evaluate(() => window.__tour!.furniture!.objectFor('plant'))).toBeNull()
  await page.keyboard.press('Control+z')
  expect(await item(page, 'plant')).not.toBeNull()
  await page.keyboard.press('Control+Shift+z')
  expect(await item(page, 'plant')).toBeNull()
})

test('add places a free spot in the current room; a full room says so', async ({ page }) => {
  await openRedesign(page)
  await page.getByRole('tab', { name: 'Add' }).click()
  await page.getByRole('button', { name: 'Add Broad-leaf plant' }).click()
  const added = await page.evaluate(() => window.__tour!.app!.design.items.find(i => i.id.startsWith('plant-broad'))!)
  expect(added).toBeTruthy()
  const plan = await page.evaluate(() => window.__tour!.plan)
  expect(roomAt(plan, added.x, added.z)).toBe('living')
  await page.evaluate(() => { window.__tour!.player.goTo('hall'); window.__tour!.stage.invalidate() })
  const count = await page.evaluate(() => window.__tour!.app!.design.items.length)
  await page.getByRole('button', { name: 'Add Walnut bed' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'There is no free spot for the walnut bed in the hall' })).toBeVisible()
  expect(await page.evaluate(() => window.__tour!.app!.design.items.length)).toBe(count)
})

test('edits survive a reload and stay within their style', async ({ page }) => {
  await openRedesign(page)
  await select(page, 'Tall potted plant')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.reload()
  await expect(page.locator('#app[data-ready]')).toBeVisible({ timeout: 45_000 })
  expect(await item(page, 'plant')).toBeNull()
  await page.getByRole('button', { name: 'Minimalist' }).click()
  await expect.poll(() => page.evaluate(() => window.__tour!.app!.design.key)).toBe('minimalist')
  expect((await item(page, 'plant'))!.piece).toBe('plant-broad')
})

test('reset returns the published layout and can be undone', async ({ page }) => {
  await openRedesign(page)
  await select(page, 'Tall potted plant')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Reset' }).click()
  expect(await item(page, 'plant')).not.toBeNull()
  await page.getByRole('button', { name: 'Undo' }).click()
  expect(await item(page, 'plant')).toBeNull()
})

test('moving a piece onto the player frees the player', async ({ page }) => {
  // Standing just behind the coffee table, looking down at it
  await openRedesign(page, [2.6, 1.15, Math.PI, -0.95])
  await drag(page, 'coffee', { x: 2.6, z: 1.3 })
  await expect.poll(async () => (await item(page, 'coffee'))!.z).toBeLessThan(1.6)
  const { design, cat, plan } = await page.evaluate(() => {
    const { app, plan } = window.__tour!
    return { design: app!.design, cat: [...app!.cat.entries()], plan }
  })
  const at = await where(page)
  expect(isFree([...planObstacles(plan), ...designObstacles(new Map(cat), design)], at)).toBe(true)
})

test('keyboard only: select from the list, nudge with arrows, rotate with R, delete with Delete', async ({ page }) => {
  await openRedesign(page)
  await page.getByRole('tab', { name: 'In this room' }).focus()
  await page.keyboard.press('Enter')
  const row = page.getByRole('button', { name: 'Select Walnut side table' })
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('selected-name')).toHaveText('Walnut side table')
  const before = (await item(page, 'side'))!
  const stand = await where(page)
  await page.keyboard.press('ArrowLeft')
  const moved = (await item(page, 'side'))!
  expect(Math.hypot(moved.x - before.x, moved.z - before.z)).toBeCloseTo(0.05, 3)
  expect(await where(page)).toEqual(stand)
  await page.keyboard.press('r')
  expect((await item(page, 'side'))!.rot).toBe(15)
  await page.keyboard.press('Delete')
  expect(await item(page, 'side')).toBeNull()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('panel is a bottom sheet and the selected piece stays visible', async ({ page }) => {
    await openTour(page)
    await place(page, 4.5, 0.5, (135 * Math.PI) / 180)
    await page.getByRole('button', { name: 'Redesign' }).click()
    const sheet = page.getByRole('dialog', { name: 'Redesign' })
    const box = (await sheet.boundingBox())!
    expect(box.width).toBeGreaterThan(380)
    expect(box.y + box.height).toBeCloseTo(844, -1)
    expect(box.y).toBeGreaterThan(844 * 0.35)
    await select(page, 'Walnut sofa')
    const top = (await sheet.boundingBox())!.y
    // Where the sofa is drawn, once the view has turned to it
    const y = () => page.evaluate(() => {
      const { stage, furniture } = window.__tour!
      const p = furniture!.objectFor('sofa')!.position.clone()
      p.y = 0.4
      p.project(stage.camera)
      return ((1 - p.y) / 2) * stage.canvas.getBoundingClientRect().height
    })
    await expect.poll(y).toBeLessThan(top - 20)
    expect(await y()).toBeGreaterThan(40)
  })
})

/** Starts dragging a piece to `to` and leaves the button held. */
async function hold(page: Page, id: string, to: { x: number; z: number }) {
  const { from, to: at } = await dragPoints(page, id, to)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(at.x, at.y, { steps: 6 })
  await expect.poll(() => page.evaluate(id => {
    const it = window.__tour!.app!.design.items.find(i => i.id === id)!
    const p = window.__tour!.furniture!.objectFor(id)!.position
    return Math.hypot(p.x - it.x, p.z - it.z)
  }, id)).toBeGreaterThan(0.1)
}

const problems = (page: Page) => page.evaluate(() => {
  const { app } = window.__tour!
  return (window as any).__checkDesign ? null : app!.design
}).then(async design => {
  const { checkDesign } = await import('../src/design/placement')
  const { parseCatalog } = await import('../src/catalog')
  const { parsePlan } = await import('../src/plan/schema')
  const { readFileSync } = await import('node:fs')
  const cat = parseCatalog(JSON.parse(readFileSync('public/catalog/catalog.json', 'utf8')))
  const plan = parsePlan(JSON.parse(readFileSync('public/tours/demo/plan.json', 'utf8')))
  return checkDesign(plan, cat, design!)
})

test('undo during a drag never commits a clash', async ({ page }) => {
  await openRedesign(page)
  const side = await item(page, 'side')
  await select(page, 'Walnut sofa')
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  // Where the sofa stood, free for now
  await hold(page, 'side', { x: 2.0, z: 3.3 })
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await item(page, 'sofa')) !== null).toBe(true)
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await problems(page)).toEqual([])
  expect(await item(page, 'side')).toEqual(side)
})

test('a style change during a drag leaves both styles alone', async ({ page }) => {
  await openRedesign(page)
  const side = await item(page, 'side')
  // A spot that is free in both styles
  const { to } = await dragPoints(page, 'side', { x: 1.0, z: 3.45 })
  await hold(page, 'side', { x: 1.0, z: 3.45 })
  await page.keyboard.press('2')
  await expect.poll(() => page.evaluate(() => window.__tour!.app!.design.key)).toBe('minimalist')
  await page.waitForTimeout(400)
  await page.mouse.move(to.x + 2, to.y, { steps: 2 })
  await page.mouse.move(to.x, to.y, { steps: 2 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  const minimalist = await page.evaluate(() => window.__tour!.app!.design.items.map(i => i.piece))
  expect(minimalist).not.toContain('side-mid')
  expect(await page.evaluate(() => window.__tour!.app!.history.canUndo)).toBe(false)
  await page.getByRole('button', { name: 'Mid-century' }).click()
  await expect.poll(() => page.evaluate(() => window.__tour!.app!.design.key)).toBe('midcentury')
  expect(await item(page, 'side')).toEqual(side)
})
