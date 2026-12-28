import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { parseCatalog } from '../src/catalog'
import { designObstacles } from '../src/design/placement'
import { parseDesign } from '../src/design/schema'
import { isFree } from '../src/nav/collide'
import { planObstacles } from '../src/plan/geometry2d'
import { parsePlan } from '../src/plan/schema'
import { openTour, place, where } from './helpers'

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const catalog = parseCatalog(json('public/catalog/catalog.json'))
const plan = parsePlan(json('public/tours/demo/plan.json'))
const minimalist = parseDesign(json('public/tours/demo/layouts/minimalist.json'))

/** Pieces in the layout and pieces actually shown in the scene. */
const pieces = (page: Page) =>
  page.evaluate(() => {
    const { app, furniture } = window.__tour!
    return {
      key: app!.styleKey,
      design: app!.design.items.map(i => i.piece).sort(),
      shown: app!.design.items.filter(i => furniture!.objectFor(i.id)?.userData.piece === i.piece).map(i => i.piece).sort(),
    }
  })

test('the published style is furnished on opening', async ({ page }) => {
  await openTour(page)
  await expect(page.getByRole('button', { name: 'Mid-century' })).toHaveAttribute('aria-pressed', 'true')
  const now = await pieces(page)
  expect(now.design).toContain('sofa-mid')
  expect(now.shown).toEqual(now.design)
})

test('clicking Minimalist swaps the furniture', async ({ page }) => {
  await openTour(page)
  await page.getByRole('button', { name: 'Minimalist' }).click()
  await expect(page.getByRole('button', { name: 'Minimalist' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Mid-century' })).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(async () => (await pieces(page)).shown).toEqual(minimalist.items.map(i => i.piece).sort())
  expect((await pieces(page)).design).not.toContain('sofa-mid')
})

test('player is freed when a layout covers them', async ({ page }) => {
  await openTour(page)
  const chair = minimalist.items.find(i => i.piece === 'arm-chair')!
  await place(page, chair.x, chair.z)
  await page.keyboard.press('2')
  await expect.poll(async () => (await pieces(page)).shown).toEqual(minimalist.items.map(i => i.piece).sort())
  const at = await where(page)
  expect(isFree([...planObstacles(plan), ...designObstacles(catalog, minimalist)], at)).toBe(true)
  expect(at.room).toBe('living')
})

test('choosing a style from code presses its button', async ({ page }) => {
  await openTour(page)
  await page.evaluate(() => window.__tour!.app!.setStyle('minimalist'))
  await expect(page.getByRole('button', { name: 'Minimalist' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Mid-century' })).toHaveAttribute('aria-pressed', 'false')
})

test('rapid style clicks end on the last one', async ({ page }) => {
  await openTour(page)
  for (const name of ['Minimalist', 'Mid-century', 'Minimalist']) await page.getByRole('button', { name }).click()
  await expect.poll(async () => (await pieces(page)).key).toBe('minimalist')
  await expect.poll(async () => (await pieces(page)).shown).toEqual(minimalist.items.map(i => i.piece).sort())
})
