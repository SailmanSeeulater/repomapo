import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import type { Folder, Part, Thing } from '../../data/model'
import { OTHER, plural, type Box } from './arch'
import type { Data } from './App'
import { bandsOf, isAway, toneClass, type Pick } from '../ToneKey'
import { layout, line, type Pt } from './layout'
import { HOME, type Place } from './place'
import { dbUse, titleOf, usesDb, type Story } from './story'

export interface Go {
  place: Place
  go(p: Place): void
  see(t: Thing): void
  openCode(p: Part): void
}
const HEAD = 44
/** While following a request everything is packed tighter, so the whole way down stays in view. */
const TOP = 38
const ROW = 28
const FOOT = 28
/** More steps than this in one box and only the ones around the current step show. */
const CAP = 7
const cols = (w: number, each: number) => Math.max(1, Math.floor((w - 20) / each))
const rowsOf = (n: number, w: number, each: number) => Math.ceil(n / cols(w, each))

/** What stands in an opened box: a row of choices, then files, functions or requests. */
interface Inside {
  picks: { name: string; note: string; on: boolean; place: string[] }[]
  files: { name: string; n: number; place: string[] }[]
  functions: Part[]
  things: Thing[]
}
const filesOf = (folders: Folder[], base: string[]) => {
  const n = new Map<string, number>()
  for (const f of folders) for (const p of f.parts) n.set(p.file, (n.get(p.file) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1]).map(([name, k]) => ({ name, n: k, place: [...base, name] }))
}
const functionsOf = (f: Folder, file: string) => f.parts.filter((p) => p.file === file).sort((a, b) => a.line - b.line)

function insideOf(data: Data, b: Box, open: string[]): Inside {
  const r: Inside = { picks: [], files: [], functions: [], things: [] }
  if (b.kind === 'in') {
    const cur = data.arch.groups.find((g) => g.name === open[1]) ?? data.arch.groups[0]
    r.picks = data.arch.groups.map((g) => ({ name: g.name, note: String(g.things.length), on: g === cur, place: ['in', g.name] }))
    r.things = [...(cur?.things ?? [])].sort((x, y) => y.runs.length - x.runs.length)
  } else if (b.kind === 'side') {
    const cur = b.folders.find((f) => f.name === open[1]) ?? b.folders[0]
    r.picks = b.folders.map((f) => ({ name: f.name, note: String(f.parts.length), on: f === cur, place: ['side', f.name] }))
    if (open[2]) r.functions = functionsOf(cur, open[2])
    if (!r.functions.length) r.files = filesOf([cur], ['side', cur.name])
  } else if (b.kind === 'folder') {
    if (open[1]) r.functions = functionsOf(b.folders[0], open[1])
    if (!r.functions.length) r.files = filesOf(b.folders, [b.name])
  }
  return r
}
const PICK = 164
const FILE = 200
const FUNC = 290
function insideHeight(x: Inside, w: number): number {
  return HEAD + (x.picks.length ? rowsOf(x.picks.length, w, PICK) * 36 + 12 : 0) + rowsOf(x.files.length, w, FILE) * 32 + rowsOf(x.functions.length, w, FUNC) * 50 + rowsOf(x.things.length, w, FUNC) * 50 + 12
}

export function Diagram({ data, open, story, now, picked, jump }: { data: Data; open: string | null; story: Story | null; now: number; picked: Pick | null; jump: Go }) {
  const { arch } = data
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<[number, number] | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [full, setFull] = useState<{ of: Story | null; ids: string[] }>({ of: null, ids: [] })
  const isFull = (id: string) => full.of === story && full.ids.includes(id)

  useLayoutEffect(() => {
    const el = frame.current!
    const measure = () => setSize([el.clientWidth, el.clientHeight])
    measure()
    const o = new ResizeObserver(measure)
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const [width, room] = size ?? [1200, 600]

  const inside = useMemo(() => (open ? insideOf(data, arch.boxes.get(open)!, jump.place.open) : null), [data, arch, open, jump.place.open])

  /** The rows a box shows of this request: the steps in it, and how many are folded away. */
  const rowsIn = (id: string) => {
    const all = story!.inside.get(id) ?? []
    const unseen = story!.unseen.get(id) ?? []
    if (isFull(id)) return { steps: all, unseen, more: 0, hidden: 0 }
    if (all.length <= CAP) return { steps: all, unseen: [], more: 0, hidden: unseen.length }
    const past = all.filter((i) => i <= now).length - 1
    const from = Math.max(0, Math.min(all.length - CAP + 1, past - 2))
    return { steps: all.slice(from, from + CAP - 1), unseen: [], more: all.length - CAP + 1, hidden: unseen.length }
  }
  const height = (id: string, w: number): number => {
    const b = arch.boxes.get(id)!
    if (story) {
      const r = rowsIn(id)
      if (!r.steps.length) return w < 40 ? 92 : TOP
      return TOP + (r.steps.length + r.unseen.length) * ROW + (r.more || r.hidden || isFull(id) ? FOOT : 0) + 6
    }
    if (open) return open === id && inside && b.kind !== 'db' ? insideHeight(inside, w) : w < 40 ? 92 : HEAD
    if (b.kind === 'in' || b.kind === 'db') return 52
    if (b.kind === 'side') return width < 900 ? 52 : 124
    return w < 120 ? 44 : w < 260 ? 144 : w < 360 ? 126 : w < 420 ? 108 : 90
  }
  const active = story ? new Set(story.inside.keys()) : open ? new Set([open]) : null
  const laid = layout({ arch, width, room: room - 14, active, height, tight: story ? 22 : 30 })
  const { rects } = laid

  // ---- lines
  const most = Math.max(...arch.edges.filter((e) => e.from !== 'in' && e.to !== 'db').map((e) => e.n), 1)
  const lines: { key: string; pts: Pt[]; w: number; cls: string; calls?: number }[] = []
  let hop: Pt[] | null = null
  let ask: Pt[] | null = null
  if (story) {
    const seen = new Set<string>()
    story.steps.forEach((s, i) => {
      const from = s.parent >= 0 ? story.at[s.parent] : s.id === story.thing.id ? 'in' : null
      const key = `${from}>${story.at[i]}`
      if (!from || seen.has(key) || rects.get(from)!.row >= rects.get(story.at[i])!.row) return
      seen.add(key)
      lines.push({ key, pts: laid.route(from, story.at[i]), w: 1.5, cls: '' })
    })
    const s = story.steps[now]
    const from = s.parent >= 0 ? story.at[s.parent] : 'in'
    if (from !== story.at[now]) hop = laid.route(from, story.at[now])
    if (usesDb(s)) ask = laid.route(story.at[now], 'db')
  } else {
    const lit = hover ?? open
    for (const e of arch.edges) {
      const w = e.from === 'in' || e.to === 'db' ? 2 : 1.5 + 5 * Math.sqrt(e.n / most)
      lines.push({ key: `${e.from}>${e.to}`, pts: laid.route(e.from, e.to), w, cls: lit ? (e.from === lit || e.to === lit ? 'on' : 'off') : '', calls: e.from !== 'in' && e.to !== 'db' && (e.from === lit || e.to === lit) ? e.n : 0 })
    }
  }
  const shape = [...rects.values()].map((r) => `${r.x | 0},${r.y | 0},${r.w | 0},${r.h | 0}`).join(' ')

  // ---- the numbered marker
  const spot = (i: number): Pt | null => {
    if (!story || i < 0) return null
    const r = rects.get(story.at[i])!
    const n = rowsIn(story.at[i]).steps.indexOf(i)
    return n < 0 ? [r.x + 24, r.y + 19] : [r.x + 24, r.y + TOP + n * ROW + ROW / 2]
  }
  const at = spot(now)
  const token = useRef<HTMLDivElement>(null)
  const was = useRef<{ story: Story | null; now: number; at: Pt | null }>({ story: null, now: 0, at: null })
  useLayoutEffect(() => {
    const el = token.current
    const old = was.current
    was.current = { story, now, at }
    if (!el || !at || !story || (old.story === story && old.now === now)) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const s = story.steps[now]
    const path: Pt[] = hop ? [(s.parent >= 0 && spot(s.parent)) || hop[0], ...hop, at] : [old.story === story && old.at ? old.at : at, at]
    const far = path.map((p, i) => (i ? Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0))
    const sum = far.reduce((a, b) => a + b, 0) || 1
    let d = 0
    el.animate(path.map(([x, y], i) => ({ transform: `translate(${x}px, ${y}px)`, offset: Math.min(1, (d += far[i]) / sum) })), { duration: 300, easing: 'ease-in-out' })
  })

  // keep the current step on screen when the picture is taller than the window
  const y = at?.[1]
  useEffect(() => {
    const el = frame.current
    if (!el || y == null) return
    if (y < el.scrollTop + 60 || y > el.scrollTop + el.clientHeight - 90) el.scrollTo({ top: y - el.clientHeight / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [y, now, story, size])
  useEffect(() => {
    if (open) frame.current?.scrollTo({ top: 0 })
  }, [open])
  useEffect(() => {
    if (open && jump.place.code) frame.current?.querySelector('.two.on')?.scrollIntoView({ block: 'nearest' })
  }, [open, jump.place.code, width, room])

  const pick = (b: Box) => jump.go(open === b.id ? HOME : { ...HOME, open: [b.kind === 'folder' ? b.name : b.id] })

  const draw = (id: string): ReactNode => {
    const b = arch.boxes.get(id)!
    const r = rects.get(id)!
    const used = story?.inside.has(id)
    const here = story && story.at[now] === id
    const db = id === 'db' && story ? dbUse(story.steps[now]) : null
    const state = story ? (used || id === 'in' ? 'used' : db ? 'used asked' : 'idle') : open ? (open === id ? 'open' : 'idle') : 'plain'
    const role = story && id === 'in' ? story.thing.trigger : story && id === 'db' ? (db?.short ?? '') : b.role
    const wide = state === 'plain' || id === 'in' || id === 'db' || (id === 'side' && !used && open !== id && r.w > 400)
    const rows = used ? rowsIn(id) : null
    return (
      <section key={id} className={`box ${b.kind} ${state}${here ? ' here' : ''}${r.w < 200 ? ' slim' : ''}${r.w < 40 ? ' post' : r.w < 120 ? ' tiny' : ''}${id === 'side' && width < 900 ? ' strip' : ''}${toneClass(b.tone)}${b.kind === 'folder' && !story && !open && isAway({ tone: b.tone ?? null, mix: b.mix }, picked) ? ' away' : ''}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h, ...(b.mix ? { '--bands': `linear-gradient(${bandsOf(b.mix).map((x) => `var(--${x.tone}) ${(x.from * 100).toFixed(1)}% ${(x.to * 100).toFixed(1)}%`).join(', ')})` } : {}) } as React.CSSProperties} onPointerEnter={() => setHover(id)} onPointerLeave={() => setHover(null)}>
        <Face still={id === 'db'} onClick={() => pick(b)} aria-expanded={open === id} onFocus={() => setHover(id)} onBlur={() => setHover(null)} title={state === 'idle' ? `Look inside ${b.name}` : undefined}>
          <strong>{b.name}</strong>
          {wide && role && <span className={story && id === 'in' && story.thing.kind === 'http' ? 'role mono' : 'role'}>{role}</span>}
          {state === 'plain' && b.size && <span className="size">{r.w < 200 ? b.size.split(' in ')[0] : b.size}</span>}
        </Face>
        {rows && story && (
          <>
            <ol className="steps">
              {rows.steps.map((i) => {
                const s = story.steps[i]
                const extra = 'unplanned' in s && s.unplanned
                return (
                  <li key={i}>
                    <button className={`step${i === now ? ' now' : i < now ? ' past' : ''}`} onClick={() => jump.openCode(s)} aria-current={i === now ? 'step' : undefined} title={`Read the code of ${s.name}`}>
                      <i className={`${story.steps[now].parent === i ? 'asks' : ''}${extra ? ' extra' : ''}`}>{i + 1}</i>
                      <span>{titleOf(s)}</span>
                      {extra && r.w > 380 ? <em>not in the direct code path</em> : r.w > 430 && <code>{s.name}</code>}
                    </button>
                  </li>
                )
              })}
              {rows.unseen.map((s) => (
                <li key={s.id}>
                  <button className="step unseen" onClick={() => jump.openCode(s)}>
                    <i />
                    <span>{titleOf(s)}</span>
                    <em>not seen in this run</em>
                  </button>
                </li>
              ))}
            </ol>
            {(rows.more > 0 || rows.hidden > 0 || isFull(id)) && (
              <button className="foot" onClick={() => setFull({ of: story, ids: isFull(id) ? full.ids.filter((x) => x !== id) : [...(full.of === story ? full.ids : []), id] })}>
                {isFull(id) ? 'Show less' : [rows.more ? `${rows.more} more steps` : '', rows.hidden ? `${rows.hidden} more it can call, not seen in this run` : ''].filter(Boolean).join(', ')}
              </button>
            )}
          </>
        )}
        {open === id && inside && b.kind !== 'db' && <Opened data={data} inside={inside} w={r.w} jump={jump} />}
      </section>
    )
  }
  const order = [...arch.rows.flat(), ...(arch.boxes.has('side') ? ['side'] : [])]

  return (
    <div className="frame" ref={frame}>
      {size && (
        <div className={`drawing${story ? ' tight' : ''}`} style={{ height: laid.height, marginBottom: laid.height > room ? 56 : 0 }}>
          <svg className={`arrows${open ? ' dim' : ''}`} width={width} height={laid.height} aria-hidden key={shape}>
            {lines.map((l) => {
              const g = line(l.pts, 5 + l.w * 1.5)
              return (
                <g key={l.key} className={l.cls}>
                  <path d={g.d} strokeWidth={l.w} className="wire" />
                  <path d={g.tip} className="tip" />
                  {!!l.calls && <text x={l.pts[0][0] + 10 + l.w / 2} y={Math.min((l.pts[0][1] + l.pts[1][1]) / 2, l.pts[0][1] + 29) + 4}>{plural(l.calls, 'call')}</text>}
                </g>
              )
            })}
            {[hop, ask].map((p, i) => {
              if (!p) return null
              const g = line(p, 9)
              return (
                <g key={`${i}-${now}`} className="hop">
                  <path d={g.d} strokeWidth={2.5} className="wire" />
                  <path d={g.tip} className="tip" />
                </g>
              )
            })}
          </svg>
          {order.map(draw)}
          {at && <div ref={token} className="token" style={{ transform: `translate(${at[0]}px, ${at[1]}px)` }}><b>{now + 1}</b></div>}
        </div>
      )}
    </div>
  )
}

/** The label of a box. The database is not code, so there is nothing in it to open. */
function Face({ still, children, ...on }: { still: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return still ? <div className="face">{children}</div> : <button className="face" {...on}>{children}</button>
}

function Opened({ data, inside, w, jump }: { data: Data; inside: Inside; w: number; jump: Go }) {
  const { place, go } = jump
  const grid = (n: number, each: number): CSSProperties => ({ gridTemplateColumns: `repeat(${cols(w, each)}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.max(1, rowsOf(n, w, each))}, auto)`, gridAutoFlow: n > cols(w, each) ? 'column' : 'row' })
  const to = (open: string[]) => go({ ...HOME, open })
  return (
    <div className="opened">
      {inside.picks.length > 0 && (
        <div className="grid picks" style={{ ...grid(inside.picks.length, PICK), gridAutoFlow: 'row' }}>
          {inside.picks.map((p) => (
            <button key={p.name} className={`pick${p.on ? ' on' : ''}${p.name === OTHER ? ' quiet' : ''}`} aria-pressed={p.on} onClick={() => to(p.place)}>
              <span>{p.name === OTHER ? 'More' : p.name}</span>
              <small>{p.note}</small>
            </button>
          ))}
        </div>
      )}
      {inside.files.length > 0 && (
        <div className="grid files" style={grid(inside.files.length, FILE)}>
          {inside.files.map((f) => (
            <button key={f.name} className="pick" onClick={() => to(f.place)} title={`${f.name}, ${plural(f.n, 'function')}`}>
              <span>{f.name.replace(/\.\w+$/, '')}</span>
              <small>{f.n}</small>
            </button>
          ))}
        </div>
      )}
      {inside.functions.length > 0 && (
        <div className="grid" style={grid(inside.functions.length, FUNC)}>
          {inside.functions.map((p) => (
            <button key={p.id} className={`two${place.code === data.nameOf.get(p.id) ? ' on' : ''}`} onClick={() => jump.openCode(p)}>
              <span>{titleOf(p)}</span>
              <code>{p.name}</code>
            </button>
          ))}
        </div>
      )}
      {inside.things.length > 0 && (
        <div className="grid" style={grid(inside.things.length, FUNC)}>
          {inside.things.map((t) => (
            <button key={t.id} className="two" onClick={() => jump.see(t)}>
              <span>{titleOf(t)}</span>
              <small>{t.runs.length ? plural(t.runs.length, 'recorded run') : 'not recorded yet'}</small>
              <code>{t.kind === 'http' ? t.trigger : t.name}</code>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
