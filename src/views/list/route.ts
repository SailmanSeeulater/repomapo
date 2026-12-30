import { useSyncExternalStore } from 'react'
import type { Model, Thing } from '../../data/model'

/**
 * The whole state of the page, kept in the address:
 *   #/TogetherController.post?run=beda01c2&step=3&code
 * Nothing after the # is the list. `run` is left out for the run shown by default. `step` counts
 * from 1. `code` opens the code of that step; `fn=Class.method` opens the code of any function.
 */
export interface Route {
  thing: string | null
  run: string | null
  step: number
  code: boolean
  fn: string | null
}
export const HOME: Route = { thing: null, run: null, step: 0, code: false, fn: null }

export function read(hash: string): Route {
  const m = /^#\/([^?]+)(?:\?(.*))?$/.exec(hash)
  if (!m) return HOME
  const q = new URLSearchParams(m[2] ?? '')
  let thing = m[1]
  try {
    thing = decodeURIComponent(thing)
  } catch {
    // a broken link: the name is looked up as it is, and not found
  }
  return { thing, run: q.get('run'), step: Math.max(0, Math.floor(Number(q.get('step')) || 0)), code: q.has('code'), fn: q.get('fn') }
}

export function write(r: Route): string {
  if (!r.thing) return '#'
  const q: string[] = []
  if (r.run) q.push('run=' + encodeURIComponent(r.run))
  if (r.step) q.push('step=' + r.step)
  if (r.code) q.push('code')
  if (r.fn) q.push('fn=' + encodeURIComponent(r.fn))
  return '#/' + encodeURIComponent(r.thing) + (q.length ? '?' + q.join('&') : '')
}

const heard = new Set<() => void>()
const tell = () => heard.forEach((f) => f())
addEventListener('hashchange', tell)
addEventListener('popstate', tell)

/** `quiet` moves without leaving a stop for the back button: used for going from step to step. */
export function go(r: Route, quiet = false) {
  const to = location.pathname + location.search + (r.thing ? write(r) : '')
  if (quiet) history.replaceState(null, '', to)
  else history.pushState(null, '', to)
  tell()
}

export function useRoute(): Route {
  return read(useSyncExternalStore((f) => (heard.add(f), () => heard.delete(f)), () => location.hash))
}

/** A thing's name in the address: its function name, with a number when two share it. */
export function slugs(model: Model): Map<string, Thing> {
  const out = new Map<string, Thing>()
  for (const t of model.things) {
    let slug = t.name
    for (let n = 2; out.has(slug); n++) slug = `${t.name}~${n}`
    out.set(slug, t)
  }
  return out
}
