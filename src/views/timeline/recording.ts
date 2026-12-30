// The recording as the timeline shows it: moments, rows, where the time went, and the addresses of it all.
import { useSyncExternalStore } from 'react'
import { titleSlugs } from '../links'
import { type Model, type Part, type RunStep, type RunView, type Thing } from '../../data/model'

export interface Take { thing: Thing; run: RunView; /** 1 is the first ever recorded of this thing. */ no: number }
/** One line of a moment: the same thing, however many times it happened in it. */
export interface Row { thing: Thing; takes: Take[] }
export interface Moment { key: string; from: number; to: number; takes: Take[]; rows: Row[]; timers: boolean; /** Same things, same number of times, as the moment that opens first. */ again: boolean }
export interface Recording { model: Model; bySlug: Map<string, Thing>; slug: Map<Thing, string>; moments: Moment[]; main: Moment; first: Take; missing: Thing[]; /** Never recorded by themselves, but seen as a step of these. */ inside: Map<string, Thing> }

/** A pause this long starts a new moment. */
const GAP = 10_000

/** The model's recording, or null when nothing was recorded. */
export function recordingOf(model: Model): Recording | null {
  if (!model.stats.runs) return null
  const slug = titleSlugs(model)
  const bySlug = new Map([...slug].map(([t, s]) => [s, t]))
  const takes = model.things.flatMap((thing) => thing.runs.map((run, i) => ({ thing, run, no: thing.runs.length - i }))).sort((a, b) => a.run.at - b.run.at)
  const bursts: Take[][] = []
  let end = -Infinity
  for (const t of takes) {
    if (t.run.at - end > GAP) bursts.push([])
    bursts.at(-1)!.push(t)
    end = Math.max(end, t.run.at + t.run.dur / 1000)
  }
  // timers that went off alone, one after another, are one quiet stretch
  const lone = (b: Take[]) => b.every((t) => t.thing.kind !== 'http')
  const merged: Take[][] = []
  for (const b of bursts) {
    const last = merged.at(-1)
    if (last && lone(last) && lone(b)) last.push(...b)
    else merged.push([...b])
  }
  const moments = merged.map((b): Moment => {
    const rows = new Map<Thing, Row>()
    for (const t of b) (rows.get(t.thing) ?? rows.set(t.thing, { thing: t.thing, takes: [] }).get(t.thing)!).takes.push(t)
    return { key: b[0].run.id, from: b[0].run.at, to: Math.max(...b.map((t) => t.run.at + t.run.dur / 1000)), takes: b, rows: [...rows.values()], timers: lone(b), again: false }
  }).reverse()
  const main = moments.find((m) => !m.timers) ?? moments[0]
  const what = (m: Moment) => m.takes.map((t) => t.thing.id).sort().join()
  for (const m of moments) m.again = m !== main && what(m) === what(main)
  // a good one to start with: something that also sets off work elsewhere, else the one with most steps
  const first = main.takes.find((t) => t.run.steps.some((s) => s.unplanned)) ?? [...main.takes].sort((a, b) => b.run.steps.length - a.run.steps.length)[0]
  const inside = new Map<string, Thing>()
  for (const { thing, run } of takes) for (const s of run.steps) if (s.id !== thing.id && !inside.has(s.id)) inside.set(s.id, thing)
  return { model, slug, bySlug, moments, main, first, inside, missing: model.things.filter((t) => !t.runs.length) }
}

/* ---------- words ---------- */

/** Always milliseconds or seconds, so two times can be compared at a glance. */
export function ms(us: number): string {
  if (us < 100) return 'under 0.1 ms'
  if (us < 99_950) return `${(us / 1000).toFixed(1)} ms`
  return us < 999_500 ? `${Math.round(us / 1000)} ms` : `${(us / 1e6).toFixed(1)} s`
}
/** "0.9 of 5.3 ms". */
export const outOf = (a: number, b: number) => (b < 99_950 ? `${(a / 1000).toFixed(1)} of ${ms(b)}` : `${ms(a)} of ${ms(b)}`)
export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
export const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
export const time = (at: number, seconds = true) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) })
export const day = (at: number) => new Date(at).toLocaleDateString([], { month: 'long', day: 'numeric' })

/** A database call as a phrase. The recording cuts long ones short, so the table is not always known. */
export function dbWords(text: string): string {
  const q = text.replace(/^\w+:\s*/, '')
  const m = /^(select|insert into|update|delete)\b/i.exec(q)
  const verb = m?.[1].toLowerCase()
  const table = (verb === 'update' ? /^update (\w+)/i : verb === 'insert into' ? /^insert into (\w+)/i : /\bfrom (\w+)/i).exec(q)?.[1].replace(/_/g, ' ')
  if (verb === 'select') return table ? `Read ${table}` : 'Read from the database'
  if (verb === 'insert into') return `Added to ${table}`
  if (verb === 'update') return table ? `Changed ${table}` : 'Changed something'
  if (verb === 'delete') return table ? `Deleted from ${table}` : 'Deleted something'
  return 'Asked the database'
}
export const dbTime = (s: RunStep) => Math.min(s.total, s.io.reduce((n, x) => n + x.dur, 0))

/** A step's own time: its total without what it handed to the steps it called. */
export function ownTime(steps: RunStep[], i: number): number {
  const s = steps[i]
  const end = s.offset + s.dur
  let own = s.total
  steps.forEach((c) => { if (c.parent === i && c.offset < end) own -= c.count === 1 ? c.dur : Math.min(c.total, s.total) })
  return Math.max(0, own)
}

export interface Where { lead: string; step: number; tail: string }
/** Where the time went, in one sentence around the step that kept most of it. */
export function whereTime(run: RunView): Where {
  const own = run.steps.map((_, i) => ownTime(run.steps, i))
  const step = own.indexOf(Math.max(...own))
  let seen = 0
  let end = 0
  for (const s of run.steps.filter((x) => x.parent < 0)) { seen += Math.max(0, s.offset + s.dur - Math.max(end, s.offset)); end = Math.max(end, s.offset + s.dur) }
  const rest = run.dur - seen
  if (rest > own[step] && rest > run.dur / 2) return { lead: `Most of the time, ${outOf(rest, run.dur)}, passed outside the steps seen here. The longest step was`, step, tail: '.' }
  const share = own[step] / run.dur
  const db = dbTime(run.steps[step])
  const why = db > own[step] / 2 ? ', mostly waiting for the database.' : share >= 0.5 ? ' itself, not the database.' : '.'
  if (share >= 0.3) return { lead: `${share >= 0.85 ? 'Nearly all' : share >= 0.5 ? 'Most' : 'The biggest share'} of the time, ${outOf(own[step], run.dur)}, went to`, step, tail: why }
  return { lead: `No single step was slow. The longest, ${outOf(own[step], run.dur)}, was`, step, tail: why }
}

/** How much to slow a run down so it takes about six seconds: a round number people can say. */
export function slowdown(dur: number): number {
  const exact = 6e6 / dur
  if (exact <= 1) return 1
  const p = 10 ** Math.floor(Math.log10(exact))
  return [1, 2, 3, 4, 5, 6, 8, 10].map((n) => n * p).sort((a, b) => Math.abs(Math.log(a / exact)) - Math.abs(Math.log(b / exact)))[0]
}

/** The class a function lives in, to tell two steps with the same sentence apart. */
export const home = (p: Part) => p.name.split('.').slice(0, -1).join('.')

/** A name that may break after its dots instead of anywhere. */
export const soft = (name: string) => name.replace(/\./g, '.\u200b')

/* ---------- addresses: #/post-message/13/4, #/post-message/code/7, #/not-recorded ---------- */

export const HOME = '#'
export const REST = '#/not-recorded'
export const to = (r: Recording, thing: Thing, ...more: (string | number)[]) => ['#', r.slug.get(thing), ...more].join('/')

const listen = (f: () => void) => {
  addEventListener('hashchange', f)
  addEventListener('popstate', f)
  return () => {
    removeEventListener('hashchange', f)
    removeEventListener('popstate', f)
  }
}
export const useHash = () => useSyncExternalStore(listen, () => location.hash)
/** Notes where we are without adding a stop for the back button. */
export const note = (hash: string) => { if (location.hash !== hash) history.replaceState(null, '', hash) }
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
