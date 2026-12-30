import { describe, expect, it } from 'vitest'
import { buildIndex } from '../src/data/index'
import { buildModel } from '../src/data/model'
import type { RawIndex, RawSymbol } from '../src/types'
import { buildArch } from '../src/views/layers/arch'
import { layout } from '../src/views/layers/layout'

/** One function per file; `calls` are [from, to, how often]. */
function repo(files: string[], calls: [number, number, number][] = [], on: Record<number, [string, string]> = {}) {
  const body = (i: number) => calls.filter(([f]) => f === i).flatMap(([, t, n]) => Array.from({ length: n }, () => `  f${t}()`))
  const raw: RawIndex = { files: files.map((path, i) => ({ path, lines: [`function f${i}() {`, ...body(i), '}'] })), symbols: files.map((_, i): RawSymbol => ({ id: `f${i}`, name: `f${i}`, kind: 'function', def: { file: i, line: 1, col: 9, len: `f${i}`.length }, body: [1, 0, body(i).length + 2, 1], refs: [], on: on[i] })) }
  raw.files.forEach((f, file) => f.lines.slice(1).forEach((l, k) => { const m = /f(\d+)\(/.exec(l); if (m) raw.symbols[+m[1]].refs.push({ file, line: k + 2, col: 2, len: m[1].length + 1 }) }))
  return buildArch(buildModel(buildIndex(raw, 'x'), []))
}

describe('the layers of a repo', () => {
  it('has something coming in when nothing is a request', () => {
    const arch = repo(['api/a.ts', 'core/b.ts'], [[0, 1, 4]])
    expect(arch.boxes.get('in')!.role).toBe('1 function called from outside')
    expect(arch.boxes.get('api')!.role).toBe('Has 1 function for others to call.')
    expect(arch.edges.map((e) => `${e.from} > ${e.to}`)).toEqual(['in > api', 'api > core'])
  })
  it('counts requests and timers only when there are some', () => {
    expect(repo(['jobs/a.ts', 'core/b.ts'], [[0, 1, 4]], { 0: ['job', 'Scheduled'] }).boxes.get('jobs')!.role).toBe('Takes in 1 timer: f0.')
  })
  it('does with next to nothing', () => {
    expect(repo(['a.ts']).rows[0]).toEqual(['in'])
    expect(repo([]).rows).toEqual([['in']])
  })
  it('keeps every box wide enough to read, however long the chain', () => {
    const dirs = ['a', 'b', 'c', 'd', 'e', 'f']
    // each calls all that come after it
    const arch = repo(dirs.map((d) => `${d}/x.ts`), dirs.flatMap((_, i) => dirs.slice(i + 1).map((_, k): [number, number, number] => [i, i + 1 + k, 4])))
    expect(arch.rows).toHaveLength(7)
    for (const width of [1240, 700, 375]) for (const [id, r] of layout({ arch, width, room: 700, active: null, height: () => 90, tight: 30 }).rects) expect(r.w, `${id} at ${width}`).toBeGreaterThan(90)
  })
})
