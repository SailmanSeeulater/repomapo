import { useEffect, useRef, useState } from 'react'
import { Go } from '../nav'
import type { Meaning } from '../data/tones'
import { useTheme } from '../theme'
import type { View } from '../url'
import { PLAIN, type PlainView } from './links'
import { go, usePlace } from './map/place'
import { MOD } from './keys'
import { Colours } from './Colours'
import { useStill } from './still'

/** The one control every plain view shares: which view, and everything that is not about the code itself. */
export function ViewMenu({ view, onView, onSearch, onOpen, onCopy, onHelp, meanings, error }: { view: PlainView; onView(v: PlainView): void; onSearch(): void; onOpen(): void; onCopy(): void; onHelp(): void; /** What the colours of the repo on screen stand for. */ meanings: Meaning[]; error: string | null }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [colours, setColours] = useState(false)
  const tones = useTheme((s) => s.tones)
  const { still, setStill } = useStill()
  const place = usePlace()
  /** The whole map is all that floats. */
  const floats = view === 'home' && !place.thing && !place.folder && !place.function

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
            <kbd>{MOD} K</kbd>
          </button>
          <button type="button" onClick={close(onOpen)}>
            <b>Open another repo</b>
            <kbd>O</kbd>
          </button>
          <button type="button" onClick={close(onCopy)}>
            <b>Copy link to this</b>
            <kbd>C</kbd>
          </button>
          <button type="button" className="fold" aria-expanded={colours} onClick={() => setColours(!colours)}>
            <b>Colours</b>
            {['var(--bg)', ...(meanings.length ? meanings.map((k) => k.tone) : (['front', 'back'] as const)).map((t) => `var(--c-${tones[t]})`)].map((c) => (
              <i key={c} style={{ background: c }} />
            ))}
          </button>
          {colours && <Colours meanings={meanings} />}
          <button type="button" className="for-keys" onClick={close(onHelp)}>
            <b>Keyboard shortcuts</b>
            <kbd>?</kbd>
          </button>
          <hr />
          <p>
            For digging: {old('functions', 'Functions')} {old('map', 'Files')} {old('threads', 'Threads')} {old('space', 'Dots')}
          </p>
        </nav>
      )}
      <div className="vm-row">
        {floats && (
          <button type="button" className="vm-button halves" aria-pressed={!!place.halves} onClick={() => go({ halves: place.halves ? undefined : true })} aria-label="Frontend and backend" title={place.halves ? 'Back to the whole map (S)' : 'Split the map into its likely frontend and backend (S)'}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M5 1.1A5 5 0 0 0 5 10.9z" fill="currentColor" />
              <path d="M7.6 1.8a4.4 4.4 0 0 1 0 8.4z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
            </svg>
            <span>Frontend and backend</span>
          </button>
        )}
        {floats && (
          <button type="button" className="vm-button" onClick={() => setStill(!still)} aria-label={still ? 'Float' : 'Stop floating'} title={still ? 'Let the map float (F)' : 'Hold the map still (F)'}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
              <path d={still ? 'M2 .8v8.4L9 5z' : 'M1.5 1h2.4v8H1.5zM6.1 1h2.4v8H6.1z'} />
            </svg>
            <span>{still ? 'Float' : 'Stop floating'}</span>
          </button>
        )}
        <button ref={button} type="button" className="vm-button" aria-expanded={open} onClick={() => setOpen(!open)} title="Other views and settings">
          {PLAIN.find((p) => p.view === view)!.name}
          <svg width="10" height="6" viewBox="0 0 10 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={open ? 'M1 1l4 4 4-4' : 'M1 5l4-4 4 4'} />
          </svg>
        </button>
      </div>
    </div>
  )
}
