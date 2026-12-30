import { useEffect, useRef, useState } from 'react'
import { Go } from '../nav'
import { useTheme } from '../theme'
import type { View } from '../url'
import { PLAIN, type PlainView } from './links'
import { Colours } from './Colours'
import { useStill } from './still'

/** The one control every plain view shares: which view, and everything that is not about the code itself. */
export function ViewMenu({ view, onView, onSearch, onOpen, sided, error }: { view: PlainView; onView(v: PlainView): void; onSearch(): void; onOpen(): void; /** The repo on screen has a frontend and a backend. */ sided: boolean; error: string | null }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [colours, setColours] = useState(false)
  const sides = useTheme((s) => s.sides)
  const { still, setStill } = useStill()

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[aria-current]')?.focus()
    const away = (e: Event) => !root.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', away, true)
    addEventListener('focusin', away)
    return () => {
      removeEventListener('pointerdown', away, true)
      removeEventListener('focusin', away)
    }
  }, [open])

  const close = (then?: () => void) => () => {
    setOpen(false)
    button.current?.focus()
    then?.()
  }
  // the view behind listens to the same keys
  const onKey = (e: React.KeyboardEvent) => {
    if (!open || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Escape') close()()
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...root.current!.querySelectorAll<HTMLElement>('.vm-list button:not([tabindex="-1"]), .vm-list a')]
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
    } else if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
  }
  const old = (v: View, name: string) => (
    <Go to={{ view: v }} onClick={() => setOpen(false)}>
      {name}
    </Go>
  )

  return (
    <div className="vm" ref={root} onKeyDown={onKey}>
      {error && !open && (
        <p role="alert" className="vm-error">
          {error}
        </p>
      )}
      {open && (
        <nav className="vm-list" aria-label="Views and settings">
          {PLAIN.map((p, i) => (
            <button key={p.view} type="button" aria-current={p.view === view ? 'page' : undefined} onClick={close(() => p.view !== view && onView(p.view))}>
              <b>{p.name}</b>
              <span>{p.about}</span>
              <kbd>{i + 1}</kbd>
            </button>
          ))}
          <hr />
          <button type="button" onClick={close(onSearch)}>
            <b>Search all code</b>
            <kbd>⌘K</kbd>
          </button>
          <button type="button" onClick={close(onOpen)}>
            <b>Open another repo</b>
          </button>
          <button type="button" className="fold" aria-expanded={colours} onClick={() => setColours(!colours)}>
            <b>Colours</b>
            {['var(--bg)', `var(--c-${sides.front})`, `var(--c-${sides.back})`].map((c) => (
              <i key={c} style={{ background: c }} />
            ))}
          </button>
          {colours && <Colours sided={sided} />}
          {view === 'home' && (
            <button type="button" aria-pressed={still} onClick={() => setStill(!still)}>
              <b>{still ? 'Let the map float' : 'Hold the map still'}</b>
            </button>
          )}
          <hr />
          <p>
            For digging: {old('functions', 'Functions')} {old('map', 'Files')} {old('threads', 'Threads')} {old('space', 'Dots')}
          </p>
        </nav>
      )}
      <button ref={button} type="button" className="vm-button" aria-expanded={open} onClick={() => setOpen(!open)} title="Other views and settings">
        {PLAIN.find((p) => p.view === view)!.name}
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={open ? 'M1 1l4 4 4-4' : 'M1 5l4-4 4 4'} />
        </svg>
      </button>
    </div>
  )
}
