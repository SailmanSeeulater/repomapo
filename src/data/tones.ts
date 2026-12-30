// The colours of the map: which way of colouring says the most about this repo. A frontend and a
// backend where there are both; what each folder is for where there are not; folders that work
// together where even that says little, as in a library; and none at all when nothing is clear.
import { guessSides, type Guess } from './guess'
import { areaJobs, JOBS, jobsOf, type Ground, type Job } from './jobs'
import { areaSides, SIDES, sidesOf } from './sides'
import type { Entry } from './flows'
import type { Index } from '../types'

/** The five colours there are. Which of them means what depends on the repo; the key says. */
export const TONES = ['front', 'back', 'data', 'logic', 'helpers'] as const
export type Tone = (typeof TONES)[number]
export interface Meaning { tone: Tone; name: string; about: string }
export interface Band { tone: Tone; share: number }
export interface Colouring {
  by: 'sides' | 'jobs' | 'groups' | null
  tones: (Tone | null)[]
  /** For an area with some of everything: how much of it each colour has, from the top down. */
  mixes: (Band[] | null)[]
  /** What each colour in use means, for the key. */
  key: Meaning[]
  /** Which side each area is probably on, and why. */
  guesses: Guess[]
  /** The databases the code names, and how many functions of each area are about them. */
  data: { names: string[]; of: number[] }
}

/** What people see has one colour and what answers has another, whichever way a repo is coloured. */
const OF_JOB: Record<Job, Tone> = { screens: 'front', requests: 'back', data: 'data', logic: 'logic', helpers: 'helpers' }

/**
 * Folders that call each other more than chance would have it, put together two by two for as long
 * as that makes the groups clearer (greedy modularity). Null when they are not clear.
 */
export function groupsOf(areas: Ground[]): number[][] | null {
  const n = areas.length, at = new Map(areas.map((a, i) => [a.path, i]))
  const tie = areas.map(() => new Array<number>(n).fill(0))
  areas.forEach((a, i) => {
    for (const [path, calls] of a.to) {
      const j = at.get(path)
      if (j == null || j === i) continue
      // one folder that is called a thousand times should not pull everything to it
      tie[i][j] += Math.sqrt(calls)
      tie[j][i] += Math.sqrt(calls)
    }
  })
  const pull = tie.map((row) => row.reduce((a, b) => a + b, 0)), all = pull.reduce((a, b) => a + b, 0)
  if (!all) return null
  const groups = areas.map((_, i) => [i]).filter(([i]) => pull[i])
  const pulls = (g: number[]) => g.reduce((sum, i) => sum + pull[i], 0)
  const between = (a: number[], b: number[]) => a.reduce((sum, i) => b.reduce((s, j) => s + tie[i][j], sum), 0)
  for (;;) {
    let best = 1e-9, pair: [number, number] | null = null
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const gain = 2 * (between(groups[i], groups[j]) / all - (pulls(groups[i]) * pulls(groups[j])) / all ** 2)
        if (gain > best) (best = gain), (pair = [i, j])
      }
    if (!pair) break
    groups[pair[0]].push(...groups.splice(pair[1], 1)[0])
  }
  const clear = groups.reduce((sum, g) => sum + between(g, g) / all - (pulls(g) / all) ** 2, 0)
  const size = (g: number[]) => g.reduce((sum, i) => sum + areas[i].syms.length, 0)
  const total = areas.reduce((sum, a) => sum + a.syms.length, 0)
  const shown = groups.filter((g) => g.length > 1).sort((a, b) => size(b) - size(a)).slice(0, TONES.length)
  const ok = clear >= 0.28 && shown.length > 1 && size(shown[0]) <= total * 0.8 && shown.reduce((sum, g) => sum + size(g), 0) >= total * 0.7
  return ok ? shown.map((g) => g.sort((a, b) => areas[b].syms.length - areas[a].syms.length)) : null
}

/** The three that a side-by-side view and a repo with both sides share. */
export const sideKey = (data = 'What the database holds, and the way to it'): Meaning[] => [
  { tone: 'front', name: SIDES.front, about: 'What people see and touch' },
  { tone: 'back', name: SIDES.back, about: 'What answers it' },
  { tone: 'data', name: 'Database', about: data },
]

/** `names`: what each area is called on screen. */
export function colouringOf(index: Index, areas: Ground[], names: string[], entries: Entry[]): Colouring {
  const { of: job, within, databases } = jobsOf(index, entries)
  const none = areas.map(() => null)
  const stored = areas.map((a) => a.syms.filter((s) => job(s) === 'data').length)
  const data = { names: databases, of: stored }
  const kept = databases.slice(0, 2).join(' and ')
  const about = `What the database holds, and the way to it${kept && `: ${kept}`}`
  const { side, own } = sidesOf(index), sides = areaSides(areas.map((a) => ({ files: a.syms.map((s) => s.def.file) })), side)
  const guesses = guessSides(areas, side, own, job)
  if (sides.some(Boolean)) {
    // the database is neither: a browser can ask one as well as a server can
    const tones = areas.map((a, i): Tone | null => (stored[i] >= a.syms.length * 0.6 ? 'data' : sides[i]))
    const shown = tones.includes('front') && tones.includes('back') ? tones : sides
    const key = sideKey(about)
    return { by: 'sides', tones: shown, mixes: none, key: key.filter((k) => shown.includes(k.tone)), guesses, data }
  }
  const jobs = areaJobs(areas, job, within)
  if (jobs.some((a) => a.job)) return { by: 'jobs', tones: jobs.map((a) => a.job && OF_JOB[a.job]), mixes: jobs.map((a) => a.mix?.map((m) => ({ tone: OF_JOB[m.job], share: m.share })) ?? null), key: (Object.keys(JOBS) as Job[]).filter((j) => jobs.some((a) => a.job === j || a.mix?.some((m) => m.job === j))).map((j) => ({ tone: OF_JOB[j], ...JOBS[j], ...(j === 'data' ? { about } : {}) })), guesses, data }
  const groups = groupsOf(areas)
  if (!groups) return { by: null, tones: areas.map(() => null), mixes: none, key: [], guesses, data }
  const tones = areas.map((_, i): Tone | null => TONES[groups.findIndex((g) => g.includes(i))] ?? null)
  return { by: 'groups', tones, mixes: none, key: groups.map((g, k) => ({ tone: TONES[k], name: names[g[0]], about: `Folders that mostly call each other: ${g.map((i) => names[i]).join(', ')}` })), guesses, data }
}
