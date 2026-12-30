import type { Model, Thing } from '../data/model'
import type { View } from '../url'

/** The plain views, in the order the menu lists them and the keys 1 to 5 open them. */
export const PLAIN = [
  { view: 'home', name: 'Map', about: 'The code as areas, afloat' },
  { view: 'list', name: 'List', about: 'Everything it does, line by line' },
  { view: 'story', name: 'Story', about: 'Read one request top to bottom' },
  { view: 'timeline', name: 'Timeline', about: 'Replay a request in slow motion' },
  { view: 'layers', name: 'Layers', about: 'How it is built, as a diagram' },
] as const satisfies readonly { view: View; name: string; about: string }[]
export type PlainView = (typeof PLAIN)[number]['view']
export const isPlain = (v: View): v is PlainView => PLAIN.some((p) => p.view === v)

/** What the timeline calls each thing in its addresses: its sentence, numbered when two share one. */
export function titleSlugs(model: Model): Map<Thing, string> {
  const out = new Map<Thing, string>()
  const taken = new Set<string>()
  for (const t of model.things) {
    const base = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    let slug = base
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
    taken.add(slug)
    out.set(t, slug)
  }
  return out
}

/**
 * Each view keeps its place after the # in its own way. These two read and write only which thing is
 * open, so going from one view to another stays with it.
 */
export function thingIn(view: PlainView, hash: string, model: Model): Thing | null {
  let raw = hash.replace(/^#\/?/, '')
  if (!raw) return null
  if (view === 'timeline') {
    const slug = raw.split('/')[0]
    return [...titleSlugs(model)].find(([, s]) => s === slug)?.[0] ?? null
  }
  if (view === 'home' || view === 'layers') raw = new URLSearchParams(raw).get(view === 'home' ? 'thing' : 'see') ?? ''
  else raw = raw.split(view === 'list' ? '?' : '/')[0]
  try {
    raw = decodeURIComponent(raw)
  } catch {
    return null
  }
  return model.things.find((t) => t.name === raw) ?? null
}
export function hashTo(view: PlainView, thing: Thing | null, model: Model): string {
  if (!thing) return ''
  const name = encodeURIComponent(thing.name)
  if (view === 'home') return `#thing=${name}`
  if (view === 'layers') return `#see=${name}&step=1`
  if (view === 'list') return `#/${name}`
  if (view === 'story') return `#${name}`
  return `#/${titleSlugs(model).get(thing)}`
}
