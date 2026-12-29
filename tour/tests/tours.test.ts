import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { creditsHtml } from '../tools/credits'

const root = new URL('../', import.meta.url)
test.each(readdirSync(new URL('tours', root)))('published plan of %s matches its source', id => {
  const read = (dir: string) => JSON.parse(readFileSync(new URL(`${dir}/${id}/plan.json`, root), 'utf8'))
  expect(read('public/tours')).toEqual(read('tours'))
})
test.each(readdirSync(new URL('tours', root)))('published layouts of %s match their sources and are listed', id => {
  const styles: { key: string }[] = JSON.parse(readFileSync(new URL(`tours/${id}/styles.json`, root), 'utf8'))
  const tour = JSON.parse(readFileSync(new URL(`public/tours/${id}/tour.json`, root), 'utf8'))
  expect(tour.layouts.map((l: { key: string }) => l.key)).toEqual(styles.map(s => s.key))
  for (const { key } of styles) {
    const read = (dir: string) => JSON.parse(readFileSync(new URL(`${dir}/${id}/layouts/${key}.json`, root), 'utf8'))
    expect(read('public/tours')).toEqual(read('tours'))
  }
})

test('credits are up to date with the catalogue, textures and skies', () => {
  expect(readFileSync('public/credits.html', 'utf8')).toBe(creditsHtml())
})
