import type { Step } from './steps'

export interface Place {
  /** Step index. */
  i: number
  x: number
  y: number
  w: number
  h: number
  col: 0 | 1
}
export interface Box {
  name: string
  /** Where its name starts: in line with its rows, clear of the lane. */
  nameX: number
  x: number
  y: number
  w: number
  h: number
}
export interface Wire {
  /** The step it arrives at. */
  to: number
  d: string
}
export interface Plan {
  boxes: Box[]
  places: Map<number, Place>
  wires: Wire[]
  height: number
  /** One-line rows, without the function's real name. */
  tight: boolean
}

/** Sizes to try, roomiest first: only the first has space for the function's real name. */
const FITS = [
  { row: 46, gap: 6, head: 34, foot: 12, boxGap: 16 },
  { row: 32, gap: 6, head: 34, foot: 12, boxGap: 16 },
  { row: 28, gap: 4, head: 28, foot: 8, boxGap: 8 },
]
type Fit = (typeof FITS)[number]
/** Room beside the rows, on the outer side of a folder, where calls inside one column run. */
const LANE = 40
const INNER = 12

/**
 * The folders this request touches, each a box with its functions in the order they ran. The folder
 * the request starts in is top left, the rest go to whichever column is shorter. One column when
 * there is no room for two.
 */
export function layout(steps: Step[], visible: number[], entry: string, W: number, H: number): Plan {
  const wide = W >= 600
  const tries = FITS.map((fit) => arrange(steps, visible, entry, W, H, wide, fit))
  // when even the smallest needs scrolling, the middle size is the nicer one to scroll
  return tries.find((p) => p.height <= H) ?? tries[1]
}

function arrange(steps: Step[], visible: number[], entry: string, W: number, H: number, wide: boolean, fit: Fit): Plan {
  const { row, gap: rowGap, head, foot, boxGap } = fit
  const by = new Map<string, number[]>()
  for (const i of visible) (by.get(steps[i].folder) ?? by.set(steps[i].folder, []).get(steps[i].folder)!).push(i)
  const first = steps.find((s) => s.id === entry)?.folder
  const names = [...by.keys()].sort((a, b) => Number(b === first) - Number(a === first))
  const gap = wide ? Math.min(110, W * 0.13) : 0
  const w = wide ? Math.min(400, (W - gap) / 2) : W
  const x0 = wide ? (W - gap - 2 * w) / 2 : 0
  const tall = [0, 0]
  const put: { name: string; col: 0 | 1; y: number; h: number }[] = []
  names.forEach((name, n) => {
    const h = head + by.get(name)!.length * (row + rowGap) - rowGap + foot
    const col = !wide || n === 0 || tall[0] < tall[1] ? 0 : 1
    const y = tall[col] ? tall[col] + boxGap : 0
    tall[col] = y + h
    put.push({ name, col, y, h })
  })
  const height = Math.max(...tall)
  const top = Math.max(0, (H - height) / 2)
  // a single folder sits in the middle, not in a half-empty pair of columns
  const alone = wide && names.length === 1
  // the lane is only kept free where a call runs inside the column
  const col = new Map(put.map((b) => [b.name, b.col]))
  const seen = new Set(visible)
  const lane = [0, 1].map((c) => (visible.some((i) => col.get(steps[i].folder) === c && seen.has(steps[i].parent) && col.get(steps[steps[i].parent].folder) === c) ? LANE : INNER))
  const boxes: Box[] = []
  const places = new Map<number, Place>()
  for (const b of put) {
    const x = alone ? (W - w) / 2 : x0 + b.col * (w + gap)
    const y = top + b.y + (wide ? (height - tall[b.col]) / 2 : 0)
    const rowX = x + (b.col ? INNER : lane[0])
    boxes.push({ name: b.name, nameX: rowX + 2, x, y, w, h: b.h })
    by.get(b.name)!.forEach((i, n) => places.set(i, { i, x: rowX, y: y + head + n * (row + rowGap), w: w - lane[b.col] - INNER, h: row, col: b.col }))
  }
  const wires: Wire[] = []
  for (const i of visible) {
    const to = places.get(i)!
    const from = places.get(steps[i].parent)
    if (from) wires.push({ to: i, d: wire(from, to, rowGap) })
  }
  return { boxes, places, wires, height: Math.max(height, 0), tight: fit !== FITS[0] }
}

function wire(a: Place, b: Place, rowGap: number): string {
  const r = Math.round
  if (a.col !== b.col) {
    const right = b.col === 1
    const [x1, x2] = right ? [a.x + a.w, b.x] : [a.x, b.x + b.w]
    const [y1, y2] = [a.y + a.h / 2, b.y + b.h / 2]
    const mid = (x1 + x2) / 2
    return `M${r(x1)} ${r(y1)}C${r(mid)} ${r(y1)} ${r(mid)} ${r(y2)} ${r(x2)} ${r(y2)}`
  }
  // inside a column: out to the lane, along it, and back in, further out the longer the way
  const out = a.col === 0 ? -1 : 1
  const x = a.col === 0 ? a.x : a.x + a.w
  const rows = Math.abs(b.y - a.y) / (a.h + rowGap)
  const lane = x + out * Math.min(LANE - 8, 11 + rows * 3.2)
  const y1 = a.y + a.h / 2 + 5
  const y2 = b.y + b.h / 2 - 5
  const k = Math.min(9, Math.abs(lane - x), Math.abs(y2 - y1) / 2)
  const s = y2 > y1 ? 1 : -1
  return `M${r(x)} ${r(y1)}L${r(lane - out * k)} ${r(y1)}Q${r(lane)} ${r(y1)} ${r(lane)} ${r(y1 + s * k)}L${r(lane)} ${r(y2 - s * k)}Q${r(lane)} ${r(y2)} ${r(lane - out * k)} ${r(y2)}L${r(x)} ${r(y2)}`
}
