import type { Fixture } from '../plan/schema'
import { MeshBuilder, superellipse, type MaterialKey, type MeshPart } from './mesh'

type Parts = (material: MaterialKey) => MeshBuilder
const BEVEL = 0.004

export function buildFixture(f: Fixture, room: string | null = null): MeshPart[] {
  const builders = new Map<MaterialKey, MeshBuilder>()
  const part: Parts = material => {
    let b = builders.get(material)
    if (!b) builders.set(material, (b = new MeshBuilder(`fixture:${f.id}:${material}`, material, room, { x: f.x, y: 0, z: f.z, rot: f.rot })))
    return b
  }
  shapes[f.type](part, f.w, f.d)
  return [...builders.values()].map(b => b.build())
}

/** Local frame: centred on the footprint, back at -d/2, front at +d/2. */
const shapes: Record<Fixture['type'], (part: Parts, w: number, d: number) => void> = {
  'kitchen-run': kitchenRun,
  fridge: (part, w, d) => tallUnit(part, -w / 2, w / 2, d),
  toilet,
  vanity,
  bath,
}

/** Doors with shadow gaps, and bar handles. `handle` is the height of the handle's centre. */
function fronts(part: Parts, x0: number, x1: number, y0: number, y1: number, front: number, handle: 'top' | 'bottom' | 'side') {
  const gap = 0.0015
  const face = front - 0.03
  part('cabinet').box([x0 + gap, y0 + gap, face - 0.02], [x1 - gap, y1 - gap, face], 0.0015)
  const z = face + 0.022
  const bar = part('metal')
  if (handle === 'side') {
    const x = x1 - 0.045
    const y = (y0 + y1) / 2
    bar.tube([[x, y - 0.16, z], [x, y + 0.16, z]], 0.005)
    for (const dy of [-0.13, 0.13]) bar.tube([[x, y + dy, face], [x, y + dy, z]], 0.004)
  } else {
    const x = (x0 + x1) / 2
    const y = handle === 'top' ? y1 - 0.05 : y0 + 0.05
    bar.tube([[x - 0.08, y, z], [x + 0.08, y, z]], 0.005)
    for (const dx of [-0.06, 0.06]) bar.tube([[x + dx, y, face], [x + dx, y, z]], 0.004)
  }
}

function tallUnit(part: Parts, x0: number, x1: number, d: number) {
  part('cabinet').box([x0, 0.1, -d / 2], [x1, 2.15, d / 2 - 0.051])
  part('black').box([x0, 0, -d / 2], [x1, 0.1, d / 2 - 0.08])
  fronts(part, x0, x1, 0.1, 0.82, d / 2, 'side')
  fronts(part, x0, x1, 0.82, 2.15, d / 2, 'side')
}

function kitchenRun(part: Parts, w: number, d: number) {
  const [left, right, back, front] = [-w / 2, w / 2, -d / 2, d / 2]
  const tall = left + 0.6
  tallUnit(part, left, tall, d)

  const count = Math.max(1, Math.round((right - tall) / 0.6))
  const module = (right - tall) / count
  part('cabinet').box([tall, 0.1, back], [right, 0.86, front - 0.051])
  part('black').box([tall, 0, back], [right, 0.1, front - 0.08])
  for (let i = 0; i < count; i++) {
    const x = tall + i * module
    if (i === 0) {
      // Oven below the hob
      part('black').box([x + 0.002, 0.24, front - 0.05], [x + module - 0.002, 0.84, front - 0.028], 0.002)
      part('metal').tube([[x + 0.08, 0.74, front - 0.01], [x + module - 0.08, 0.74, front - 0.01]], 0.007)
      fronts(part, x, x + module, 0.1, 0.235, front, 'top')
    } else fronts(part, x, x + module, 0.1, 0.855, front, 'top')
  }

  // Counter in four slabs around the sink
  const sink = { x: right - module * 1.5, z: 0.02, rx: 0.24, rz: 0.19 }
  const slab = (x0: number, x1: number, z0: number, z1: number) =>
    part('counter').box([x0, 0.86, z0], [x1, 0.9, z1])
  slab(tall, sink.x - sink.rx, back, front)
  slab(sink.x + sink.rx, right, back, front)
  slab(sink.x - sink.rx, sink.x + sink.rx, back, sink.z - sink.rz)
  slab(sink.x - sink.rx, sink.x + sink.rx, sink.z + sink.rz, front)
  const bowl = (r: number, y: number) => superellipse(sink.x, sink.z, sink.rx - r, sink.rz - r, y, 14)
  part('metal').loft([bowl(-0.006, 0.903), bowl(0.006, 0.9), bowl(0.012, 0.87), bowl(0.018, 0.74), bowl(0.05, 0.725)])
  const tap = part('metal')
  const tz = sink.z - sink.rz - 0.045
  tap.tube([[sink.x, 0.9, tz], [sink.x, 1.18, tz], [sink.x, 1.23, tz + 0.04], [sink.x, 1.23, tz + 0.16], [sink.x, 1.19, tz + 0.19]], 0.011, 14)
  tap.tube([[sink.x + 0.012, 0.96, tz], [sink.x + 0.07, 0.975, tz]], 0.005)

  part('black').box([tall + 0.02, 0.9, back + 0.06], [tall + module - 0.02, 0.906, front - 0.06], 0.002)
  part('ceramic').box([tall, 0.9, back], [right, 1.45, back + 0.008])

  // Wall cabinets
  const depth = back + 0.35
  part('cabinet').box([tall, 1.45, back], [right, 2.15, depth - 0.051])
  for (let i = 0; i < count; i++) fronts(part, tall + i * module, tall + (i + 1) * module, 1.45, 2.15, depth, 'bottom')
}

function toilet(part: Parts, w: number, d: number) {
  const c = part('ceramic')
  const back = -d / 2
  const tank = 0.17
  c.box([-w / 2 + 0.01, 0.38, back], [w / 2 - 0.01, 0.8, back + tank], 0.02)
  c.box([-w / 2, 0.8, back], [w / 2, 0.83, back + tank + 0.008], 0.008)
  part('metal').box([-0.025, 0.829, back + 0.07], [0.025, 0.835, back + 0.1], 0.002)
  const length = d - tank
  const cz = back + tank + length / 2
  const ring = (rx: number, rz: number, y: number, dz = 0, power = 2.4) => superellipse(0, cz + dz, rx, rz, y, power)
  const rx = w / 2 - 0.012
  const rz = length / 2 - 0.004
  // Foot, body, rim; then seat and lid
  c.loft([
    ring(0.1, rz - 0.06, 0, -0.05, 3), ring(0.1, rz - 0.06, 0.06, -0.05, 3), ring(0.115, rz - 0.055, 0.2, -0.045, 2.8),
    ring(rx - 0.03, rz - 0.02, 0.32, -0.01), ring(rx - 0.005, rz - 0.004, 0.385), ring(rx - 0.005, rz - 0.004, 0.4),
  ])
  c.loft([ring(rx, rz, 0.404), ring(rx + 0.004, rz + 0.002, 0.412), ring(rx + 0.004, rz + 0.002, 0.43), ring(rx - 0.006, rz - 0.008, 0.44), ring(rx - 0.05, rz - 0.06, 0.444)])
}

function vanity(part: Parts, w: number, d: number) {
  const [back, front] = [-d / 2, d / 2]
  part('cabinet').box([-w / 2 + 0.01, 0.28, back], [w / 2 - 0.01, 0.82, front - 0.061])
  part('black').box([-w / 2 + 0.06, 0, back], [w / 2 - 0.06, 0.28, back + 0.04])
  fronts(part, -w / 2 + 0.01, w / 2 - 0.01, 0.28, 0.55, front - 0.01, 'top')
  fronts(part, -w / 2 + 0.01, w / 2 - 0.01, 0.55, 0.82, front - 0.01, 'top')
  part('counter').box([-w / 2, 0.82, back], [w / 2, 0.85, front], BEVEL)
  // Vessel basin standing on the counter
  const ring = (r: number, y: number) => superellipse(0, 0.02, 0.24 - r, 0.165 - r, y, 3)
  part('ceramic').loft([ring(0.05, 0.85), ring(0.015, 0.875), ring(0, 0.96), ring(0.004, 0.966), ring(0.012, 0.96), ring(0.03, 0.885), ring(0.08, 0.868)])
  const z = back + 0.04
  const tap = part('metal')
  tap.tube([[0, 0.85, z], [0, 1.08, z], [0, 1.08, z + 0.13], [0, 1.05, z + 0.135]], 0.01, 14)
  tap.tube([[0.01, 0.9, z], [0.05, 0.91, z]], 0.004)
}

function bath(part: Parts, w: number, d: number) {
  const ring = (r: number, y: number, power = 14) => superellipse(0, 0, w / 2 - r, d / 2 - r, y, power, 72)
  part('ceramic').loft([
    ring(0.012, 0, 30), ring(0.012, 0.52, 30), ring(0, 0.525, 30), ring(0, 0.548, 30), ring(0.004, 0.555, 30),
    ring(0.055, 0.555, 12), ring(0.065, 0.548, 10), ring(0.085, 0.4, 8), ring(0.11, 0.2, 7), ring(0.17, 0.13, 6),
  ])
  const x = -w / 2 + 0.028
  const tap = part('metal')
  tap.tube([[x, 0.55, 0], [x, 0.68, 0], [x + 0.14, 0.68, 0], [x + 0.15, 0.655, 0]], 0.012, 14)
}
