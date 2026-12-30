import { useEffect, useRef, type KeyboardEvent } from 'react'
import { CodeBlock } from '../../fn/CodeBlock'
import { extent, type Part } from '../../data/model'
import type { Recording } from './recording'

const plain = () => ''

/** One function's real source. Names of functions in it can be followed. */
export function Code({ rec, part, onOpen }: { rec: Recording; part: Part; onOpen(p: Part): void }) {
  const box = useRef<HTMLDivElement>(null)
  const [from, to] = extent(part)
  useEffect(() => {
    box.current!.scrollTo(0, 0)
    // only names that lead to a function we can show become links
    for (const el of box.current!.querySelectorAll<HTMLElement>('.sym')) {
      const p = rec.model.parts.get(el.dataset.sym!)
      if (!p || p.id === part.id) continue
      el.classList.add('go-to')
      el.tabIndex = 0
      el.setAttribute('role', 'link')
      el.title = p.title
    }
  }, [rec, part.id])
  const bare = from === to && /;\s*$/.test(rec.model.index.files[part.sym.def.file].lines[to - 1] ?? '')
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).classList.contains('go-to')) (e.target as HTMLElement).click()
  }
  return (
    <figure className="code">
      <figcaption>{part.file}<span>line {from}</span></figcaption>
      <div className="code-in" ref={box} onKeyDown={key} tabIndex={0} aria-label={`Code of ${part.name}`}>
        <CodeBlock index={rec.model.index} file={part.sym.def.file} from={from} to={to} mark={plain} onSymbol={(id) => { const p = rec.model.parts.get(id); if (p && p.id !== part.id) onOpen(p) }} />
        {bare && <p className="bare">This one is only declared here. Its body is not in this code.</p>}
      </div>
    </figure>
  )
}
