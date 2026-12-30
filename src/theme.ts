import { create } from 'zustand'
import type { Side } from './data/sides'

/** 'auto' follows the system; the other two are a choice kept in this browser. */
export type Theme = 'auto' | 'light' | 'dark'

/** Backgrounds besides plain white and black. Each is a palette in index.css, made for light or dark. */
export const PAPERS = { cream: 'light', sage: 'light', sky: 'light', blush: 'light', navy: 'dark', forest: 'dark', plum: 'dark', slate: 'dark' } as const
export type Paper = keyof typeof PAPERS
/** What either side of an app can be coloured with: --c-violet and so on in index.css. */
export const COLOURS = ['violet', 'blue', 'cyan', 'teal', 'green', 'lime', 'amber', 'orange', 'red', 'pink'] as const
export type Colour = (typeof COLOURS)[number]
export type Sides = Record<Side, Colour>
export const USUAL: Sides = { front: 'violet', back: 'amber' }

const read = (key: string): string | null => {
  try {
    return localStorage.getItem('repomapo-' + key)
  } catch {
    return null
  }
}
const keep = (key: string, value: string | null) => {
  try {
    if (value) localStorage.setItem('repomapo-' + key, value)
    else localStorage.removeItem('repomapo-' + key)
  } catch {
    /* storage is off: the choice lasts until the page is closed */
  }
}

const storedTheme = (): Theme => {
  const t = read('theme')
  return t === 'light' || t === 'dark' ? t : 'auto'
}
const storedPaper = (): Paper | null => {
  const p = read('paper')
  return p && Object.hasOwn(PAPERS, p) && PAPERS[p as Paper] === storedTheme() ? (p as Paper) : null
}
const storedSides = (): Sides => {
  const [front, back] = (read('sides') ?? '').split(',') as Colour[]
  return COLOURS.includes(front) && COLOURS.includes(back) && front !== back ? { front, back } : USUAL
}
const systemDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
const isDark = (t: Theme) => (t === 'auto' ? systemDark() : t === 'dark')

/** Puts the choice on the page. public/theme.js does the same before the first paint; keep the two in step. */
function show(theme: Theme, paper: Paper | null, sides: Sides) {
  const root = document.documentElement
  if (theme === 'auto') delete root.dataset.theme
  else root.dataset.theme = theme
  if (paper) root.dataset.paper = paper
  else delete root.dataset.paper
  for (const side of ['front', 'back'] as const) root.style.setProperty(`--${side}-colour`, `var(--c-${sides[side]})`)
}

interface ThemeState {
  theme: Theme
  paper: Paper | null
  sides: Sides
  /** What is on screen right now, whichever way it was chosen. */
  dark: boolean
  /** Plain white or black, or whichever the system asks for. */
  set(theme: Theme): void
  setPaper(paper: Paper): void
  /** Gives a side a colour; when the other side has it, the two trade. */
  setSide(side: Side, colour: Colour): void
}

export const useTheme = create<ThemeState>((set, get) => {
  const look = (theme: Theme, paper: Paper | null) => {
    keep('theme', theme === 'auto' ? null : theme)
    keep('paper', paper)
    show(theme, paper, get().sides)
    set({ theme, paper, dark: isDark(theme) })
  }
  return {
    theme: storedTheme(),
    paper: storedPaper(),
    sides: storedSides(),
    dark: isDark(storedTheme()),
    set: (theme) => look(theme, null),
    setPaper: (paper) => look(PAPERS[paper], paper),
    setSide: (side, colour) => {
      const had = get().sides, other = side === 'front' ? 'back' : 'front'
      const sides = { ...had, [side]: colour, ...(had[other] === colour ? { [other]: had[side] } : {}) }
      keep('sides', `${sides.front},${sides.back}`)
      show(get().theme, get().paper, sides)
      set({ sides })
    },
  }
})

if (typeof document !== 'undefined') show(storedTheme(), storedPaper(), storedSides())
if (typeof matchMedia === 'function')
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => useTheme.setState((s) => ({ dark: isDark(s.theme) })))
