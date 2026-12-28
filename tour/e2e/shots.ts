// Saves review stills: tsx e2e/shots.ts <outDir> [width height] [query] [condition] [style]. Needs the dev server (PORT, default 5173).
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const [out, width = '1600', height = '1000', query = '', condition = 'day', style = ''] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: +width, height: +height } })
page.on('console', m => m.type() === 'error' && console.error(m.text()))
await page.goto(`http://localhost:${process.env.PORT ?? 5173}/${query}`)
await page.locator('#app[data-ready]').waitFor({ timeout: 60_000 })
await page.evaluate(c => window.__tour!.rig?.setCondition(c as 'day'), condition)
if (style) await page.evaluate(k => window.__tour!.app?.setStyle(k), style)
for (const id of await page.evaluate(() => window.__tour!.plan.rooms.map(r => r.id))) {
  await page.evaluate(id => { window.__tour!.player.goTo(id); window.__tour!.stage.invalidate() }, id)
  await page.waitForTimeout(2500)
  await page.screenshot({ path: `${out}/${id}.png` })
}
await browser.close()
