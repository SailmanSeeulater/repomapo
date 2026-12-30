export interface Pt { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

/** Where the map may lie at rest: under the search field and the line below it, above the menu and the key. */
export const landOf = (w: number, h: number, colours = 0, halves = false): Box => {
  // split in two, the names of the sides are where the line would be
  const top = halves ? (w >= 700 ? 148 : 84) : w >= 560 ? 144 : 208
  // on a phone the buttons take a second line, and so does the key
  return { x: 20, y: top, w: w - 40, h: Math.max(420, h - top - (w < 560 && colours ? 88 : 54)) }
}

/** How big an area's name is, and how wide it may run, so that it stays on its ground. */
export const nameFor = ({ box }: Region) => ({ font: box.w < 100 ? 12.5 : Math.min(Math.max(Math.sqrt(box.w * box.h) / 13, 15), 27), wide: Math.max(box.w - (box.w < 100 ? 6 : 16), 58) })

/** Every outline has this many points, starting straight above its middle, so any can turn into any other. */
export const N = 120
export type Ring = Float64Array

export interface Region {
  path: string
  ring: Ring
  mid: Pt
  box: Box
}

function areaMid(ps: Pt[]): { area: number; mid: Pt } {
  let a = 0, x = 0, y = 0
  ps.forEach((p, i) => {
    const q = ps[(i + 1) % ps.length]
    const c = p.x * q.y - q.x * p.y
    a += c
    x += (p.x + q.x) * c
    y += (p.y + q.y) * c
  })
  return Math.abs(a) < 1e-6 ? { area: 0, mid: ps[0] ?? { x: 0, y: 0 } } : { area: Math.abs(a / 2), mid: { x: x / (3 * a), y: y / (3 * a) } }
}

/** A plain rounded box, as many small steps so it can be bent. */
function tile(b: Box): Pt[] {
  const r = Math.min(34, b.w / 3, b.h / 3)
  const out: Pt[] = []
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 14))
    for (let i = 0; i < n; i++) out.push({ x: x0 + ((x1 - x0) * i) / n, y: y0 + ((y1 - y0) * i) / n })
  }
  const turn = (cx: number, cy: number, from: number) => {
    for (let i = 0; i < 6; i++) out.push({ x: cx + r * Math.cos(from + (i / 6) * (Math.PI / 2)), y: cy + r * Math.sin(from + (i / 6) * (Math.PI / 2)) })
  }
  const { x, y, w, h } = b
  side(x + r, y, x + w - r, y)
  turn(x + w - r, y + r, -Math.PI / 2)
  side(x + w, y + r, x + w, y + h - r)
  turn(x + w - r, y + h - r, 0)
  side(x + w - r, y + h, x + r, y + h)
  turn(x + r, y + h - r, Math.PI / 2)
  side(x, y + h - r, x, y + r)
  turn(x + r, y + r, Math.PI)
  return out
}

/** How far the land leans at a place. Everything on it leans along, so borders bend but nothing meets. */
const LEAN = 15
const lean = (p: Pt, o: Pt): Pt => ({ x: p.x + LEAN * Math.sin((p.y - o.y) / 150 + 0.6), y: p.y + LEAN * Math.sin((p.x - o.x) / 190 + 2.2) })

/** The outline as N evenly spaced points, corners rounded off by about `soft` pixels. */
function ringOf(ps: Pt[], soft: number): Ring {
  const { mid } = areaMid(ps)
  // start where a line straight up from the middle leaves the shape
  let start = 0, from: Pt = ps[0]
  ps.forEach((p, i) => {
    const q = ps[(i + 1) % ps.length]
    if ((p.x - mid.x) * (q.x - mid.x) > 0 || p.x === q.x) return
    const y = p.y + ((mid.x - p.x) / (q.x - p.x)) * (q.y - p.y)
    if (y < mid.y) [start, from] = [i, { x: mid.x, y }]
  })
  const loop = [from, ...ps.slice(start + 1), ...ps.slice(0, start + 1), from]
  const at = [0]
  for (let i = 1; i < loop.length; i++) at.push(at[i - 1] + Math.hypot(loop[i].x - loop[i - 1].x, loop[i].y - loop[i - 1].y))
  const total = at.at(-1)!
  let pts: Pt[] = []
  for (let n = 0, j = 1; n < N; n++) {
    const d = (n / N) * total
    while (at[j] < d) j++
    const f = (d - at[j - 1]) / (at[j] - at[j - 1] || 1)
    pts.push({ x: loop[j - 1].x + (loop[j].x - loop[j - 1].x) * f, y: loop[j - 1].y + (loop[j].y - loop[j - 1].y) * f })
  }
  const reach = Math.min(12, Math.round(soft / (total / N)))
  for (let pass = 0; pass < 2 && reach > 0; pass++)
    pts = pts.map((_, i) => {
      let x = 0, y = 0
      for (let k = -reach; k <= reach; k++) {
        const p = pts[(i + k + N) % N]
        x += p.x
        y += p.y
      }
      return { x: x / (2 * reach + 1), y: y / (2 * reach + 1) }
    })
  const out = new Float64Array(N * 2)
  pts.forEach((p, i) => ((out[i * 2] = p.x), (out[i * 2 + 1] = p.y)))
  return out
}

export function within(ring: Ring, x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = N - 1; i < N; j = i++) {
    const ay = ring[i * 2 + 1], by = ring[j * 2 + 1]
    if (ay > y !== by > y && x < ((ring[j * 2] - ring[i * 2]) * (y - ay)) / (by - ay) + ring[i * 2]) hit = !hit
  }
  return hit
}

/** The highest place in a region with this much room to both sides. */
export function ceiling({ ring, mid, box }: Region, half: number): number {
  for (let y = box.y; y < mid.y; y += 2) if (within(ring, mid.x - half, y) && within(ring, mid.x + half, y)) return y
  return box.y + box.h * 0.2
}

/** Where a folder's functions live: evenly over its region, in rows, neighbours from the same file together. */
export function homes(region: Region, n: number): Pt[] {
  const { ring, mid, box } = region
  // a little smaller than the region, so nothing sits on the border
  const inside = (x: number, y: number) => within(ring, mid.x + (x - mid.x) / 0.88, mid.y + (y - mid.y) / 0.88)
  for (let dy = 90; ; dy *= 0.94) {
    const dx = dy * 4
    const out: Pt[] = []
    for (let r = 0, y = box.y + box.h * 0.12 + dy / 2; y < box.y + box.h; y += dy, r++) for (let x = box.x + (r % 2 ? dx * 0.75 : dx * 0.25); x < box.x + box.w; x += dx) if (inside(x, y) && inside(x + dx * 1.7, y)) out.push({ x, y })
    if (out.length >= n || dy < 0.5) return Array.from({ length: n }, (_, i) => out[Math.floor(((i + 0.5) * out.length) / n)] ?? mid)
  }
}

export interface TripLayout {
  regions: Region[]
  pins: Pt[]
  /** Pins whose words stand on the left, because the road leaves to the right. */
  flip: boolean[]
  /** Room for a pin's words. */
  label: number
  tight: boolean
  /** Everything there is to see. */
  box: Box
}

const GAP = 10

/**
 * The map while following one thing: only its regions, each grown to hold its pins, on the same side
 * of each other as at rest where that fits. Pins are a fixed, readable size, so it can come out
 * bigger than `room`; the camera then follows the current pin.
 */
export function tripLayout(paths: string[], rest: Map<string, Region>, whole: Box): TripLayout {
  const room = { x: whole.x + LEAN, y: whole.y + LEAN, w: whole.w - 2 * LEAN, h: whole.h - 2 * LEAN }
  const names = [...new Set(paths)]
  const pinsOf = names.map((p) => paths.flatMap((q, i) => (q === p ? [i] : [])))
  const cw = room.w < 520 ? 160 : 186
  // a low window: pins move closer and give up a line of words
  const tight = room.h < 480
  const ch = tight ? 48 : 58, HEAD = tight ? 34 : 40, PAD = tight ? 12 : 18
  let best: { cost: number; rows: { i: number; cols: number; w: number; h: number }[][]; w: number; h: number } | null = null
  const orders = permutations(names.map((_, i) => i))
  const most = Math.max(...pinsOf.map((p) => p.length))
  for (const tall of [...new Set([2, 3, 4, 5, 6, 7, 9, 12].map((t) => Math.min(t, most)))]) {
    const dims = pinsOf.map((p, i) => {
      const cols = Math.ceil(p.length / tall)
      return { i, cols, w: cols * cw + 36, h: HEAD + Math.ceil(p.length / cols) * ch + PAD }
    })
    for (const order of orders)
      for (let split = 0; split < 1 << (names.length - 1); split++) {
        const rows: (typeof dims)[] = [[]]
        order.forEach((o, k) => {
          if (k && split & (1 << (k - 1))) rows.push([])
          rows.at(-1)!.push(dims[o])
        })
        const w = Math.max(...rows.map((r) => r.reduce((a, d) => a + d.w, 0) + GAP * (r.length - 1)))
        const h = rows.reduce((a, r) => a + Math.max(...r.map((d) => d.h)), 0) + GAP * (rows.length - 1)
        let cost = Math.max(0, w - room.w) * 8 + Math.max(0, h - room.h) * 4
        cost += dims.reduce((a, d) => a + d.cols, 0) * 25
        // wasted ground: regions stretched far beyond their pins
        for (const r of rows) {
          const rh = Math.max(...r.map((d) => d.h)), rw = r.reduce((a, d) => a + d.w, 0)
          for (const d of r) cost += Math.sqrt(Math.max(0, (d.w * rh * w) / rw - d.w * d.h)) * 0.7
        }
        // the same side of each other as at rest
        const at = new Map<number, Pt>()
        rows.forEach((r, y) => r.forEach((d, x) => at.set(d.i, { x: (x + 0.5) / r.length, y: (y + 0.5) / rows.length })))
        for (let a = 0; a < names.length; a++)
          for (let b = a + 1; b < names.length; b++) {
            const p = rest.get(names[a])!.mid, q = rest.get(names[b])!.mid, s = at.get(a)!, t = at.get(b)!
            const l = Math.hypot(q.x - p.x, q.y - p.y) || 1, m = Math.hypot(t.x - s.x, t.y - s.y) || 1
            cost += 240 * (1 - ((q.x - p.x) * (t.x - s.x) + (q.y - p.y) * (t.y - s.y)) / (l * m))
          }
        if (!best || cost < best.cost) best = { cost, rows, w, h }
      }
  }
  const { rows, w, h } = best!
  // use some of the room that is left over
  const W = Math.max(w, Math.min(room.w, w * 1.35)), H = Math.max(h, Math.min(room.h, h * 1.35))
  const box = { x: W > room.w ? room.x : room.x + (room.w - W) / 2, y: H > room.h ? room.y : room.y + (room.h - H) / 2, w: W, h: H }
  const pins: Pt[] = paths.map(() => ({ x: 0, y: 0 }))
  const flip = paths.map(() => false)
  const regions: Region[] = []
  const extra = (H - h) / rows.length
  let y = box.y
  let label = 210
  for (const r of rows) {
    const rh = Math.max(...r.map((d) => d.h)) + extra
    const spare = W - r.reduce((a, d) => a + d.w, 0) - GAP * (r.length - 1)
    const cells = r.reduce((a, d) => a + d.cols, 0)
    let x = box.x
    r.forEach((d, nth) => {
      const b = { x, y, w: d.w + (spare * d.cols) / cells, h: rh }
      const mine = pinsOf[d.i]
      const per = Math.ceil(mine.length / d.cols)
      const sx = Math.min((b.w - 36) / d.cols, cw * 1.35)
      const sy = Math.min((b.h - HEAD - PAD) / per, 92)
      const left = b.x + (b.w - sx * d.cols) / 2 + 16
      const top = b.y + HEAD + (b.h - HEAD - PAD - sy * per) / 2 + sy / 2
      // first in its row, and the road goes on to the regions beside it more than to those above or below
      const next = (i: number) => r.some((o) => o !== d && names[o.i] === paths[i])
      const roads = mine.flatMap((i) => [i - 1, i + 1]).filter((i) => i >= 0 && i < paths.length && paths[i] !== paths[mine[0]])
      const turned = nth === 0 && d.cols === 1 && r.length > 1 && roads.filter(next).length > roads.length / 2
      mine.forEach((s, k) => {
        const col = Math.floor(k / per)
        // down one column and up the next, the way a road would turn
        const row = col % 2 ? per - 1 - (k % per) : k % per
        flip[s] = turned
        pins[s] = lean({ x: left + col * sx + (turned ? sx - 32 : 0), y: top + row * sy }, box)
      })
      label = Math.min(label, sx - 40)
      regions.push({ path: names[d.i], ring: ringOf(tile(b).map((p) => lean(p, box)), 6), mid: { x: 0, y: 0 }, box: b })
      x += b.w + GAP
    })
    y += rh + GAP
  }
  // a region's name goes in whichever top corner has less road running through it
  const dots = pins.slice(1).flatMap((b, i) => Array.from({ length: 40 }, (_, k) => along(pins[i], b, k / 39)))
  for (const r of regions) {
    const wide = (r.path.length - r.path.lastIndexOf('/')) * 8 + 8
    const corners = [r.box.x + 24, r.box.x + r.box.w - 24 - wide].map((x) => lean({ x, y: r.box.y + (tight ? 20 : 24) }, box))
    const hits = corners.map((c) => dots.filter((d) => d.x > c.x - 8 && d.x < c.x + wide + 8 && Math.abs(d.y - c.y) < 14).length)
    r.mid = corners[hits[1] < hits[0] ? 1 : 0]
  }
  return { regions, pins, flip, label, tight, box }
}

function permutations(a: number[]): number[][] {
  if (a.length < 2) return [a]
  return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]))
}

/** The road from one pin to the next: a slight bend, always to the same hand, so there and back stay apart. */
function bendOf(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1
  const bend = Math.min(44, d * 0.13)
  return { x: (a.x + b.x) / 2 - (dy / d) * bend, y: (a.y + b.y) / 2 + (dx / d) * bend }
}
function along(a: Pt, b: Pt, t: number): Pt {
  const c = bendOf(a, b), u = 1 - t
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }
}
export function road(a: Pt, b: Pt): string {
  const c = bendOf(a, b)
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`
}

export function outline(r: Ring): string {
  // through the middles of the sides, with the points as handles: smooth however far it is zoomed
  let d = ''
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N
    const mx = (r[i * 2] + r[j * 2]) / 2, my = (r[i * 2 + 1] + r[j * 2 + 1]) / 2
    d += i ? `Q${r[i * 2].toFixed(1)} ${r[i * 2 + 1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}` : `M${mx.toFixed(1)} ${my.toFixed(1)}`
  }
  const mx = (r[0] + r[2]) / 2, my = (r[1] + r[3]) / 2
  return `${d}Q${r[0].toFixed(1)} ${r[1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}Z`
}
