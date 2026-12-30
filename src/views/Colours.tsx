import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import { SIDES } from '../data/sides'
import { COLOURS, PAPERS, useTheme, type Paper } from '../theme'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const LIGHT = (Object.keys(PAPERS) as Paper[]).filter((p) => PAPERS[p] === 'light')
const DARK = (Object.keys(PAPERS) as Paper[]).filter((p) => PAPERS[p] === 'dark')

/** One choice out of a row of dots. Arrows move along it, as in any group of radio buttons. */
function Row({ name, all, now, look, onPick }: { name: string; all: readonly string[]; now: string; look(value: string): CSSProperties | undefined; onPick(value: string): void }) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    e.preventDefault()
    e.stopPropagation()
    const to = (all.indexOf(now) + by + all.length) % all.length
    onPick(all[to])
    e.currentTarget.querySelectorAll('button')[to].focus()
  }
  return (
    <div className="dots-row">
      <span aria-hidden="true">
        {name}
        <em>{cap(now)}</em>
      </span>
      <div role="radiogroup" aria-label={name} onKeyDown={onKey}>
        {all.map((v) => (
          <button key={v} type="button" role="radio" className="swatch" aria-checked={v === now} aria-label={cap(v)} title={cap(v)} tabIndex={v === now ? 0 : -1} data-paper={name === 'Background' ? v : undefined} style={look(v)} onClick={() => onPick(v)} />
        ))}
      </div>
    </div>
  )
}

/** The background, and the colour of each side of an app. `sided`: whether the repo on screen has both. */
export function Colours({ sided }: { sided: boolean }) {
  const { paper, dark, sides, set, setPaper, setSide } = useTheme()
  const root = useRef<HTMLDivElement>(null)
  // the menu can be longer than a phone is tall
  useEffect(() => root.current?.scrollIntoView({ block: 'nearest' }), [])
  const dot = (v: string) => ({ '--dot': `var(--c-${v})` }) as CSSProperties
  return (
    <div className="colours" ref={root}>
      <Row name="Background" all={['white', ...LIGHT, 'black', ...DARK]} now={paper ?? (dark ? 'black' : 'white')} look={() => undefined} onPick={(v) => (v === 'white' ? set('light') : v === 'black' ? set('dark') : setPaper(v as Paper))} />
      <Row name={SIDES.front} all={COLOURS} now={sides.front} look={dot} onPick={(v) => setSide('front', v as (typeof COLOURS)[number])} />
      <Row name={SIDES.back} all={COLOURS} now={sides.back} look={dot} onPick={(v) => setSide('back', v as (typeof COLOURS)[number])} />
      <p>
        <button type="button" className="swap" onClick={() => setSide('front', sides.back)}>
          Swap frontend and backend
        </button>
        {!sided && <span>This repo has only one side, so those two show on repos with both.</span>}
      </p>
    </div>
  )
}
