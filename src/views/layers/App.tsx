import { useCallback, useEffect, useMemo, useState } from 'react'
import { duration, type Model, type Part, type Thing } from '../../data/model'
import { buildArch, list, plural, type Arch } from './arch'
import { Diagram, type Go } from './Diagram'
import { CodePanel } from './CodePanel'
import { HOME, usePlace, type Place } from './place'
import { storyOf, tell, titleOf } from './story'
import { ToneKey, type Pick } from '../ToneKey'
import './style.css'

export interface Data {
  model: Model
  arch: Arch
  /** A function by the name used in the address. */
  byName: Map<string, Part>
  nameOf: Map<string, string>
  things: Map<string, Thing>
}
/** What the colours go by, as the end of a sentence. */
const BY = { sides: ', coloured by the side of the app it is on', jobs: ', coloured by what it is for', groups: ', and folders that work together share a colour' }

function prepare(model: Model): Data {
  const byName = new Map<string, Part>()
  const nameOf = new Map<string, string>()
  for (const p of model.parts.values()) {
    let n = p.name
    for (let i = 2; byName.has(n); i++) n = `${p.name}~${i}`
    byName.set(n, p)
    nameOf.set(p.id, n)
  }
  return { model, arch: buildArch(model), byName, nameOf, things: new Map(model.things.map((t) => [nameOf.get(t.id)!, t])) }
}

export default function LayersView({ model }: { model: Model }) {
  const data = useMemo(() => prepare(model), [model])
  useEffect(() => {
    document.title = `How ${model.repo} works · repomapo`
  }, [model])
  return <Page data={data} />
}

/** Good ones to start with, when the repo has them; the most recorded ones fill the rest. */
const FIRST = ['Post message', 'Log in', 'Load messages', 'Send due reminders']
function examples(m: Model): Thing[] {
  const ran = m.things.filter((t) => t.runs.length)
  const named = FIRST.map((x) => ran.find((t) => t.title === x)).filter((t): t is Thing => !!t)
  if (!ran.length) {
    const served = m.things.filter((t) => t.kind === 'http' || t.kind === 'job')
    return [...(served.length ? served : m.things)].sort((a, b) => b.plan.length - a.plan.length).slice(0, 4)
  }
  return [...named, ...ran.filter((t) => !named.includes(t)).sort((a, b) => b.runs.length - a.runs.length)].slice(0, 4)
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const STEP_MS = 1700

function Page({ data }: { data: Data }) {
  const { model, arch, byName, nameOf, things } = data
  const [place, go] = usePlace()
  const [playing, setPlaying] = useState(false)
  const [picked, setPicked] = useState<Pick | null>(null)
  const thing = place.see ? (things.get(place.see) ?? null) : null
  const story = useMemo(() => (thing ? storyOf(arch, thing, place.run) : null), [arch, thing, place.run])
  const last = story ? story.steps.length - 1 : 0
  const now = Math.min(place.step - 1, last)
  const box = !story && place.open[0] ? [...arch.boxes.values()].find((b) => (b.id === place.open[0] && b.kind !== 'db') || (b.kind === 'folder' && b.name === place.open[0])) : undefined

  const see = useCallback((t: Thing) => {
    setPlaying(t.runs.length > 0 && !calm())
    go({ ...HOME, see: nameOf.get(t.id)! })
  }, [go, nameOf])
  const step = (n: number, code = place.code) => go({ ...place, step: Math.max(0, Math.min(last, n)) + 1, code }, true)

  useEffect(() => {
    if (!playing || !story) return
    if (now >= last) return setPlaying(false)
    const t = setTimeout(() => step(now + 1), STEP_MS)
    return () => clearTimeout(t)
  })

  const up = () => {
    if (place.code) go({ ...place, code: null })
    else if (place.see) go(HOME)
    else if (place.open.length) go({ ...HOME, open: place.open.slice(0, -1) })
  }
  const toggle = () => {
    if (!playing && now >= last) step(0)
    setPlaying(!playing)
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement
      if (el.closest('select,input')) return
      if (e.key === 'Escape') setPlaying(false), up()
      else if (!story) return
      else if (e.key === 'ArrowRight') e.preventDefault(), setPlaying(false), step(now + 1)
      else if (e.key === 'ArrowLeft') e.preventDefault(), setPlaying(false), step(now - 1)
      else if (e.key === ' ' && !el.closest('button,a')) e.preventDefault(), toggle()
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  })

  const openCode = useCallback((p: Part) => {
    setPlaying(false)
    const i = story ? story.steps.findIndex((s) => s.id === p.id) : -1
    if (i >= 0) go({ ...place, step: i + 1, code: '1' })
    else go({ ...place, code: nameOf.get(p.id)! })
  }, [story, place, go, nameOf])

  const jump: Go = { place, go: (p) => (setPlaying(false), go(p)), see, openCode }
  const shown = place.code ? (story && place.code === '1' ? story.steps[now] : (byName.get(place.code) ?? null)) : null

  return (
    <div className={`app${shown ? ' with-code' : ''}`}>
      <div className="main">
        <header className="top">
          {story ? (
            <StoryHead story={story} now={now} arch={arch} place={place} go={jump.go} playing={playing} toggle={toggle} step={(n) => (setPlaying(false), step(n))} openCode={openCode} />
          ) : box ? (
            <OpenHead data={data} place={place} go={go} boxId={box.id} />
          ) : (
            <>
              <h1>How {model.repo} works</h1>
              <p className="sub">Each box is a folder of code{model.by ? BY[model.by] : ''}. Work comes in at the top and is handed down{arch.boxes.has('db') ? ' to the database' : ''}. Click a box to look inside.</p>
              <div className="see">
                <span id="see">{model.stats.runs ? 'See it happen:' : 'Follow one:'}</span>
                {examples(model).map((t, i) => (
                  <button key={t.id} className={`btn${i ? '' : ' first'}`} onClick={() => see(t)}>
                    {!i && <Play />}
                    {t.title}
                  </button>
                ))}
                <button className="btn quiet" onClick={() => go({ ...HOME, open: ['in'] })}>More</button>
                {model.by && <ToneKey meanings={model.key} looks={[...arch.boxes.values()].filter((b) => b.kind === 'folder').flatMap((b) => b.folders)} picked={picked} onPick={setPicked} />}
              </div>
            </>
          )}
        </header>
        <Diagram picked={picked} data={data} open={box?.id ?? null} story={story} now={now} jump={jump} />
      </div>
      {shown && <CodePanel data={data} part={shown} story={story} openCode={openCode} close={() => go({ ...place, code: null })} />}
    </div>
  )
}

const Play = () => <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden><path d="M1 .8v9.4L9.4 5.5z" fill="currentColor" /></svg>
const Pause = () => <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden><path d="M1 .5h2.8v10H1zM6.2.5H9v10H6.2z" fill="currentColor" /></svg>
const Arrow = ({ back }: { back?: boolean }) => <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden><path d={back ? 'M6.5 1 1.5 6l5 5' : 'M1.5 1l5 5-5 5'} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>

function Crumbs({ items }: { items: { text: string; on?: () => void }[] }) {
  return (
    <nav className="crumbs" aria-label="Where you are">
      {items.map((x, i) => (
        <span key={i}>
          {i > 0 && <i aria-hidden>/</i>}
          {x.on ? <button onClick={x.on}>{x.text}</button> : <b aria-current="page">{x.text}</b>}
        </span>
      ))}
    </nav>
  )
}

function OpenHead({ data: { arch }, place, go, boxId }: { data: Data; place: Place; go(p: Place): void; boxId: string }) {
  const b = arch.boxes.get(boxId)!
  const trail = place.open.slice(1)
  const items = [{ text: 'Overview', on: () => go(HOME) }, { text: b.name, on: () => go({ ...HOME, open: place.open.slice(0, 1) }) }, ...trail.map((x, i) => ({ text: x, on: () => go({ ...HOME, open: place.open.slice(0, i + 2) }) }))]
  const uses = arch.edges.filter((e) => e.from === b.id && e.to !== 'db').sort((x, y) => y.n - x.n).map((e) => arch.boxes.get(e.to)!.name)
  const file = b.kind === 'folder' ? trail[0] : b.kind === 'side' ? trail[1] : null
  const line =
    file ? 'Its functions, in the order they are written. Pick one to read its code.'
    : b.kind === 'in' ? 'Everything that sets the code going. Pick one to follow it through the boxes.'
    : b.kind === 'side' ? 'Folders the main boxes lean on. Pick a file to see its functions.'
    : `${b.size}. ${b.role}${uses.length ? ` It calls ${list(uses)}.` : ''}`
  return (
    <>
      <Crumbs items={items.map((x, i) => (i === items.length - 1 ? { text: x.text } : x))} />
      <p className="sub">{line}</p>
    </>
  )
}

function StoryHead({ story, now, arch, place, go, playing, toggle, step, openCode }: { story: NonNullable<ReturnType<typeof storyOf>>; now: number; arch: Arch; place: Place; go(p: Place): void; playing: boolean; toggle(): void; step(n: number): void; openCode(p: Part): void }) {
  const { thing, run, steps } = story
  const group = arch.groups.find((g) => g.things.includes(thing))!
  const said = tell(story, now, (i) => (story.at[i] === 'side' ? steps[i].folder : arch.boxes.get(story.at[i])!.name))
  const s = steps[now]
  return (
    <>
      <div className="row">
        <Crumbs items={[{ text: 'Overview', on: () => go(HOME) }, { text: group.name, on: () => go({ ...HOME, open: ['in', group.name] }) }, { text: titleOf(thing) }]} />
        {run ? (
          <label className="runs">
            <span>Recorded run</span>
            <select value={Math.min(place.run, thing.runs.length)} onChange={(e) => go({ ...HOME, see: place.see, run: Number(e.target.value) })}>
              {thing.runs.map((r, i) => (
                <option key={r.id} value={i + 1}>{`${r.clock}, ${duration(r.dur)}${r.error || (r.status ?? 0) >= 400 ? `, failed${r.status ? ` (${r.status})` : ''}` : ''}`}</option>
              ))}
            </select>
          </label>
        ) : (
          <span className="never">Not recorded yet. These are the {plural(steps.length, 'function')} the code can call.</span>
        )}
      </div>
      <div className="player">
        <div className="keys">
          <button className="key" onClick={() => step(now - 1)} disabled={now === 0} aria-label="Previous step"><Arrow back /></button>
          <button className="key" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause /> : <Play />}</button>
          <button className="key" onClick={() => step(now + 1)} disabled={now === steps.length - 1} aria-label="Next step"><Arrow /></button>
        </div>
        <div className="say" aria-live={playing ? 'off' : 'polite'}>
          <p><span>{said.lead}:</span> {said.title}</p>
          <small>Step {now + 1} of {steps.length}. {said.note}</small>
        </div>
        {!place.code && <button className="btn" onClick={() => openCode(s)}>Read the code</button>}
      </div>
    </>
  )
}
