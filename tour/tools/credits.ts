// Writes public/credits.html from the catalogue, the building textures and each tour's skies: tsx tools/credits.ts
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const escape = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
/** Plain text with any web address made a link. */
const linked = (s: string) => escape(s).replace(/https?:\/\/[^\s,;)]+/g, url => `<a href="${url}">${url}</a>`)
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

export function creditsHtml(): string {
  const pieces = read('public/catalog/catalog.json') as { label: string; source: string; licence: string }[]
  const textures = read('public/textures/textures.json') as Record<string, { source: string; licence: string }>
  const skies = [...new Set(readdirSync('tours').flatMap(t => {
    const path = `tours/${t}/lighting.src.json`
    return existsSync(path) ? (read(path).conditions as { sky: string }[]).map(c => c.sky) : []
  }))]
  const row = (what: string, source: string, licence: string) =>
    `<tr><td>${escape(what)}</td><td>${linked(source)}</td><td>${escape(licence === 'own' ? 'Made for this project' : licence)}</td></tr>`
  const table = (title: string, rows: string[]) =>
    `<h2>${title}</h2>\n<table><thead><tr><th>Item</th><th>Source</th><th>Licence</th></tr></thead><tbody>\n${rows.join('\n')}\n</tbody></table>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Credits</title>
<style>
  body { font: 15px/1.45 system-ui, sans-serif; color: #20242c; background: #f6f5f2; margin: 0; padding: 32px 20px 60px; }
  main { max-width: 860px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 0 0 6px; } h2 { font-size: 17px; margin: 30px 0 8px; }
  p { color: #555b66; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 10px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #0000000f; vertical-align: top; }
  th { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #666c78; }
  a { color: #27406e; word-break: break-all; }
</style>
</head>
<body>
<main>
<h1>Credits</h1>
<p>Every model, texture and sky in this tour is CC0 or was made for it. The furniture is virtual: the rooms are staged, not photographed.</p>
${table('Furniture', pieces.map(p => row(p.label, p.source, p.licence)))}
${table('Building finishes', Object.entries(textures).map(([key, t]) => row(key, t.source, t.licence)))}
${table('Skies', skies.map(s => row(s, `Poly Haven, https://polyhaven.com/a/${s}`, 'CC0')))}
</main>
</body>
</html>
`
}

export function writeCredits() { writeFileSync('public/credits.html', creditsHtml()) }

if (import.meta.url === pathToFileURL(process.argv[1]).href) writeCredits()
