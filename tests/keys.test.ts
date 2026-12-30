import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forget, recent, remember } from '../src/repo/recent'
import { toward } from '../src/views/keys'

describe('the arrow keys on the map', () => {
  const spots = [{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 60, y: 90 }, { x: 0, y: -80 }, { x: 300, y: 0 }]
  it('go to the nearest folder that way', () => {
    expect(['ArrowRight', 'ArrowDown', 'ArrowUp', 'ArrowLeft'].map((k) => toward(spots[0], spots, k))).toEqual([1, 2, 3, -1])
    expect(toward(spots[1], spots, 'ArrowRight')).toBe(4)
  })
  it('stay put for any other key', () => expect(toward(spots[0], spots, 'Enter')).toBe(-1))
})

describe('the repos opened last', () => {
  let kept: Record<string, string>
  beforeEach(() => {
    kept = {}
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v), removeItem: (k: string) => void delete kept[k] })
  })
  afterEach(() => void vi.unstubAllGlobals())
  it('come newest first, once each, five at most', () => {
    for (const r of ['a/a', 'b/b', 'c/c', 'A/a', 'd/d', 'e/e', 'f/f']) remember(r)
    expect(recent()).toEqual(['f/f', 'e/e', 'd/d', 'A/a', 'c/c'])
    forget()
    expect([recent(), kept]).toEqual([[], {}])
  })
  it('are nothing when what was kept makes no sense', () => {
    for (const bad of ['{', '{"a":1}', '[1,null,"javascript:x"]']) {
      kept['repomapo-recent'] = bad
      expect(recent()).toEqual([])
    }
  })
})
