import { useEffect } from 'react'
import type { Thing } from '../../data/model'
import { Arrow, Down } from './icons'
import { calm, HOME, to, type Recording } from './recording'

/** What the code can do that no recording shows yet. */
export function Rest({ rec }: { rec: Recording }) {
  useEffect(() => { document.title = 'Not recorded yet'; scrollTo(0, 0) }, [])
  const main = rec.missing.filter((t) => t.kind === 'http' || t.kind === 'job')
  const other = rec.missing.filter((t) => t.kind !== 'http' && t.kind !== 'job')
  return (
    <main className="page rest">
      <a className="back" href={HOME}><Arrow left /> The recording</a>
      <h1>Not recorded yet</h1>
      <p className="lede">The program can do these too, but nobody did them while it was being recorded. Pick one to read what its code can do.</p>
      <Groups rec={rec} things={main} />
      <details onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' }) }}>
        <summary>{other.length} more: startup, errors and other inner work <Down /></summary>
        <Groups rec={rec} things={other} />
      </details>
    </main>
  )
}

function Groups({ rec, things }: { rec: Recording; things: Thing[] }) {
  const by = new Map<string, Thing[]>()
  for (const t of things) (by.get(t.group) ?? by.set(t.group, []).get(t.group)!).push(t)
  return (
    <div className="groups">
      {[...by].sort((a, b) => b[1].length - a[1].length).map(([name, all]) => (
        <section key={name}>
          <h2>{name}</h2>
          <ul>
            {all.map((t) => (
              <li key={t.id}><a href={to(rec, t)}>{t.title}{rec.inside.has(t.id) && <small>seen inside “{rec.inside.get(t.id)!.title}”</small>}</a></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
