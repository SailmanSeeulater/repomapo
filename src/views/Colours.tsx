import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { SIDES } from '../data/sides'
import type { Meaning, Tone } from '../data/tones'
import { COLOURS, PAPERS, useTheme, type Colour, type Paper } from '../theme'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const LIGHT = (Object.keys(PAPERS) as Paper[]).filter((p) => PAPERS[p] === 'light')
const DARK = (Object.keys(PAPERS) as Paper[]).filter((p) => PAPERS[p] === 'dark')

/** Arrows move along one choice out of several, as in any group of radio buttons. */
const along = (all: readonly string[], now: string, pick: (v: string) => void) => (e: KeyboardEvent<HTMLDivElement>) => {
  const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!by) return
  e.preventDefault()
  e.stopPropagation()
  const to = (all.indexOf(now) + by + all.length) % all.length
  pick(all[to])
  e.currentTarget.querySelectorAll('button')[to].focus()
}

/** One choice out of a row of dots. */
function Row({ name, all, now, look, onPick }: { name: string; all: readonly string[]; now: string; look?(value: string): CSSProperties; onPick(value: string): void }) {
  return (
    <div role="radiogroup" className="dots" aria-label={name} onKeyDown={along(all, now, onPick)}>
      {all.map((v) => (
        <button key={v} type="button" role="radio" className="swatch" aria-checked={v === now} aria-label={cap(v)} title={cap(v)} tabIndex={v === now ? 0 : -1} data-paper={look ? undefined : v} style={look?.(v)} onClick={() => onPick(v)} />
      ))}
    </div>
  )
}

/** Shown while the repo on screen has no colours: the two most repos with colours have. */
const USUAL: Meaning[] = [
  { tone: 'front', name: SIDES.front, about: '' },
  { tone: 'back', name: SIDES.back, about: '' },
]

/** The background, and the colour of each kind of area. `meanings`: what the colours of the repo on screen stand for. */
export function Colours({ meanings }: { meanings: Meaning[] }) {
  const { paper, dark, tones, set, setPaper, setTone } = useTheme()
  const root = useRef<HTMLDivElement>(null)
  const all = meanings.length ? meanings : USUAL
  const [chosen, choose] = useState<Tone>(all[0].tone)
  const tone = all.some((k) => k.tone === chosen) ? chosen : all[0].tone
  const name = all.find((k) => k.tone === tone)!.name
  // the menu can be longer than a phone is tall
  // (void: in newer browsers scrolling answers with a promise, which an effect may not)
  useEffect(() => void root.current?.scrollIntoView({ block: 'nearest' }), [])
  const paperNow = paper ?? (dark ? 'black' : 'white')
  return (
    <div className="colours" ref={root}>
      <span aria-hidden="true">
        Background<em>{cap(paperNow)}</em>
      </span>
      <Row name="Background" all={['white', ...LIGHT, 'black', ...DARK]} now={paperNow} onPick={(v) => (v === 'white' ? set('light') : v === 'black' ? set('dark') : setPaper(v as Paper))} />
      <div role="radiogroup" className="which" aria-label="Which areas to colour" onKeyDown={along(all.map((k) => k.tone), tone, (v) => choose(v as Tone))}>
        {all.map((k) => (
          <button key={k.tone} type="button" role="radio" className={`on-${k.tone}`} aria-checked={k.tone === tone} tabIndex={k.tone === tone ? 0 : -1} onClick={() => choose(k.tone)}>
            {cap(k.name)}
          </button>
        ))}
      </div>
      <Row name={`Colour of ${name}`} all={COLOURS} now={tones[tone]} look={(v) => ({ '--dot': `var(--c-${v})` }) as CSSProperties} onPick={(v) => setTone(tone, v as Colour)} />
      {!meanings.length && <p>Nothing in this repo is clear enough to colour, so these show on others.</p>}
    </div>
  )
}
