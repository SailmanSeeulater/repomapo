import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import type { Part, RunStep, Thing } from '../../data/model'
import { Code } from './Code'
import { Arrow, Pause, Play } from './icons'
import { calm, count, dbTime, dbWords, HOME, home, ms, note, slowdown, soft, time, times, to, whereTime, type Recording } from './recording'

const ROW = 30
const PAD = 16
/** While playing, a step stays "the current one" at least this long, or nobody could read it. */
const HOLD = 420

/** The step at work at a moment: the innermost one running, else the last one that started. */
function stepAt(steps: RunStep[], t: number): number {
  let on = -1
  let last = 0
  steps.forEach((s, i) => {
    if (s.offset > t) return
    last = i
    if (t < s.offset + s.dur) on = i
  })
  return on < 0 ? last : on
}

let pen: CanvasRenderingContext2D | null = null
function wide(text: string): number {
  pen ??= document.createElement('canvas').getContext('2d')!
  pen.font = '500 13px "Hanken Grotesk Variable", sans-serif'
  return pen.measureText(text).width
}

/** Round marks for the ruler, about one every 130 px. */
function marks(dur: number, w: number): number[] {
  const rough = dur / Math.max(2, w / 130)
  const p = 10 ** Math.floor(Math.log10(rough))
  const by = [1, 2, 5, 10].map((n) => n * p).find((n) => n >= rough)!
  return Array.from({ length: Math.floor(dur / by) + 1 }, (_, i) => i * by)
}
const markText = (us: number) => (us === 0 ? '0' : us < 1e6 ? `${+(us / 1000).toFixed(2)} ms` : `${+(us / 1e6).toFixed(2)} s`)

export function Player({ rec, thing, no, step }: { rec: Recording; thing: Thing; no: number; step: number | null }) {
  const total = thing.runs.length
  const run = thing.runs[total - no]
  const steps = run.steps
  const slow = slowdown(run.dur)
  const where = useMemo(() => whereTime(run), [run])
  const given = step == null ? null : Math.min(steps.length, Math.max(1, step)) - 1

  const [cur, setCur] = useState(given ?? 0)
  const [playing, setPlaying] = useState(false)
  /** How many steps have started by now; it only changes when one more does. */
  const [begun, setBegun] = useState(given == null ? 0 : given + 1)
  const [peek, setPeek] = useState<Part | null>(null)
  const [w, setW] = useState(0)
  const t = useRef(given == null ? 0 : steps[given].offset)
  const at = useRef(cur)
  const field = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLSpanElement>(null)

  useEffect(() => { document.title = thing.title; scrollTo(0, 0) }, [thing])
  useLayoutEffect(() => {
    const el = field.current!
    const size = () => setW(el.clientWidth - PAD * 2)
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // label widths are guesses until the typeface is in
  const [, ready] = useState(false)
  useEffect(() => { document.fonts.ready.then(() => ready(true)) }, [])

  const x = useCallback((us: number) => PAD + (us / run.dur) * w, [run, w])
  const draw = useCallback(() => {
    line.current!.style.left = `${x(t.current) - 10}px`
    line.current!.setAttribute('aria-valuenow', String(Math.round((t.current / run.dur) * 100)))
    readout.current!.textContent = `${(t.current / 1000).toFixed(run.dur < 20_000 ? 2 : 1)} ms`
  }, [x, run])
  useLayoutEffect(draw)

  const show = useCallback((i: number) => { if (at.current !== i) setPeek(null); at.current = i; setCur(i) }, [])
  const seek = useCallback((us: number, i?: number) => {
    t.current = Math.min(run.dur, Math.max(0, us))
    show(i ?? stepAt(steps, t.current))
    setBegun(Math.max((i ?? -1) + 1, steps.filter((s) => s.offset <= t.current).length))
    draw()
  }, [run, steps, show, draw])
  const go = useCallback((i: number) => {
    if (i < 0 || i >= steps.length) return
    setPlaying(false)
    setPeek(null)
    seek(steps[i].offset, i)
  }, [steps, seek])
  const toggle = useCallback(() => {
    if (!playing && t.current >= run.dur) seek(0)
    if (!playing) setPeek(null)
    setPlaying(!playing)
  }, [playing, run, seek])

  // opening a run without naming a step plays it
  const arrived = useRef(true)
  useEffect(() => { if (step == null && !calm()) setPlaying(true) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // the address was changed by hand, or by back and forward
    if (arrived.current) { arrived.current = false; return }
    if (given != null && given !== at.current) go(given)
  }, [given]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!(playing && cur === 0)) note(to(rec, thing, no, cur + 1)) }, [rec, thing, no, cur, playing])

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let changed = -Infinity
    let id = requestAnimationFrame(function frame(now) {
      t.current = Math.min(run.dur, t.current + (Math.min(100, Math.max(0, now - last)) * 1000) / slow)
      last = now
      const i = stepAt(steps, t.current)
      if (i !== at.current && now - changed >= HOLD) { changed = now; show(i) }
      setBegun(steps.filter((s) => s.offset <= t.current).length)
      draw()
      if (t.current >= run.dur) setPlaying(false)
      else id = requestAnimationFrame(frame)
    })
    return () => cancelAnimationFrame(id)
  }, [playing, run, steps, slow, show, draw])

  useEffect(() => { // keep the current step in view when there are more than fit
    const el = scroller.current!
    const top = cur * ROW
    if (top < el.scrollTop + ROW) el.scrollTo({ top: Math.max(0, top - ROW), behavior: calm() ? 'auto' : 'smooth' })
    else if (top + ROW * 2.5 > el.scrollTop + el.clientHeight) el.scrollTo({ top: top + ROW * 3.5 - el.clientHeight, behavior: calm() ? 'auto' : 'smooth' })
  }, [cur])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const el = e.target as HTMLElement
      if (e.key === ' ') {
        if (el.closest('button:not(.bar),a,summary,.code-in')) return
        e.preventDefault()
        toggle()
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (el.closest('.code-in')) return
        e.preventDefault()
        go(at.current + (e.key === 'ArrowRight' ? 1 : -1))
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [toggle, go])

  // dragging anywhere over the picture moves the playhead; a plain click on a bar picks its step
  const drag = useRef<{ x: number; on: boolean; moved: boolean } | null>(null)
  const under = (e: PointerEvent) => ((e.clientX - field.current!.getBoundingClientRect().left - PAD) / w) * run.dur
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return
    const bar = (e.target as HTMLElement).closest('.bar')
    drag.current = { x: e.clientX, on: !bar, moved: false }
    if (!bar) { e.currentTarget.setPointerCapture(e.pointerId); setPlaying(false); seek(under(e)) }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.on && Math.abs(e.clientX - d.x) > 4) { d.on = true; e.currentTarget.setPointerCapture(e.pointerId); setPlaying(false) }
    if (d.on) { d.moved = true; seek(under(e)) }
  }
  const pick = (e: MouseEvent, i: number) => { if (drag.current?.moved) e.preventDefault(); else go(i) }

  const twin = useMemo(() => steps.map((s) => steps.filter((o) => o.title === s.title).length > 1), [steps])
  const last = useMemo(() => steps.map((_, i) => { let end = i; steps.forEach((_s, k) => { for (let p = steps[k].parent; p >= 0; p = steps[p].parent) if (p === i) end = Math.max(end, k) }); return end }), [steps])
  const s = steps[cur]
  const big = steps[where.step]
  const done = !playing && t.current >= run.dur
  const bad = (run.status ?? 0) >= 400 || run.error

  return (
    <main className="frame">
      <header className="head">
        <div className="bar-top">
          <a className="back" href={HOME}><Arrow left /> The recording</a>
          {total > 1 && (
            <nav className="takes" aria-label="Other recorded runs of this">
              {no > 1 ? <a href={to(rec, thing, no - 1)} aria-label="Earlier run"><Arrow left /></a> : <span className="off"><Arrow left /></span>}
              <span>Run {no} of {total}</span>
              {no < total ? <a href={to(rec, thing, no + 1)} aria-label="Later run"><Arrow /></a> : <span className="off"><Arrow /></span>}
            </nav>
          )}
        </div>
        <div className="title"><h1>{thing.title}</h1>{thing.path ? <code>{thing.trigger}</code> : <span className="at">A timer</span>}<span className="at">{time(run.at)}{bad && `, ended in an error${run.status ? ` (${run.status})` : ''}`}</span></div>
        <p className="lede">
          {where.lead} <button className="inline" onClick={() => go(where.step)}>{big.title}{twin[where.step] && ` (${home(big)})`}</button>{where.tail}
        </p>
      </header>

      <section className="tape" aria-label="The run, step by step, over time">
        <div className="tape-scroll" ref={scroller}>
          <div className="field" ref={field} style={{ height: steps.length * ROW + 38 }} onPointerDown={down} onPointerMove={move} onPointerUp={() => { if (drag.current?.on) setTimeout(() => { drag.current = null }); else drag.current = null }} onPointerCancel={() => { drag.current = null }}>
            <div className="ruler" aria-hidden="true">
              {w > 0 && marks(run.dur, w).map((m) => <span key={m} style={{ left: x(m) }} className={x(m) + 56 > w + PAD * 2 ? 'last' : ''}>{markText(m)}</span>)}
            </div>
            {w > 0 && steps.map((p, i) => last[i] > i && (
              <div key={p.id} className="plate-in" style={{ left: x(p.offset) - 3, width: Math.max(6, (p.dur / run.dur) * w) + 6, top: 30 + i * ROW, height: (last[i] - i + 1) * ROW }} />
            ))}
            {w > 0 && steps.map((p, i) => {
              const left = x(p.offset)
              const width = Math.max(5, Math.min((p.dur / run.dur) * w, w + PAD - left))
              const extra = `${twin[i] ? ` ${home(p)}` : ''}${p.count > 1 ? ` ${times(p.count)}` : ''}`
              const short = wide(p.title + extra) + 24 + extra.split(' ').length * 2
              const need = short + wide(ms(p.dur)) + 6
              const right = w + PAD * 2 - left - width
              const side = width >= need ? 'in' : right >= need ? 'right' : left >= need ? 'left' : width >= Math.max(left, right) ? 'in' : right >= left ? 'right' : 'left'
              const room = side === 'in' ? width : side === 'right' ? right : left
              const db = dbTime(p) / p.total
              const state = i >= begun ? '' : i === cur ? ' cur' : ' was'
              return (
                <button key={p.id} className={`bar ${side}${state}${p.unplanned ? ' loose' : ''}`} style={{ left, width, top: 33 + i * ROW, '--room': `${room - 6}px` } as CSSProperties} onClick={(e) => pick(e, i)} aria-current={i === cur ? 'step' : undefined} aria-label={`Step ${i + 1}, ${p.title}, ${ms(p.dur)}`}>
                  {db > 0 && <i style={{ width: `${db * 100}%` }} />}
                  <span className="name">{p.title}{twin[i] && <small>{home(p)}</small>}{p.count > 1 && <small>{times(p.count)}</small>}{room >= need && <small className="t">{ms(p.dur)}</small>}</span>
                </button>
              )
            })}
            <div className="head-line" ref={line} role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} aria-valuetext={s.title}><b /></div>
          </div>
        </div>
        <div className="controls">
          <button className="play" onClick={toggle}>{playing ? <Pause /> : <Play />}{playing ? 'Pause' : done ? 'Play again' : 'Play'}</button>
          <button className="nudge" onClick={() => go(cur - 1)} disabled={cur === 0} aria-label="Previous step"><Arrow left /></button>
          <span className="count">Step {cur + 1} of {steps.length}</span>
          <button className="nudge" onClick={() => go(cur + 1)} disabled={cur === steps.length - 1} aria-label="Next step"><Arrow /></button>
          <span className="speed"><span ref={readout} className="read" /> of {ms(run.dur)}{slow > 1 && <span className="slow">, slowed {slow.toLocaleString()}×</span>}</span>
        </div>
      </section>

      <section className="now" aria-label="The current step">
        <div className="say">
          {peek ? (
            <>
              <button className="back" onClick={() => setPeek(null)}><Arrow left /> Back to “{s.title}”</button>
              <h2>{peek.title}</h2><code>{soft(peek.name)}</code>
              <p>Not seen in this run. You followed its name from the code.</p>
            </>
          ) : <Facts key={cur} steps={steps} i={cur} go={go} />}
        </div>
        <Code rec={rec} part={peek ?? s} onOpen={(p) => { const i = steps.findIndex((q) => q.id === p.id); setPlaying(false); if (i >= 0) go(i); else setPeek(p) }} />
      </section>

      <Unseen rec={rec} thing={thing} skipped={run.skipped} />
    </main>
  )
}

function Facts({ steps, i, go }: { steps: RunStep[]; i: number; go(i: number): void }) {
  const s = steps[i]
  const db = dbTime(s)
  const boss = s.parent >= 0 ? steps[s.parent] : null
  return (
    <>
      <h2>{s.title}</h2>
      <code>{soft(s.name)}</code>
      <p>
        {s.count > 1 ? `Ran ${times(s.count)}, ${ms(s.total)} in all. The bar shows the first time.` : `Took ${ms(s.dur)}.`}{' '}
        {s.unplanned && 'It is not in the direct code path: reading the code does not lead here, but the recording shows it.'}
        {boss && <> {s.unplanned ? 'Set off by' : 'Called by'} <button className="inline" onClick={() => go(s.parent)}>{boss.title}{boss.title === s.title && ` (${home(boss)})`}</button></>}
      </p>
      {s.io.length > 0 && (
        <details className="db" onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }) }}>
          <summary><i />Database, {count(s.io.length, 'call')}, {ms(db)}</summary>
          <ol>{s.io.map((q, k) => <li key={k}><span>{dbWords(q.text)}</span><span>{ms(q.dur)}</span>{q.text.replace(/^\w+:\s*/, '') && <code>{q.text.replace(/^\w+:\s*/, '')}</code>}</li>)}</ol>
        </details>
      )}
    </>
  )
}

/** What the code could have called too. Kept quiet: a missing trace proves nothing. */
function Unseen({ rec, thing, skipped }: { rec: Recording; thing: Thing; skipped: { id: string; title: string; name: string }[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const out = (e: Event) => { if (!box.current!.contains(e.target as Node)) setOpen(false) }
    addEventListener('keydown', key)
    addEventListener('pointerdown', out)
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', out) }
  }, [open])
  return (
    <footer className="foot" ref={box}>
      {skipped.length > 0 && <button className="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{count(skipped.length, 'function')} not seen in this run</button>}
      <span className="keys">Arrow keys move a step, space plays</span>
      {open && (
        <div className="sheet">
          <p>The code can call these too. They left no trace in this run, which does not prove they were not used.</p>
          <ul>{skipped.map((p) => <li key={p.id}><a href={to(rec, thing, 'code', thing.plan.findIndex((q) => q.id === p.id) + 1)}>{p.title}<code>{p.name}</code></a></li>)}</ul>
        </div>
      )}
    </footer>
  )
}
