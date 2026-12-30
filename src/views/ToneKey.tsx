import type { Meaning, Tone, Band } from '../data/tones'

export type Pick = Tone | 'other'
/** How something is coloured: one colour, or several from the top down; `tone` is then the largest. */
export interface Look { tone: Tone | null; mix?: Band[] | null }
/** The class that gives something its colour. */
export const toneClass = (tone: Tone | null | undefined) => (tone ? ` on-${tone}` : '')
const has = (l: Look, p: Pick) => (l.mix ? l.mix.some((b) => b.tone === p) : (l.tone ?? 'other') === p)
/** Whether it steps back while the reader looks at one colour. */
export const isAway = (look: Look, picked: Pick | null) => !!picked && !has(look, picked)
/** Where each band begins and ends, from 0 to 1. */
export const bandsOf = (mix: Band[]) => {
  let at = 0
  return mix.map((b) => ({ tone: b.tone, from: at, to: (at += b.share) }))
}
/** What the colours of something stand for, in words. */
export const saidOf = (look: Look, key: Meaning[]) => (look.mix?.map((b) => b.tone) ?? (look.tone ? [look.tone] : [])).map((t) => key.find((k) => k.tone === t)?.name.toLowerCase()).filter(Boolean).join(' and ')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** What can be picked in the key: the colours that are in use here, and what has none. */
export const picksOf = (key: Meaning[], looks: Look[]): Pick[] => [...key.map((k) => k.tone).filter((t) => looks.some((l) => has(l, t))), ...(looks.some((l) => has(l, 'other')) ? (['other'] as const) : [])]

/** What the colours mean; pressing one brings its folders out. */
export function ToneKey({ meanings, looks, picked, onPick }: { meanings: Meaning[]; looks: Look[]; picked: Pick | null; onPick(p: Pick | null): void }) {
  return (
    <div className="tone-key" role="group" aria-label="What the colours mean">
      {picksOf(meanings, looks).map((p) => {
        const k = meanings.find((x) => x.tone === p)
        return (
          <button key={p} type="button" className={toneClass(k?.tone).trim()} aria-pressed={picked === p} title={k?.about ?? 'Not clearly any of these'} onClick={() => onPick(picked === p ? null : p)}>
            {k ? cap(k.name) : 'Other'}
          </button>
        )
      })}
    </div>
  )
}
