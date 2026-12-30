import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Index, Model, Part, RunView, Thing } from '../../data/model'
import { Code } from './Code'
import { database, isRun, link, many, ms, plain, runKey, tell, times, type Item, type Place, type Step } from './story'

const BAR = 52
/** Where on the screen a step comes to rest, and where reading is taken to be. */
const restAt = () => Math.max(BAR + 44, innerHeight * 0.2)
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

let gliding = 0
/** Scrolls in 240 ms. Any wheel or touch takes over. */
function glide(to: number, done: () => void) {
  cancelAnimationFrame(gliding)
  const from = scrollY
  const start = performance.now()
  const stop = () => {
    cancelAnimationFrame(gliding)
    removeEventListener('wheel', stop)
    removeEventListener('touchstart', stop)
    done()
  }
  if (calm()) {
    scrollTo(0, to)
    return stop()
  }
  addEventListener('wheel', stop, { passive: true })
  addEventListener('touchstart', stop, { passive: true })
  const tick = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / 240))
    scrollTo(0, from + (to - from) * (1 - (1 - t) ** 3))
    if (t < 1) gliding = requestAnimationFrame(tick)
    else stop()
  }
  gliding = requestAnimationFrame(tick)
}

/** What a step did, in a sentence or two. */
function deeds(index: Index, item: Item): string {
  const s: Step = item.step
  if (!isRun(s)) return item.under ? `Can go on to ${many(item.under, 'more function')}.` : ''
  const took = s.count > 1 ? `Called ${times(s.count)} in this run, ${ms(s.total)} in all.` : `Took ${ms(s.dur)}${item.under ? ` with the ${item.under === 1 ? 'step' : 'steps'} under it` : ''}.`
  return `${database(index, s.io)} ${took}`.trim()
}

export function Article({ model, thing, place }: { model: Model; thing: Thing; place: Place }) {
  const { index } = model
  const run = useMemo(() => thing.runs.find((r) => place.run && r.id.startsWith(place.run)) ?? thing.runs[0] ?? null, [thing, place.run])
  const story = useMemo(() => tell(thing, run), [thing, run])
  const [active, setActive] = useState(0)
  const [titleGone, setTitleGone] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  const [skipped, setSkipped] = useState(false)
  const [wanted, setWanted] = useState<number | null>(null)
  const page = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const held = useRef(false)
  const here = useRef(0)

  const settle = useCallback((i: number) => {
    here.current = i
    setActive(i)
  }, [])
  const el = (n: number) => page.current?.querySelector<HTMLElement>(`[data-n="${n}"]`) ?? null

  /** Brings a step to the reading line. */
  const goTo = useCallback((n: number, jump = false) => {
    const i = story.items.findLastIndex((it) => it.n <= n)
    if (i < 0) return
    if (story.items[i].n !== n && !el(n)) {
      // it is tucked away: open that fold first, then come back here
      setOpen((o) => new Set(o).add(story.items[i].n))
      setWanted(n)
      return
    }
    const target = el(n)!
    const y = i === 0 && story.items[0].n === n ? 0 : Math.max(0, scrollY + target.getBoundingClientRect().top - restAt())
    settle(i)
    history.replaceState(null, '', link(thing, run, n))
    target.focus({ preventScroll: true })
    held.current = true
    const done = () => requestAnimationFrame(() => (held.current = false))
    if (jump) {
      scrollTo(0, y)
      done()
    } else glide(y, done)
  }, [story, thing, run, settle])

  useLayoutEffect(() => {
    if (wanted == null) return
    setWanted(null)
    goTo(wanted)
  }, [wanted, goTo])

  // arriving: at the top, or at the step the address names
  useLayoutEffect(() => {
    document.title = `${plain(thing.title)} · repomapo`
    if (place.step > 1) goTo(Math.min(place.step, story.total), true)
    else {
      scrollTo(0, 0)
      settle(0)
      if (!document.activeElement?.closest('select')) title.current?.focus({ preventScroll: true })
    }
  }, [thing, place, story, goTo, settle])

  // the marker follows the reading
  useEffect(() => {
    let frame = 0
    const look = () => {
      frame = 0
      setTitleGone((title.current?.getBoundingClientRect().bottom ?? 0) < BAR)
      if (held.current) return
      const line = restAt() + 12
      let i = 0
      story.items.forEach((it, k) => {
        if ((el(it.n)?.getBoundingClientRect().top ?? Infinity) <= line) i = k
      })
      if (i === here.current) return
      settle(i)
      history.replaceState(null, '', link(thing, run, story.items[i].n))
    }
    const later = () => (frame ||= requestAnimationFrame(look))
    look()
    addEventListener('scroll', later, { passive: true })
    addEventListener('resize', later)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', later)
      removeEventListener('resize', later)
    }
  }, [story, thing, run, settle])

  const move = useCallback((by: 1 | -1) => {
    const next = here.current + by
    if (next >= 0 && next < story.items.length) goTo(story.items[next].n)
    else if (next < 0) goTo(story.items[0].n)
  }, [story, goTo])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || at.closest('input,textarea,select')) return
      if (e.key === 'Escape') location.hash = ''
      const by = { ArrowDown: 1, ArrowRight: 1, j: 1, ArrowUp: -1, ArrowLeft: -1, k: -1 }[e.key] as 1 | -1 | undefined
      if (!by) return
      e.preventDefault()
      move(by)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [move])

  const flip = (n: number) =>
    setOpen((o) => {
      const next = new Set(o)
      if (!next.delete(n)) next.add(n)
      return next
    })

  const same = model.things.filter((t) => t.group === thing.group && t.runs.length > 0 === thing.runs.length > 0 && (t.kind === 'http') === (thing.kind === 'http'))
  const next = same.length > 1 ? same[(same.indexOf(thing) + 1) % same.length] : null

  return (
    <>
      <header className={titleGone ? 'bar solid' : 'bar'}>
        <div>
          <a className="back" href="#">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
            Contents
          </a>
          <span className="bar-title" aria-hidden="true">{plain(thing.title)}</span>
          <span className="where">Step {active + 1} of {story.items.length}</span>
          <button aria-label="Previous step" title="Previous step (up arrow or k)" disabled={active === 0} onClick={() => move(-1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 10 5-5 5 5" /></svg>
          </button>
          <button aria-label="Next step" title="Next step (down arrow or j)" disabled={active >= story.items.length - 1} onClick={() => move(1)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg>
          </button>
        </div>
      </header>

      <main className="page article" ref={page}>
        <h1 ref={title} tabIndex={-1}>{plain(thing.title)}</h1>
        <Facts thing={thing} run={run} />

        {story.sections.map((sec) => (
          <section key={sec.key} className="steps" aria-label={sec.key === 'main' ? 'What happens' : undefined}>
            {sec.key === 'before' && <h2>Before the request is handled</h2>}
            {sec.key === 'aside' && (
              <>
                <h2>Not in the direct code path</h2>
                <p className="note">{sideNote(thing, run, sec.items[0].step)}</p>
              </>
            )}
            <ol>
              {sec.items.map((item) => {
                const i = story.items.indexOf(item)
                const state = i === active ? ' here' : i < active ? ' past' : ''
                return (
                  <li key={item.n} data-n={item.n} tabIndex={-1} aria-current={i === active ? 'step' : undefined} className={`step l${item.level} ${item.form}${state}`}>
                    {item.form === 'block' ? (
                      <>
                        <h3>{item.title}</h3>
                        <p className="deeds">{deeds(index, item)}</p>
                        <p className="name">{item.step.name}{item.from && `, called by ${item.from.sym.name}`}</p>
                        <Code index={index} part={item.step} known={story.at} onGo={goTo} />
                      </>
                    ) : (
                      <Row index={index} part={item.step} title={item.title} known={story.at} onGo={goTo} />
                    )}
                    {item.tucked.length > 0 && (
                      <div className="tucked">
                        <button className="quiet" aria-expanded={open.has(item.n)} onClick={() => flip(item.n)}>
                          {open.has(item.n) ? `Hide ${many(item.tucked.length, 'function')}` : `and ${many(item.tucked.length, 'more function')}`}
                        </button>
                        {open.has(item.n) && item.tucked.map((t) => (
                          <div key={t.n} data-n={t.n} tabIndex={-1}>
                            <Row index={index} part={t.step} title={t.title} known={story.at} onGo={goTo} />
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
              {sec === story.sections.at(-1) && run && <li className="step close"><p>{ending(thing, run)}</p></li>}
            </ol>
          </section>
        ))}

        <footer>
          {run && run.skipped.length > 0 && (
            <section className="unseen">
              <h2>Not seen in this run</h2>
              <p className="note">
                The code can also call {run.skipped.length === 1 ? 'one other function' : `${run.skipped.length} other functions`}. The recording holds no trace of {run.skipped.length === 1 ? 'it' : 'them'}, which is not proof that {run.skipped.length === 1 ? 'it was' : 'they were'} left out.
              </p>
              <button className="quiet" aria-expanded={skipped} onClick={() => setSkipped(!skipped)}>{skipped ? 'Hide' : 'Show'} {run.skipped.length === 1 ? 'it' : 'them'}</button>
              {skipped && run.skipped.map((s) => <Row key={s.id} index={index} part={s} title={plain(s.title)} known={story.at} onGo={goTo} />)}
            </section>
          )}
          {next && (
            <p className="next">
              Next: <a className="go" href={link(next)}>{plain(next.title)}</a>
            </p>
          )}
        </footer>
      </main>
    </>
  )
}

function ending(thing: Thing, run: RunView): string {
  const bad = run.error || (run.status ?? 0) >= 400
  if (thing.kind !== 'http') return bad ? 'It ended in an error.' : 'Done, until the next time.'
  if (!run.status) return bad ? 'It ended in an error.' : 'The recording ends here.'
  return `The app answered ${bad ? 'with an error, ' : 'with '}status ${run.status}.`
}

/** Why these steps stand apart, and when the first of them began. */
function sideNote(thing: Thing, run: RunView | null, first: Step): string {
  const entry = run?.steps.find((s) => s.id === thing.id)
  const during = entry && isRun(first) && first.offset < entry.offset + entry.dur
  return `${during ? 'It began while the code above was still running, but reading that code' : 'It was recorded too, but reading the code above'} does not lead here. Work set off in the background often looks like this.`
}

const day = (r: RunView) => new Date(r.at).toLocaleDateString([], { month: 'short', day: 'numeric' })

function Facts({ thing, run }: { thing: Thing; run: RunView | null }) {
  const what = thing.kind === 'http' ? <>A request to <code>{thing.trigger}</code></> : thing.kind === 'job' ? <>A timer in <code>{thing.name}</code></> : <><code>{thing.name}</code></>
  if (!run)
    return (
      <p className="facts">
        {what}. Not recorded yet, so this is what the code <em>can</em> do, not what it did.
      </p>
    )
  const days = new Set(thing.runs.map(day)).size > 1
  const label = (r: RunView) => `${days ? `${day(r)}, ` : ''}${r.clock}`
  return (
    <p className="facts">
      {what}, recorded {times(thing.runs.length)}. The run at{' '}
      {thing.runs.length === 1 ? (
        label(run)
      ) : (
        <span className="pick">
          <select aria-label="Which recorded run" value={runKey(run)} onChange={(e) => (location.hash = `${thing.name}/${e.target.value}`)}>
            {thing.runs.map((r) => (
              <option key={r.id} value={runKey(r)}>
                {label(r)}, {ms(r.dur)}{r.error || (r.status ?? 0) >= 400 ? ', ended in an error' : ''}
              </option>
            ))}
          </select>
          {label(run)}
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </span>
      )}
{' '}
      lasted {ms(run.dur)}{run.error || (run.status ?? 0) >= 400 ? ' and ended in an error' : ''}.
    </p>
  )
}

/** One line that opens onto its code. */
function Row({ index, part, title, known, onGo }: { index: Index; part: Part; title: string; known: Map<string, number>; onGo(n: number): void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="fold">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <b>{title}</b> <code>{part.name}</code>
        </span>
      </button>
      {open && <Code index={index} part={part} known={known} onGo={onGo} />}
    </div>
  )
}
