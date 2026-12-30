// One request (or timer) as numbered steps through the boxes, and the sentence for each step.
import { duration, type Part, type PlanStep, type RunStep, type RunView, type Thing } from '../../data/model'
import { list, type Arch } from './arch'

export interface Story {
  thing: Thing
  /** null: it was never recorded, and the steps are what the code can do. */
  run: RunView | null
  steps: (PlanStep | RunStep)[]
  /** The box each step is in. */
  at: string[]
  /** Box -> the steps inside it, by number. */
  inside: Map<string, number[]>
  /** Box -> functions the code can call that this run shows no trace of. */
  unseen: Map<string, PlanStep[]>
}
export const isRun = (s: PlanStep | RunStep): s is RunStep => 'dur' in s

export function storyOf(arch: Arch, thing: Thing, n: number): Story {
  const run = thing.runs[Math.min(n, thing.runs.length) - 1] ?? null
  const steps = run ? run.steps : thing.plan
  const at = steps.map((s) => arch.boxOf(s))
  const inside = new Map<string, number[]>()
  at.forEach((b, i) => (inside.get(b) ?? inside.set(b, []).get(b)!).push(i))
  const unseen = new Map<string, PlanStep[]>()
  for (const p of run?.skipped ?? []) (unseen.get(arch.boxOf(p)) ?? unseen.set(arch.boxOf(p), []).get(arch.boxOf(p))!).push(p)
  return { thing, run, steps, at, inside, unseen }
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
export function dbUse(s: PlanStep | RunStep): { short: string; long: string } | null {
  if (!isRun(s) || !s.io.length) return null
  const db = s.io.filter((x) => x.kind === 'db')
  const verb = (x: { text: string }) => x.text.slice(x.text.indexOf(':') + 1).trim().split(' ')[0].toLowerCase()
  const reads = db.filter((x) => verb(x) === 'select').length
  const writes = db.filter((x) => /^(insert|update|delete)$/.test(verb(x))).length
  const other = db.length - reads - writes
  const out = s.io.length - db.length
  const short: string[] = []
  const long: string[] = []
  if (reads) short.push(`${reads} read${reads > 1 ? 's' : ''}`), long.push(`reads the database ${times(reads)}`)
  if (writes) short.push(`${writes} write${writes > 1 ? 's' : ''}`), long.push(reads ? `writes to it ${times(writes)}` : `writes to the database ${times(writes)}`)
  if (other && !reads && !writes) short.push('in use'), long.push('uses the database')
  if (out) long.push(`calls outside the app ${times(out)}`)
  return { short: short.join(', '), long: list(long) }
}
export const usesDb = (s: PlanStep | RunStep) => isRun(s) && s.io.some((x) => x.kind === 'db')

export function titleOf(p: Part): string {
  return p.sym.kind === 'constructor' ? `Set up ${p.name.split('.')[0]}` : p.title
}

/** What is happening at a step: who acts, then what they do, then how it went. */
export function tell(st: Story, i: number, name: (step: number) => string): { lead: string; title: string; note: string } {
  const s = st.steps[i]
  const here = name(i)
  const entry = st.steps.findIndex((x) => x.id === st.thing.id)
  const what = st.thing.kind === 'http' ? 'request' : st.thing.kind === 'job' ? 'timer' : 'call'
  let lead: string
  if (i === entry) lead = what === 'timer' ? `The timer goes off in ${here}` : `The ${what} arrives in ${here}`
  else if (s.parent < 0) lead = i < entry ? `Before the ${what} reaches its own code, ${here} runs` : `Also seen in ${here}`
  else {
    const from = st.at[s.parent]
    if (from !== st.at[i]) lead = `${name(s.parent)} ${st.run ? 'calls' : 'can call'} ${here}`
    else lead = i > 0 && st.at[i - 1] !== st.at[i] ? `Back in ${here}` : `Still in ${here}`
  }
  const notes: string[] = []
  if (isRun(s)) {
    if (s.unplanned) notes.push('Not in the direct code path.')
    const io = dbUse(s)
    notes.push(io ? `It ${io.long} and takes ${duration(s.dur)}.` : `Takes ${duration(s.dur)}.`)
    if (s.count > 1) notes.push(`Called ${times(s.count)}.`)
  } else notes.push(`In ${s.file}.`)
  return { lead, title: titleOf(s), note: notes.join(' ') }
}
