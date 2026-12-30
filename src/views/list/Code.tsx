import { useEffect, useRef } from 'react'
import { CodeBlock } from '../../fn/CodeBlock'
import { extent, type Model, type Part } from '../../data/model'

const plainMark = () => ''

/** One function's code. Names of other functions in it are links to their code. */
export function Code({ model, part, onOpen }: { model: Model; part: Part; onOpen(p: Part): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [from, to] = extent(part)

  // Only functions can be opened, so only they may look and act like links.
  useEffect(() => {
    const el = ref.current!
    el.scrollTo(0, 0)
    for (const s of el.querySelectorAll<HTMLElement>('.sym')) {
      const p = model.parts.get(s.dataset.sym!)
      if (!p || p.id === part.id) continue
      s.classList.add('opens')
      s.tabIndex = 0
      s.role = 'link'
      s.title = p.name
    }
  }, [model, part])

  const open = (id: string | undefined) => {
    const p = id && id !== part.id ? model.parts.get(id) : null
    if (p) onOpen(p)
  }
  return (
    <div
      className="codepane"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Enter') open((e.target as HTMLElement).dataset.sym)
      }}
    >
      <CodeBlock key={part.id} index={model.index} file={part.sym.def.file} from={from} to={to} mark={plainMark} onSymbol={open} />
    </div>
  )
}
