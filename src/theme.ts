import { create } from 'zustand'
import { TONES, type Tone } from './data/tones'

/** 'auto' follows the system; the other two are a choice kept in this browser. */
export type Theme = 'auto' | 'light' | 'dark'

/** Backgrounds besides plain white and black. Each is a palette in index.css, made for light or dark. */
export const PAPERS = { cream: 'light', sage: 'light', sky: 'light', blush: 'light', navy: 'dark', forest: 'dark', plum: 'dark', slate: 'dark' } as const
export type Paper = keyof typeof PAPERS
/** What an area can be coloured with: --c-violet and so on in index.css. */
export const COLOURS = ['violet', 'blue', 'cyan', 'teal', 'green', 'lime', 'amber', 'orange', 'red', 'pink'] as const
export type Colour = (typeof COLOURS)[number]
export type Tones = Record<Tone, Colour>
/** The five that are easiest to tell apart, also for those who see fewer colours. */
export const USUAL: Tones = { front: 'violet', back: 'amber', data: 'teal', logic: 'cyan', helpers: 'red' }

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
const storedTones = (): Tones => {
  const kept = (read('sides') ?? '').split(',') as Colour[]
  if (kept.length < 2 || kept.length > TONES.length || new Set(kept).size !== kept.length || !kept.every((c) => COLOURS.includes(c))) return USUAL
  // what was kept when there were only two: the others get theirs, or one that is left when it is taken
  const out = {} as Tones, taken = new Set<Colour>(kept), spare = [...COLOURS].filter((c) => !kept.includes(c) && !Object.values(USUAL).slice(2).includes(c))
  TONES.forEach((t, i) => {
    out[t] = kept[i] ?? (taken.has(USUAL[t]) ? spare.shift()! : USUAL[t])
    taken.add(out[t])
  })
  return out
}
const systemDark = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
const isDark = (t: Theme) => (t === 'auto' ? systemDark() : t === 'dark')

/** Puts the choice on the page. public/theme.js does the same before the first paint; keep the two in step. */
function show(theme: Theme, paper: Paper | null, tones: Tones) {
  const root = document.documentElement
  if (theme === 'auto') delete root.dataset.theme
  else root.dataset.theme = theme
  if (paper) root.dataset.paper = paper
  else delete root.dataset.paper
  for (const t of TONES) root.style.setProperty(`--${t}-colour`, `var(--c-${tones[t]})`)
}

interface ThemeState {
  theme: Theme
  paper: Paper | null
  tones: Tones
  /** What is on screen right now, whichever way it was chosen. */
  dark: boolean
  /** Plain white or black, or whichever the system asks for. */
  set(theme: Theme): void
  setPaper(paper: Paper): void
  /** From light to dark or back, to the background last used there. */
  flip(): void
  /** Gives one a colour; when another has it, the two trade. */
  setTone(tone: Tone, colour: Colour): void
}

export const useTheme = create<ThemeState>((set, get) => {
  const lately: { light?: Paper; dark?: Paper } = {}
  const look = (theme: Theme, paper: Paper | null) => {
    keep('theme', theme === 'auto' ? null : theme)
    keep('paper', paper)
    show(theme, paper, get().tones)
    set({ theme, paper, dark: isDark(theme) })
  }
  return {
    theme: storedTheme(),
    paper: storedPaper(),
    tones: storedTones(),
    dark: isDark(storedTheme()),
    set: (theme) => look(theme, null),
    setPaper: (paper) => look(PAPERS[paper], paper),
    flip: () => {
      const { dark, paper } = get(), to = dark ? 'light' : 'dark'
      lately[dark ? 'dark' : 'light'] = paper ?? undefined
      look(to, lately[to] ?? null)
    },
    setTone: (tone, colour) => {
      const had = get().tones, other = TONES.find((t) => had[t] === colour)
      const tones = { ...had, ...(other ? { [other]: had[tone] } : {}), [tone]: colour }
      keep('sides', TONES.map((t) => tones[t]).join(','))
      show(get().theme, get().paper, tones)
      set({ tones })
    },
  }
})

if (typeof document !== 'undefined') show(storedTheme(), storedPaper(), storedTones())
if (typeof matchMedia === 'function')
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => useTheme.setState((s) => ({ dark: isDark(s.theme) })))
