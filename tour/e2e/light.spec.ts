import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js'
import { FloatType } from 'three'
import { openTour } from './helpers'

/** Mean linear colour of a small patch in the middle of the view, without tone mapping. */
const radiance = (page: Page, at: [number, number, number], yaw: number, pitch: number) =>
  page.evaluate(([at, yaw, pitch]) => {
    const { stage } = window.__tour!
    const { renderer, scene, camera } = stage
    const [mapping, exposure] = [renderer.toneMapping, renderer.toneMappingExposure]
    renderer.toneMapping = 0
    camera.position.set(...(at as [number, number, number]))
    camera.rotation.set(pitch as number, yaw as number, 0)
    renderer.render(scene, camera)
    const gl = renderer.getContext()
    const n = 16
    const px = new Uint8Array(n * n * 4)
    gl.readPixels(gl.drawingBufferWidth / 2 - n / 2, gl.drawingBufferHeight / 2 - n / 2, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px)
    Object.assign(renderer, { toneMapping: mapping, toneMappingExposure: exposure })
    const sum = [0, 0, 0]
    px.forEach((v, i) => { if (i % 4 < 3) { const c = v / 255; sum[i % 4] += c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 } })
    return sum.map(s => s / (n * n))
  }, [at, yaw, pitch] as const)

/** Red over blue across the whole view. */
const average = (page: Page) =>
  page.evaluate(() => {
    const { stage } = window.__tour!
    stage.render()
    const gl = stage.renderer.getContext()
    const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight]
    const px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    let [r, b] = [0, 0]
    for (let i = 0; i < px.length; i += 4) { r += px[i]; b += px[i + 2] }
    return r / b
  })

test('golden hour warms the room and daylight restores it', async ({ page }) => {
  await openTour(page)
  const day = await average(page)
  await page.getByRole('button', { name: 'Golden hour' }).click()
  await expect(page.getByRole('button', { name: 'Daylight' })).toBeVisible()
  expect(await average(page)).toBeGreaterThan(day * 1.1)
  await page.getByRole('button', { name: 'Daylight' }).click()
  await expect(page.getByRole('button', { name: 'Golden hour' })).toBeVisible()
  expect(await average(page)).toBeCloseTo(day, 2)
})

test('no golden hour button when only daylight exists', async ({ page }) => {
  await page.route('**/lighting.json', async route => {
    const json = await (await route.fetch()).json()
    await route.fulfill({ json: { ...json, conditions: json.conditions.slice(0, 1) } })
  })
  await openTour(page)
  await expect(page.getByRole('button', { name: 'Golden hour' })).toHaveCount(0)
})

test('a dim room is shown brighter, easing in as you walk in', async ({ page }) => {
  await openTour(page)
  const exposure = () => page.evaluate(() => window.__tour!.stage.renderer.toneMappingExposure)
  // Let the opening settle first
  await expect.poll(async () => { const a = await exposure(); await page.waitForTimeout(200); return (await exposure()) === a }).toBe(true)
  const living = await exposure()
  await page.evaluate(() => { window.__tour!.player.goTo('bedroom'); window.__tour!.stage.invalidate() })
  const boost = JSON.parse(readFileSync('public/tours/demo/lighting.json', 'utf8')).conditions[0].roomExposure.bedroom
  expect(boost).toBeGreaterThan(1.05)
  await expect.poll(exposure).toBeGreaterThan(living)
  await expect.poll(async () => Math.abs((await exposure()) / (living * boost) - 1), { timeout: 15_000 }).toBeLessThan(0.002)
})

test('opens without baked light', async ({ page }) => {
  await page.route('**/tour.json', async route => {
    const json = await (await route.fetch()).json()
    await route.fulfill({ json: { ...json, shell: null, lighting: null } })
  })
  await openTour(page)
  await expect(page.getByTestId('room-name')).toHaveText('Living room')
})

// The room panorama is Blender's own picture from a known point, so it doubles as the reference.
for (const id of ['day', 'golden'] as const)
  test(`baked light matches Blender: ${id}`, async ({ page }) => {
    await openTour(page)
    if (id === 'golden') {
      await page.getByRole('button', { name: 'Golden hour' }).click()
      await expect(page.getByRole('button', { name: 'Daylight' })).toBeVisible()
    }
    const job = JSON.parse(readFileSync('public/tours/demo/plan.json', 'utf8'))
    expect(job.rooms[0].id).toBe('living')
    const hdr = new HDRLoader().setDataType(FloatType).parse(new Uint8Array(readFileSync(`public/tours/demo/env-${id}-living.hdr`)).buffer)!
    const at: [number, number, number] = [2.7, 1.4, 2.2]
    for (const [name, yawDeg, pitchDeg] of [['right wall', -90, 14], ['ceiling', -90, 55], ['hall wall', 190, 14]] as const) {
      const [yaw, pitch] = [(yawDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180]
      const dir = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)]
      const x = Math.round((Math.atan2(dir[2], dir[0]) / (2 * Math.PI) + 0.5) * hdr.width!)
      const y = Math.round((0.5 - pitch / Math.PI) * hdr.height!)
      const want = [0, 0, 0]
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++)
        for (let c = 0; c < 3; c++) want[c] += (hdr.data as Float32Array)[((y + j) * hdr.width! + ((x + i) % hdr.width!)) * 4 + c] / 9
      const got = await radiance(page, at, yaw, pitch)
      for (let c = 0; c < 3; c++) expect.soft(Math.max(got[c] / want[c], want[c] / got[c]), `${name} channel ${c}: ${got[c].toFixed(3)} vs ${want[c].toFixed(3)}`).toBeLessThan(1.1)
    }
  })
