// Where every box goes, and lines between them that never run through a box.
import type { Arch } from './arch'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
  row: number
}
export type Pt = [number, number]
export interface Laid {
  rects: Map<string, Rect>
  height: number
  route(from: string, to: string): Pt[]
}
/** Room left and right of the boxes for a line that has to go around them. */
const MARGIN = 20
const SIDE = 184
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export interface Ask {
  arch: Arch
  width: number
  /** The height there is; the gaps stretch to fill it. */
  room: number
  /** Boxes that show something inside; null for the plain picture. */
  active: Set<string> | null
  height(id: string, w: number): number
  /** The tightest gap between rows. */
  tight: number
}

export function layout({ arch, width, room, active, height, tight }: Ask): Laid {
  const narrow = width < 900
  const hasSide = arch.boxes.has('side')
  const beside = hasSide && !narrow && !active?.has('side')
  const left = MARGIN
  const right = width - (beside ? SIDE + MARGIN + 36 : MARGIN)
  const gapX = narrow ? 10 : 16
  const rects = new Map<string, Rect>()
  const rowOf = new Map(arch.rows.flatMap((r, i) => r.map((id) => [id, i] as const)))
  const skips = (id: string, past: number) => arch.edges.some((e) => e.from === id && rowOf.get(e.to)! > past)

  arch.rows.forEach((row, i) => {
    let x0 = left
    let x1 = right
    const open = !!active && row.some((id) => active.has(id))
    const callers = arch.edges.filter((e) => row.includes(e.to) && rowOf.get(e.from) === i - 1).map((e) => ({ id: e.from, r: rects.get(e.from)! }))
    const passed = arch.edges.some((e) => rowOf.get(e.from)! < i && rowOf.get(e.to)! > i)
    if (passed && callers.length && i > 1) {
      callers.sort((a, b) => a.r.x - b.r.x)
      const [a, b] = [callers[0], callers.at(-1)!]
      const make = (inset: (r: Rect) => number) => {
        // under a single box one side is room enough for the arrows that go on down
        x0 = a.r.x + (a !== b && skips(a.id, i) ? inset(a.r) : 0)
        x1 = b.r.x + b.r.w - (skips(b.id, i) ? inset(b.r) : 0)
      }
      make((r) => (open || r.w < 120 ? Math.min(40, r.w / 2) : r.w / 2))
      // row after row of this would leave nothing to read
      if ((x1 - x0) / row.length < (narrow ? 150 : 260)) make((r) => Math.min(40, r.w / 6))
    }
    const on = row.filter((id) => active?.has(id))
    const space = x1 - x0 - gapX * (row.length - 1)
    const small = on.length && on.length < row.length ? Math.min(width < 560 ? 34 : narrow ? 92 : 132, space / row.length) : 0
    const big = small ? (space - small * (row.length - on.length)) / on.length : space / row.length
    let x = x0
    for (const id of row) {
      const w = small && !active!.has(id) ? small : big
      rects.set(id, { x, y: 0, w, h: height(id, w), row: i })
      x += w + gapX
    }
  })

  const tall = arch.rows.map((row) => Math.max(...row.map((id) => rects.get(id)!.h)))
  const strip = hasSide && !beside ? height('side', width - MARGIN * 2) : 0
  const sum = tall.reduce((a, b) => a + b, 0) + (strip ? strip + 22 : 0)
  const gap = Math.floor(clamp((room - sum - 6) / (arch.rows.length - 1), tight, 62))
  const tops: number[] = []
  let y = 2
  arch.rows.forEach((row, i) => {
    tops.push(y)
    for (const id of row) rects.get(id)!.y = y
    y += tall[i] + (i < arch.rows.length - 1 ? gap : 0)
  })
  if (beside) {
    const [a, b] = [1, Math.max(1, arch.rows.length - 2)]
    const h = height('side', SIDE)
    const mid = (tops[a] + tops[b] + tall[b]) / 2
    rects.set('side', { x: width - SIDE - MARGIN, y: Math.round(mid - h / 2), w: SIDE, h, row: -1 })
  } else if (strip) {
    y += 22
    tops.push(y)
    tall.push(strip)
    rects.set('side', { x: MARGIN, y, w: width - MARGIN * 2, h: strip, row: arch.rows.length })
    y += strip
  }
  const under = (row: number) => tops[row] + tall[row] + (row === arch.rows.length - 1 ? 11 : gap / 2)
  const over = (row: number) => under(row - 1)

  const route = (from: string, to: string): Pt[] => {
    const a = rects.get(from)!
    const b = rects.get(to)!
    const up = b.row < a.row
    const [lo, hi] = [Math.min(a.row, b.row), Math.max(a.row, b.row)]
    const walls = [...rects.values()].filter((r) => r.row > lo && r.row < hi).sort((p, q) => p.x - q.x)
    const free = (x: number) => walls.every((r) => x < r.x - 7 || x > r.x + r.w + 7)
    const pin = (r: Rect, x: number) => clamp(x, r.x + 16, r.x + r.w - 16)
    if (a.row === b.row) {
      const [ax, bx] = [a.x + a.w / 2, b.x + b.w / 2]
      return [[ax, a.y], [ax, over(a.row)], [bx, over(a.row)], [bx, b.y]]
    }
    const [y0, y1] = up ? [a.y, b.y + b.h] : [a.y + a.h, b.y]
    // straight, in the widest clear stretch the two boxes share
    let s: Pt[] = [[Math.max(a.x, b.x) + 14, Math.min(a.x + a.w, b.x + b.w) - 14]]
    if (s[0][1] - s[0][0] < -14) s = []
    for (const r of walls) s = s.flatMap(([p, q]): Pt[] => [[p, Math.min(q, r.x - 8)], [Math.max(p, r.x + r.w + 8), q]])
    const best = s.filter(([p, q]) => q >= p).sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0]
    if (best) {
      const x = Math.round((best[0] + best[1]) / 2)
      return [[x, y0], [x, y1]]
    }
    const lanes = [left - 12, right + 12, ...walls.flatMap((r) => [r.x - 8, r.x + r.w + 8])].filter(free)
    const cost = (x: number) => Math.abs(x - (a.x + a.w / 2)) + Math.abs(x - (b.x + b.w / 2))
    const lane = walls.length ? lanes.sort((p, q) => cost(p) - cost(q))[0] : pin(b, a.x + a.w / 2)
    const [ax, bx] = [pin(a, lane), pin(b, lane)]
    const [m0, m1] = up ? [over(a.row), under(b.row)] : [under(a.row), over(b.row)]
    const pts: Pt[] = [[ax, y0], [ax, m0], [lane, m0], [lane, m1], [bx, m1], [bx, y1]]
    return pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1])
  }
  return { rects, height: y + 2, route }
}

/** The line as SVG, corners rounded, stopping short to leave room for its head. */
export function line(pts: Pt[], head: number): { d: string; tip: string } {
  const p = pts.map((x) => [...x] as Pt)
  const [ex, ey] = p.at(-1)!
  const [bx, by] = p.at(-2)!
  const len = Math.hypot(ex - bx, ey - by) || 1
  const [ux, uy] = [(ex - bx) / len, (ey - by) / len]
  p[p.length - 1] = [ex - ux * head, ey - uy * head]
  let d = `M${p[0][0]} ${p[0][1]}`
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i]
    const cut = (q: Pt): Pt => {
      const l = Math.hypot(q[0] - x, q[1] - y) || 1
      const r = Math.min(10, l / 2)
      return [x + ((q[0] - x) / l) * r, y + ((q[1] - y) / l) * r]
    }
    const [s, e] = [cut(p[i - 1]), cut(p[i + 1])]
    d += `L${s[0]} ${s[1]}Q${x} ${y} ${e[0]} ${e[1]}`
  }
  d += `L${p.at(-1)![0]} ${p.at(-1)![1]}`
  const w = head * 0.62
  const [cx, cy] = [ex - ux * head, ey - uy * head]
  return { d, tip: `M${ex} ${ey}L${cx - uy * w} ${cy + ux * w}L${cx + uy * w} ${cy - ux * w}Z` }
}
