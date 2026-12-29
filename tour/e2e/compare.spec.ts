import { expect, test, type Page } from '@playwright/test'
import { openTour, place, where } from './helpers'

const LIVING: [number, number, number] = [4.5, 0.5, (135 * Math.PI) / 180]

async function openCompare(page: Page) {
  await page.getByRole('button', { name: 'Compare' }).click()
  await expect(page.getByRole('group', { name: 'Comparison' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__tour!.compare!.ready)).toBe(true)
}

const divider = (page: Page) => page.getByRole('slider', { name: 'Divider' })
const split = (page: Page) => page.evaluate(() => window.__tour!.compare!.split)

/** A small grey copy of the current frame, row by row. */
const frame = (page: Page) =>
  page.evaluate(() => {
    const { stage } = window.__tour!
    stage.render()
    const c = document.createElement('canvas')
    Object.assign(c, { width: 64, height: 40 })
    const g = c.getContext('2d')!
    g.drawImage(stage.canvas, 0, 0, 64, 40)
    const data = g.getImageData(0, 0, 64, 40).data
    return Array.from({ length: 64 * 40 }, (_, i) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3)
  })

/** Mean difference between two frames over the columns from `from` to `to`. */
function differ(a: number[], b: number[], from: number, to: number) {
  let sum = 0
  let n = 0
  for (let y = 0; y < 40; y++)
    for (let x = from; x < to; x++) {
      sum += Math.abs(a[y * 64 + x] - b[y * 64 + x])
      n++
    }
  return sum / n
}

test('starts with this style on the left and the other style on the right', async ({ page }) => {
  await openTour(page)
  await openCompare(page)
  await expect(page.getByRole('combobox', { name: 'Left side' }).locator('option:checked')).toHaveText('Mid-century')
  await expect(page.getByRole('combobox', { name: 'Right side' }).locator('option:checked')).toHaveText('Minimalist')
})

test('with a draft, the right side is your version', async ({ page }) => {
  await openTour(page)
  await page.getByRole('button', { name: 'Redesign' }).click()
  await page.getByRole('button', { name: 'Remove Tall potted plant' }).click()
  await page.getByRole('button', { name: 'Close Redesign' }).click()
  await openCompare(page)
  await expect(page.getByRole('combobox', { name: 'Left side' }).locator('option:checked')).toHaveText('Mid-century')
  await expect(page.getByRole('combobox', { name: 'Right side' }).locator('option:checked')).toHaveText('Your mid-century')
})

test('each side of the divider shows its own layout', async ({ page }) => {
  await openTour(page)
  await place(page, ...LIVING)
  await openCompare(page)
  await divider(page).fill('100')
  const left = await frame(page)
  await divider(page).fill('0')
  const right = await frame(page)
  await divider(page).fill('50')
  const both = await frame(page)
  // The two layouts really look different on each side, so the checks below mean something
  expect(differ(left, right, 0, 28)).toBeGreaterThan(4)
  expect(differ(left, right, 36, 64)).toBeGreaterThan(4)
  expect(differ(both, left, 0, 28)).toBeLessThan(1)
  expect(differ(both, right, 36, 64)).toBeLessThan(1)
})

test('the divider moves by drag and by arrow keys', async ({ page }) => {
  await openTour(page)
  await openCompare(page)
  const handle = (await page.getByTestId('compare-handle').boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(320, handle.y + handle.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(await split(page)).toBeCloseTo(0.25, 2)
  await divider(page).focus()
  await page.keyboard.press('ArrowRight')
  expect(await split(page)).toBeCloseTo(0.26, 3)
})

test('walking and Redesign are off while comparing, looking around is on', async ({ page }) => {
  await openTour(page)
  await openCompare(page)
  const before = await where(page)
  await page.locator('canvas').focus()
  await page.keyboard.down('w')
  await page.waitForTimeout(500)
  await page.keyboard.up('w')
  expect(await where(page)).toEqual(before)
  await expect(page.getByRole('button', { name: 'Redesign' })).toBeHidden()
  await page.keyboard.press('2')
  expect(await page.evaluate(() => window.__tour!.app!.styleKey)).toBe('midcentury')
  await page.mouse.move(300, 500)
  await page.mouse.down()
  await page.mouse.move(420, 500, { steps: 4 })
  await page.mouse.up()
  const after = await where(page)
  expect(after.yaw).not.toBeCloseTo(before.yaw, 2)
  expect(after.x).toBe(before.x)
})

test('closing restores the layout, the undo history and the place', async ({ page }) => {
  await openTour(page)
  await page.getByRole('button', { name: 'Redesign' }).click()
  await page.getByRole('button', { name: 'Remove Tall potted plant' }).click()
  await page.getByRole('button', { name: 'Close Redesign' }).click()
  await place(page, ...LIVING)
  const state = () => page.evaluate(() => {
    const { app, furniture, player } = window.__tour!
    return {
      design: app!.design,
      shown: app!.design.items.map(i => furniture!.objectFor(i.id)?.userData.piece ?? null),
      undo: app!.history.canUndo,
      at: { ...player.pos, yaw: player.yaw },
    }
  })
  const before = await state()
  await openCompare(page)
  await page.getByRole('combobox', { name: 'Left side' }).selectOption({ label: 'Minimalist' })
  await page.getByRole('button', { name: 'Close comparison' }).click()
  await expect(page.getByRole('group', { name: 'Comparison' })).toBeHidden()
  await expect.poll(state).toEqual(before)
  await expect(page.getByRole('button', { name: 'Redesign' })).toBeVisible()
})

test('opening and closing ten times does not hold on to more geometry', async ({ page }) => {
  await openTour(page)
  const geometries = () => page.evaluate(() => window.__tour!.stage.renderer.info.memory.geometries)
  await openCompare(page)
  await page.getByRole('button', { name: 'Close comparison' }).click()
  const once = await geometries()
  for (let i = 0; i < 10; i++) {
    await openCompare(page)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('group', { name: 'Comparison' })).toBeHidden()
  }
  expect(await geometries()).toBe(once)
})

test('a photo saved while comparing shows both sides', async ({ page }) => {
  await openTour(page)
  await place(page, ...LIVING)
  await openCompare(page)
  const dark = await page.evaluate(async () => {
    const blob = await window.__tour!.stage.snapshot(1920)
    const image = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    Object.assign(c, { width: image.width, height: image.height })
    const g = c.getContext('2d')!
    g.drawImage(image, 0, 0)
    // Points across the picture, top and bottom, both sides of the divider
    return [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8], [0.5, 0.5]].filter(([x, y]) => {
      const [r, gr, b] = g.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1).data
      return r + gr + b < 30
    })
  })
  expect(dark).toEqual([])
})
