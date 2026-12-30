import type { Model, Part, PlanStep, RunStep, RunView, Thing } from '../../data/model'

/** One numbered pin. */
export interface Stop {
  part: Part
  /** What was recorded, when this comes from a run. */
  ran?: RunStep
  /** The stop that calls it, -1 when none on the map does. */
  from: number
  /** Functions it leads to that are folded away, only for things without a recording. */
  inside: number
  /** In the recording of the same request, but not called by the thing itself. */
  outside?: 'before' | 'beside'
}
export interface Trip {
  /** Changes when the pins do. */
  key: string
  thing: Thing
  run: RunView | null
  /** The function whose inside is shown, when not the whole thing. */
  root: PlanStep | null
  stops: Stop[]
}

/** More pins than this on a thing nobody recorded, and the deeper ones fold into the pin that leads to them. */
const MANY = 16

export function makeTrip(thing: Thing, runId?: string, inside?: string): Trip {
  if (thing.runs.length) {
    const run = thing.runs.find((r) => runId && r.id.startsWith(runId)) ?? thing.runs[0]
    const main = run.steps.findIndex((s) => s.id === thing.id)
    const within = run.steps.map(() => false)
    run.steps.forEach((s, i) => (within[i] = i === main || (s.parent >= 0 && within[s.parent])))
    return {
      key: `${thing.id} ${run.id}`,
      thing,
      run,
      root: null,
      stops: run.steps.map((s, i) => ({ part: s, ran: s, from: s.parent, inside: 0, outside: main < 0 || within[i] ? undefined : i < main ? 'before' : 'beside' })),
    }
  }
  const { plan } = thing
  const at = inside ? Math.max(0, plan.findIndex((p) => p.name === inside)) : 0
  const under = plan.map(() => false)
  plan.forEach((p, i) => (under[i] = i === at || (p.parent >= 0 && under[p.parent])))
  const mine = plan.map((p, i) => ({ p, i })).filter(({ i }) => under[i])
  const top = plan[at]?.depth ?? 0
  let deep = top + 1
  while (deep < 30 && mine.filter(({ p }) => p.depth <= deep + 1).length <= MANY) deep++
  const shown = mine.filter(({ p }) => p.depth <= deep)
  const pin = new Map(shown.map(({ i }, n) => [i, n]))
  const folded = shown.map(() => 0)
  for (const { p, i } of mine) {
    if (pin.has(i)) continue
    let up = p.parent
    while (!pin.has(up)) up = plan[up].parent
    folded[pin.get(up)!]++
  }
  return {
    key: `${thing.id} plan ${at}`,
    thing,
    run: null,
    root: at ? plan[at] : null,
    stops: shown.map(({ p }, n) => ({ part: p, from: pin.get(p.parent) ?? -1, inside: folded[n] })),
  }
}

/**
 * Three requests to begin with, each about something different: the first one shows work the code
 * does not lead to directly, the others are recorded often and reach many folders. With nothing
 * recorded, the ones that cross the most areas without going on for too long.
 */
export function beginnings(model: Model): Thing[] {
  const reach = (t: Thing) => t.runs.length * new Set(t.runs[0].steps.map((s) => s.folder)).size
  if (!model.stats.runs) {
    const works = model.things.filter((t) => t.kind === 'http' || t.kind === 'job')
    const worth = (t: Thing) => new Set(t.plan.map((s) => s.folder)).size * 2 + Math.min(t.plan.length, 8) / 4 - Math.max(0, t.plan.length - 14) * 0.4
    const out: Thing[] = []
    for (const t of (works.length ? [...works] : [...model.things]).sort((a, b) => worth(b) - worth(a))) if (out.length < 3 && !out.some((o) => o.group === t.group || o.title === t.title)) out.push(t)
    return out
  }
  const ran = model.things.filter((t) => t.kind === 'http' && t.runs.length).sort((a, b) => reach(b) - reach(a))
  const odd = ran.find((t) => t.runs[0].steps.some((s) => s.unplanned))
  const out: Thing[] = odd ? [odd] : []
  for (const t of ran) if (out.length < 3 && !out.some((o) => o.group === t.group)) out.push(t)
  return out
}
