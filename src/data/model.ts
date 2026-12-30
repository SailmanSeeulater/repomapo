// What the plain views (src/views) share: an index and the runs recorded for it, as things the app
// does, each with its steps. Every number and every order comes from the data. The sentences are
// derived from function names and addresses by rule (sentence(), below).
import { areaFinder, namesOf } from './areas'
import { calls, isType, qualifiedName } from './callGraph'
import { entryPoints, flowFrom, type EntryKind } from './flows'
import { baseName, dirName, isTestPath } from './index'
import { duration, matchRun, median, methodKeys, parseOtlp, runsOf, spanLine, spanSort, under, type Run } from './runtime'
import { colouringOf, type Colouring, type Tone } from './tones'
import type { Index, Sym } from '../types'

export { duration }
export type { Index, Sym }

/** One function taking part in a thing. */
export interface Part {
  id: string
  sym: Sym
  /** "Find user by email". */
  title: string
  /** "UserRepository.findByEmail". */
  name: string
  folder: string
  /** "UserRepository.java". */
  file: string
  line: number
}
export interface PlanStep extends Part {
  depth: number
  /** Index of the step that calls it, -1 for the first. */
  parent: number
}
export interface RunStep extends Part {
  depth: number
  parent: number
  /** µs from the start of the run to the first time it ran. */
  offset: number
  /** µs, the first call. */
  dur: number
  /** How many times it ran in this run. */
  count: number
  /** µs over all its calls. */
  total: number
  /** Ran, though reading the code from the entry point does not lead to it (events, background work, filters). */
  unplanned: boolean
  /** Database, cache and outgoing calls it made itself, as short lines. */
  io: { text: string; dur: number; kind: string }[]
}
export interface RunView {
  id: string
  /** Epoch ms. */
  at: number
  /** "10:23:39 PM". */
  clock: string
  dur: number
  status: number | null
  error: boolean
  steps: RunStep[]
  /**
   * Functions the code can call that left no trace in this run. NOT the same as "did not run": the
   * agent does not see every function (private helpers, some static ones), so say "not seen".
   */
  skipped: PlanStep[]
}
/** Something the app does: one entry point. */
export interface Thing extends Part {
  kind: EntryKind
  /** GET, POST...; null unless it is a request. */
  method: string | null
  path: string | null
  /** What it is about: "Goals", "Auth", "Calendar feeds". */
  group: string
  /** What sets it off, in words: "POST /api/goals", "A timer". */
  trigger: string
  /** Everything it can call, in code order. */
  plan: PlanStep[]
  /** Latest first. */
  runs: RunView[]
  /** Typical µs, 0 when it never ran. */
  usual: number
  failed: number
}
export interface Folder {
  /** "service". */
  name: string
  path: string
  parts: Part[]
  files: number
  /** Its colour, which the key gives a meaning; null when nothing clear can be said. */
  tone: Tone | null
  /** The colours of a folder with some of everything, from the top down. */
  mix: Colouring['mixes'][number]
  /** Which side of an app it is probably on, and why. */
  guess: Colouring['guesses'][number]
  /** Function calls into other folders: folder path -> how many. */
  to: Map<string, number>
}
export interface Model {
  index: Index
  /** "backend". */
  repo: string
  things: Thing[]
  folders: Folder[]
  parts: Map<string, Part>
  /** What the colours go by here, and what each one in use means. */
  by: Colouring['by']
  key: Colouring['key']
  /** The databases the code names, and how many functions of each folder are about them. */
  database: { names: string[]; by: Map<string, number> }
  stats: { files: number; functions: number; ran: number; runs: number }
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[-_.]/g, ' ').toLowerCase().split(' ').filter(Boolean)
const one = (w: string) => (/ies$/.test(w) ? w.slice(0, -3) + 'y' : /ss$|us$|is$/.test(w) ? w : w.replace(/s$/, ''))
const ROLE = /(Controller|Service|Repository|Scheduler|Notifier|Handler|Impl|Config|Client|Util|Utils|Store|Composer|Filter|Entity|Mapper)$/
const VERB: Record<string, string> = { get: 'load', fetch: 'load', list: 'list', config: 'load', log: 'log', login: 'log in', logout: 'log out', forgot: 'send a password reset', exists: 'check', require: 'check', is: 'check', has: 'check', to: 'turn into', of: 'build', tick: 'send due', handle: 'handle' }
const VERBISH = new Set('get fetch list find load create add save update change set delete remove clear register login logout refresh forgot reset sync connect disconnect import export generate archive restore accept preview revoke subscribe unsubscribe test record log post leave snapshot tick send check require validate verify issue publish notify count exists is has build make parse render read write apply normalize hash encode decode encrypt decrypt sign handle compose do on mark touch purge expire evict put push pull run start stop init resolve ensure assert deliver enqueue schedule cancel to of process show display search insert compute calculate execute convert submit select open close move replace merge launch print authenticate call copy enable disable toggle recover resend upload download invite join follow unfollow favorite unfavorite confirm complete edit destroy dispatch emit watch poll listen approve reject retry setup'.split(' '))
const GENERIC = new Set(['config', 'stats', 'limit', 'preferences', 'week', 'places', 'reminder'])
const BY_METHOD: Record<string, string> = { GET: 'load', POST: 'send', PUT: 'update', PATCH: 'update', DELETE: 'delete', ANY: 'open' }

/** A function's name as a short sentence, with the noun taken from its class when the name leaves it out. */
export function sentence(index: Index, s: Sym, method: string | null = null, path: string | null = null): string {
  if (s.name === 'doFilterInternal') return 'Filter requests: ' + words(qualifiedName(index, s).split('.')[0].replace(ROLE, '')).join(' ')
  if (s.name === 'main') {
    const of = words((qualifiedName(index, s).split('.').at(-2) ?? baseName(index.files[s.def.file].path).replace(/\.\w+$/, '')).replace(/Kt$/, ''))
    return 'Start ' + (of.join(' ') === 'main' ? 'the program' : of.join(' '))
  }
  if (s.kind === 'constructor') return 'Build ' + words(qualifiedName(index, s).split('.')[0]).join(' ')
  // a handler with no name of its own goes by its route: "get /users"
  const w = words(/\s\//.test(s.name) || (method && s.name === method) ? '' : s.name)
  let owner = index.graph.parent.get(s.id)
  while (owner && !isType(owner)) owner = index.graph.parent.get(owner.id)
  let noun = words((owner?.name ?? '').replace(ROLE, '')).join(' ')
  // a request is about what its address names: the last word of it that is not the function's own
  const segs = named(path)
  const seg = segs.filter((x) => x !== s.name && x !== 'membership').at(-1)
  if (seg) noun = words(seg).map((x, i, all) => (i === all.length - 1 && w[0] !== 'list' ? one(x) : x)).join(' ')
  let verb = w[0]
  let rest = w.slice(1)
  if (!verb && !noun) return `${cap(VERB[BY_METHOD[method ?? '']] ?? BY_METHOD[method ?? ''] ?? 'run')} ${path === '/' || !path ? 'the front page' : path}`
  if (!verb || !VERBISH.has(verb)) {
    if (!method) return cap(w.length === 1 && noun ? `${noun}: ${w[0]}` : w.join(' '))
    verb = BY_METHOD[method] ?? 'run'
    rest = w
  }
  if (method && rest.length === 1 && GENERIC.has(rest[0]) && noun !== one(rest[0])) rest = [noun, ...rest]
  if (rest[0] === 'today') rest = ["today's", ...rest.slice(1)]
  if (verb === 'subscribe') rest = ['to', noun]
  if (verb === 'unsubscribe') rest = ['from', noun]
  const v = VERB[verb] ?? verb
  if (/^(log in|log out|register)$/.test(v) || verb === 'forgot') return cap(v)
  if (noun && (!rest.length || rest[0] === 'by')) rest = [verb === 'list' || verb === 'tick' ? noun.replace(/([^s])$/, '$1s') : noun, ...rest]
  return cap([v, ...rest].join(' '))
}

/** The parts of an address that say something: not `api`, nor what is filled in ({id}, :id, [id], <id>). */
const named = (path: string | null | undefined) => (path ?? '').split('/').filter((x) => x && x !== 'api' && !/^([{:[<*(]|v\d+$)/.test(x))

const clock = (us: number) => new Date(us / 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })

const models = new WeakMap<Index, Promise<Model>>()
/** The model of an index with the runs in data/runtime.json, when there is one; made once per index. */
export function modelOf(index: Index): Promise<Model> {
  const had = models.get(index)
  if (had) return had
  // a repo read from GitHub was never run
  const made = (index.meta.tool === 'repomapo' ? Promise.resolve([]) : recorded()).then((runs) => buildModel(index, runs))
  models.set(index, made)
  return made
}
async function recorded(): Promise<Run[]> {
  try {
    const res = await fetch('data/runtime.json', { cache: 'no-store' })
    const text = res.ok ? (await res.text()).trim() : ''
    // a static host may answer a missing file with its home page
    return /^[{[]/.test(text) ? runsOf(parseOtlp(text)) : []
  } catch {
    return []
  }
}

/** What an area is made of: everything that can be a step, so that each step has a place. */
const OWN = new Set(['method', 'function', 'constructor', 'extension', 'getter', 'setter', 'accessor'])

/** Runs that touch none of the index's starting points (another program's, say) are left out. */
export function buildModel(index: Index, all: Run[]): Model {
  const { of: areaOf, all: areas } = areaFinder(index.files.map((f) => f.path).filter((p) => !isTestPath(p)))
  const names = namesOf(areas)
  const parts = new Map<string, Part>()
  const part = (s: Sym): Part => {
    const had = parts.get(s.id)
    if (had) return had
    const path = index.files[s.def.file].path
    const p = { id: s.id, sym: s, title: sentence(index, s), name: qualifiedName(index, s), folder: names.get(areaOf(path)) ?? (baseName(dirName(path)) || 'root'), file: baseName(path), line: s.def.line }
    parts.set(s.id, p)
    return p
  }

  const entries = entryPoints(index)
  const byId = new Map(entries.map((e) => [e.sym.id, e]))
  const keys = methodKeys(index)
  const ran = new Map<string, Run[]>()
  for (const run of all) {
    const id = matchRun(run, keys, 0).sym.find((x) => x && byId.has(x))
    if (id) (ran.get(id) ?? ran.set(id, []).get(id)!).push(run)
  }

  const things = entries.map((e): Thing => {
    const [method, path] = e.kind === 'http' ? [e.label.split(' ')[0], e.label.split(' ')[1]] : [null, null]
    // the entry point is called what the thing is called, wherever it shows up
    part(e.sym).title = sentence(index, e.sym, method, path)
    const plan: PlanStep[] = flowFrom(index, e.sym).steps.map((s) => ({ ...part(s.sym), depth: s.depth, parent: s.parent }))
    const planned = new Set(plan.map((p) => p.id))
    // the program's own start-up trace is not a run anyone would look for
    const runs = (e.kind === 'start' ? [] : (ran.get(e.sym.id) ?? [])).map((r) => view(index, r, keys, e.sym.id, plan, planned, part))
    const p = part(e.sym)
    const seg = named(path)[0]
    const cls = words(p.name.split('.')[0].replace(ROLE, '')).join(' ')
    return {
      ...p,
      kind: e.kind,
      method,
      path,
      group: cap((seg ?? cls).replace(/-/g, ' ')),
      trigger: e.kind === 'http' ? e.label : e.kind === 'job' ? 'A timer' : e.kind === 'event' ? 'An event' : e.kind === 'start' ? 'Startup' : 'Outside code',
      plan,
      runs,
      usual: e.kind === 'start' ? 0 : median(ran.get(e.sym.id) ?? []),
      failed: runs.filter((r) => r.error || (r.status ?? 0) >= 400).length,
    }
  })

  const byPath = new Map<string, Folder>()
  for (const s of index.syms) {
    const path = index.files[s.def.file].path
    if (!OWN.has(s.kind) || isTestPath(path)) continue
    const dir = areaOf(path)
    const f = byPath.get(dir) ?? byPath.set(dir, { name: names.get(dir)!, path: dir, parts: [], files: 0, tone: null, mix: null, guess: { side: null, why: '' }, to: new Map() }).get(dir)!
    f.parts.push(part(s))
    for (const l of calls(index, s)) {
      const at = index.files[l.sym.def.file].path, to = areaOf(at)
      if (to !== dir && !isTestPath(at)) f.to.set(to, (f.to.get(to) ?? 0) + l.at.length)
    }
  }
  for (const f of byPath.values()) f.files = new Set(f.parts.map((p) => p.sym.def.file)).size
  const folders = [...byPath.values()].sort((a, b) => b.parts.length - a.parts.length)
  const colouring = colouringOf(index, folders.map((f) => ({ path: f.path, syms: f.parts.map((p) => p.sym), to: f.to })), folders.map((f) => f.name), entries)
  folders.forEach((f, i) => ((f.tone = colouring.tones[i]), (f.mix = colouring.mixes[i]), (f.guess = colouring.guesses[i])))
  return {
    index,
    repo: index.meta.repo ? baseName(index.meta.repo) : 'this repo',
    things,
    folders,
    parts,
    by: colouring.by,
    key: colouring.key,
    database: { names: colouring.data.names, by: new Map(folders.map((f, i) => [f.path, colouring.data.of[i]])) },
    stats: { files: new Set(folders.flatMap((f) => f.parts.map((p) => p.sym.def.file))).size, functions: folders.reduce((n, f) => n + f.parts.length, 0), ran: things.filter((t) => t.runs.length).length, runs: things.reduce((n, t) => n + t.runs.length, 0) },
  }
}

function view(index: Index, run: Run, keys: Map<string, string>, entry: string, plan: PlanStep[], planned: Set<string>, part: (s: Sym) => Part): RunView {
  const m = matchRun(run, keys)
  const everything = new Set(matchRun(run, keys, 0).sym)
  const inside = under(run, m.sym.indexOf(entry))
  const steps: RunStep[] = []
  const at = new Map<string, number>()
  const parentSpan = new Map(run.spans.map((s, i) => [s.id, i]))
  run.spans.forEach((s, i) => {
    const id = m.sym[i]
    if (id) {
      const had = at.get(id)
      if (had != null) {
        const over = s.parent != null ? parentSpan.get(s.parent) : undefined
        // the agent can put two spans on one call (the timer and the method): that is one call
        if (over != null && m.owner[over] >= 0 && m.sym[m.owner[over]] === id) return
        steps[had].count++
        steps[had].total += s.dur
        return
      }
      const up = s.parent != null ? parentSpan.get(s.parent) : undefined
      const owner = up != null && m.owner[up] >= 0 ? at.get(m.sym[m.owner[up]]!)! : -1
      at.set(id, steps.length)
      steps.push({ ...part(index.byId.get(id)!), depth: owner >= 0 ? steps[owner].depth + 1 : 0, parent: owner, offset: s.start - run.start, dur: s.dur, count: 1, total: s.dur, unplanned: inside[i] && !planned.has(id), io: [] })
    } else if (m.owner[i] >= 0) {
      const kind = spanSort(s)
      if (kind === 'db' || kind === 'call') steps[at.get(m.sym[m.owner[i]]!)!].io.push({ text: spanLine(s), dur: s.dur, kind })
    }
  })
  return { id: run.id, at: run.start / 1000, clock: clock(run.start), dur: run.dur, status: run.status, error: run.error, steps, skipped: plan.filter((p) => !everything.has(p.id)) }
}

/** First and last line of a function's body. */
export const extent = (p: Part): [number, number] => (p.sym.body ? [p.sym.body[0], p.sym.body[2]] : [p.line, p.line])
