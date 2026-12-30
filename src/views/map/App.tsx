import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Part, Thing } from '../../data/model'
import { landOf, type Box, type Size } from './geometry'
import { go, usePlace } from './place'
import { Search } from './Search'
import { FunctionSheet, StepSheet } from './Sheet'
import { cap, Stage, still } from './Stage'
import { beginnings, makeTrip } from './trip'
import type { ViewProps } from '../PlainViews'
import { sideKey } from '../../data/tones'
import { picksOf, ToneKey, type Look, type Pick } from '../ToneKey'
import { useStill } from '../still'
import './style.css'

const PACE = 1500

export default function MapView(props: ViewProps) {
  const [ready, setReady] = useState(() => !!document.fonts?.check('500 14px "Hanken Grotesk Variable"'))
  // names are measured to keep them apart, so the font has to be there first
  useEffect(() => {
    let on = true
    const go = () => on && setReady(true)
    document.title = 'repomapo'
    ;(document.fonts?.load('500 14px "Hanken Grotesk Variable"') ?? Promise.resolve()).then(go, go)
    return () => void (on = false)
  }, [])
  return ready ? <Board {...props} /> : <p className="wait">Drawing the map</p>
}

const useSize = (): Size => {
  const [size, set] = useState({ w: innerWidth, h: innerHeight })
  useEffect(() => {
    const read = () => set({ w: innerWidth, h: innerHeight })
    addEventListener('resize', read)
    return () => removeEventListener('resize', read)
  }, [])
  return size
}

const fnKey = (p: Part, all: Part[]) => (all.filter((o) => o.name === p.name).length > 1 ? `${p.name}:${p.line}` : p.name)

function Board({ model, onRepo, onAsk }: ViewProps) {
  const place = usePlace()
  const size = useSize()
  const field = useRef<HTMLInputElement>(null)
  const [searching, setSearching] = useState(false)
  const hold = useStill((s) => s.still)
  const setHold = useStill((s) => s.setStill)
  const [playing, setPlaying] = useState(false)
  const [moved, setMoved] = useState(false)
  const [picked, setPicked] = useState<Pick | null>(null)
  const halves = !!place.halves
  /** Split in two, a folder has the colour of the side it is probably on. */
  const looks = useMemo(() => new Map(model.folders.map((f): [string, Look] => [f.path, halves ? { tone: f.guess.side } : f])), [model, halves])
  const meanings = useMemo(() => (halves ? sideKey() : model.key), [model, halves])
  const picks = useMemo(() => (meanings.length ? picksOf(meanings, [...looks.values()]) : []), [meanings, looks])
  useEffect(() => setPicked(null), [halves])
  const parts = useMemo(() => model.folders.flatMap((f) => f.parts), [model])
  const first = useMemo(() => beginnings(model), [model])

  // ---------- what the address says ----------
  const thing = place.thing ? model.things.find((t) => t.name === place.thing) : undefined
  const trip = useMemo(() => (thing ? makeTrip(thing, place.run, place.in) : null), [thing, place.run, place.in])
  const step = trip ? Math.min(Math.max((place.step ?? 1) - 1, 0), trip.stops.length - 1) : 0
  const fn = !trip && place.function ? (parts.find((p) => p.name === place.function || `${p.name}:${p.line}` === place.function) ?? null) : null
  const folder = !trip && !fn && place.folder ? (model.folders.find((f) => f.name === place.folder) ?? null) : null
  const code = !!(trip && place.code)
  const atRest = !trip && !fn && !folder

  /** Two facts that say which way the map runs: where requests come in, and what asks the database most. */
  const notes = useMemo(() => {
    const doors = new Map<string, number>(), stores = new Map<string, number>()
    const where = new Map(model.folders.flatMap((f) => f.parts.map((p) => [p.id, f.path] as const)))
    const add = (m: Map<string, number>, id: string, n: number) => n && m.set(where.get(id)!, (m.get(where.get(id)!) ?? 0) + n)
    for (const t of model.things) {
      if (t.kind === 'http') add(doors, t.id, 1)
      for (const r of t.runs) for (const s of r.steps) add(stores, s.id, s.io.filter((x) => x.kind === 'db').length)
    }
    const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0]
    const out = new Map<string, string>()
    const store = top(stores), door = top(doors)
    if (store) out.set(store, 'Asks the database')
    if (door) out.set(door, 'Most requests start here')
    return out
  }, [model])

  // ---------- going places ----------
  const openThing = useCallback((t: Thing, at?: string) => {
    const next = makeTrip(t)
    const i = at ? next.stops.findIndex((s) => s.part.id === at) : -1
    go({ thing: t.name, step: i > 0 ? i + 1 : undefined })
    // a recording plays itself; a plan waits to be walked through
    setPlaying(!!next.run && next.stops.length > 1 && i < 1 && !still())
  }, [])
  const openFn = useCallback((p: Part) => (setPlaying(false), go({ function: fnKey(p, parts) })), [parts])
  const here = { thing: place.thing, run: place.run, in: place.in }
  const toStep = (i: number, more: { code?: boolean } = {}) => go({ ...here, step: i + 1, code, ...more }, true)
  const setCode = (open: boolean) => (setPlaying(false), toStep(step, { code: open }))
  const leave = useCallback(() => (setPlaying(false), go({})), [])
  const symbol = (id: string) => {
    const i = trip?.stops.findIndex((s) => s.part.id === id) ?? -1
    if (i >= 0) return setPlaying(false), toStep(i)
    const p = parts.find((x) => x.id === id)
    if (p) openFn(p)
  }

  // ---------- playing ----------
  const stops = trip?.stops.length ?? 0
  useEffect(() => {
    if (!playing || !trip) return
    if (step >= stops - 1) return setPlaying(false)
    const id = setTimeout(() => go({ ...place, step: step + 2 }, true), PACE)
    return () => clearTimeout(id)
  }, [playing, trip, step, stops, place])
  const play = () => {
    if (!playing && step >= stops - 1) toStep(0)
    setPlaying(!playing && stops > 1)
  }

  // ---------- keys ----------
  const keys = useRef((_: KeyboardEvent) => {})
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const el = e.target as HTMLElement
    if (e.key === 'Escape') {
      if (searching) setSearching(false)
      else if (code) setCode(false)
      else if (!atRest) leave()
      return
    }
    if (el.closest('input,select,textarea')) return
    if (e.key === '/') {
      e.preventDefault()
      field.current?.focus()
    } else if (atRest && !e.repeat && e.key.toLowerCase() === 'f') setHold(!hold)
    else if (!trip && !e.repeat && e.key.toLowerCase() === 's') go({ halves: halves ? undefined : true })
    else if (!trip && !e.repeat && picks.length && e.key.toLowerCase() === 'k') {
      const all = [...picks, null]
      setPicked(all[(all.indexOf(picked) + 1) % all.length])
      if (fn || folder) leave()
    } else if (trip && e.key === ' ' && !el.closest('button,a,summary')) {
      e.preventDefault()
      play()
    } else if (trip && !el.closest('.scroll') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault()
      setPlaying(false)
      const to = step + (e.key === 'ArrowRight' ? 1 : -1)
      if (to >= 0 && to < stops) toStep(to)
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])

  // ---------- who gets which part of the window ----------
  const { w, h } = size
  const beside = w >= 1040
  const sheet = !!(trip || fn)
  const raised = code || !!fn
  const slim = beside ? 364 : Math.min(w >= 600 ? 232 : 268, h * 0.36)
  const full = beside ? Math.min(580, w * 0.46) : Math.min(h - 150, h * 0.64)
  const taken = sheet ? (raised ? full : slim) : 0
  const free = useCallback((s: number): Box => (beside ? { x: 20, y: 84, w: w - 40 - (s ? s + 12 : 0), h: h - 104 } : { x: 14, y: 74, w: w - 28, h: h - 74 - 58 - (s ? s + 10 : 0) }), [beside, w, h])
  const room = useMemo(() => free(taken), [free, taken])
  // beside the map, the code panel is too wide to lie over it: the steps are laid out again in what is left
  const calm = useMemo(() => free(beside ? taken || slim : slim), [free, beside, taken, slim])
  const land = useMemo(() => landOf(w, h, picks.length, halves), [w, h, picks, halves])
  const middle = beside && sheet ? (w - taken - 12) / 2 : w / 2
  const pill = Math.min(atRest || searching ? 520 : 460, (beside && sheet ? w - taken - 12 : w) - 28)

  const showing = thing?.title ?? fn?.title ?? (folder ? cap(folder.name) : null)
  const lost = !atRest || !(place.thing || place.function || place.folder) ? null : 'That link points at something that is not in this code. Try one of these:'

  return (
    <main style={{ '--taken': `${taken}px`, '--middle': `${middle}px`, '--pill': `${pill}px` } as React.CSSProperties} className={`${beside ? 'beside' : 'below'}${picks.length ? ' keyed' : ''}`}>
      <h1 className="sr">A map of {model.repo}</h1>
      <Search model={model} field={field} open={searching} setOpen={setSearching} showing={showing} address={thing ? (thing.path ? thing.trigger : null) : null} onThing={openThing} onFn={openFn} onLeave={leave} onRepo={onRepo} />
      {atRest && !halves && !searching && !moved && (
        <div className="invite">
          <p>{lost ?? <>A map of the {model.repo} code{model.index.meta.left ? <>, {model.index.files.length.toLocaleString('en')} of its {(model.index.files.length + model.index.meta.left).toLocaleString('en')} files</> : `, one area per ${model.folders.filter((f) => model.index.files.some((x) => x.path === f.path)).length > model.folders.length / 2 ? 'file' : 'folder'}`}. {!first.length ? 'Pick one to look inside.' : model.stats.runs ? 'Watch a real request cross it:' : 'Follow what it does across it:'}</>}</p>
          <div>
            {first.map((t) => (
              <button key={t.id} type="button" onClick={() => openThing(t)}>
                <svg viewBox="0 0 10 12" width="9" height="11" aria-hidden="true">
                  <path d="M1 1v10l8-5z" />
                </svg>
                {t.title}
              </button>
            ))}
            <button type="button" className="ask" onClick={onAsk}>
              Map your own repo
            </button>
          </div>
        </div>
      )}
      <Stage
        model={model}
        halves={halves}
        looks={looks}
        meanings={meanings}
        size={size}
        land={land}
        room={room}
        calm={calm}
        folder={folder}
        fn={fn}
        hold={hold}
        trip={trip}
        step={step}
        notes={notes}
        picked={picked}
        onFolder={(f) => go({ folder: f.name })}
        onStop={(i) => {
          setPlaying(false)
          toStep(i, { code: true })
        }}
        onFn={openFn}
        onMoved={setMoved}
      />
      {picks.length > 0 && <ToneKey meanings={meanings} looks={[...looks.values()]} picked={trip ? null : picked} onPick={(p) => (setPicked(p), (trip || fn || folder) && p && leave())} />}
      {trip && (
        <StepSheet
          model={model}
          trip={trip}
          step={step}
          code={code}
          playing={playing}
          low={!beside && w >= 600}
          onStep={(i) => (setPlaying(false), toStep(i))}
          onPlay={play}
          onCode={setCode}
          onRun={(id) => {
            setPlaying(false)
            go({ thing: place.thing, run: id === thing!.runs[0].id ? undefined : id.slice(0, 8), code })
          }}
          onInside={(name) => (setPlaying(false), go({ thing: place.thing, in: name ?? undefined }))}
          onSymbol={symbol}
          onFn={openFn}
        />
      )}
      {fn && <FunctionSheet model={model} part={fn} folder={cap(fn.folder)} onThing={openThing} onSymbol={symbol} />}
    </main>
  )
}
