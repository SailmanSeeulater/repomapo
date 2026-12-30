import { useLayoutEffect, useState } from 'react'
import type { Model, Thing } from '../../data/model'
import { link, many, plain } from './story'

/** Kept while an article is open, so coming back lands where you left. */
const kept = { y: 0, rest: false, more: false }

/** "the backend", but plain "repomapo". */
const named = (repo: string) => (/^(backend|frontend|server|client|api|app|web|website|site)$/i.test(repo) ? `the ${repo}` : repo)

/** Biggest group first; timers are a group of their own, last. */
function grouped(things: Thing[]): [string, Thing[]][] {
  const by = new Map<string, Thing[]>()
  for (const t of things) {
    const g = t.kind === 'job' ? 'Timers' : t.group
    by.set(g, [...(by.get(g) ?? []), t])
  }
  return [...by].sort((a, b) => Number(a[0] === 'Timers') - Number(b[0] === 'Timers') || b[1].length - a[1].length)
}

function Toc({ things, count }: { things: Thing[]; count: (t: Thing) => string }) {
  return (
    <div className="toc">
      {grouped(things).map(([group, all]) => (
        <section key={group}>
          <h2>{group}</h2>
          <ul>
            {all.map((t) => (
              <li key={t.id}>
                <a href={link(t)} title={t.kind === 'http' ? t.trigger : t.name}>
                  <span className="toc-title">{plain(t.title)}</span>
                  <span className="toc-dots" aria-hidden="true" />
                  <span className="toc-count">{count(t)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function Contents({ model }: { model: Model }) {
  const [rest, setRest] = useState(kept.rest)
  const [more, setMore] = useState(kept.more)
  useLayoutEffect(() => {
    document.title = `How ${named(model.repo)} works · repomapo`
    scrollTo(0, kept.y)
    const note = () => void (kept.y = scrollY)
    addEventListener('scroll', note, { passive: true })
    return () => removeEventListener('scroll', note)
  }, [model])

  const works = model.things.filter((t) => t.kind === 'http' || t.kind === 'job')
  const recorded = works.filter((t) => t.runs.length)
  const unrecorded = works.filter((t) => !t.runs.length)
  const others = model.things.filter((t) => t.kind !== 'http' && t.kind !== 'job')
  const requests = works.filter((t) => t.kind === 'http').length
  // the one to start with: recorded most often, among those that also set off something on the side
  const rank = (t: Thing) => Number(t.runs.some((r) => r.steps.some((s) => s.unplanned))) * 1000 + t.runs.length
  const first = [...recorded].sort((a, b) => rank(b) - rank(a))[0]

  return (
    <main className="page home">
      <h1>How {named(model.repo)} works</h1>
      <p className="lede">
        {works.length > 0 && <>It {[requests && `answers ${many(requests, 'kind')} of request`, works.length > requests && `runs ${many(works.length - requests, 'timer')}`].filter(Boolean).join(' and ')}. </>}
        {recorded.length ? `Pick one of the ${recorded.length} that were recorded, and read what the code did, step by step.` : 'Pick one and read what its code does, step by step.'}
      </p>
      {first && (
        <a className="start" href={link(first)}>
          Start with “{plain(first.title)}”
        </a>
      )}
      {recorded.length ? <Toc things={recorded} count={(t) => many(t.runs[0].steps.length, 'step')} /> : <Toc things={unrecorded} count={(t) => many(t.plan.length, 'function')} />}
      <div className="rest">
        {recorded.length > 0 && unrecorded.length > 0 && (
          <button aria-expanded={rest} onClick={() => setRest((kept.rest = !rest))}>
            {rest ? 'Hide' : 'Show'} the {unrecorded.length} not recorded yet
          </button>
        )}
        {rest && recorded.length > 0 && <Toc things={unrecorded} count={(t) => many(t.plan.length, 'function')} />}
        {others.length > 0 && (
          <button aria-expanded={more} onClick={() => setMore((kept.more = !more))}>
            {more ? 'Hide' : 'Show'} {others.length} listeners, startup and other code
          </button>
        )}
        {more && <Toc things={others} count={(t) => many(t.plan.length, 'function')} />}
      </div>
    </main>
  )
}
