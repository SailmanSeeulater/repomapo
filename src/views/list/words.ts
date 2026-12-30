import { duration, type Model, type Part, type RunView, type Thing } from '../../data/model'

/** The sentence without its sorting rule: "Find goal member by goal order by joined at asc". */
export const plain = (p: Part) => p.title.replace(/ order by .+$/, '')

export const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`
export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

export const failed = (r: RunView) => r.error || (r.status ?? 0) >= 400
export const outcome = (r: RunView) => {
  if (!failed(r)) return 'worked'
  if (r.status && r.status >= 400 && r.status < 500) return `turned away (${r.status})`
  return r.status && r.status >= 500 ? `failed (${r.status})` : 'failed'
}
/** "19 Nov, 10:23:57 PM". */
export const when = (r: RunView) => `${new Date(r.at).toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${r.clock}`

/** The run shown when none is asked for: the latest that worked, else the latest. */
export const usualRun = (t: Thing): RunView | null => t.runs.find((r) => !failed(r)) ?? t.runs[0] ?? null

/** What one run of it is called. */
export const noun = (t: Thing) => (t.kind === 'http' ? 'request' : t.kind === 'job' ? 'timer' : 'run')

export const took = (us: number) => (us < 1000 ? 'less than 1 ms' : duration(us))

/** "Talked to the database twice, for 1.2 ms", from what the function asked of other systems. */
export function outside(io: { text: string; kind: string }[]): string {
  const db = io.filter((x) => x.kind === 'db' && !/^redis/i.test(x.text)).length
  const store = io.filter((x) => x.kind === 'db' && /^redis/i.test(x.text)).length
  const web = io.length - db - store
  const said = [db && `the database ${times(db)}`, store && `the Redis store ${times(store)}`, web && `another server ${times(web)}`].filter(Boolean)
  return said.length ? 'Asked ' + said.join(' and ') : ''
}

/** Where a function showed up as a step of something else: the latest run that worked, if one did. */
export function seenInside(model: Model): Map<string, { thing: Thing; run: RunView; step: number }> {
  const out = new Map<string, { thing: Thing; run: RunView; step: number }>()
  for (const thing of model.things) {
    for (const run of [...thing.runs].sort((a, b) => Number(failed(a)) - Number(failed(b)))) {
      run.steps.forEach((s, i) => {
        if (s.id !== thing.id && !out.has(s.id)) out.set(s.id, { thing, run, step: i + 1 })
      })
    }
  }
  return out
}
