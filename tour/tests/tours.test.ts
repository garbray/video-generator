import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const root = new URL('../', import.meta.url)
test.each(readdirSync(new URL('tours', root)))('published plan of %s matches its source', id => {
  const read = (dir: string) => JSON.parse(readFileSync(new URL(`${dir}/${id}/plan.json`, root), 'utf8'))
  expect(read('public/tours')).toEqual(read('tours'))
})
