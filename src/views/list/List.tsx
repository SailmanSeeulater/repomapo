import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Model, Thing } from '../../data/model'
import { DownIcon, PlayIcon, SearchIcon } from './icons'
import { HOME, go, write } from './route'

interface Group {
  name: string
  things: Thing[]
}

/** What was open, typed and scrolled to, so coming back from a page finds the list as it was left. */
const left = { query: '', open: new Set<string>(), scroll: 0 }

function groupsOf(things: Thing[], name: (t: Thing) => string): Group[] {
  const by = new Map<string, Thing[]>()
  for (const t of things) (by.get(name(t)) ?? by.set(name(t), []).get(name(t))!).push(t)
  const ran = (g: Group) => g.things.filter((t) => t.runs.length).length
  // the group with the most to watch comes first
  return [...by].map(([name, things]) => ({ name, things })).sort((a, b) => ran(b) - ran(a) || b.things.length - a.things.length)
}

const TIMER = 'On a timer'
const subject = (t: Thing) => (t.kind === 'job' ? TIMER : t.group)
const aside = (t: Thing) =>
  t.kind === 'start' ? 'When it starts up' : t.kind === 'other' ? 'Used by outside code' : /exception|error/i.test(t.group) ? 'When something goes wrong' : 'After something else happens'

export function List({ model, slugOf, inside }: { model: Model; slugOf: Map<string, string>; inside: Map<string, unknown> }) {
  const [query, setQuery] = useState(left.query)
  const [open, setOpen] = useState(left.open)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    left.query = query
    left.open = open
  }, [query, open])
  useLayoutEffect(() => {
    scrollTo(0, left.scroll)
    const keep = () => (left.scroll = scrollY)
    addEventListener('scroll', keep, { passive: true })
    return () => removeEventListener('scroll', keep)
  }, [])
  useEffect(() => {
    document.title = 'What it does · repomapo'
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || (e.target as HTMLElement).closest('input')) return
      e.preventDefault()
      input.current?.focus()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const { watch, quiet, rest } = useMemo(() => {
    const main = groupsOf(model.things.filter((t) => t.kind === 'http' || t.kind === 'job'), subject)
    const has = (g: Group) => g.things.some((t) => t.runs.length)
    return {
      watch: main.filter(has),
      quiet: main.filter((g) => !has(g)),
      rest: groupsOf(model.things.filter((t) => t.kind !== 'http' && t.kind !== 'job'), aside),
    }
  }, [model])

  const asked = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return []
    const hit = (g: Group) => ({ ...g, things: g.things.filter((t) => words.every((w) => `${t.title} ${g.name} ${t.trigger} ${t.name}`.toLowerCase().includes(w))).sort((a, b) => Number(!a.runs.length) - Number(!b.runs.length)) })
    return [...watch, ...quiet, ...rest].map(hit).filter((g) => g.things.length)
  }, [query, watch, quiet, rest])

  const toggle = (key: string) => setOpen((was) => {
    const now = new Set(was)
    if (!now.delete(key)) now.add(key)
    return now
  })
  const link = (t: Thing) => write({ ...HOME, thing: slugOf.get(t.id)! })
  const row = (t: Thing, address = false) => (
    <li key={t.id}>
      <a className={`row${t.runs.length ? '' : ' unrun'}`} href={link(t)}>
        <span className="row-title">
          {t.title}
          {address && <span className="row-address mono">{t.kind === 'http' ? t.trigger : t.name}</span>}
        </span>
        {t.runs.length > 0 ? <span className="row-play"><PlayIcon size={12} /></span> : address && !inside.has(t.id) && <span className="row-more">not recorded yet</span>}
      </a>
    </li>
  )
  const fold = (key: string, label: ReactNode, things: Thing[]) => (
    <li key={key}>
      <button className="row fold" aria-expanded={open.has(key)} onClick={() => toggle(key)}>
        <span className="row-title">{label}</span>
        <span className="turn"><DownIcon /></span>
      </button>
      {open.has(key) && <ul className="inner">{things.map((t) => row(t))}</ul>}
    </li>
  )

  return (
    <main className="home">
      <header className="home-head">
        <h1>What this app does</h1>
        <p>Every line is one thing the <b>{model.repo}</b> code does. {model.stats.runs ? 'Pick one to watch a real recording of it go through the code, step by step.' : 'Pick one to follow it through the code, step by step.'}</p>
        <label className="search">
          <SearchIcon />
          <input
            ref={input}
            type="search"
            value={query}
            placeholder="Search, such as “message” or “password”"
            aria-label="Search what the app does"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
              if (e.key === 'Enter' && found[0]) go({ ...HOME, thing: slugOf.get(found[0].things[0].id)! })
            }}
          />
        </label>
      </header>

      {asked.length > 0 ? (
        found.length ? found.map((g) => <Section key={g.name} name={g.name}>{g.things.map((t) => row(t, true))}</Section>) : <p className="no-match">Nothing here matches “{query.trim()}”.</p>
      ) : (
        <>
          {!model.stats.runs && quiet.map((g) => <Section key={g.name} name={g.name}>{g.things.map((t) => row(t))}</Section>)}
          {watch.map((g) => {
            const unseen = g.things.filter((t) => !t.runs.length)
            return (
              <Section key={g.name} name={g.name}>
                {g.things.filter((t) => t.runs.length).map((t) => row(t))}
                {unseen.length > 0 && fold(g.name, `${unseen.length} more, not recorded yet`, unseen)}
              </Section>
            )
          })}
          {model.stats.runs > 0 && quiet.length > 0 && <Section name="Not recorded yet">{quiet.map((g) => fold(g.name, <>{g.name} <small>{g.things.length}</small></>, g.things))}</Section>}
          {rest.length > 0 && (
            <div className="rest">
              <button className="show-more" aria-expanded={open.has('*')} onClick={() => toggle('*')}>
                {open.has('*') ? 'Hide' : 'Show'} what runs behind the scenes <span className="turn"><DownIcon /></span>
              </button>
            </div>
          )}
          {open.has('*') && <Section name="Behind the scenes">{rest.map((g) => fold('*' + g.name, <>{g.name} <small>{g.things.length}</small></>, g.things))}</Section>}
        </>
      )}
    </main>
  )
}

function Section({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="group">
      <h2>{name}</h2>
      <ul className="card">{children}</ul>
    </section>
  )
}
