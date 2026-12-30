import type { PlanStep, RunStep, RunView, Thing } from '../../data/model'

/** One line of the story: a step of a recorded run, or something the code can call. */
export type Step = PlanStep & Partial<Omit<RunStep, keyof PlanStep>>

/** Above this many steps the deep ones start folded under the step that called them. */
const LONG = 16
const DEEP = 2

export interface Told {
  steps: Step[]
  /** Step index -> everything below it. */
  below: number[][]
  /** Whether a step's inner steps start folded. */
  folds: boolean[]
}

export function tell(thing: Thing, run: RunView | null): Told {
  const steps: Step[] = run ? run.steps : thing.plan
  const below: number[][] = steps.map(() => [])
  steps.forEach((s, i) => {
    for (let p = s.parent; p >= 0; p = steps[p].parent) below[p].push(i)
  })
  return { steps, below, folds: steps.map((s, i) => steps.length > LONG && s.depth >= DEEP && below[i].length > 0) }
}

/** The steps above this one, so a link to a folded step can open the way to it. */
export function above(steps: Step[], i: number): number[] {
  const out: number[] = []
  for (let p = steps[i]?.parent ?? -1; p >= 0; p = steps[p].parent) out.push(p)
  return out
}

export function shown(told: Told, isOpen: (i: number) => boolean): number[] {
  const hidden = new Set<number>()
  told.folds.forEach((f, i) => {
    if (f && !isOpen(i)) told.below[i].forEach((b) => hidden.add(b))
  })
  return told.steps.map((_, i) => i).filter((i) => !hidden.has(i))
}
