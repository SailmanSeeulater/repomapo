// Turns one recorded run (or, with no recording, the plan) into something to read from top to bottom:
// sections of steps, each step either a paragraph of its own or tucked under the one above it.
import { type Index, type Part, type PlanStep, type RunStep, type RunView, type Thing } from '../../data/model'

// ---------- words ----------

/** Milliseconds all the way down, so two times can be compared at a glance. */
export function ms(us: number): string {
  const v = us / 1000
  if (v < 0.05) return 'under 0.1 ms'
  if (v < 10) return `${v.toFixed(1)} ms`
  if (v < 1000) return `${Math.round(v)} ms`
  return `${(v / 1000).toFixed(1)} s`
}
export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
export const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`

const spaced = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
export const ownerOf = (p: Part) => p.name.split('.')[0]

/** Repository functions carry their whole query in their name; the sort order is not worth a heading. */
export const plain = (title: string) =>
  title
    .replace(/ order by .*$/, '')
    .replace(/ by reminder hour is not null$/, ' with a reminder hour')
    .replace(/ and (\w+) at is null/g, ', not $1')
    .replace(/ and (\w+) at after$/, ', $1 since a given time')
    .replace(/ and starts at less than and ends at greater than$/, ' between two times')
    .replace(/ and log date between$/, ' between two dates')
    .replace(/ and log date$/, ' and date')
    .replace(/ and id less than$/, ', older than a given one')
    .replace(/ ignore case$/, ', ignoring case')
    .replace(/^Count (?!unread|planned)(.+?[^s])(?= by |$)/, 'Count $1s')
    .replace(/categorys\b/, 'categories')
    .replace(/^On (\w+) (\w+ed)$/, (_, what, done) => `When ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what} is ${done}`)
    .replace(/^(\w+) (.+) \1$/i, '$1 $2')
    .replace(/ active true/g, ' active')
    .replace(/\bpushs\b/, 'pushes')

// ---------- what it did to the database ----------

/** Table name -> its columns, read from the classes in the code that describe a table. */
let tables: Map<string, Set<string>> | null = null
function tablesOf(index: Index) {
  if (tables) return tables
  tables = new Map()
  for (const f of index.files) {
    const text = f.lines.join('\n')
    if (!/^@Entity\b/m.test(text)) continue
    const name = /@Table\(\s*name\s*=\s*"(\w+)"/.exec(text)?.[1] ?? snake(/class (\w+)/.exec(text)?.[1] ?? '')
    const cols = new Set<string>()
    for (const m of text.matchAll(/private\s+[\w<>., ]+?\s+(\w+)\s*[;=]/g)) cols.add(snake(m[1])).add(snake(m[1]) + '_id')
    for (const m of text.matchAll(/name\s*=\s*"(\w+)"/g)) cols.add(m[1])
    tables.set(name, cols)
  }
  return tables
}

/** The table a select reads. Long ones were recorded without their FROM: then the columns give it away, or nothing does. */
function tableOf(index: Index, sql: string): string | null {
  const named = /\bfrom\s+(\w+)/i.exec(sql)?.[1]
  if (named) return named
  const all = [...sql.matchAll(/(\w+)\.(\w+)(?=\s*,)/g)]
  const mine = all.filter((c) => c[1] === all[0]?.[1]).map((c) => c[2])
  if (mine.length < 3) return null
  const fit = [...tablesOf(index)].filter(([, cols]) => mine.every((c) => cols.has(c)))
  return fit.length === 1 ? fit[0][0] : null
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/** "Reads goal members and users." from what was sent to the database. */
export function database(index: Index, io: RunStep['io']): string {
  const said = new Map<string, string[]>()
  let quiet = 0
  for (const { text, kind } of io) {
    if (kind !== 'db') {
      said.set('Calls out to', [...(said.get('Calls out to') ?? []), text.replace(/^calls \w+ /, '')])
      continue
    }
    const sql = text.replace(/^[\w-]+:\s*/, '')
    const write = /^(insert into|update|delete from)\s+(\w+)/i.exec(sql)
    const table = write?.[2] ?? (/^select/i.test(sql) ? tableOf(index, sql) : null)
    if (!table) {
      quiet++
      continue
    }
    const verb = write ? { i: 'Adds to', u: 'Updates', d: 'Deletes from' }[write[1][0].toLowerCase()]! : /^select [^)]*\bcount\(/i.test(sql) ? 'Counts' : /^select \w+\.id from .*fetch first \? rows only$/i.test(sql) ? 'Checks' : 'Reads'
    const had = said.get(verb) ?? said.set(verb, []).get(verb)!
    if (!had.includes(spaced(table))) had.push(spaced(table))
  }
  if (!said.size) return quiet ? 'Uses the database.' : ''
  const parts = [...said].map(([verb, what], i) => `${i ? verb.toLowerCase() : verb} ${list(what)}`)
  const where = said.has('Calls out to') ? '' : said.size === 1 && said.has('Reads') ? ' from the database' : ' in the database'
  return `${list(parts)}${where}.`
}

// ---------- the story ----------

export type Step = RunStep | PlanStep
export const isRun = (s: Step): s is RunStep => 'dur' in s

export interface Item {
  /** Place in reading order, from 1. What the address holds. */
  n: number
  step: Step
  title: string
  level: 0 | 1 | 2
  /** A paragraph with its code, or one line that opens. */
  form: 'block' | 'row'
  /** What it calls, directly or not. */
  under: number
  /** The step that called it, when it sits too deep for the indentation to show that. */
  from: Step | null
  /** Deeper functions, folded under this one. Only in a plan: a recorded run shows all its steps. */
  tucked: Item[]
}
export interface Section {
  key: 'before' | 'main' | 'aside'
  items: Item[]
}
export interface Story {
  sections: Section[]
  /** The steps the keys move between. */
  items: Item[]
  total: number
  /** Function id -> its place, for jumping there from the code. */
  at: Map<string, number>
}

export function tell(thing: Thing, run: RunView | null): Story {
  const steps: Step[] = run ? run.steps : thing.plan
  const kids = steps.map((): number[] => [])
  steps.forEach((s, i) => s.parent >= 0 && kids[s.parent].push(i))
  let entry = steps.findIndex((s) => s.id === thing.id)
  if (entry < 0) entry = steps.findIndex((s) => s.parent < 0)
  const aside = (i: number) => {
    const s = steps[i]
    if (!isRun(s) || !s.unplanned) return false
    return s.parent < 0 || !(steps[s.parent] as RunStep).unplanned
  }
  const roots = {
    before: steps.flatMap((s, i) => (s.parent < 0 && i !== entry && !aside(i) ? [i] : [])),
    main: [entry],
    aside: steps.flatMap((_, i) => (i !== entry && aside(i) ? [i] : [])),
  }

  let n = 0
  const at = new Map<string, number>()
  const sections: Section[] = []
  for (const key of ['before', 'main', 'aside'] as const) {
    const items: Item[] = []
    const walk = (i: number, depth: number, near: Item | null): number => {
      const step = steps[i]
      const parent = step.parent >= 0 && depth ? steps[step.parent] : null
      const level = Math.min(depth, 2) as 0 | 1 | 2
      const item: Item = { n: ++n, step, title: heading(thing, step, parent), level, form: !run && depth > 1 ? 'row' : 'block', from: run && depth > 2 ? parent : null, under: 0, tucked: [] }
      at.set(step.id, item.n)
      const tuck = !run && depth > 2
      if (tuck) near!.tucked.push(item)
      else items.push(item)
      const holder = tuck ? near : item
      for (const k of kids[i]) if (!aside(k)) item.under += 1 + walk(k, depth + 1, holder)
      return item.under
    }
    for (const i of roots[key]) walk(i, 0, null)
    if (items.length) sections.push({ key, items })
  }
  return { sections, items: sections.flatMap((s) => s.items), total: n, at }
}

function heading(thing: Thing, step: Step, parent: Step | null): string {
  if (step.id === thing.id && !parent) return thing.kind === 'http' ? 'The request arrives' : thing.kind === 'job' ? 'The timer goes off' : plain(step.title)
  // "Post message" that calls "Post message" somewhere else: say what is new, which is the somewhere else
  if (parent && (parent.title === step.title || parent.sym.name === step.sym.name) && ownerOf(parent) !== ownerOf(step)) return `Hand over to the ${spaced(ownerOf(step))}`
  return plain(step.title)
}

// ---------- addresses ----------

export interface Place {
  name: string
  run: string | null
  step: number
}
/** "#TogetherController.post/1a2b3c4d/5": what, which run, which step. Empty is the contents page. */
export function readPlace(): Place | null {
  let raw = location.hash.slice(1)
  try {
    raw = decodeURIComponent(raw)
  } catch {
    // a broken address is looked up as it stands, and not found
  }
  if (!raw) return null
  const [name, run, step] = raw.split('/')
  return { name, run: run && run !== 'plan' ? run : null, step: Math.max(0, parseInt(step ?? '', 10) || 0) }
}
export const runKey = (r: RunView | null) => (r ? r.id.slice(0, 8) : 'plan')
export const link = (t: Part, run?: RunView | null, step?: number) => `#${t.name}${run !== undefined ? `/${runKey(run)}${step ? `/${step}` : ''}` : ''}`
