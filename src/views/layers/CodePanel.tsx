import { useEffect, useRef } from 'react'
import { CodeBlock } from '../../fn/CodeBlock'
import { extent, type Part } from '../../data/model'
import type { Data } from './App'
import { isRun, titleOf, type Story } from './story'

// Which names in the code can be opened. One set for the page, so `mark` stays the same function.
let known: ReadonlyMap<string, Part> = new Map()
const mark = (sym: string) => (known.has(sym) ? 'go' : '')

export function CodePanel({ data, part, story, openCode, close }: { data: Data; part: Part; story: Story | null; openCode(p: Part): void; close(): void }) {
  const { index, parts } = data.model
  known = parts
  const body = useRef<HTMLDivElement>(null)
  const [a, b] = extent(part)
  const lines = index.files[part.sym.def.file].lines.length
  // a one-line declaration says little alone: show what stands around it
  const pad = b - a < 2 ? 3 : 0
  const step = story?.steps.find((s) => s.id === part.id)
  const calls = step && isRun(step) ? step.io : []

  useEffect(() => {
    body.current?.scrollTo(0, 0)
    // names in the code are links: let the keyboard reach them too
    for (const el of body.current?.querySelectorAll<HTMLElement>('.sym.go') ?? []) {
      el.tabIndex = 0
      el.setAttribute('role', 'link')
    }
  }, [part])

  return (
    <aside className="reader" aria-label="Code">
      <header>
        <div>
          <h2>{titleOf(part)}</h2>
          <p className="mono">{part.name}</p>
        </div>
        <button className="key" onClick={close} aria-label="Close the code">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div
        className="reader-body"
        ref={body}
        onKeyDown={(e) => {
          const id = (e.target as HTMLElement).dataset.sym
          if (e.key === 'Enter' && id && parts.has(id)) openCode(parts.get(id)!)
        }}
      >
        <CodeBlock index={index} file={part.sym.def.file} from={Math.max(1, a - pad)} to={Math.min(lines, b + pad)} body={pad ? [a, b] : undefined} mark={mark} onSymbol={(id) => parts.has(id) && openCode(parts.get(id)!)} />
        {calls.some((c) => c.text.trim().length > 14) && (
          <section>
            <h3>{calls.length === 1 ? 'What it asked the database' : `What it asked the database, ${calls.length} times`}</h3>
            {calls.map((c, i) => (
              <p key={i} className="mono">{c.text.replace(/^\w+:\s*/, '') || 'No statement recorded'}</p>
            ))}
          </section>
        )}
        <p className="where">{part.file}, line {part.line}</p>
      </div>
    </aside>
  )
}
