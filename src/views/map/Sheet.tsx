import { useEffect, useRef, type ReactNode } from 'react'
import { CodeBlock } from '../../fn/CodeBlock'
import { duration, extent, type Model, type Part, type Thing } from '../../data/model'
import type { Trip } from './trip'

const plain = () => ''
/** Milliseconds all the way down: nobody should have to know what µs is. */
const took = (us: number) => (us < 50 ? 'under 0.1 ms' : us < 1000 ? `${(us / 1000).toFixed(1)} ms` : duration(us))
const day = (ms: number) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' })
const times = (n: number, one: string) => (n === 1 ? `one ${one}` : `${n} ${one === 'query' ? 'queries' : one + 's'}`)
/** How the request ended, said only when it did not simply work. */
const ended = (status: number | null, error: boolean) => (status != null && status >= 400 && status < 500 ? `turned away (${status})` : error || (status ?? 0) >= 500 ? `failed${status ? ` (${status})` : ''}` : null)

export function Code({ model, part, onSymbol }: { model: Model; part: Part; onSymbol(id: string): void }) {
  const body = extent(part)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.scrollTo(0, 0)
  }, [part.id])
  return (
    <div className="code3">
      <p>
        <code>
          {part.file}, line {part.line}
        </code>
      </p>
      <div className="scroll" ref={box} tabIndex={0} role="region" aria-label={`Code of ${part.name}`}>
        <CodeBlock index={model.index} file={part.sym.def.file} from={Math.min(part.line, body[0])} to={body[1]} mark={plain} onSymbol={onSymbol} />
      </div>
    </div>
  )
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
    <path d={d} />
  </svg>
)

interface StepProps {
  model: Model
  trip: Trip
  step: number
  code: boolean
  playing: boolean
  /** The buttons go in the top row, where the sheet is wide and low. */
  low: boolean
  onStep(i: number): void
  onPlay(): void
  onCode(open: boolean): void
  onRun(id: string): void
  onInside(name: string | null): void
  onSymbol(id: string): void
  onFn(p: Part): void
}

export function StepSheet({ model, trip, step, code, playing, low, onStep, onPlay, onCode, onRun, onInside, onSymbol, onFn }: StepProps) {
  const { thing, run, stops } = trip
  const stop = stops[step]
  const { part, ran } = stop
  const last = step === stops.length - 1
  const from = stop.from >= 0 ? stops[stop.from] : null
  const link = (i: number) => (
    <button type="button" className="inline" onClick={() => onStep(i)}>
      {stops[i].part.title}
    </button>
  )

  const facts: ReactNode[] = []
  if (ran) {
    if (from && !stop.outside) facts.push(<>Called by {link(stop.from)}.</>)
    else if (stop.outside === 'before') facts.push(<>Part of the same recording, before “{thing.title}” itself begins.</>)
    else if (stop.outside === 'beside') facts.push(<>Part of the same recording, next to “{thing.title}” itself.</>)
    else facts.push(<>This is where “{thing.title}” begins.</>)
    facts.push(ran.count > 1 ? <>Ran {ran.count} times, {took(ran.total)} in all.</> : <>Took {took(ran.dur)}.</>)
    if (ran.unplanned) facts.push(low ? <>Not in the direct code path.</> : <>Not in the direct code path of “{thing.title}”, but recorded in the same {thing.kind === 'http' ? 'request' : 'run'}.</>)
  } else if (from) facts.push(<>{link(stop.from)} can call this.</>)
  else facts.push(trip.root ? <>This is what you are looking inside of.</> : <>This is where “{thing.title}” begins.</>)

  const db = ran?.io.filter((x) => x.kind === 'db') ?? []
  const out = ran?.io.filter((x) => x.kind !== 'db') ?? []

  const acts = (
    <div className="acts">
      <button type="button" className="act" aria-expanded={code} onClick={() => onCode(!code)}>
        {code ? 'Hide code' : 'Show code'}
      </button>
      {stop.inside > 0 && (
        <button type="button" className="act" onClick={() => onInside(part.name)}>
          See {stop.inside} more inside
        </button>
      )}
      {trip.root && step === 0 && (
        <button type="button" className="act" onClick={() => onInside(null)}>
          Back to “{thing.title}”
        </button>
      )}
    </div>
  )

  return (
    <section className={code ? 'sheet raised' : 'sheet'} aria-label="Current step">
      <header>
        <p>
          Step {step + 1} of {stops.length}
        </p>
        {low && acts}
        <div className="keys">
          <button type="button" aria-label="Previous step" title="Previous step (left arrow)" disabled={!step} onClick={() => onStep(step - 1)}>
            <Icon d="M12.5 4.5 7 10l5.5 5.5" />
          </button>
          <button type="button" className="play" aria-label={playing ? 'Pause' : last ? 'Play again' : 'Play'} title={playing ? 'Pause (space)' : 'Play (space)'} disabled={stops.length < 2} onClick={onPlay}>
            <Icon d={playing ? 'M7 5v10M13 5v10' : 'M7 4.8v10.4L15.4 10Z'} />
          </button>
          <button type="button" aria-label="Next step" title="Next step (right arrow)" disabled={last} onClick={() => onStep(step + 1)}>
            <Icon d="M7.5 4.5 13 10l-5.5 5.5" />
          </button>
        </div>
      </header>

      <div className="body">
        <h2 aria-live={playing ? 'off' : 'polite'}>{part.title}</h2>
        <code className="real">{part.name}</code>
        <p className="facts">
          {facts.map((f, i) => (
            <span key={i}>{f} </span>
          ))}
        </p>

        {!low && acts}
        {code && <Code model={model} part={part} onSymbol={onSymbol} />}
        <div className="folds">
          {db.length + out.length > 0 && (
            <details key={`${trip.key} ${step}`}>
              <summary>{[db.length && `Sent ${times(db.length, 'query')} to the database`, out.length && `${db.length ? 'made' : 'Made'} ${times(out.length, 'call')} to other services`].filter(Boolean).join(' and ')}</summary>
              <ul>
                {ran!.io.map((x, i) => {
                  const text = x.text.replace(/^[\w.]+:\s*/, '').trim()
                  return (
                    <li key={i}>
                      <code>{text || 'The text was not recorded'}</code> <span>{took(x.dur)}</span>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
          {run && run.skipped.length > 0 && (
            <details key={run.id}>
              <summary>
                {run.skipped.length} {run.skipped.length === 1 ? 'function' : 'functions'} not seen in this run
              </summary>
              <p>The code can call these, but they left no trace in the recording. They may still have run.</p>
              <ul>
                {run.skipped.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="inline" onClick={() => onFn(p)}>
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      <footer>
        {run ? (
            <label>
              <span>Recorded</span>
              <select value={run.id} onChange={(e) => onRun(e.target.value)} disabled={thing.runs.length < 2} aria-label="Which recorded run">
                {thing.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {[`${day(r.at)}, ${r.clock}`, ended(r.status, r.error) ?? took(r.dur)].join(', ')}
                  </option>
                ))}
              </select>
            </label>
        ) : (
          <p>Not recorded yet. This is what the code can do, in the order it is written.</p>
        )}
      </footer>
    </section>
  )
}

export function FunctionSheet({ model, part, folder, onThing, onSymbol }: { model: Model; part: Part; folder: string; onThing(t: Thing, id: string): void; onSymbol(id: string): void }) {
  const seen = model.things.filter((t) => t.runs.some((r) => r.steps.some((s) => s.id === part.id)))
  const can = model.things.filter((t) => !seen.includes(t) && t.plan.some((s) => s.id === part.id))
  const list = (ts: Thing[]) => (
    <ul>
      {ts.map((t) => (
        <li key={t.id}>
          <button type="button" className="inline" onClick={() => onThing(t, part.id)}>
            {t.title}
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <section className="sheet raised" aria-label="Function">
      <header>
        <p>A function in {folder}</p>
      </header>
      <div className="body">
        <h2>{part.title}</h2>
        <code className="real">{part.name}</code>
        <Code model={model} part={part} onSymbol={onSymbol} />
        {seen.length > 0 && (
          <details open={seen.length < 6}>
            <summary>
              Recorded in {seen.length} {seen.length === 1 ? 'thing' : 'things'} the app does
            </summary>
            {list(seen)}
          </details>
        )}
        {can.length > 0 && (
          <details open={!seen.length && can.length < 6}>
            <summary>
              {seen.length ? 'Can also be reached from' : 'Can be reached from'} {can.length} {seen.length ? 'more' : can.length === 1 ? 'thing' : 'things'}
            </summary>
            {list(can)}
          </details>
        )}
        {!seen.length && !can.length && <p className="facts">Nothing the app does was found to lead here.</p>}
      </div>
    </section>
  )
}
