import { useEffect, useMemo, useState } from 'react'
import type { Part, Thing } from '../../data/model'
import { Code } from './Code'
import { Arrow } from './icons'
import { count, home, note, REST, soft, to, type Recording } from './recording'

/** Nothing to play: what the code can do, step by step, with the inner steps folded in. */
export function Plan({ rec, thing, step }: { rec: Recording; thing: Thing; step: number }) {
  const plan = thing.plan
  const kids = useMemo(() => plan.map((_, i) => plan.flatMap((p, k) => (p.parent === i ? [k] : []))), [plan])
  const within = useMemo(() => { const n = plan.map(() => 0); for (let i = plan.length - 1; i > 0; i--) if (plan[i].parent >= 0) n[plan[i].parent] += n[i] + 1; return n }, [plan])
  const first = Math.min(plan.length, Math.max(1, step)) - 1
  const [cur, setCur] = useState(first)
  const [peek, setPeek] = useState<Part | null>(null)
  const above = (i: number) => { const up: number[] = []; for (let p = plan[i].parent; p >= 0; p = plan[p].parent) up.push(p); return up }
  // the way down to the first real fork starts open, the rest is one click away
  const [open, setOpen] = useState(() => {
    const set = new Set([0, ...above(first)])
    for (let i = 0; kids[i]?.length === 1; i = kids[i][0]) set.add(kids[i][0])
    return set
  })
  const seen = plan.map((_, i) => i).filter((i) => above(i).every((p) => open.has(p)))
  const pick = (i: number) => { setCur(i); setPeek(null); setOpen((o) => new Set([...o, ...above(i)])); note(to(rec, thing, 'code', i + 1)) }
  const fold = (i: number) => {
    const opens = !open.has(i)
    setOpen((o) => { const n = new Set(o); if (!n.delete(i)) n.add(i); return n })
    // bring what just unfolded into view, without losing the step it belongs to
    if (opens) requestAnimationFrame(() => { for (const k of [kids[i].at(-1), i]) document.querySelector(`[data-step="${k}"]`)?.scrollIntoView({ block: 'nearest' }) })
  }
  useEffect(() => { setCur(first); setPeek(null); setOpen((o) => new Set([...o, ...above(first)])) }, [first])
  useEffect(() => { document.title = thing.title }, [thing])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (!/^Arrow/.test(e.key) || (e.target as HTMLElement).closest('.code-in')) return
      const next = seen[seen.indexOf(cur) + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1)]
      e.preventDefault()
      if (next == null) return
      pick(next)
      document.querySelector<HTMLElement>(`[data-step="${next}"]`)?.focus()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  const part = peek ?? plan[cur]
  const ran = thing.runs.length > 0
  const inside = rec.inside.get(thing.id)

  return (
    <main className="frame plan">
      <header className="head">
        <a className="back" href={ran ? to(rec, thing) : REST}><Arrow left /> {ran ? 'Watch it run' : 'Not recorded yet'}</a>
        <div className="title"><h1>{thing.title}</h1><code>{thing.path ? thing.trigger : thing.name}</code></div>
        <p className="lede">
          {ran ? 'This is what the code can do, in the order it is written. ' : inside ? `Not recorded by itself, but seen inside “${inside.title}”. This is what its code can do, in the order it is written. ` : 'Not recorded yet, so there is nothing to play. This is what its code can do, in the order it is written. '}
          One run may take only some of these {count(plan.length, 'step')}.
        </p>
      </header>
      <div className="split">
        <ol className="steps">
          {seen.map((i) => (
            <li key={i} style={{ paddingLeft: plan[i].depth * 18 }}>
              <button className="ghost" data-step={i} aria-current={i === cur && !peek ? 'step' : undefined} onClick={() => pick(i)}>
                {plan[i].title}{i > 0 && plan[i].title === plan[plan[i].parent].title && <small>{home(plan[i])}</small>}
              </button>
              {within[i] > 0 && i > 0 && (
                <button className="fold" aria-expanded={open.has(i)} aria-label={`${open.has(i) ? 'Hide' : 'Show'} the ${count(within[i], 'step')} inside ${plan[i].title}`} onClick={() => fold(i)}>
                  {open.has(i) ? 'hide' : `${within[i]} inside`}
                </button>
              )}
            </li>
          ))}
        </ol>
        <div className="now">
          <div className="say">
            {peek && <button className="back" onClick={() => setPeek(null)}><Arrow left /> Back to “{plan[cur].title}”</button>}
            <h2>{part.title}</h2><code>{soft(part.name)}</code>
          </div>
          <Code rec={rec} part={part} onOpen={(p) => { const i = plan.findIndex((x) => x.id === p.id); if (i >= 0) pick(i); else setPeek(p) }} />
        </div>
      </div>
    </main>
  )
}
