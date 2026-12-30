import type { Folder } from '../../data/model'
import type { Box, Pt } from './geometry'
import { arrange, ground, placesOn, type Plan, type Tie } from './places'

/** One part of the map split in two: a side, or what is on neither. */
export interface Zone { id: 'front' | 'between' | 'back'; name: string; about: string; folders: Folder[]; box: Box; /** Where its name goes. */ head: Pt }
export interface Halves { zones: Zone[]; places: Map<string, Pt>; within: Map<string, { land: Box; r: number }>; /** Side by side, or one under the other. */ beside: boolean }

/** The database is behind the server, so it is on that side; its colour tells it apart. */
const zoneOf = (f: Folder): Zone['id'] => (f.guess.side === 'front' ? 'front' : f.guess.side ? 'back' : 'between')
const GUTTER = 44
/** The room above each part for its name, where they are one under the other. */
const HEAD = 46
/** The part of the space that is covered, and the least of it that a side gets. */
const FILL = { beside: 0.44, stacked: 0.54 }
const LEAST = { front: 0.22, between: 0.17, back: 0.22 }

/** Who is on which side, each arranged on its own. The slow part, done once for a repo. */
export type Parts = { id: Zone['id']; folders: Folder[]; plan: Plan }[]
export function split(folders: Folder[], ties: Tie[]): Parts {
  return (['front', 'between', 'back'] as const)
    .map((id) => ({ id, folders: folders.filter((f) => zoneOf(f) === id) }))
    // a side that is missing is worth seeing; nothing in between is not
    .filter((p) => p.id !== 'between' || p.folders.length)
    .map((p) => {
      const own = new Set(p.folders.map((f) => f.path))
      return { ...p, plan: arrange(p.folders.map((f) => ({ path: f.path, size: f.parts.length })), ties.filter((t) => own.has(t.a) && own.has(t.b))) }
    })
}

/** The parts on this land, each as wide as what is in it. */
export function halvesOn(parts: Parts, land: Box, beside: boolean): Halves {
  const need = parts.map((p) => p.folders.reduce((sum, f) => sum + ground(f.parts.length), 0)), all = need.reduce((a, b) => a + b, 0) || 1
  const least = parts.map((p) => LEAST[p.id])
  // those that need less than the least get that, and the others share what is left
  const small = need.map((n, i) => n / all < least[i])
  const left = 1 - least.reduce((sum, l, i) => sum + (small[i] ? l : 0), 0), rest = need.reduce((sum, n, i) => sum + (small[i] ? 0 : n), 0) || 1
  const share = need.map((n, i) => (small[i] ? least[i] : (left * n) / rest)), whole = share.reduce((a, b) => a + b, 0)
  const room = (beside ? land.w : land.h) - (parts.length - 1) * (beside ? GUTTER : 10) - (beside ? 0 : parts.length * HEAD)
  let at = beside ? land.x : land.y
  const zones = parts.map((p, i): Zone => {
    const size = (room * share[i]) / whole
    const box = beside ? { x: at, y: land.y, w: size, h: land.h } : { x: land.x, y: at + HEAD, w: land.w, h: size }
    at += size + (beside ? GUTTER : HEAD + 10)
    const n = p.folders.length, count = `${n} ${n === 1 ? 'folder' : 'folders'}`
    const [name, about] = p.id === 'front' ? ['Likely frontend', n ? `What people see. ${count}.` : 'Nothing here looks like one.'] : p.id === 'back' ? ['Likely backend', n ? `What answers it. ${count}.` : 'Nothing here looks like one.'] : ['Both or unclear', `Nothing settles it. ${count}.`]
    return { id: p.id, name, about, folders: p.folders, box, head: { x: box.x, y: beside ? land.y - 58 : box.y - HEAD + 4 } }
  })
  // the same scale everywhere, so that sizes can be compared from one side to the other
  const scale = Math.min(...zones.map((z, i) => (need[i] ? (FILL[beside ? 'beside' : 'stacked'] * z.box.w * z.box.h) / (Math.PI * need[i]) : Infinity)))
  const places = new Map<string, Pt>(), within: Halves['within'] = new Map()
  zones.forEach((z, i) => {
    const { plan } = parts[i], r = plan.want.map((w) => Math.min(Math.sqrt(scale * w), Math.min(z.box.w, z.box.h) * 0.4))
    for (const [path, p] of placesOn(plan, z.box, r)) places.set(path, p)
    plan.paths.forEach((path, k) => within.set(path, { land: z.box, r: r[k] }))
  })
  return { zones, places, within, beside }
}
