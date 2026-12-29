// Copies a tour's hand-written files into public/ and lists its styles in tour.json: tsx tools/publish-tour.ts <tour>
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { writeCredits } from './credits'

export function publishTour(tour: string) {
  const from = `tours/${tour}`
  const to = `public/tours/${tour}`
  mkdirSync(`${to}/layouts`, { recursive: true })
  copyFileSync(`${from}/plan.json`, `${to}/plan.json`)
  const styles: { key: string; label: string }[] = existsSync(`${from}/styles.json`) ? JSON.parse(readFileSync(`${from}/styles.json`, 'utf8')) : []
  for (const { key } of styles) copyFileSync(`${from}/layouts/${key}.json`, `${to}/layouts/${key}.json`)
  const info = existsSync(`${to}/tour.json`) ? JSON.parse(readFileSync(`${to}/tour.json`, 'utf8')) : {}
  const tourJson = {
    version: 1, id: tour, plan: 'plan.json', shell: null, lighting: null, photos: [], ...info,
    catalog: '../../catalog/catalog.json',
    layouts: styles.map(({ key, label }) => ({ key, label, url: `layouts/${key}.json`, thumb: null })),
  }
  writeFileSync(`${to}/tour.json`, JSON.stringify(tourJson, null, 2) + '\n')
  writeCredits()
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) publishTour(process.argv[2] ?? 'demo')
