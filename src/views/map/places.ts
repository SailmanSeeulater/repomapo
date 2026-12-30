import type { Box, Pt } from './geometry'

/** Folders that call each other, and how often, both ways together. */
export interface Tie { a: string; b: string; calls: number }

/** The part of the space that is covered. */
const FILL = 0.47
/** Everything is arranged on this first, so that a phone and a wide screen show the same map. */
const TABLE: Box = { x: 0, y: 0, w: 1100, h: 760 }
/** The room left between two folders, to float in: a part of the shorter side of the land. */
const ROOM = 0.035
/** How strongly callers draw together, and strangers keep apart. */
const PULL = 0.2
const PUSH = 0.2

/** The small ones still need room for their name. */
export const ground = (size: number) => Math.max(size, 9) ** 0.8
/** How wide each body is, so that together they cover the same part of any land. */
export function radii(want: number[], land: Box): number[] {
  const all = want.reduce((a, b) => a + b, 0), most = Math.min(land.w, land.h) * 0.34
  return want.map((w) => Math.min(most, Math.sqrt((w / all) * FILL * land.w * land.h / Math.PI)))
}
/** Largest first, always in the same order. */
export const bySize = <T extends { path: string; size: number }>(folders: T[]) => [...folders].sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1))
/** Without knowing anything but sizes: the largest in the middle, the next two to its sides, the rest around them. */
export function spread(all: number[], land: Box): Pt[] {
  return all.map((r, i) => {
    const out = i === 0 ? 0 : i < 3 ? 0.56 : 0.62 + (0.3 * i) / all.length
    const at = i === 1 ? Math.PI * 0.94 : i === 2 ? -0.16 : i * 2.399963 + (i % 2 ? 0 : 0.35)
    return { x: land.x + land.w / 2 + Math.cos(at) * out * (land.w / 2 - r), y: land.y + land.h / 2 + Math.sin(at) * out * (land.h / 2 - r) }
  })
}

/** Where everything belongs, on the table. */
export interface Plan { paths: string[]; want: number[]; near: Float64Array[]; at: Pt[] }

/**
 * Where each folder belongs: the largest in the middle, and what calls each other most side by side.
 * The same folders and calls always give the same places. This is the slow part, done once for a repo.
 */
export function arrange(folders: { path: string; size: number }[], ties: Tie[]): Plan {
  const sorted = bySize(folders), want = sorted.map((f) => ground(f.size)), n = sorted.length
  const nth = new Map(sorted.map((f, i) => [f.path, i]))
  const calls = sorted.map(() => new Float64Array(n)), all = new Float64Array(n)
  for (const t of ties) {
    const a = nth.get(t.a), b = nth.get(t.b)
    if (a == null || b == null || a === b) continue
    calls[a][b] += t.calls
    calls[b][a] += t.calls
    all[a] += t.calls
    all[b] += t.calls
  }
  // a share of what the two do, so a small folder is as close to its one caller as a large one
  const near = calls.map((row, a) => row.map((c, b) => (c ? c / Math.sqrt(all[a] * all[b]) : 0)))

  const r = radii(want, TABLE)
  if (!n) return { paths: [], want, near, at: [] }
  let best = spread(r, TABLE)
  relax(best, r, near, TABLE, 200)
  let least = strain(best, r, near, TABLE)
  // two at a time change places, for as long as that brings callers closer
  for (let round = 0, better = true; better && round < 4; round++) {
    better = false
    for (let i = 1; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const next = best.map((p) => ({ ...p }))
        ;[next[i], next[j]] = [next[j], next[i]]
        // hopeless ones are not worth letting go
        if (strain(next, r, near, TABLE) > least * 2) continue
        relax(next, r, near, TABLE, 24)
        const s = strain(next, r, near, TABLE)
        if (s < least * 0.999) {
          best = next
          least = s
          better = true
        }
      }
  }
  return { paths: sorted.map((f) => f.path), want, near, at: best }
}

/** The same places on this land, for bodies as wide as `r` says, or as wide as the land has room for. */
export function placesOn({ paths, want, near, at }: Plan, land: Box, r = radii(want, land)): Map<string, Pt> {
  const fit = at.map((p) => ({ x: land.x + (p.x / TABLE.w) * land.w, y: land.y + (p.y / TABLE.h) * land.h }))
  relax(fit, r, near, land, 300)
  return new Map(paths.map((path, i) => [path, fit[i]]))
}

/** The nearest two borders come, once everything has fallen together. */
const TOUCH = 8
/**
 * Where everything ends up when the floating stops: the largest in the middle, and the others fallen
 * against it from wherever they belong, so what was left of it still is. The next two pull a little too.
 */
export function gather(from: Pt[], r: number[], land: Box): Pt[] {
  const at = from.map((p) => ({ ...p })), n = at.length, side = Math.min(land.w, land.h)
  if (!n) return at
  const mid = { x: land.x + land.w / 2, y: land.y + land.h / 2 }
  // the whole moves along with the largest, so that nobody is on the wrong side of it to begin with
  const dx = mid.x - at[0].x, dy = mid.y - at[0].y
  for (const p of at) (p.x += dx), (p.y += dy)
  const apart = () => {
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const d = between(at[i], at[j]), over = r[i] + r[j] + TOUCH - d
        if (over <= 0) continue
        const x = ((at[j].x - at[i].x || 0.01) / d) * over, y = ((at[j].y - at[i].y) / d) * over
        // the larger gives way less, and the largest not at all
        const mine = i === 0 ? 0 : (r[j] * r[j]) / (r[i] * r[i] + r[j] * r[j])
        at[i].x -= x * mine
        at[i].y -= y * mine
        at[j].x += x * (1 - mine)
        at[j].y += y * (1 - mine)
      }
    for (let i = 1; i < n; i++) {
      at[i].x = Math.min(Math.max(at[i].x, land.x + r[i]), Math.max(land.x + r[i], land.x + land.w - r[i]))
      at[i].y = Math.min(Math.max(at[i].y, land.y + r[i]), Math.max(land.y + r[i], land.y + land.h - r[i]))
    }
  }
  const ROUNDS = 500
  for (let round = 0; round < ROUNDS; round++) {
    const go = side * 0.008 * (1 - round / ROUNDS)
    for (let i = 1; i < n; i++) {
      let x = 0, y = 0
      for (let k = 0; k < Math.min(3, n); k++) {
        if (k === i) continue
        const d = between(at[i], at[k]), g = (k ? 0.3 * (r[k] / r[0]) ** 2 : 1) / (d + side * 0.1)
        x += ((at[k].x - at[i].x) / d) * g
        y += ((at[k].y - at[i].y) / d) * g
      }
      const all = Math.hypot(x, y) || 1
      at[i].x += (x / all) * go
      at[i].y += (y / all) * go
    }
    apart()
  }
  for (let round = 0; round < 60; round++) apart()
  return at
}

const between = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y) || 0.01

/** How far this is from what is wanted: callers together, nobody on top of another, the largest in the middle. */
function strain(at: Pt[], r: number[], near: Float64Array[], land: Box): number {
  const side = Math.min(land.w, land.h), room = side * ROOM
  let sum = (between(at[0], { x: land.x + land.w / 2, y: land.y + land.h / 2 }) / side) * 0.5
  for (let i = 0; i < at.length; i++)
    for (let j = i + 1; j < at.length; j++) {
      const gap = between(at[i], at[j]) - r[i] - r[j] - room
      sum += gap > 0 ? (near[i][j] * gap) / side : ((gap * gap) / (side * side)) * 40
    }
  return sum
}

/** Lets go: callers draw together, everything makes room, and the edge holds. */
function relax(at: Pt[], r: number[], near: Float64Array[], land: Box, rounds: number) {
  const n = at.length, side = Math.min(land.w, land.h), room = side * ROOM
  if (!n) return
  const mid = { x: land.x + land.w / 2, y: land.y + land.h / 2 }
  const dx = new Float64Array(n), dy = new Float64Array(n)
  for (let round = 0; round < rounds; round++) {
    dx.fill(0)
    dy.fill(0)
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const d = between(at[i], at[j]), gap = d - r[i] - r[j] - room
        // strangers keep a little more apart, which spreads the map over the land
        const by = gap > 0 ? near[i][j] * gap * PULL - ((1 - near[i][j]) * side * PUSH) / (gap + side * 0.25) : gap * 0.5
        const x = ((at[j].x - at[i].x) / d) * by, y = ((at[j].y - at[i].y) / d) * by
        // the larger of the two gives way less
        const mine = (r[j] * r[j]) / (r[i] * r[i] + r[j] * r[j])
        dx[i] += x * mine
        dy[i] += y * mine
        dx[j] -= x * (1 - mine)
        dy[j] -= y * (1 - mine)
      }
    dx[0] += (mid.x - at[0].x) * 0.3
    dy[0] += (mid.y - at[0].y) * 0.3
    for (let i = 0; i < n; i++) {
      const edge = r[i] + room / 2
      at[i].x = Math.min(Math.max(at[i].x + dx[i] * 0.6, land.x + edge), Math.max(land.x + edge, land.x + land.w - edge))
      at[i].y = Math.min(Math.max(at[i].y + dy[i] * 0.6, land.y + edge), Math.max(land.y + edge, land.y + land.h - edge))
    }
  }
}
