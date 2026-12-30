import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Folder, Model, Part } from '../../data/model'
import { halvesOn, split } from './halves'
import type { Meaning } from '../../data/tones'
import { ceiling, homes, N, nameFor, outline, road, tripLayout, type Box, type Pt, type Region, type Ring, type Size } from './geometry'
import { arrange, placesOn } from './places'
import { handed, Sky } from './sky'
import type { Trip } from './trip'
import { forPage, toward } from '../keys'
import { bandsOf, isAway, saidOf, toneClass, type Look, type Pick } from '../ToneKey'

interface Cam { x: number; y: number; k: number }
/** Everything that glides: where the camera is, and the outline, name and strength of each region. */
interface Live { cam: Cam; rings: Map<string, Ring>; names: Map<string, Pt>; seen: Map<string, number> }

export interface StageProps {
  model: Model
  /** The map split into a frontend and a backend. */
  halves: boolean
  /** The colours of each folder, and what they stand for. */
  looks: Map<string, Look>
  meanings: Meaning[]
  size: Size
  /** Where the map may lie at rest. */
  land: Box
  /** What the search field and the sheet leave free now, and with the sheet folded. */
  room: Box
  calm: Box
  folder: Folder | null
  fn: Part | null
  /** The reader asked the map not to float. */
  hold: boolean
  trip: Trip | null
  step: number
  notes: Map<string, string>
  /** The side of the app the reader picked out. */
  picked: Pick | null
  onFolder(f: Folder): void
  onStop(i: number): void
  onFn(p: Part): void
  /** The reader has taken hold of the map, or let it go back. */
  onMoved(v: boolean): void
}

export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** Zoomed in this far, regions show what is in them. */
const NEAR = 1.6
const FAR = 7
/** How long the map stays at rest after the pointer has left a folder, in ms. */
const LINGER = 700
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b)

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** A line between two names, leaving room for their words. */
function tie(a: Pt, b: Pt): string {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1
  const clear = Math.min(d * 0.42, 1 / Math.hypot(dx / d / 74, dy / d / 34))
  const at = (p: Pt, by: number): Pt => ({ x: p.x + (dx / d) * by, y: p.y + (dy / d) * by })
  return road(at(a, clear), at(b, -clear))
}

let pen: CanvasRenderingContext2D | null = null
function widthOf(text: string): number {
  pen ??= document.createElement('canvas').getContext('2d')!
  pen.font = '500 13px "Hanken Grotesk Variable"'
  return pen.measureText(text).width
}

const fitted = (b: Box, room: Box, most: number): Cam => {
  const k = Math.min(room.w / b.w, room.h / b.h, most)
  return { k, x: room.x + room.w / 2 - (b.x + b.w / 2) * k, y: room.y + room.h / 2 - (b.y + b.h / 2) * k }
}

export function Stage({ model, halves, looks, meanings, size, land, room, calm, folder, fn, hold, trip, step, notes, picked, onFolder, onStop, onFn, onMoved }: StageProps) {
  const root = useRef<HTMLDivElement>(null)
  const { x: lx, y: ly, w: lw, h: lh } = land
  /** How it all lies before anything has moved: which side of each other folders keep on a trip, and the size of their names. */
  const grounds = useMemo(() => model.folders.map((f) => ({ path: f.path, size: f.parts.length })), [model])
  const links = useMemo(() => model.folders.flatMap((f) => [...f.to].map(([b, calls]) => ({ a: f.path, b, calls }))), [model])
  const plot = useMemo(() => arrange(grounds, links), [grounds, links])
  const parts = useMemo(() => (halves ? split(model.folders, links) : null), [halves, model, links])
  const two = useMemo(() => (parts ? halvesOn(parts, { x: lx, y: ly, w: lw, h: lh }, lw >= 660) : null), [parts, lx, ly, lw, lh])
  const places = useMemo(() => two?.places ?? placesOn(plot, { x: lx, y: ly, w: lw, h: lh }), [two, plot, lx, ly, lw, lh])
  const within = two?.within
  const start = useMemo(() => new Sky(grounds, { x: lx, y: ly, w: lw, h: lh }, undefined, places, { within }).regions(), [grounds, places, within, lx, ly, lw, lh])
  const lastSky = useRef<{ model: Model; halves: boolean; sky: Sky } | null>(null)
  /** Nothing may be seen to fall: it is all together at once. */
  const atOnce = hold && still()
  const holding = useRef(hold)
  holding.current = hold
  const sky = useMemo(() => {
    const last = lastSky.current, land = { x: lx, y: ly, w: lw, h: lh }
    const was = last?.model === model && last.halves === halves && !atOnce ? last.sky : undefined
    const made = new Sky(grounds, land, was, places, { resting: holding.current, within })
    if (atOnce) made.step(4, false)
    return made
  }, [model, halves, atOnce, grounds, places, within, lx, ly, lw, lh])
  useEffect(() => void (lastSky.current = { model, halves, sky }), [model, halves, sky])
  const paths = useMemo(() => new Map(model.folders.flatMap((f) => f.parts.map((p) => [p.id, f.path] as const))), [model])
  /** How many things pass through a function: the busier ones get their name shown first. */
  const busy = useMemo(() => {
    const out = new Map<string, number>()
    for (const t of model.things) for (const id of new Set([...t.plan, ...t.runs.flatMap((r) => r.steps)].map((p) => p.id))) out.set(id, (out.get(id) ?? 0) + 1)
    return out
  }, [model])

  const key = trip?.key
  const { x: cx, y: cy, w: cw, h: ch } = calm
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for the trip
  const plan = useMemo(() => (trip ? tripLayout(trip.stops.map((s) => paths.get(s.part.id)!), start, { x: cx, y: cy, w: cw, h: ch }) : null), [key, paths, start, cx, cy, cw, ch])

  const focus = folder?.path ?? (fn ? paths.get(fn.id)! : null)
  const [near, setNear] = useState(false)
  const [moved, setMoved] = useState(false)
  useEffect(() => onMoved(moved), [moved, onMoved])
  /** Afloat only as a whole: close up, functions are for reading, so everything holds still. */
  const whole = !trip && !focus && !near
  /** The sky that has come to rest, once floating was turned off. */
  const [rested, setRested] = useState<Sky | null>(null)
  const afloat = whole && (hold ? rested !== sky && !still() : true)
  useEffect(() => {
    if (!hold) setRested(null)
  }, [hold])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- regions change in place while afloat, so take them again when it stops
  const rest = useMemo(() => sky.regions(), [sky, afloat])
  const home = useMemo(() => {
    const out = new Map<string, Pt>()
    if (!trip && !afloat) for (const f of model.folders) homes(rest.get(f.path)!, f.parts.length).forEach((p, i) => out.set(f.parts[i].id, p))
    return out
  }, [model, rest, trip, afloat])
  const showDots = !trip && (near || !!focus)
  const dots = useMemo(() => {
    if (!showDots) return []
    const parts = model.folders.filter((f) => !focus || f.path === focus).flatMap((f) => f.parts)
    return parts
      .filter((p) => home.has(p.id))
      .map((p) => ({ p, at: home.get(p.id)!, w: Math.min(widthOf(p.title), 210) }))
      .sort((a, b) => Number(b.p.id === fn?.id) - Number(a.p.id === fn?.id) || (busy.get(b.p.id) ?? 0) - (busy.get(a.p.id) ?? 0))
  }, [showDots, focus, fn, model, home, busy])

  // ---------- what goes with what ----------
  const [hot, setHot] = useState<string | null>(null)
  const atRest = !trip && !focus && !near
  /** How many calls go from the area under the pointer to each other one, and come back. */
  const ties = useMemo(() => {
    const from = atRest && hot != null ? model.folders.find((f) => f.path === hot) : null
    if (!from) return null
    const out = new Map<string, { there: number; back: number }>()
    for (const f of model.folders) {
      const there = from.to.get(f.path) ?? 0, back = f.to.get(from.path) ?? 0
      if (f !== from && (there || back)) out.set(f.path, { there, back })
    }
    return { from: from.path, to: out, most: Math.max(1, ...[...out.values()].map((t) => t.there + t.back)) }
  }, [model, hot, atRest])
  const point = (path: string | null) => setHot(path)

  /** What settles the map for as long as it lasts: a pointer on a folder, or the keyboard on its name. */
  const over = useRef({ hand: false, key: false, till: 0 })
  const live = useRef<Live | null>(null)
  const gliding = useRef(false)
  const floating = useRef(false)
  const paint = useRef(() => {})
  paint.current = () => {
    const el = root.current, l = live.current
    if (!el || !l) return
    const { cam } = l
    const sx = (p: Pt) => p.x * cam.k + cam.x, sy = (p: Pt) => p.y * cam.k + cam.y
    // whole pixels keep letters sharp once everything has settled
    const px = (v: number) => (gliding.current || floating.current ? v.toFixed(2) : String(Math.round(v)))
    el.querySelector('.world')!.setAttribute('transform', `matrix(${cam.k} 0 0 ${cam.k} ${cam.x} ${cam.y})`)
    const taken: Box[] = []
    for (const path of el.querySelectorAll<SVGPathElement>('path[data-region]')) {
      const id = path.dataset.region!, seen = l.seen.get(id)!
      path.style.display = seen < 0.01 ? 'none' : ''
      path.style.opacity = String(seen)
      path.setAttribute('d', outline(l.rings.get(id)!))
    }
    for (const b of el.querySelectorAll<HTMLElement>('button[data-region]')) {
      const id = b.dataset.region!, seen = l.seen.get(id)!, r = rest.get(id)!
      const x = sx(l.names.get(id)!)
      let y = sy(l.names.get(id)!)
      if (!plan) {
        // close up, the name makes way for the functions and stays in view
        const up = focus && focus !== id ? 0 : clamp((cam.k - 1.15) / (NEAR - 1.15), 0, 1)
        if (up > 0) {
          const top = ceiling(r, 145 / cam.k) * cam.k + cam.y + 16, bottom = (r.box.y + r.box.h) * cam.k + cam.y
          y = mix(y, Math.max(top, Math.min(room.y + 6, bottom - 30)), up)
        }
        b.classList.toggle('up', up > 0.6)
      } else b.classList.remove('up')
      b.style.display = seen < 0.01 ? 'none' : ''
      b.style.opacity = String(seen)
      b.style.transform = `translate(${px(x)}px, ${px(y)}px) translate(-50%, -50%)`
      if (seen > 0.5 && !plan) taken.push({ x: x - 150, y: y - 14, w: 300, h: 28 })
    }
    for (const p of el.querySelectorAll<SVGPathElement>('path[data-tie]')) {
      const [from, to] = p.dataset.way!.split('\n').map((id) => l.names.get(id)!)
      p.setAttribute('d', tie(from, to))
    }
    const free = (b: Box) => taken.every((t) => t.x > b.x + b.w || t.x + t.w < b.x || t.y > b.y + b.h || t.y + t.h < b.y)
    const pins = [...el.querySelectorAll<HTMLElement>('button[data-pin]')]
    if (plan) {
      const order = pins.map((_, i) => i).sort((a, b) => Number(b === step) - Number(a === step))
      const discs = plan.pins.map((at): Box => ({ x: sx(at) - 15, y: sy(at) - 15, w: 30, h: 30 }))
      for (const i of order) {
        const at = plan.pins[i]
        if (!at) continue
        const x = sx(at), y = sy(at)
        pins[i].style.transform = `translate(${px(x)}px, ${px(y)}px)${plan.flip[i] ? ' translateX(-100%)' : ''}`
        const box = { x: plan.flip[i] ? x - 25 - plan.label : x - 15, y: y - 18, w: 40 + plan.label, h: 36 }
        const ok = cam.k > 0.97 || (free(box) && discs.every((t, j) => j === i || t.x > box.x + box.w || t.x + t.w < box.x || t.y > box.y + box.h || t.y + t.h < box.y))
        pins[i].classList.toggle('bare', !ok)
        if (ok) taken.push(box)
      }
    }
    for (const h of el.querySelectorAll<HTMLElement>('[data-zone]')) h.style.transform = `translate(${px(Number(h.dataset.x) * cam.k + cam.x)}px, ${px(Number(h.dataset.y) * cam.k + cam.y)}px)`
    const short = new Set<string>()
    const list = el.querySelectorAll<HTMLElement>('button[data-dot]')
    dots.forEach((d, i) => {
      const b = list[i]
      if (!b) return
      const x = sx(d.at), y = sy(d.at)
      const off = x < -240 || y < -20 || x > size.w + 20 || y > size.h + 20
      b.style.display = off ? 'none' : ''
      if (off) return
      b.style.transform = `translate(${px(x)}px, ${px(y)}px)`
      const box = { x: x - 8, y: y - 13, w: d.w + 28, h: 26 }
      const ok = d.p.id === fn?.id || free(box)
      b.classList.toggle('bare', !ok)
      if (ok) taken.push(box)
      else short.add(paths.get(d.p.id)!)
    })
    for (const b of el.querySelectorAll<HTMLElement>('button[data-region]')) b.classList.toggle('short', short.has(b.dataset.region!))
  }

  // ---------- where to be ----------
  const lie = useRef({ rest, home })
  lie.current = { rest, home }
  const fit = useCallback((): Cam => {
    if (plan) return { x: 0, y: 0, k: 1 }
    if (fn) {
      const at = lie.current.home.get(fn.id)!
      const k = 3.2
      return { k, x: room.x + room.w / 2 - 60 - at.x * k, y: room.y + room.h / 2 - at.y * k }
    }
    if (folder) return fitted(lie.current.rest.get(folder.path)!.box, room, 4)
    return { x: 0, y: 0, k: 1 }
  }, [plan, fn, folder, sky, room])

  /** Moves as little as it takes to have the current pin and its words in the open. */
  const reveal = useCallback((c: Cam): Cam => {
    const at = plan?.pins[step]
    if (!at || !plan) return c
    const x = at.x * c.k + c.x, y = at.y * c.k + c.y
    const [l, r] = plan.flip[step] ? [plan.label + 40, 24] : [24, plan.label + 40]
    let dx = 0, dy = 0
    if (x - l < room.x) dx = room.x + l - x
    else if (x + r > room.x + room.w) dx = room.x + room.w - r - x
    if (y - 60 < room.y) dy = room.y + 60 - y
    else if (y + 34 > room.y + room.h) dy = room.y + room.h - 34 - y
    // when it has to move, bring some of what is next along
    return dx || dy ? { ...c, x: c.x + dx * (Math.abs(dx) > 1 ? 1.08 : 1), y: c.y + dy } : c
  }, [plan, step, room])

  const raf = useRef(0)
  const glide = useCallback((to: Live, ms: number) => {
    cancelAnimationFrame(raf.current)
    const from = live.current
    gliding.current = !(!from || ms === 0 || still())
    if (!from || !gliding.current) {
      live.current = to
      paint.current()
      return
    }
    const t0 = performance.now()
    const tick = (now: number) => {
      const t = ease(clamp((now - t0) / ms, 0, 1))
      gliding.current = t < 1
      if (t >= 1) live.current = to
      else {
        // zoom by ratio, so it feels even all the way
        const k = from.cam.k * (to.cam.k / from.cam.k) ** t
        const s = to.cam.k === from.cam.k ? t : (k - from.cam.k) / (to.cam.k - from.cam.k)
        live.current = {
          cam: { k, x: mix(from.cam.x, to.cam.x, s), y: mix(from.cam.y, to.cam.y, s) },
          rings: new Map([...to.rings].map(([id, r]) => {
            const f = from.rings.get(id)!
            if (f === r) return [id, r]
            const out = new Float64Array(N * 2)
            for (let i = 0; i < out.length; i++) out[i] = mix(f[i], r[i], t)
            return [id, out]
          })),
          names: new Map([...to.names].map(([id, p]) => [id, { x: mix(from.names.get(id)!.x, p.x, t), y: mix(from.names.get(id)!.y, p.y, t) }])),
          seen: new Map([...to.seen].map(([id, v]) => [id, mix(from.seen.get(id)!, v, t)])),
        }
      }
      paint.current()
      if (t < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
  }, [])

  const scene = useCallback((cam: Cam): Live => {
    const now = new Map<string, Region>(plan?.regions.map((r) => [r.path, r]) ?? [])
    const rings = new Map<string, Ring>(), names = new Map<string, Pt>(), seen = new Map<string, number>()
    for (const [id, r] of sky.regions()) {
      const t = now.get(id)
      rings.set(id, (t ?? r).ring)
      // at rest a name sits in the middle; on a trip it starts in a corner
      names.set(id, t ? { x: t.mid.x + widthOf(cap(id.slice(id.lastIndexOf('/') + 1))) / 2, y: t.mid.y } : r.mid)
      seen.set(id, plan ? (t ? 1 : 0) : focus && focus !== id ? 0.35 : 1)
    }
    return { cam, rings, names, seen }
  }, [plan, sky, focus])

  const had = useRef<Size | null>(null)
  const landing = useRef(0)
  const last = useRef<typeof plan>(null)
  const lastHalves = useRef(halves)
  useLayoutEffect(() => {
    const same = had.current?.w === size.w && had.current?.h === size.h
    had.current = size
    // the same pins, only another step or a taller sheet: stay where the reader put the map
    const stay = same && plan && last.current === plan && live.current
    last.current = plan
    if (!stay) setMoved(false)
    const cam = reveal(stay ? live.current!.cam : fit())
    if (!plan && !focus) setNear(false)
    const was = live.current ? null : handed(model.index.source)?.regions()
    const to = scene(cam)
    // fresh from being made: from where everything was to where it turned out to belong
    if (was) live.current = { ...to, rings: new Map([...to.rings].map(([id, r]) => [id, was.get(id)?.ring ?? r])), names: new Map([...to.names].map(([id, p]) => [id, was.get(id)?.mid ?? p])) }
    if (was) landing.current = performance.now() + 1400
    // to the other side of the map is a longer way
    const parted = lastHalves.current !== halves
    lastHalves.current = halves
    // nothing else happened meanwhile: it takes the time it was given
    glide(to, Math.max(parted ? 900 : same ? 300 : 0, plan || focus ? 0 : landing.current - performance.now()))
  }, [plan, step, focus, fn, size, room, fit, reveal, scene, glide, model, halves])
  // ---------- afloat ----------
  useEffect(() => {
    if (!afloat) return
    const regions = [...sky.regions()]
    let last = 0, pace = hold ? 1 : 0, id = 0
    const tick = (now: number) => {
      id = requestAnimationFrame(tick)
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0)
      last = now
      const l = live.current
      if (gliding.current || !l) return
      // comes to rest right where it is under the pointer, so that nothing runs from it, and stays so
      // on the way from one folder to the next; only when it is to stay still does everything go home
      const o = over.current
      if (o.hand || o.key) o.till = now + LINGER
      const calm = !hold && now < o.till
      pace += (Number(!calm) - pace) * Math.min(1, dt * (calm ? 6 : 2))
      if (calm && pace < 0.01) return
      sky.step(dt * pace, !hold)
      floating.current = true
      for (const [path, r] of regions) {
        l.rings.set(path, r.ring)
        l.names.set(path, r.mid)
      }
      paint.current()
      if (hold && sky.settled) setRested(sky)
    }
    id = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(id)
      floating.current = false
      paint.current()
    }
  }, [afloat, sky, hold])
  // dots come and go without the camera moving
  useLayoutEffect(() => paint.current(), [dots, trip, ties, two, atRest])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // ---------- hands ----------
  const dragged = useRef(false)
  useEffect(() => {
    const el = root.current!
    const shift = (cam: Cam) => {
      cancelAnimationFrame(raf.current)
      gliding.current = false
      // grabbed in mid-flight: finish everything but the camera
      live.current = scene(cam)
      setMoved(true)
      setNear(cam.k >= NEAR)
      paint.current()
    }
    const zoom = (at: Pt, by: number) => {
      const c = live.current!.cam
      const k = clamp(c.k * by, 0.6, FAR)
      shift({ k, x: at.x - ((at.x - c.x) * k) / c.k, y: at.y - ((at.y - c.y) * k) / c.k })
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      zoom({ x: e.clientX, y: e.clientY }, Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -120, 120) * (e.ctrlKey ? 0.01 : 0.0022)))
    }
    const down = new Map<number, Pt>()
    let start: Pt | null = null, at: Pt = { x: -1, y: -1 }
    const press = (e: PointerEvent) => {
      if (e.button) return
      down.set(e.pointerId, { x: e.clientX, y: e.clientY })
      start = { x: e.clientX, y: e.clientY }
      dragged.current = false
    }
    // a folder may drift from under a pointer that rests: only a hand that moves says it has left
    const hover = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || (e.clientX === at.x && e.clientY === at.y)) return
      at = { x: e.clientX, y: e.clientY }
      over.current.hand = !!(e.target as Element).closest('[data-region]')
    }
    const gone = () => void (over.current.hand = false)
    const move = (e: PointerEvent) => {
      const was = down.get(e.pointerId)
      if (!was) return
      const now = { x: e.clientX, y: e.clientY }
      if (!dragged.current && start && Math.hypot(now.x - start.x, now.y - start.y) < 5) return
      if (!dragged.current) {
        dragged.current = true
        el.setPointerCapture(e.pointerId)
      }
      down.set(e.pointerId, now)
      const c = live.current!.cam
      if (down.size === 1) shift({ ...c, x: c.x + now.x - was.x, y: c.y + now.y - was.y })
      else {
        const other = [...down].find(([id]) => id !== e.pointerId)![1]
        zoom({ x: (other.x + now.x) / 2, y: (other.y + now.y) / 2 }, Math.hypot(now.x - other.x, now.y - other.y) / (Math.hypot(was.x - other.x, was.y - other.y) || 1))
      }
    }
    const up = (e: PointerEvent) => {
      down.delete(e.pointerId)
      // the click that ends a drag is not a click; the next one is
      setTimeout(() => (dragged.current = false))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', press)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointermove', hover)
    el.addEventListener('pointerleave', gone)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', press)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointermove', hover)
      el.removeEventListener('pointerleave', gone)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
    }
  }, [scene])
  const tap = (f: () => void) => () => {
    if (!dragged.current) f()
  }
  const back = () => {
    setMoved(false)
    if (!focus) setNear(false)
    glide(scene(reveal(fit())), 300)
  }

  // ---------- keys ----------
  const keys = useRef((_: KeyboardEvent) => {})
  /** The folder last looked into: the arrows go on from there. */
  const left = useRef<string | null>(null)
  if (focus) left.current = focus
  keys.current = (e) => {
    const el = root.current!
    if (!forPage(e) || (e.target as Element).closest('.scroll,.vm,dialog')) return
    if (e.key === '0') back()
    else if (e.key === '+' || e.key === '=' || e.key === '-') {
      const c = live.current!.cam, k = clamp(c.k * (e.key === '-' ? 1 / 1.5 : 1.5), 0.6, FAR)
      const x = room.x + room.w / 2, y = room.y + room.h / 2
      setMoved(true)
      setNear(k >= NEAR)
      glide(scene({ k, x: x - ((x - c.x) * k) / c.k, y: y - ((y - c.y) * k) / c.k }), 180)
    } else if (e.key.startsWith('Arrow') && !trip && !fn) {
      // from folder to folder, or among the functions once those are what there is to see
      const all = [...el.querySelectorAll<HTMLElement>(showDots ? '.dot:not(.bare)' : '.name')].filter((b) => b.style.display !== 'none')
      const at = all.map((b) => b.getBoundingClientRect()).map((r) => ({ x: showDots ? r.left : r.left + r.width / 2, y: r.top + r.height / 2 }))
      const now = all.indexOf(document.activeElement as HTMLElement)
      // the biggest folder and the busiest function come first, so that is where to begin
      const to = now < 0 ? Math.max(0, showDots ? 0 : all.findIndex((b) => b.dataset.region === left.current)) : toward(at[now], at, e.key)
      all[to]?.focus({ preventScroll: true })
    } else return
    e.preventDefault()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  // ---------- the road ----------
  const before = useRef(step)
  const forward = step > before.current
  useEffect(() => void (before.current = step), [step])
  const roads = plan ? plan.pins.slice(1).map((p, i) => road(plan.pins[i], p)) : []
  const lookOf = (path: string): Look => looks.get(path) ?? { tone: null }
  /** Two pins with the same words also say which class each belongs to. */
  const twins = new Set(trip?.stops.map((s) => s.part.title).filter((t, i, all) => all.indexOf(t) !== i))

  return (
    <div className="stage3" ref={root}>
      <svg width={size.w} height={size.h} aria-hidden="true">
        <defs>
          {model.folders.map((f, nth) => {
            const { mix } = lookOf(f.path)
            // solid bands: each colour stops where the next one starts
            return mix && (
              <linearGradient key={f.path} id={`mix-${nth}`} x1="0" y1="0" x2="0" y2="1">
                {bandsOf(mix).flatMap((b) => [<stop key={b.tone + 0} className={`on-${b.tone}`} offset={b.from} />, <stop key={b.tone + 1} className={`on-${b.tone}`} offset={b.to} />])}
              </linearGradient>
            )
          })}
        </defs>
        <g className="world">
          {model.folders.map((f, nth) => (
            <path key={f.path} data-region={f.path} className={`${trip || focus === f.path ? 'region' : 'region open'}${ties && ties.from !== f.path && !ties.to.has(f.path) || (!ties && !trip && isAway(lookOf(f.path), picked)) ? ' aside' : ''}${toneClass(lookOf(f.path).tone)}`} style={lookOf(f.path).mix ? { fill: `url(#mix-${nth})` } : undefined} onPointerEnter={() => point(f.path)} onPointerLeave={() => point(null)} onClick={trip || focus === f.path ? undefined : tap(() => onFolder(f))} />
          ))}
          {two && atRest && two.zones.slice(1).map((z) => (two.beside ? <path key={z.id} className="seam" d={`M${z.box.x - 22} ${z.head.y}V${z.box.y + z.box.h}`} /> : <path key={z.id} className="seam" d={`M${z.box.x} ${z.head.y - 8}H${z.box.x + z.box.w}`} />))}
          {ties && (
            <g className="ties" key={ties.from}>
              {[...ties.to].flatMap(([path, t]) =>
                (['there', 'back'] as const).map((way) => t[way] > 0 && <path key={path + way} data-tie={path} data-way={way === 'there' ? `${ties.from}\n${path}` : `${path}\n${ties.from}`} className={way} strokeWidth={1.5 + 4.5 * Math.sqrt(t[way] / ties.most)} />),
              )}
            </g>
          )}
          {plan && (
            <g className={trip!.run ? 'roads' : 'roads maybe'} key={key}>
              <path className="ahead" d={roads.slice(step).join('')} />
              <path className="done" d={roads.slice(0, Math.max(0, step - 1)).join('')} />
              {step > 0 && <path key={step} className={forward ? 'now draw' : 'now'} pathLength={trip!.run ? 1 : undefined} d={roads[step - 1]} />}
            </g>
          )}
        </g>
      </svg>
      {two && atRest && two.zones.map((z) => (
        <div key={z.id} className="zone" data-zone={z.id} data-x={z.head.x} data-y={z.head.y} style={{ width: z.box.w }}>
          <h2>{z.name}</h2>
          <p>{z.about}</p>
        </div>
      ))}
      {model.folders.map((f) => {
        const { box } = start.get(f.path)!
        const { font, wide } = nameFor(start.get(f.path)!)
        const t = ties?.to.get(f.path)
        const count = t ? (t.there && t.back ? `${t.there} calls in, ${t.back} back` : t.there ? `called ${times(t.there)}` : `calls it ${times(t.back)}`) : `${f.parts.length} ${f.parts.length === 1 ? 'function' : 'functions'}`
        // the reason is worth its place where it is not plain to see; the others have it on hover
        const note = halves ? (f.guess.loose || !f.guess.side ? f.guess.why : undefined) : notes.get(f.path)
        return (
          <button key={f.path} type="button" data-region={f.path} className={`${ties ? (ties.from === f.path ? 'name' : t ? 'name tied' : 'name aside') : !trip && isAway(lookOf(f.path), picked) ? 'name aside' : 'name'}${toneClass(lookOf(f.path).tone)}`} title={halves && !trip ? f.guess.why : undefined} aria-label={!trip && saidOf(lookOf(f.path), meanings) ? `${cap(f.name)}, ${count}, ${saidOf(lookOf(f.path), meanings)}${halves ? `. ${f.guess.why}` : ''}` : undefined} style={{ '--size': `${(trip ? 14 : font).toFixed(1)}px`, maxWidth: trip ? undefined : wide } as CSSProperties} tabIndex={trip || focus === f.path ? -1 : 0} disabled={!!trip} onFocus={(e) => ((over.current.key = e.currentTarget.matches(':focus-visible')), point(f.path))} onBlur={() => ((over.current.key = false), point(null))} onClick={tap(() => onFolder(f))}>
            <b>{cap(f.name)}</b>
            {!trip && (box.w > 84 || t) && (
              <span>
                {count}
                <em>, zoom in to see them all</em>
              </span>
            )}
            {!trip && !ties && note && box.w > (halves ? 150 : 190) && <span className="note">{note}</span>}
          </button>
        )
      })}
      {dots.map(({ p }) => (
        <button key={p.id} type="button" data-dot={p.id} className={p.id === fn?.id ? 'dot here' : 'dot'} aria-current={p.id === fn?.id || undefined} title={p.name} onClick={tap(() => onFn(p))}>
          <i />
          <span>{p.title}</span>
        </button>
      ))}
      {plan &&
        trip!.stops.map((s, i) => (
          <button key={`${key} ${i}`} type="button" data-pin={i} style={{ '--label': `${plan.label}px` } as CSSProperties} className={`pin${plan.tight ? ' tight' : ''}${plan.flip[i] ? ' flip' : ''}${i === step ? ' here' : i < step ? ' past' : ''}${trip!.run ? '' : ' maybe'}${toneClass(lookOf(paths.get(s.part.id)!).tone)}`} aria-current={i === step ? 'step' : undefined} onClick={tap(() => onStop(i))}>
            <i>{i + 1}</i>
            <span>
              <b>{s.part.title}</b>
              {s.inside > 0 ? <small>{s.inside} more inside</small> : twins.has(s.part.title) && <code>{s.part.name.split('.')[0]}</code>}
            </span>
          </button>
        ))}
      {moved && (
        <button type="button" className="fit" onClick={back}>
          {trip ? 'Show the whole path' : 'Show the whole map'}
        </button>
      )}
    </div>
  )
}
