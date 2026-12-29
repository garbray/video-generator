// Checks a hand-written plan and prints each room's clear size, to compare with a measured dimension: tsx tools/check-plan.ts <tour>
import { readFileSync } from 'node:fs'
import { clearArea, clearShape } from '../src/plan/geometry2d'
import { parsePlan, validatePlan } from '../src/plan/schema'

const tour = process.argv[2] ?? 'demo'
const plan = parsePlan(JSON.parse(readFileSync(`tours/${tour}/plan.json`, 'utf8')))
const problems = validatePlan(plan)
for (const p of problems) console.log(`problem: ${p}`)
console.log(problems.length ? `${problems.length} problem(s)` : 'plan is valid')
for (const r of plan.rooms) {
  const points = clearShape(plan, r.id).flat(2)
  const xs = points.map(p => p[0])
  const zs = points.map(p => p[1])
  const across = (Math.max(...xs) - Math.min(...xs)).toFixed(2)
  const down = (Math.max(...zs) - Math.min(...zs)).toFixed(2)
  console.log(`${r.name.padEnd(14)} ${across} m across × ${down} m down the page, ${clearArea(plan, r.id).toFixed(1)} m² clear`)
}
process.exitCode = problems.length ? 1 : 0
