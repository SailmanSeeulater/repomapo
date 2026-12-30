// The repo as a whiteboard drawing: which folders are boxes, which row each sits in, and which
// arrows are worth drawing. Everything is read off the call counts and the recorded runs.
import type { Folder, Model, Part, Thing } from '../../data/model'
import type { Tone } from '../../data/tones'

export interface Box {
  id: string
  kind: 'in' | 'folder' | 'db' | 'side'
  name: string
  /** One plain line on what it is for. */
  role: string
  size: string
  /** The folders inside it: one, except for the supporting box. */
  folders: Folder[]
  tone?: Tone | null
  mix?: Folder['mix']
}
export interface Edge {
  from: string
  to: string
  n: number
}
export interface Arch {
  boxes: Map<string, Box>
  /** Top to bottom; the supporting box is in none of them. */
  rows: string[][]
  edges: Edge[]
  boxOf(p: Part): string
  groups: { name: string; things: Thing[] }[]
}

export const OTHER = 'Listeners, startup and other'
const SUPPORT = /^(exceptions?|errors?|dtos?|models?|entit(y|ies)|types?|config(uration)?|constants?|utils?|helpers?|common|shared)$/i
/** What comes in, the database and six folders: eight boxes. */
const MOST = 6
/** Fewer calls than this between two folders is a detail, not architecture. */
const FEW = 3

export const plural = (n: number, w: string) => `${n.toLocaleString('en')} ${w}${n === 1 ? '' : 's'}`
export const list = (a: string[]) => (a.length < 2 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`)
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const isWork = (t: Thing) => t.kind === 'http' || t.kind === 'job'

export function buildArch(m: Model): Arch {
  // small folders share the area of a bigger one, so ask by area, not by folder
  const area = new Map(m.folders.map((f) => [f.name, f.path]))
  const dirOf = (p: Part) => area.get(p.folder) ?? ''
  // a library takes no requests: what comes in is whatever others call
  const served = m.things.some(isWork), work = served ? m.things.filter(isWork) : m.things
  const inFolder = new Map<string, Thing[]>()
  for (const t of work) (inFolder.get(dirOf(t)) ?? inFolder.set(dirOf(t), []).get(dirOf(t))!).push(t)

  // the folders that carry the work: they take requests in, or many calls pass through them
  const calledIn = new Map<string, number>()
  for (const f of m.folders) for (const [to, n] of f.to) calledIn.set(to, (calledIn.get(to) ?? 0) + n)
  const weight = (f: Folder) => (inFolder.get(f.path)?.length ?? 0) * 3 + (calledIn.get(f.path) ?? 0) + [...f.to.values()].reduce((a, b) => a + b, 0)
  const able = m.folders.filter((f) => !SUPPORT.test(f.name) && weight(f) >= FEW).sort((a, b) => weight(b) - weight(a))
  const main = able.slice(0, MOST)
  // an app with two sides shows both, though one may be much the smaller
  if (m.by === 'sides') for (const side of ['front', 'back'] as const) {
    const first = able.find((f) => f.tone === side)
    if (first && !main.includes(first)) main[main.length - 1] = first
  }
  const isMain = new Set(main.map((f) => f.path))
  const side = m.folders.filter((f) => !isMain.has(f.path))

  // who calls whom, one direction per pair: the stronger one
  const edges: Edge[] = []
  for (const f of main)
    for (const [to, n] of f.to) {
      const back = main.find((g) => g.path === to)?.to.get(f.path) ?? 0
      if (isMain.has(to) && n >= FEW && (n > back || (n === back && f.path < to))) edges.push({ from: f.path, to, n })
    }
  const level = new Map(main.map((f) => [f.path, 0]))
  for (let i = 0; i < main.length; i++) for (const e of edges) level.set(e.to, Math.min(main.length - 1, Math.max(level.get(e.to)!, level.get(e.from)! + 1)))
  const rows: string[][] = []
  for (const f of main) (rows[level.get(f.path)!] ??= []).push(f.path)
  const layers = rows.filter(Boolean)
  if (layers.length > 1) layers[0] = calmest(layers[0], layers[1], edges, (id) => inFolder.get(id)?.length ?? 0)
  for (const e of edges) if (layers.findIndex((r) => r.includes(e.from)) >= layers.findIndex((r) => r.includes(e.to))) e.n = 0

  const nameOf = new Map(m.folders.map((f) => [f.path, f.name]))
  const dbBy = new Map<string, number>()
  const engines = new Set<string>()
  let dbCalls = 0
  for (const t of m.things)
    for (const r of t.runs)
      for (const s of r.steps)
        for (const io of s.io) {
          if (io.kind !== 'db') continue
          dbCalls++
          dbBy.set(dirOf(s), (dbBy.get(dirOf(s)) ?? 0) + 1)
          engines.add(io.text.split(':')[0])
        }
  // nothing was recorded: the code says which database it is, and which folders ask it
  const stored = !dbCalls && m.database.names.length ? m.folders.reduce((n, f) => n + (m.database.by.get(f.path) ?? 0), 0) : 0
  if (stored) for (const f of m.folders) if (m.database.by.get(f.path)) dbBy.set(f.path, m.database.by.get(f.path)!)
  const dbMost = [...dbBy].sort((a, b) => b[1] - a[1] || Number(isMain.has(b[0])) - Number(isMain.has(a[0])))[0]?.[0]
  const dbFrom = stored ? main.filter((f) => dbBy.has(f.path)).sort((a, b) => dbBy.get(b.path)! - dbBy.get(a.path)!)[0]?.path : dbMost

  const role = (f: Folder) => {
    const own = inFolder.get(f.path) ?? []
    const from = edges.filter((e) => e.to === f.path && e.n).sort((a, b) => b.n - a.n).map((e) => nameOf.get(e.from)!)
    if (dbCalls && f.path === dbMost && from.length) return `Makes most of the database calls, for ${list(from)}.`
    if (from.length) return `Does work for ${list(from)}.`
    if (!own.length && !f.to.size) return 'Works on its own.'
    if (!own.length) return `Uses ${list([...f.to.keys()].map((p) => nameOf.get(p)!).slice(0, 3))}.`
    if (!served) return `Has ${plural(own.length, 'function')} for others to call.`
    const http = own.filter((t) => t.kind === 'http')
    const about = topGroups(http.length ? http : own)
    return `Takes in ${[http.length && plural(http.length, 'request'), own.length > http.length && plural(own.length - http.length, 'timer')].filter(Boolean).join(' and ')}${about === f.name.toLowerCase() ? '' : `: ${about}`}.`
  }

  const http = work.filter((t) => t.kind === 'http')
  const jobs = work.filter((t) => t.kind === 'job')
  const boxes = new Map<string, Box>()
  const put = (b: Box) => boxes.set(b.id, b)
  put({ id: 'in', kind: 'in', name: 'What comes in', role: [http.length && plural(http.length, 'request'), jobs.length && plural(jobs.length, 'timer'), !served && work.length && `${plural(work.length, 'function')} called from outside`].filter(Boolean).join(' and '), size: '', folders: [] })
  for (const f of main) put({ id: f.path, kind: 'folder', name: f.name, role: role(f), size: `${plural(f.parts.length, 'function')} in ${plural(f.files, 'file')}`, folders: [f], tone: f.tone, mix: f.mix })
  if (dbCalls) put({ id: 'db', kind: 'db', name: 'Database', role: engines.size ? list([...engines].map((e) => (e === 'postgresql' ? 'PostgreSQL' : e))) : '', size: dbCalls ? `${plural(dbCalls, 'call')} in the recorded runs` : '', folders: [] })
  else if (stored) put({ id: 'db', kind: 'db', name: 'Database', role: list(m.database.names.slice(0, 3)), size: `${plural(stored, 'function')} work${stored === 1 ? 's' : ''} with it`, folders: [] })
  if (side.length) put({ id: 'side', kind: 'side', name: 'Supporting code', role: side.length > 5 ? `${side.slice(0, 4).map((f) => f.name).join(', ')} and ${side.length - 4} more` : list(side.map((f) => f.name)), size: plural(side.reduce((n, f) => n + f.parts.length, 0), 'function'), folders: side })

  const groups = new Map<string, Thing[]>()
  for (const t of http) (groups.get(t.group) ?? groups.set(t.group, []).get(t.group)!).push(t)
  const sorted = [...groups].map(([name, things]) => ({ name, things })).sort((a, b) => b.things.length - a.things.length)
  if (jobs.length) sorted.push({ name: 'Timers', things: jobs })
  const rest = m.things.filter((t) => !isWork(t))
  if (rest.length) sorted.push({ name: OTHER, things: rest })

  return {
    boxes,
    rows: [['in'], ...layers, ...(dbCalls || stored ? [['db']] : [])],
    edges: [...(layers[0] ?? []).map((to) => ({ from: 'in', to, n: inFolder.get(to)?.length ?? 0 })), ...edges, ...(dbFrom && isMain.has(dbFrom) ? [{ from: dbFrom, to: 'db', n: dbCalls || stored }] : [])].filter((e) => e.n > 0),
    boxOf: (p) => (isMain.has(dirOf(p)) ? dirOf(p) : 'side'),
    groups: sorted,
  }
}

function topGroups(things: Thing[]): string {
  const n = new Map<string, number>()
  for (const t of things) n.set(t.group, (n.get(t.group) ?? 0) + 1)
  const top = [...n].sort((a, b) => b[1] - a[1]).map(([g]) => lower(g))
  return top.length > 3 ? `${top.slice(0, 2).join(', ')} and more` : list(top)
}

/**
 * The left-to-right order of the first row that keeps arrows from crossing: the callers of the next
 * row stay together, and those that also call further down stand at the ends of that group.
 */
function calmest(row: string[], next: string[], edges: Edge[], size: (id: string) => number): string[] {
  if (row.length > 7) return row
  const near = new Set(edges.filter((e) => next.includes(e.to)).map((e) => e.from))
  const far = new Set(edges.filter((e) => row.includes(e.from) && !next.includes(e.to)).map((e) => e.from))
  let best = row
  let least = Infinity
  const go = (done: string[], left: string[]) => {
    if (left.length) return left.forEach((x, i) => go([...done, x], [...left.slice(0, i), ...left.slice(i + 1)]))
    const at = done.map((x, i) => (near.has(x) ? i : -1)).filter((i) => i >= 0)
    let cost = 0
    done.forEach((x, i) => {
      if (i > at[0] && i < at.at(-1)! && (!near.has(x) || far.has(x))) cost += 1000
      cost += i * size(x)
    })
    if (cost < least) [least, best] = [cost, done]
  }
  go([], row)
  return best
}
