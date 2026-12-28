import { readFileSync } from 'node:fs'
import { parsePlan } from '../src/plan/schema'

export const demoJson = () => JSON.parse(readFileSync(new URL('../tours/demo/plan.json', import.meta.url), 'utf8'))
export const demoPlan = () => parsePlan(demoJson())
