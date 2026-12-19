import { expect, type Page } from '@playwright/test'

export async function openTour(page: Page, query = '') {
  await page.goto(`/${query}`)
  await expect(page.locator('#app[data-ready]')).toBeVisible({ timeout: 45_000 })
}
/** Places the visitor. yaw 0 looks up the plan. */
export const place = (page: Page, x: number, z: number, yaw = 0) =>
  page.evaluate(([x, z, yaw]) => {
    const { player, stage } = window.__tour!
    player.stop()
    Object.assign(player, { pos: { x, z }, yaw, pitch: 0 } as object)
    stage.invalidate()
  }, [x, z, yaw])
export const where = (page: Page) =>
  page.evaluate(() => {
    const { player } = window.__tour!
    return { ...player.pos, yaw: player.yaw, room: player.room }
  })
