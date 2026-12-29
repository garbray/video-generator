import { execSync, spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { openTour } from './helpers'

const photos = [
  { room: 'living', url: '../../catalog/sofa-mid.webp' },
  { room: 'living', url: '../../catalog/lounge-chair.webp' },
  { room: 'bedroom', url: '../../catalog/bed-mid.webp' },
]

/** Opens the tour as if it had photos of two rooms. */
async function withPhotos(page: Page) {
  await page.route('**/tour.json', async route => {
    const json = await (await route.fetch()).json()
    await route.fulfill({ json: { ...json, photos } })
  })
  await openTour(page)
}

test('no photos, no photos button', async ({ page }) => {
  await openTour(page)
  await expect(page.getByRole('button', { name: 'Photos' })).toHaveCount(0)
})

test('photos panel lists the photos by room, starting at the current room', async ({ page }) => {
  await withPhotos(page)
  await page.evaluate(() => { window.__tour!.player.goTo('bedroom'); window.__tour!.stage.invalidate() })
  await page.getByRole('button', { name: 'Photos' }).click()
  const panel = page.getByRole('dialog', { name: 'Photos' })
  await expect(panel.getByRole('tab', { name: 'Bedroom' })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByRole('img')).toHaveCount(1)
  await expect(panel.getByRole('img').first()).toHaveAttribute('src', /bed-mid\.webp$/)
  await panel.getByRole('tab', { name: 'Living room' }).click()
  await expect(panel.getByRole('img')).toHaveCount(2)
  // Rooms without photos are not offered
  await expect(panel.getByRole('tab')).toHaveText(['Living room', 'Bedroom'])
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('credits open and list every catalogue source', async ({ page }) => {
  await openTour(page)
  const opened = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Credits' }).click()
  const credits = await opened
  await credits.waitForLoadState()
  const text = await credits.locator('body').innerText()
  const catalog = JSON.parse(readFileSync('public/catalog/catalog.json', 'utf8')) as { label: string; source: string }[]
  for (const piece of catalog) {
    expect(text, piece.label).toContain(piece.label)
    expect(text, piece.label).toContain(piece.source)
  }
  for (const id of ['laminate_floor_02', 'interior_tiles', 'docklands_01', 'sunset_jhbcentral']) expect(text).toContain(id)
})

test('a scripted visit logs no errors', async ({ page }) => {
  const errors: string[] = []
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(e.message))
  await openTour(page)
  // Walk
  await page.locator('canvas').focus()
  await page.keyboard.down('w')
  await page.waitForTimeout(600)
  await page.keyboard.up('w')
  // Both styles and both lights
  await page.getByRole('button', { name: 'Minimalist' }).click()
  await expect.poll(() => page.evaluate(() => window.__tour!.app!.design.key)).toBe('minimalist')
  await page.getByRole('button', { name: 'Mid-century' }).click()
  await page.getByRole('button', { name: 'Golden hour' }).click()
  await expect(page.getByRole('button', { name: 'Daylight' })).toBeVisible()
  await page.getByRole('button', { name: 'Daylight' }).click()
  await expect(page.getByRole('button', { name: 'Golden hour' })).toBeVisible()
  // Move a piece
  await page.getByRole('button', { name: 'Redesign' }).click()
  await page.getByRole('button', { name: 'Select Walnut side table' }).click()
  await page.keyboard.press('ArrowUp')
  await page.getByRole('button', { name: 'Close Redesign' }).click()
  // Compare and the floor plan
  await page.getByRole('button', { name: 'Compare' }).click()
  await expect.poll(() => page.evaluate(() => window.__tour!.compare!.ready)).toBe(true)
  await page.getByRole('button', { name: 'Close comparison' }).click()
  await page.locator('.map-box').click()
  await page.getByRole('button', { name: 'Tilted' }).click()
  await page.getByRole('button', { name: 'Back to walking' }).click()
  await page.waitForTimeout(500)
  expect(errors).toEqual([])
})

test.describe('production build', () => {
  test.describe.configure({ timeout: 240_000 })
  let preview: ChildProcess
  const PORT = 5193

  test.beforeAll(async () => {
    execSync('pnpm build', { stdio: 'pipe' })
    preview = spawn('pnpm', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'pipe' })
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`http://localhost:${PORT}/`)).ok) return
      } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 200))
    }
    throw new Error('vite preview did not start')
  })
  test.afterAll(() => { preview?.kill() })

  test('first load transfers at most 40 MB', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    let bytes = 0
    cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength })
    await page.goto(`http://localhost:${PORT}/`)
    await expect(page.locator('#app[data-ready]')).toBeVisible({ timeout: 60_000 })
    // Includes what loads while the visitor looks around: the other style
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(1500)
    console.log(`first load: ${(bytes / 1e6).toFixed(1)} MB`)
    expect(bytes).toBeGreaterThan(1e6)
    expect(bytes).toBeLessThanOrEqual(40e6)
  })
})
