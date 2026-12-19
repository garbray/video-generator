// Saves review stills: tsx e2e/shots.ts <outDir> [width height] [query]. Needs the dev server on 5183.
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [out, width = '1600', height = '1000', query = ''] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: +width, height: +height } })
page.on('console', m => m.type() === 'error' && console.error(m.text()))
await page.goto(`http://localhost:5183/${query}`)
await page.locator('#app[data-ready]').waitFor({ timeout: 60_000 })
for (const id of await page.evaluate(() => window.__tour!.plan.rooms.map(r => r.id))) {
  await page.evaluate(id => { window.__tour!.player.goTo(id); window.__tour!.stage.invalidate() }, id)
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.screenshot({ path: `${out}/${id}.png` })
}
await browser.close()
