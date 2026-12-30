import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLOURS, PAPERS, USUAL, type Paper } from '../src/theme'

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
/** The tokens of one block of the stylesheet. */
const tokens = (selector: string) => {
  const at = css.indexOf(selector + ' {')
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}|\d+%);/g)].map((m) => [m[1], m[2]]))
}
const light = tokens('\n:root'), dark = { ...light, ...tokens(':root[data-theme="dark"]') }
const looks: Record<string, Record<string, string>> = { white: light, black: dark }
for (const p of Object.keys(PAPERS) as Paper[]) looks[p] = { ...(PAPERS[p] === 'dark' ? dark : light), ...tokens(`:root[data-paper="${p}"]`) }

type Rgb = number[]
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v * t + b[i] * (1 - t))
const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const light01 = (c: Rgb) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
const contrast = (a: Rgb, b: Rgb) => (Math.max(light01(a), light01(b)) + 0.05) / (Math.min(light01(a), light01(b)) + 0.05)

describe('the colours', () => {
  it('are ten for the sides, and eight backgrounds besides white and black', () => {
    expect(new Set(COLOURS.map((c) => light['c-' + c])).size).toBe(10)
    expect(new Set(Object.values(looks).map((t) => t.bg)).size).toBe(10)
  })
  it.each(Object.keys(looks))('can be read on %s, whichever colour a side has', (name) => {
    const t = looks[name], c = (k: string) => rgb(t[k])
    for (const on of ['bg', 'surface', 'panel']) expect(contrast(c('muted'), c(on)), `muted on ${on}`).toBeGreaterThan(4.5)
    expect(contrast(c('thread'), c('bg')), 'the route').toBeGreaterThan(4.3)
    for (const colour of COLOURS) {
      const area = mix(c('c-' + colour), c('bg'), parseInt(t.tint) / 100)
      expect(contrast(c('ink'), area), `a name on ${colour}`).toBeGreaterThan(7)
      expect(contrast(mix(c('ink'), area, 0.78), area), `a count on ${colour}`).toBeGreaterThan(4.5)
      expect(contrast(c('thread'), area), `the route on ${colour}`).toBeGreaterThan(2.8)
    }
  })
})

describe('a choice of colours', () => {
  const page = (kept: Record<string, string>) => {
    const props: Record<string, string> = {}
    const root = { dataset: {} as Record<string, string>, style: { setProperty: (k: string, v: string) => void (props[k] = v) } }
    vi.stubGlobal('document', { documentElement: root })
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v), removeItem: (k: string) => void delete kept[k] })
    return { kept, props, data: root.dataset }
  }
  beforeEach(() => void vi.resetModules())
  afterEach(() => void vi.unstubAllGlobals())

  it('is kept, and is back before the first paint', async () => {
    const one = page({})
    const { useTheme } = await import('../src/theme')
    useTheme.getState().setPaper('navy')
    useTheme.getState().setTone('front', 'teal')
    expect(one.data).toEqual({ theme: 'dark', paper: 'navy' })
    expect(one.kept).toEqual({ 'repomapo-theme': 'dark', 'repomapo-paper': 'navy', 'repomapo-sides': 'teal,amber,violet,cyan,red' })
    // the script in the page's head and the app have to agree
    const early = page({ ...one.kept })
    new Function(readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8'))()
    expect([early.data, early.props]).toEqual([one.data, { '--front-colour': 'var(--c-teal)', '--back-colour': 'var(--c-amber)', '--data-colour': 'var(--c-violet)', '--logic-colour': 'var(--c-cyan)', '--helpers-colour': 'var(--c-red)' }])
    vi.resetModules()
    const again = (await import('../src/theme')).useTheme.getState()
    expect([again.paper, again.dark, again.tones]).toEqual(['navy', true, { front: 'teal', back: 'amber', data: 'violet', logic: 'cyan', helpers: 'red' }])
    again.set('light')
    expect(early.data).toEqual({ theme: 'light' })
  })
  it('never gives two the same colour: they trade', async () => {
    page({})
    const { useTheme } = await import('../src/theme')
    useTheme.getState().setTone('front', 'amber')
    expect(useTheme.getState().tones).toEqual({ ...USUAL, front: 'amber', back: 'violet' })
  })
  it('falls back to the usual one when what was kept makes no sense', async () => {
    page({ 'repomapo-theme': 'light', 'repomapo-paper': 'constructor', 'repomapo-sides': 'mud,mud' })
    const { useTheme } = await import('../src/theme')
    expect([useTheme.getState().paper, useTheme.getState().tones]).toEqual([null, USUAL])
  })
  it('keeps the two that were chosen before there were five', async () => {
    for (const kept of ['pink,blue', 'teal,cyan', 'red,teal', 'amber,violet']) {
      vi.resetModules()
      page({ 'repomapo-sides': kept })
      const { tones } = (await import('../src/theme')).useTheme.getState()
      expect([tones.front, tones.back].join()).toBe(kept)
      expect(new Set(Object.values(tones)).size).toBe(5)
    }
  })
})
