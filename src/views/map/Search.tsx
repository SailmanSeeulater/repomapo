import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Model, Part, Thing } from '../../data/model'
import { parseRepo, repoKey } from '../../repo/github'

type Row =
  | { is: 'head'; text: string }
  | { is: 'thing'; thing: Thing }
  | { is: 'fn'; part: Part }
  | { is: 'more'; text: string; open(): void }

const recorded = (t: Thing) => (t.runs.length ? `${t.runs.length} ${t.runs.length === 1 ? 'run' : 'runs'}` : 'not recorded yet')

const weight = (t: Thing) => (t.runs.length ? 2 : 0) + (t.kind === 'http' || t.kind === 'job' ? 1.5 : 0)

/** Things under what they are about, the subject with the most of them first. */
function grouped(things: Thing[]): Row[] {
  const by = new Map<string, Thing[]>()
  for (const t of things) (by.get(t.group) ?? by.set(t.group, []).get(t.group)!).push(t)
  return [...by].sort((a, b) => b[1].length - a[1].length).flatMap(([text, list]): Row[] => [{ is: 'head', text }, ...list.sort((a, b) => b.runs.length - a.runs.length).map((thing): Row => ({ is: 'thing', thing }))])
}

function score(words: string[], ...texts: string[]): number {
  const [first, ...rest] = texts.map((t) => t.toLowerCase())
  const all = [first, ...rest].join(' ')
  if (!words.every((w) => all.includes(w))) return 0
  const q = words.join(' ')
  return first === q ? 5 : first.startsWith(q) ? 4 : first.includes(q) ? 3 : words.every((w) => first.includes(w)) ? 2 : 1
}

export function Search({ model, field, open, setOpen, showing, address, onThing, onFn, onLeave, onRepo }: { model: Model; field: RefObject<HTMLInputElement | null>; open: boolean; setOpen(v: boolean): void; showing: string | null; address: string | null; onThing(t: Thing): void; onFn(p: Part): void; onLeave(): void; onRepo(key: string): void }) {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [quietToo, setQuietToo] = useState(false)
  const [restToo, setRestToo] = useState(false)
  const [at, setAt] = useState(-1)

  const rows = useMemo((): Row[] => {
    const link = /github\.com[/:]/i.test(query) ? parseRepo(query) : null
    if (link) return [{ is: 'more', text: `Map ${repoKey(link)}`, open: () => onRepo(repoKey(link)) }]
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const asked = model.things.filter((t) => t.kind === 'http')
    const timers = model.things.filter((t) => t.kind === 'job')
    const others = model.things.filter((t) => t.kind !== 'http' && t.kind !== 'job')
    if (words.length) {
      const things = model.things
        .map((t) => ({ t, s: score(words, t.title, t.name, t.path ?? '', t.group) }))
        .filter((x) => x.s)
        // what can be watched comes first, then what the app is asked to do, then the rest
        .sort((a, b) => b.s + weight(b.t) - a.s - weight(a.t) || b.t.runs.length - a.t.runs.length)
        .slice(0, 8)
      const fns = model.folders
        .flatMap((f) => f.parts)
        .filter((p) => !things.some(({ t }) => t.id === p.id))
        .map((p) => ({ p, s: score(words, p.title, p.name) }))
        .filter((x) => x.s)
        .sort((a, b) => b.s - a.s || a.p.title.length - b.p.title.length)
        .slice(0, 12)
      return [
        ...(things.length ? [{ is: 'head', text: 'What it does' } as Row, ...things.map(({ t }): Row => ({ is: 'thing', thing: t }))] : []),
        ...(fns.length ? [{ is: 'head', text: 'Functions' } as Row, ...fns.map(({ p }): Row => ({ is: 'fn', part: p }))] : []),
      ]
    }
    const pick = (ts: Thing[]) => ts.filter((t) => quietToo || t.runs.length)
    const quiet = [...asked, ...timers].filter((t) => !t.runs.length).length
    return [
      ...grouped(pick(asked)),
      { is: 'head', text: 'On a timer' },
      ...pick(timers).map((thing): Row => ({ is: 'thing', thing })),
      ...(quiet && !quietToo ? [{ is: 'more', text: `Show ${quiet} more that are not recorded yet`, open: () => setQuietToo(true) } as Row] : []),
      ...(!others.length ? [] : restToo ? [{ is: 'head', text: 'Listeners, startup and other' } as Row, ...others.map((thing): Row => ({ is: 'thing', thing }))] : [{ is: 'more', text: `Show ${others.length} listeners, startup and other`, open: () => setRestToo(true) } as Row]),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- how to open a repo does not change what is found
  }, [model, query, quietToo, restToo])
  const picks = useMemo(() => rows.flatMap((r, i) => (r.is === 'head' ? [] : [i])), [rows])

  useEffect(() => {
    setAt(query.trim() ? (picks[0] ?? -1) : -1)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new question moves the mark
  }, [query])
  useEffect(() => {
    if (at >= 0) list.current?.querySelector(`#row${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [at])
  useEffect(() => {
    if (open) return
    setQuery('')
    setAt(-1)
    setQuietToo(false)
    setRestToo(false)
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    addEventListener('pointerdown', away, true)
    addEventListener('focusin', away)
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('focusin', away)
    }
  }, [open, setOpen])

  const choose = (r: Row) => {
    if (r.is === 'more') return r.open()
    setOpen(false)
    field.current?.blur()
    if (r.is === 'thing') onThing(r.thing)
    else if (r.is === 'fn') onFn(r.part)
  }

  return (
    <div className={open ? 'search open' : 'search'} ref={box}>
      <div className="pill">
        <svg className="glass" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="M12.8 12.8 17 17" />
        </svg>
        <input
          ref={field}
          className={showing && !open ? 'showing' : ''}
          role="combobox"
          aria-expanded={open}
          aria-controls="found"
          aria-autocomplete="list"
          aria-activedescendant={at >= 0 ? `row${at}` : undefined}
          aria-label={showing ? `Showing ${showing}. Search for something else` : 'Search what this code does'}
          placeholder={showing && !open ? showing : 'Search what this code does'}
          value={query}
          spellCheck={false}
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => (setQuery(e.target.value), setOpen(true))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const now = picks.indexOf(at)
              setAt(picks[e.key === 'ArrowDown' ? Math.min(picks.length - 1, now + 1) : Math.max(0, now - 1)] ?? -1)
            } else if (e.key === 'Enter' && rows[at]) choose(rows[at])
            else if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
              e.currentTarget.blur()
            }
          }}
        />
        {showing && !open && address && <code>{address}</code>}
        {(showing || open) && (
          <button
            type="button"
            className="x"
            aria-label={open ? 'Close search' : 'Back to the whole map'}
            title={open ? 'Close search' : 'Back to the whole map (Esc)'}
            onClick={() => {
              if (!open) return onLeave()
              setOpen(false)
              field.current?.blur()
            }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="m3.5 3.5 9 9m0-9-9 9" />
            </svg>
          </button>
        )}
      </div>
      {open && (
        <div className="found" id="found" role="listbox" aria-label="Suggestions" ref={list}>
          {rows.map((r, i) =>
            r.is === 'head' ? (
              <div key={i} className="head" role="presentation">
                {r.text}
              </div>
            ) : (
              <button key={i} id={`row${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === at} className={r.is === 'more' ? 'row more' : 'row'} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(r)}>
                {r.is === 'more' ? (
                  r.text
                ) : r.is === 'thing' ? (
                  <>
                    <b>{r.thing.title}</b>
                    <span>{recorded(r.thing)}</span>
                  </>
                ) : (
                  <>
                    <b>{r.part.title}</b>
                    <code>{r.part.name}</code>
                  </>
                )}
              </button>
            ),
          )}
          {!rows.length && <p>Nothing here is called that. Try a word like “goal” or “login”.</p>}
        </div>
      )}
    </div>
  )
}
