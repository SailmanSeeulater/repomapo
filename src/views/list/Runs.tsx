import { useEffect, useRef, useState } from 'react'
import type { RunView } from '../../data/model'
import { DownIcon } from './icons'
import { failed, many, outcome, took, when } from './words'

/** Which recording is shown, as one quiet line that opens into the others. */
export function Runs({ runs, run, onPick }: { runs: RunView[]; run: RunView; onPick(r: RunView): void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus()
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [open])

  const line = `${when(run)}. It ${failed(run) ? 'was ' + outcome(run).replace(/^failed/, 'a failure') : 'worked'} and took ${took(run.dur)}.`
  if (runs.length === 1) return <p className="recorded">Recorded {line}</p>
  return (
    <div
      className="runs"
      ref={root}
      onKeyDown={(e) => {
        if (!open) return
        // the page listens for the same keys to move between steps
        e.stopPropagation()
        if (e.key === 'Escape') {
          setOpen(false)
          button.current?.focus()
        }
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const all = [...root.current!.querySelectorAll<HTMLElement>('[role=menuitemradio]')]
        all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus()
      }}
      onBlur={(e) => open && e.relatedTarget && !root.current?.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      <button ref={button} className="recorded pick" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Recorded {line} <span className="turn"><DownIcon /></span>
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Recordings">
          {runs.map((r) => (
            <button
              key={r.id}
              role="menuitemradio"
              aria-checked={r === run}
              onClick={() => {
                setOpen(false)
                button.current?.focus()
                onPick(r)
              }}
            >
              <b>{when(r)}</b>
              <span>{failed(r) ? outcome(r) + ', ' : ''}{many(r.steps.length, 'step')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
