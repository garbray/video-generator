import { expect, test } from '@playwright/test'
import { openEmpty, openTour, place, where } from './helpers'

test('W walks forward and stops at the wall', async ({ page }) => {
  await openEmpty(page)
  await place(page, 4.8, 2)
  await page.keyboard.down('w')
  await expect.poll(async () => (await where(page)).z, { timeout: 20_000 }).toBeLessThan(0.36)
  await page.waitForTimeout(300)
  await page.keyboard.up('w')
  const p = await where(page)
  expect(p.z).toBeGreaterThanOrEqual(0.339)
  expect(p.x).toBeCloseTo(4.8, 1)
})

test('choosing Bathroom moves the player', async ({ page }) => {
  await openTour(page)
  await page.getByRole('button', { name: 'Rooms' }).click()
  await expect(page.locator('#rooms-menu').getByText('8.3 m²')).toBeVisible()
  await page.getByRole('button', { name: 'Go to Bathroom' }).click()
  expect((await where(page)).room).toBe('bathroom')
  await expect(page.getByTestId('room-name')).toHaveText('Bathroom')
})

test('walk-to follows a route to the bathroom', async ({ page }) => {
  await openTour(page)
  // A clear spot between the furniture, so the route has to find its way round it
  await place(page, 3.6, 1)
  await page.evaluate(() => {
    const seen = ((window as any).seen = [] as (string | null)[])
    window.__tour!.stage.onFrame(() => {
      const { room } = window.__tour!.player
      if (seen.at(-1) !== room) seen.push(room)
    })
  })
  await page.getByRole('button', { name: 'Rooms' }).click()
  await page.getByRole('button', { name: 'Walk to Bathroom' }).click()
  await expect.poll(async () => (await where(page)).room, { timeout: 40_000 }).toBe('bathroom')
  expect(await page.evaluate(() => (window as any).seen)).toEqual(['living', 'hall', 'bathroom'])
})

test('clicking the floor walks there; dragging only looks', async ({ page }) => {
  await openEmpty(page)
  await place(page, 2, 3.8)
  const before = await where(page)
  await page.mouse.move(700, 500)
  await page.mouse.down()
  await page.mouse.move(850, 500, { steps: 4 })
  await page.mouse.up()
  const turned = await where(page)
  expect(turned.yaw).not.toBeCloseTo(before.yaw, 2)
  expect(turned.x).toBeCloseTo(before.x, 3)
  await place(page, 2, 3.8)
  await page.waitForTimeout(300)
  await page.mouse.click(640, 745) // about 3.2 m ahead
  await expect.poll(async () => (await where(page)).z, { timeout: 20_000 }).toBeLessThan(3.2)
})

test('missing tour shows an error', async ({ page }) => {
  await page.goto('/?tour=nope')
  await expect(page.getByRole('alert')).toContainText('could not be loaded')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('no WebGL 2 shows an error', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: any[]) {
      return type.startsWith('webgl') ? null : (original as any).call(this, type, ...rest)
    } as any
  })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('WebGL 2')
})

test('always shows Virtually staged', async ({ page }) => {
  await openTour(page)
  await expect(page.getByText('Virtually staged')).toBeVisible()
})

test('saves a photo', async ({ page }) => {
  await openTour(page)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a photo' }).click()
  expect((await download).suggestedFilename()).toBe('Demo flat - Living room.jpg')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('phone viewport shows the joystick', async ({ page }) => {
    await openTour(page)
    await expect(page.getByTestId('joystick')).toBeVisible()
    await expect(page.getByText('Virtually staged')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  })
})
