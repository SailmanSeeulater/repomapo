import { useLayoutEffect, useState } from 'react'
import { Down, Play } from './icons'
import { count, day, ms, REST, time, times, to, type Moment, type Recording } from './recording'

// what was open and how far down the page was, for coming back from a run
let opened: Set<string> | null = null
let scrolled = 0

const seconds = (m: Moment) => { const s = (m.to - m.from) / 1000; return s < 1.05 ? '1 second' : `${s.toFixed(1)} seconds` }
const about = (m: Moment) => m.timers
  ? `Quiet. Only timers went off, ${times(m.takes.length)}`
  : m.again ? `The same ${m.takes.length} requests again` : `${count(m.takes.length, 'request')} in ${seconds(m)}`
const span = (m: Moment) => (m.to - m.from > 60_000 ? `${time(m.from, false).replace(/\s?[AP]M/i, '')} to ${time(m.to, false)}` : time(m.from))

export function Home({ rec }: { rec: Recording }) {
  const [open, setOpen] = useState(() => (opened ??= new Set([rec.main.key])))
  useLayoutEffect(() => {
    document.title = 'The recording'
    scrollTo(0, scrolled)
    const keep = () => { scrolled = scrollY }
    addEventListener('scroll', keep, { passive: true })
    return () => removeEventListener('scroll', keep)
  }, [])
  const toggle = (key: string) => setOpen((was) => {
    const next = new Set(was)
    if (!next.delete(key)) next.add(key)
    return (opened = next)
  })
  const last = rec.moments[0]
  const start = rec.moments.at(-1)!
  const never = rec.missing.filter((t) => !rec.inside.has(t.id)).length

  return (
    <main className="page home">
      <header className="top">
        <div>
          <h1>{rec.model.stats.runs} things happened while “{rec.model.repo}” was recorded.</h1>
          <p className="lede">Each line is a real request the program answered. Pick one to watch it run through the code in slow motion.</p>
        </div>
        <a className="go" href={to(rec, rec.first.thing, rec.first.no)}><Play /> Watch “{rec.first.thing.title}”</a>
      </header>

      {rec.moments.map((m) => {
        const on = open.has(m.key)
        return (
          <section key={m.key} className={`moment${on ? ' on' : ''}`}>
            <h2>
              <button aria-expanded={on} onClick={() => toggle(m.key)}>
                <span className="when">{span(m)}</span>
                <span className="about">{about(m)}</span>
                <Down />
              </button>
            </h2>
            {on && <Rows rec={rec} moment={m} />}
          </section>
        )
      })}

      <footer className="end">
        <span>Recorded {day(start.from)}, {time(start.from, false)} to {time(last.to, false)}.</span>
        <a href={REST}>{never} more things were not recorded yet</a>
      </footer>
    </main>
  )
}

function Rows({ rec, moment }: { rec: Recording; moment: Moment }) {
  const long = moment.to - moment.from
  let shown = ''
  return (
    <ol className="rows">
      {moment.rows.map(({ thing, takes }) => {
        const { run, no } = takes[0]
        const clock = time(run.at)
        const fresh = clock !== shown
        shown = clock
        const bad = takes.filter((t) => (t.run.status ?? 0) >= 400 || t.run.error).length
        return (
          <li key={thing.id}>
            <a className="row" href={to(rec, thing, no)}>
              <span className="clock" aria-label={clock}>{fresh ? clock.replace(/\s?[AP]M/i, '') : ''}</span>
              <span className="what">{thing.title}{takes.length > 1 && <em>, {times(takes.length)}</em>}{bad > 0 && <em>, ended in an error</em>}</span>
              <span className="lane" aria-hidden="true">
                {takes.map((t) => <i key={t.run.id} style={{ left: `${((t.run.at - moment.from) / long) * 100}%`, width: `${(t.run.dur / 1000 / long) * 100}%` }} />)}
              </span>
              <span className="took">{ms(run.dur)}</span>
              <span className="cue" aria-hidden="true"><Play /></span>
            </a>
          </li>
        )
      })}
    </ol>
  )
}
