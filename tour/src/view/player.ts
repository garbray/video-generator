import type { PerspectiveCamera } from 'three'
import { isFree, moveCircle, nearestFree, type Box, type Point } from '../nav/collide'
import { findPath } from '../nav/path'
import { eyeFor, planObstacles, roomAt } from '../plan/geometry2d'
import type { Eye, Plan } from '../plan/schema'

const EYE_HEIGHT = 1.6
const WALK = 1.5
const RUN = 2.65
const TURN = 1.7
const MAX_PITCH = 1.35
const RAD = Math.PI / 180

export interface Move { x: number; y: number; run: boolean; turn: number }

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** The visitor: where they stand, where they look, and any walk in progress. */
export class Player {
  pos: Point = { x: 0, z: 0 }
  yaw = 0
  pitch = 0
  private obstacles: Box[]
  private route: Point[] = []
  private arrive: Eye | null = null
  private speed = { x: 0, z: 0 }

  constructor(private plan: Plan) {
    this.obstacles = planObstacles(plan)
  }

  get room(): string | null { return roomAt(this.plan, this.pos.x, this.pos.z) }
  get walking() { return this.route.length > 0 }
  get goal(): string | null { return this.walking && this.arrive ? roomAt(this.plan, this.arrive.x, this.arrive.z) : null }

  /** Furniture comes and goes; a visitor caught under it is moved to the nearest clear spot. */
  setObstacles(furniture: Box[]) {
    this.obstacles = [...planObstacles(this.plan), ...furniture]
    if (!isFree(this.obstacles, this.pos)) {
      const room = this.room
      const at = nearestFree(this.obstacles, this.pos, p => roomAt(this.plan, p.x, p.z) === room)
        ?? nearestFree(this.obstacles, this.pos, p => roomAt(this.plan, p.x, p.z) !== null, 10)
      if (at) this.pos = at
    }
    if (this.route.length) {
      const goal = this.route.at(-1)!
      this.route = findPath(this.plan, this.obstacles, this.pos, goal) ?? []
    }
  }

  private viewOf(roomId: string): Eye {
    const eye = eyeFor(this.plan, this.plan.rooms.find(r => r.id === roomId)!)
    const at = nearestFree(this.obstacles, eye, p => roomAt(this.plan, p.x, p.z) === roomId)
    return at ? { ...eye, ...at } : eye
  }

  goTo(roomId: string) {
    this.stop()
    const eye = this.viewOf(roomId)
    this.pos = { x: eye.x, z: eye.z }
    this.yaw = eye.yawDeg * RAD
    this.pitch = eye.pitchDeg * RAD
  }

  /** Walks to a room's viewpoint and ends looking the way "go to" would. */
  walkToRoom(roomId: string): boolean {
    const eye = this.viewOf(roomId)
    if (!this.walkTo(eye)) return false
    this.arrive = eye
    return true
  }

  walkTo(p: Point): boolean {
    this.stop()
    const goal = nearestFree(this.obstacles, p, q => roomAt(this.plan, q.x, q.z) !== null, 0.6)
    const route = goal && findPath(this.plan, this.obstacles, this.pos, goal)
    if (!route) return false
    this.route = route
    return true
  }

  stop() {
    this.route = []
    this.arrive = null
    this.speed = { x: 0, z: 0 }
  }

  look(dYaw: number, dPitch: number) {
    if (this.arrive) this.arrive = null
    this.yaw = wrap(this.yaw + dYaw)
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.pitch + dPitch))
  }

  /** Advances by dt seconds. Returns true when the view changed. */
  update(dt: number, move: Move): boolean {
    const before = [this.pos.x, this.pos.z, this.yaw, this.pitch]
    if (move.x || move.y || move.turn) {
      this.route = []
      this.arrive = null
    }
    this.yaw = wrap(this.yaw + move.turn * TURN * dt)
    if (this.route.length) this.follow(dt)
    else if (this.arrive) this.settle(dt)
    else this.steer(dt, move)
    return [this.pos.x, this.pos.z, this.yaw, this.pitch].some((v, i) => Math.abs(v - before[i]) > 1e-5)
  }

  private steer(dt: number, move: Move) {
    const length = Math.max(1, Math.hypot(move.x, move.y))
    const top = (move.run ? RUN : WALK) / length
    const [right, forward] = [move.x * top, move.y * top]
    const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)]
    // Ease in and out, so a tap is a small step and a stop is not a jolt.
    const blend = 1 - Math.exp(-dt * 11)
    this.speed.x += (right * c - forward * s - this.speed.x) * blend
    this.speed.z += (-right * s - forward * c - this.speed.z) * blend
    if (Math.hypot(this.speed.x, this.speed.z) < 0.01) return
    this.pos = moveCircle(this.obstacles, this.pos, this.speed.x * dt, this.speed.z * dt)
  }

  private follow(dt: number) {
    let left = WALK * 1.15 * dt
    while (left > 0 && this.route.length) {
      const to = this.route[0]
      const distance = Math.hypot(to.x - this.pos.x, to.z - this.pos.z)
      if (distance > 0.02) this.turnTo(Math.atan2(this.pos.x - to.x, this.pos.z - to.z), -0.05, dt)
      const step = Math.min(left, distance)
      if (distance > 0) {
        this.pos = { x: this.pos.x + ((to.x - this.pos.x) * step) / distance, z: this.pos.z + ((to.z - this.pos.z) * step) / distance }
      }
      left -= step
      if (step >= distance - 1e-9) this.route.shift()
    }
  }

  private settle(dt: number) {
    const { yawDeg, pitchDeg } = this.arrive!
    this.turnTo(yawDeg * RAD, pitchDeg * RAD, dt)
    if (Math.abs(wrap(yawDeg * RAD - this.yaw)) < 0.005) this.arrive = null
  }

  private turnTo(yaw: number, pitch: number, dt: number) {
    const blend = 1 - Math.exp(-dt * 5)
    this.yaw = wrap(this.yaw + wrap(yaw - this.yaw) * blend)
    this.pitch += (pitch - this.pitch) * blend
  }

  apply(camera: PerspectiveCamera) {
    camera.position.set(this.pos.x, EYE_HEIGHT, this.pos.z)
    camera.rotation.set(this.pitch, this.yaw, 0)
  }
}
