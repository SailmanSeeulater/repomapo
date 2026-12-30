import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Model, Part, RunView, Thing } from '../../data/model'
import { Code } from './Code'
import { DownIcon, LeftIcon, PauseIcon, PlayIcon, RightIcon } from './icons'
import { PathMap } from './Map'
import { HOME, go, write, type Route } from './route'
import { Runs } from './Runs'
import { above, shown, tell, type Step } from './steps'
import { many, noun, outside, plain, took, usualRun } from './words'

const PACE = 1200

/** The name a function has in the address; the line tells apart two of the same name. */
const fnName = (model: Model, p: Part) => {
  const same = [...model.parts.values()].filter((x) => x.name === p.name)
  return same.length > 1 ? `${p.name}:${p.line}` : p.name
}
const fnFind = (model: Model, name: string | null): Part | null => {
  if (!name) return null
  for (const p of model.parts.values()) if (p.name === name || `${p.name}:${p.line}` === name) return p
  return null
}

export function Story({ model, thing, route, slugOf, inside }: { model: Model; thing: Thing; route: Route; slugOf: Map<string, string>; inside: Map<string, { thing: Thing; run: RunView; step: number }> }) {
  const usual = useMemo(() => usualRun(thing), [thing])
  const run = thing.runs.find((r) => route.run && r.id.startsWith(route.run)) ?? usual
  const told = useMemo(() => tell(thing, run), [thing, run])
  const { steps } = told
  const at = Math.min(route.step, steps.length) - 1

  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const [playing, setPlaying] = useState(false)
  const [unseen, setUnseen] = useState(false)
  const isOpen = useMemo(() => {
    const way = new Set(above(steps, at))
    return (i: number) => open.has(i) || way.has(i)
  }, [open, steps, at])
  const visibleKey = shown(told, isOpen).join()
  const visible = useMemo(() => (visibleKey ? visibleKey.split(',').map(Number) : []), [visibleKey])
  const number = useMemo(() => new Map(visible.map((i, n) => [i, n + 1])), [visible])
  const folded = useCallback((i: number) => (told.folds[i] && !visible.includes(i + 1) ? told.below[i].length : 0), [told, visible])

  // two steps can share a sentence ("Post message" the request, "Post message" the service)
  const twins = useMemo(() => {
    const n = new Map<string, number>()
    for (const s of steps) n.set(plain(s), (n.get(plain(s)) ?? 0) + 1)
    return n
  }, [steps])

  const peek = fnFind(model, route.fn)
  const reading: Part | null = peek ?? (route.code && at >= 0 ? steps[at] : null)

  const move = useCallback((to: Partial<Route>, quiet = false) => go({ ...route, fn: null, ...to }, quiet), [route])
  const read = (i: number) => {
    setPlaying(false)
    move({ step: i + 1, code: true })
  }
  const readPart = (p: Part) => {
    setPlaying(false)
    const i = steps.findIndex((s) => s.id === p.id)
    if (i >= 0) move({ step: i + 1, code: true })
    else move({ fn: fnName(model, p) })
  }

  const place = visible.indexOf(at)
  const last = place === visible.length - 1
  const by = useCallback((d: number) => {
    const n = Math.max(0, Math.min(visible.length - 1, place + d))
    if (visible.length) move({ step: visible[n] + 1 }, true)
  }, [move, place, visible])

  useEffect(() => {
    if (!playing) return
    if (last) {
      setPlaying(false)
      return
    }
    const t = setTimeout(() => by(1), place < 0 ? 0 : PACE)
    return () => clearTimeout(t)
  }, [playing, last, place, by])

  const play = () => {
    if (playing) return setPlaying(false)
    if (last) move({ step: visible[0] + 1, code: false }, true)
    else if (reading) move({ code: false }, true)
    setPlaying(true)
  }

  useEffect(() => {
    scrollTo(0, 0)
    document.title = `${thing.title} · repomapo`
  }, [thing])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const on = e.target as HTMLElement
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (on.closest('.codepane') && e.shiftKey) return
        e.preventDefault()
        setPlaying(false)
        by(e.key === 'ArrowRight' ? 1 : -1)
      } else if (e.key === ' ' && !on.closest('button,a,[role=link]')) {
        e.preventDefault()
        play()
      } else if (e.key === 'Escape') {
        if (reading) move({ code: false })
        else go(HOME)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  // the list follows the highlight
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = list.current?.querySelector('[aria-current=step]')
    row?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [at])

  // on a phone the picture is above the list: opening code from the list must bring it into view
  const stage = useRef<HTMLElement>(null)
  useEffect(() => {
    if (reading && matchMedia('(max-width: 639px)').matches) stage.current?.scrollIntoView({ block: 'start' })
  }, [reading])

  const can = !run
  const seen = inside.get(thing.id)
  return (
    <main className="story">
      <header className="story-head">
        <a
          className="back"
          href={write(HOME)}
          onClick={(e) => {
            // following "#" itself would jump the list back to its top
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
            e.preventDefault()
            go(HOME)
          }}
        ><LeftIcon /> Everything it does</a>
        <h1>{thing.title}</h1>
        <div className="story-sub">
          {run ? (
            <Runs runs={thing.runs} run={run} onPick={(r) => { setPlaying(false); setOpen(new Set()); setUnseen(false); go({ ...HOME, thing: route.thing, run: r === usual ? null : r.id.slice(0, 8) }) }} />
          ) : seen ? (
            <p className="recorded">
              Not recorded on its own. It was seen inside <a href={write({ ...HOME, thing: slugOf.get(seen.thing.id)!, run: seen.run.id.slice(0, 8), step: seen.step })}>{seen.thing.title}</a>. Below is what the code can do.
            </p>
          ) : (
            <p className="recorded">Not recorded yet. This is what the code can do, not what it did.</p>
          )}
        </div>
      </header>

      <div className="side">
        {visible.length > 1 && <div className="controls">
          <button className="play" onClick={play}>
            {playing ? <PauseIcon /> : <PlayIcon />}
            {playing ? 'Pause' : at < 0 ? (can ? 'Walk through it' : `Play this ${noun(thing)}`) : last ? 'Play again' : 'Play'}
          </button>
          <button className="nudge" aria-label="Previous step" disabled={place <= 0} onClick={() => { setPlaying(false); by(-1) }}><LeftIcon /></button>
          <button className="nudge" aria-label="Next step" disabled={last} onClick={() => { setPlaying(false); by(1) }}><RightIcon /></button>
        </div>}
        <div className="steps" ref={list}>
          <ol>
            {visible.map((i) => (
              <StepRow
                key={steps[i].id}
                step={steps[i]}
                no={number.get(i)!}
                here={i === at && !peek}
                note={note(steps, i, thing)}
                twin={twins.get(plain(steps[i]))! > 1}
                inside={told.folds[i] ? told.below[i].length : 0}
                open={!folded(i)}
                onRead={() => read(i)}
                onFold={() => {
                  const shut = !folded(i)
                  // folding away the step we are on: stay on the one it folds into
                  if (shut && told.below[i].includes(at)) move({ step: i + 1 }, true)
                  setOpen((was) => {
                    const now = new Set(was)
                    if (shut) now.delete(i)
                    else now.add(i)
                    return now
                  })
                }}
              />
            ))}
          </ol>
          {run && run.skipped.length > 0 && (
            <div className="unseen">
              <button aria-expanded={unseen} onClick={() => setUnseen(!unseen)}>
                {run.skipped.length} not seen in this run <span className="turn"><DownIcon /></span>
              </button>
              {unseen && (
                <>
                  <p>The code can call these too, but they left no trace in this recording.</p>
                  <ul>
                    {run.skipped.map((p) => (
                      <li key={p.id}><button aria-current={peek?.id === p.id ? 'true' : undefined} onClick={() => readPart(p)}>{plain(p)}</button></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <section className="stage1" ref={stage} aria-label={reading ? 'Code' : 'Map'}>
        {reading ? (
          <>
            <header className="code-head">
              <button className="btn" onClick={() => move({ code: false })}><LeftIcon /> Back to the map</button>
              <div>
                <h2>{plain(reading)}</h2>
                <p className="mono">{reading.name}</p>
              </div>
            </header>
            <Code model={model} part={reading} onOpen={readPart} />
          </>
        ) : (
          <PathMap steps={steps} visible={visible} number={number} entry={thing.id} at={at} folded={folded} onStep={read} />
        )}
        <footer className="now" aria-live={playing ? 'off' : 'polite'}>
          {peek && !steps.some((s) => s.id === peek.id) ? (
            <p>{run ? 'Not seen in this run.' : 'Not one of these steps.'} It is in <span className="mono">{peek.folder}/{peek.file}</span>.</p>
          ) : at < 0 ? (
            <p>{steps.length === 1 ? 'Only this one function.' : can ? 'The code can call these functions, in this order.' : `The ${many(steps.length, 'function')} this ${noun(thing)} went through, in their folders.`} Click {steps.length === 1 ? 'it to read the' : 'any of them to read its'} code.</p>
          ) : (
            <Now steps={steps} at={at} number={number} no={number.get(at) ?? 0} of={visible.length} reading={!!reading} onRead={() => read(at)} />
          )}
        </footer>
      </section>
    </main>
  )
}

/** What is unusual about where a step stands, if anything. */
function note(steps: Step[], i: number, thing: Thing): string {
  const s = steps[i]
  if (s.unplanned) return 'Not in the direct code path'
  const start = steps.findIndex((x) => x.id === thing.id)
  return i < start && s.parent < 0 ? `Before the ${noun(thing)}’s own code` : ''
}

function StepRow({ step, no, here, note, twin, inside, open, onRead, onFold }: { step: Step; no: number; here: boolean; note: string; twin: boolean; inside: number; open: boolean; onRead(): void; onFold(): void }) {
  return (
    <li style={{ ['--in' as string]: Math.min(step.depth, 4) }}>
      <button className="step" aria-current={here ? 'step' : undefined} onClick={onRead}>
        <span className="num">{no}</span>
        <span className="step-words">
          {plain(step)}
          {twin && <small className="mono">{step.name.split('.')[0]}</small>}
          {note && <small>{note}</small>}
        </span>
      </button>
      {inside > 0 && (
        <button className="fold-steps" aria-expanded={open} onClick={onFold}>
          {open ? 'Fold' : `${inside} inside`} <span className="turn"><DownIcon /></span>
        </button>
      )}
    </li>
  )
}

function Now({ steps, at, number, no, of, reading, onRead }: { steps: Step[]; at: number; number: Map<number, number>; no: number; of: number; reading: boolean; onRead(): void }) {
  const s = steps[at]
  const facts = [
    s.dur != null && `Took ${took(s.dur)}`,
    s.count != null && s.count > 1 && `ran ${s.count} times`,
  ].filter(Boolean).join(', ')
  const asked = s.io?.length ? outside(s.io) : ''
  return (
    <>
      <div className="now-line">
        <p><b>Step {no} of {of}</b> {!reading && plain(s)}</p>
        {!reading && <button className="btn" onClick={onRead}>Read the code</button>}
      </div>
      <p className="now-facts">
        {facts && facts + '. '}
        {s.parent >= 0 && `${s.unplanned ? 'Seen during' : 'Called by'} step ${number.get(s.parent)}, “${plain(steps[s.parent])}”. `}
        {asked && !reading && asked + '.'}
      </p>
      {asked && reading && (
        <details>
          <summary>{asked} <span className="turn"><DownIcon /></span></summary>
          <ul className="mono">{s.io!.map((x, i) => <li key={i}>{x.text}</li>)}</ul>
        </details>
      )}
    </>
  )
}
