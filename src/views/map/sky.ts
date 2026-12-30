import { N, type Box, type Pt, type Region } from './geometry'
import { bySize, gather, ground, radii, spread } from './places'

/**
 * The map at rest: folders afloat, each a soft round body whose ground is its number of functions.
 * The three largest have gravity. The largest pulls hardest; the second and third come and go, so
 * whatever is between them leans one way, then the other. Each has a place it belongs, and always
 * comes back to: a map that keeps changing cannot be learned. When the air goes still, only gravity is
 * left: everything falls to the largest, the nearest first, and stops there. Bodies that meet press flat against each other and never overlap.
 */
export interface Body {
  path: string
  /** How wide it is when nothing touches it, and how wide it is getting. */
  r: number
  goal: number
  /** 1 for the largest, by ground. */
  mass: number
  x: number
  y: number
  vx: number
  vy: number
  /** Where it belongs, and the pull it feels there on average. Null while nobody knows yet what calls what. */
  home: Spot | null
  /** Where it comes to rest against the others when the floating stops, and how long it takes to fall there. */
  nest: (Spot & { takes: number }) | null
  /** What it may not leave. */
  land: Box
  /** Where it is being pulled, smoothed: it stretches that way a little. */
  tx: number
  ty: number
  /** Grows while it is squeezed, so its ground stays about the same. */
  puff: number
  region: Region
}

interface Spot { x: number; y: number; px: number; py: number }

/** How many of the largest have gravity. */
const PULLERS = 3
/** The nearest two borders come. */
const GAP = 7
/** Pixels per second squared, one body-width away from the largest. */
const PULL = 26
/** Everything slowly goes around, or it would all end up in a heap. */
const SWIRL = 7.5
const DRAG = 0.55
/** How hard its own place draws a body back, per pixel away. On a small screen everything stays closer to home. */
const HOME = 0.36
const USUAL = 620
/** How fast the air calms down or picks up, and how closely everything then keeps to its way; both per second. */
const CALMING = 1.4
const REST = 2.4
/** Seconds that the nearest and the farthest take to fall to the largest. Floating off again is a little quicker. */
const FALL = [2.6, 5.6]
const RISE = 1.5

const STEP = 1 / 60
const SIN = Float64Array.from({ length: N }, (_, i) => Math.sin(-Math.PI / 2 + (i / N) * 2 * Math.PI))
const COS = Float64Array.from({ length: N }, (_, i) => Math.cos(-Math.PI / 2 + (i / N) * 2 * Math.PI))

/** What an area needs to be drawn: its folder and how many functions it has. */
export interface Ground { path: string; size: number }

/** The sky of a map that was just being made, for the finished one to go on from, once. */
let made: { source: string; sky: Sky } | null = null
export const hand = (source: string, sky: Sky) => void (made = { source, sky })
export function handed(source: string): Sky | null {
  const was = made?.source === source ? made.sky : null
  made = null
  return was
}

export class Sky {
  /** Largest first. */
  bodies: Body[]
  readonly land: Box
  time = 0
  /** 1 while everything floats, 0 when nothing moves but what is falling. */
  air: number
  /** For how many seconds everything has been falling. */
  fallen: number
  /** The most that anything still moves, in pixels per second. */
  private stir = 0

  /**
   * With `places`, everything belongs somewhere and floats around that. `was` keeps everything where
   * it is, in proportion, when only the window changed. `resting` starts it all fallen together.
   * `within` keeps folders to a part of the land each, and says how wide they are.
   */
  constructor(folders: Ground[], land: Box, was?: Sky, places?: Map<string, Pt>, { resting = false, within }: { resting?: boolean; within?: Map<string, { land: Box; r: number }> } = {}) {
    this.land = land
    this.fallen = was ? was.fallen : resting && places ? FALL[1] : 0
    const sorted = bySize(folders)
    const want = sorted.map((f) => ground(f.size))
    const radius = within ? sorted.map((f) => within.get(f.path)!.r) : radii(want, land), first = spread(radius, land)
    this.bodies = sorted.map((f, i): Body => {
      const r = radius[i], home = places?.get(f.path)
      const old = was?.bodies.find((b) => b.path === f.path)
      const w = was ? land.w / was.land.w : 1, h = was ? land.h / was.land.h : 1
      const at = !old ? (home ?? first[i])
        : home ? { x: home.x + (old.home ? (old.x - was!.belongs(old)!.x) * w : 0), y: home.y + (old.home ? (old.y - was!.belongs(old)!.y) * h : 0) }
        : { x: land.x + (old.x - was!.land.x) * w, y: land.y + (old.y - was!.land.y) * h }
      return {
        path: f.path,
        r,
        goal: r,
        mass: want[i] / want[0],
        x: at.x,
        y: at.y,
        vx: old?.vx ?? 0,
        vy: old?.vy ?? 0,
        home: home ? { ...home, px: 0, py: 0 } : null,
        nest: null,
        land: within?.get(f.path)?.land ?? land,
        tx: 0,
        ty: 0,
        puff: 1,
        region: { path: f.path, ring: new Float64Array(N * 2), mid: { x: 0, y: 0 }, box: { x: 0, y: 0, w: 0, h: 0 } },
      }
    })
    if (places) {
      this.settle()
      this.balance('home')
      this.balance('nest')
      // on from its own place to wherever it had fallen
      if (this.fallen) for (const b of this.bodies) {
        const at = this.belongs(b)!
        b.x += at.x - b.home!.x
        b.y += at.y - b.home!.y
      }
    }
    this.time = was?.time ?? 0
    this.air = was?.air ?? (places ? 0 : 1)
    // let go of overlaps before anybody looks
    this.step(was ? 1 : places ? 0.5 : 12, was ? was.falling === false : !resting)
    this.falling = was ? was.falling : resting
  }

  /** Finds where everything comes to rest: against the largest of those that share a piece of land. */
  private settle() {
    const { bodies } = this
    for (const land of new Set(bodies.map((b) => b.land))) {
      const mine = bodies.filter((b) => b.land === land)
      gather(mine.map((b) => b.home!), mine.map((b) => b.r), land).forEach((p, i) => (mine[i].nest = { ...p, px: 0, py: 0, takes: 0 }))
    }
    const far = bodies.map((b) => Math.hypot(b.nest!.x - b.home!.x, b.nest!.y - b.home!.y)), most = Math.max(...far, 1)
    bodies.forEach((b, i) => (b.nest!.takes = FALL[0] + ((FALL[1] - FALL[0]) * far[i]) / most))
  }

  /** Where a body belongs right now: its own place, the spot where it comes to rest, or on the way between. */
  belongs({ home, nest }: Body): Spot | null {
    if (!home || !nest || !this.fallen) return home
    const t = Math.min(1, this.fallen / nest.takes), s = t * t * (3 - 2 * t), to = (k: keyof Spot) => home[k] + (nest[k] - home[k]) * s
    return { x: to('x'), y: to('y'), px: to('px'), py: to('py') }
  }

  /** What gravity does to each body in such a spot, so that it only leans when that changes. */
  private balance(which: 'home' | 'nest') {
    const at = this.bodies.map((b) => ({ x: b.x, y: b.y }))
    for (const b of this.bodies) if (b[which]) [b.x, b.y] = [b[which].x, b[which].y]
    this.bodies.forEach((b, i) => {
      const spot = b[which]
      if (!spot) return
      const p = this.pull(spot, i, (n) => this.bodies[n].mass)
      spot.px = p.x
      spot.py = p.y
    })
    this.bodies.forEach((b, i) => ([b.x, b.y] = [at[i].x, at[i].y]))
  }

  /** New sizes, which each body then grows or shrinks to (or takes at once). */
  aim(sizes: Map<string, number>, now = false) {
    const was = this.bodies[0]
    this.bodies = [...this.bodies].sort((a, b) => sizes.get(b.path)! - sizes.get(a.path)! || (a.path < b.path ? -1 : 1))
    const want = this.bodies.map((b) => ground(sizes.get(b.path)!)), radius = radii(want, this.land)
    this.bodies.forEach((b, i) => {
      b.goal = radius[i]
      b.mass = want[i] / want[0]
      if (now) b.r = b.goal
    })
    if (now) this.step(was === this.bodies[0] ? 4 : 12)
  }

  /** How hard the nth largest pulls right now. The largest is steady; the other two take turns. */
  gravity(n: number): number {
    if (n >= Math.min(PULLERS, this.bodies.length)) return 0
    const { mass } = this.bodies[n]
    return n === 0 ? 1 : mass * (1 + 0.65 * Math.sin((this.time * 2 * Math.PI) / (n === 1 ? 47 : 61) + n * 2.1))
  }

  /** The pull at a place, in pixels per second squared, on everybody but `self`. */
  pull(at: Pt, self = -1, gravity = (n: number) => this.gravity(n)): Pt {
    const out = { x: 0, y: 0 }
    const unit = this.bodies[0].r * 2
    for (let n = 0; n < Math.min(PULLERS, this.bodies.length); n++) {
      const g = n === self ? 0 : gravity(n)
      if (!g) continue
      const dx = this.bodies[n].x - at.x, dy = this.bodies[n].y - at.y
      const d = Math.hypot(dx, dy) || 1
      // softened up close, where the two would be touching anyway
      const a = (PULL * g * unit * unit) / (d * d + (unit * unit) / 6)
      out.x += (dx / d) * a
      out.y += (dy / d) * a
    }
    return out
  }

  /** Whether it was last left falling, or at rest. */
  private falling = false

  /** Moves everything on by this many seconds, afloat or falling together. */
  step(seconds: number, afloat = true) {
    this.falling = !afloat
    for (let left = seconds; left > 1e-6; left -= STEP) this.tick(Math.min(STEP, left), afloat)
    this.shape()
  }

  /** Whether everything has fallen together and stopped. */
  get settled() {
    return this.fallen >= FALL[1] && this.air < 0.01 && this.stir < 0.5
  }

  private tick(dt: number, afloat: boolean) {
    const { bodies, land } = this
    this.fallen = Math.min(FALL[1], Math.max(0, this.fallen + (afloat ? -RISE : 1) * dt))
    // the wind only picks up as everything gets back to where it belongs
    this.air += ((afloat ? 1 - this.fallen / FALL[1] : 0) - this.air) * Math.min(1, dt * CALMING)
    const { air } = this, calm = 1 - air
    this.time += dt * air
    this.stir = 0
    const mx = land.x + land.w / 2, my = land.y + land.h / 2
    // in still air its spot draws harder, and the drag is just enough to arrive without swinging past
    const back = HOME * Math.max(1, USUAL / Math.min(land.w, land.h)) * air + REST * REST * calm
    const drag = DRAG * air + 2 * REST * calm
    const force = bodies.map((b, i) => {
      const p = this.pull(b, i, (n) => this.gravity(n) * air + this.bodies[n].mass * calm)
      const ease = Math.min(1, dt * (0.8 + 5 * calm))
      this.stir = Math.max(this.stir, Math.hypot(p.x - b.tx, p.y - b.ty) / 4)
      b.tx += (p.x - b.tx) * ease
      b.ty += (p.y - b.ty) * ease
      // around the middle, faster further out; the shape of the land rather than a circle
      const ux = (b.x - mx) / (land.w / 2), uy = (b.y - my) / (land.h / 2)
      const far = Math.min(1, Math.hypot(ux, uy) * 1.6)
      p.x += -uy * SWIRL * far * 1.6 * air
      p.y += ux * SWIRL * far * air
      // a little weather of its own, never quite repeating
      const s = 0.6 + i * 1.7
      const wind = (b.home ? 4.2 : 2.6) * air, gust = 1.6 * air
      p.x += wind * Math.sin(this.time * 0.31 + s * 3) + gust * Math.sin(this.time * 0.173 + s * 5)
      p.y += wind * Math.sin(this.time * 0.27 + s * 4) + gust * Math.sin(this.time * 0.149 + s * 2)
      const spot = this.belongs(b)
      if (spot) {
        p.x += (spot.x - b.x) * back - spot.px
        p.y += (spot.y - b.y) * back - spot.py
      } else if (i === 0) {
        // the largest belongs in the middle; the others may tug it about
        p.x -= (b.x - mx) * 0.16
        p.y -= (b.y - my) * 0.16
      }
      return p
    })
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j]
        const dx = b.x - a.x || 0.01, dy = b.y - a.y || 0.01
        const d = Math.hypot(dx, dy)
        // they feel each other a little before they touch
        const close = a.r + b.r + GAP * 3 - d
        if (close <= 0) continue
        const nx = dx / d, ny = dy / d
        const speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
        const push = close * 1.5 + (close * close) / (a.r + b.r) * 9 - speed * 0.9
        const share = a.mass + b.mass
        force[i].x -= (nx * push * b.mass) / share
        force[i].y -= (ny * push * b.mass) / share
        force[j].x += (nx * push * a.mass) / share
        force[j].y += (ny * push * a.mass) / share
      }
    }
    bodies.forEach((b, i) => {
      const f = force[i]
      b.r += (b.goal - b.r) * Math.min(1, dt * 2.5)
      const wall = (past: number) => (past > 0 ? past * 3 + (past * past * 6) / b.r : 0)
      f.x += wall(b.land.x + b.r - b.x) - wall(b.x + b.r - b.land.x - b.land.w)
      f.y += wall(b.land.y + b.r - b.y) - wall(b.y + b.r - b.land.y - b.land.h)
      b.vx = (b.vx + f.x * dt) * (1 - drag * dt)
      b.vy = (b.vy + f.y * dt) * (1 - drag * dt)
      this.stir = Math.max(this.stir, Math.hypot(b.vx, b.vy))
      b.x += b.vx * dt
      b.y += b.vy * dt
    })
  }

  /** Draws each body's outline: round, stretched towards what pulls it, flat where something is in the way. */
  private shape() {
    const { bodies, time } = this
    bodies.forEach((b, i) => {
      const { land } = b
      const pulled = Math.hypot(b.tx, b.ty)
      const stretch = Math.min(0.055, pulled / 900)
      const cx = pulled ? b.tx / pulled : 1, cy = pulled ? b.ty / pulled : 0
      // everything its border may not cross: how far away that is, and in which direction
      const lines: { far: number; nx: number; ny: number }[] = [
        { far: b.x - land.x, nx: -1, ny: 0 },
        { far: land.x + land.w - b.x, nx: 1, ny: 0 },
        { far: b.y - land.y, nx: 0, ny: -1 },
        { far: land.y + land.h - b.y, nx: 0, ny: 1 },
      ]
      for (const o of bodies) {
        if (o === b) continue
        const dx = o.x - b.x, dy = o.y - b.y, d = Math.hypot(dx, dy) || 1
        if (d < (b.r + o.r) * 1.5) lines.push({ far: (d * d + b.r * b.r - o.r * o.r) / (2 * d) - GAP / 2, nx: dx / d, ny: dy / d })
      }
      const { ring, box, mid } = b.region
      const size = b.r * b.puff
      let ground = 0, sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let k = 0; k < N; k++) {
        const c = COS[k], s = SIN[k]
        const along = c * cx + s * cy
        const angle = (k / N) * 2 * Math.PI
        const free = size * (1 + stretch * (2 * along * along - 1) + 0.012 * Math.sin(3 * angle + time * 0.35 + i) + 0.01 * Math.sin(2 * angle - time * 0.23 + i * 2))
        // a rounded "whichever is nearest", always inside every line
        let sum = 1
        for (const l of lines) {
          const facing = c * l.nx + s * l.ny
          if (facing <= 0.05) continue
          const q = (free * facing) / Math.max(l.far, 1)
          if (q > 0.35) sum += q ** 9
        }
        const r = free / sum ** (1 / 9)
        const x = b.x + c * r, y = b.y + s * r
        ring[k * 2] = x
        ring[k * 2 + 1] = y
        ground += r * r
        sx += x
        sy += y
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
      mid.x = sx / N
      mid.y = sy / N
      box.x = x0
      box.y = y0
      box.w = x1 - x0
      box.h = y1 - y0
      const lost = (b.r * b.r * N) / ground
      b.puff = Math.min(1.3, Math.max(1, b.puff * (1 + (Math.sqrt(lost) - 1) * 0.05)))
    })
  }

  /** The outlines as they are now. They keep changing in place while the sky moves. */
  regions(): Map<string, Region> {
    return new Map(this.bodies.map((b) => [b.path, b.region]))
  }
}
