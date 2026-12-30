import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CodeBlock } from '../../fn/CodeBlock'
import { extent, type Index, type Part } from '../../data/model'

const PEEK = 4

/** The start of a function, with the rest one press away. Names of other steps in the story lead there. */
export function Code({ index, part, known, onGo }: { index: Index; part: Part; known: Map<string, number>; onGo(n: number): void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const file = part.sym.def.file
  const [from, end] = extent(part)
  const total = end - from + 1
  // cutting one or two lines off is not worth a button
  const folds = total > PEEK + 2
  // the peek starts at the name, past any annotations
  const start = folds && !open ? Math.max(from, part.line) : from
  let to = folds && !open ? Math.min(end, start + PEEK - 1) : end
  while (to > start && !index.files[file].lines[to - 1].trim()) to--

  const mark = useMemo(() => (sym: string, role: 'def' | 'ref') => (role === 'ref' && sym !== part.id && known.has(sym) ? 'go-to' : ''), [known, part.id])
  const indent = useMemo(() => {
    const seen = index.files[file].lines.slice(from - 1, end).filter((l) => l.trim())
    return Math.min(...seen.map((l) => l.length - l.trimStart().length), 40)
  }, [index, file, from, end])

  // CodeBlock writes plain markup: give the names that lead somewhere the manners of a link, and each
  // line its own indent, so that a long one wraps under itself instead of running out of the box
  useLayoutEffect(() => {
    for (const row of box.current!.querySelectorAll<HTMLElement>('.cb-row')) {
      const text = index.files[file].lines[Number(row.dataset.line) - 1]
      const lead = text.length - text.trimStart().length
      const hang = Math.max(0, lead - indent) + 4
      row.style.setProperty('--hang', `${hang}ch`)
      row.style.setProperty('--start', `${-Math.min(lead, indent) - hang}ch`)
    }
    for (const el of box.current!.querySelectorAll<HTMLElement>('.go-to')) {
      el.tabIndex = 0
      el.setAttribute('role', 'link')
      el.title = 'Go to this step'
    }
  }, [index, file, indent, known, start, to])

  return (
    <div
      ref={box}
      className="code"
      onKeyDown={(e) => {
        const n = known.get((e.target as HTMLElement).dataset.sym ?? '')
        if (e.key === 'Enter' && n) onGo(n)
      }}
    >
      <CodeBlock index={index} file={file} from={start} to={to} mark={mark} onSymbol={(id) => id !== part.id && known.has(id) && onGo(known.get(id)!)} />
      {folds && (
        <button className="code-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : `Show all ${total} lines`}
        </button>
      )}
    </div>
  )
}
