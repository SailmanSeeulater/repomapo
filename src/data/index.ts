import type { Index, Occ, Pos, RawIndex, Sym } from '../types'
import { parsePlace } from '../url'
import { buildCallGraph } from './callGraph'

export const LOCAL_INDEX = 'data/threads.json'
/** A real repo to look around in: what the public site opens on. */
export const DEMO_INDEX = 'data/mordi.json'
export const SAMPLE_INDEX = 'data/sample.json'

export function isRawIndex(v: unknown): v is RawIndex {
  const r = v as RawIndex
  return !!r && Array.isArray(r.files) && Array.isArray(r.symbols) && r.files.every((f) => typeof f?.path === 'string' && Array.isArray(f.lines))
}

const inString = (text: string, col: number) => (text.slice(0, col).replace(/\\./g, '').match(/"/g)?.length ?? 0) % 2 === 1

/**
 * Where a definition's name really is. scip-java looks for the name from the top of the declaration,
 * annotations included, so in `@PostMapping("/login") ... login()` it finds the word in the address.
 * A definition inside a string is moved to the first place after it where the name is written as code.
 */
function settled(def: Pos, name: string, lines: string[] | undefined): Pos {
  const text = lines?.[def.line - 1]
  if (!text || !/^\w+$/.test(name) || !inString(text, def.col)) return def
  const word = new RegExp(`\\b${name}\\b`, 'g')
  for (let line = def.line; line <= Math.min(def.line + 12, lines!.length); line++) {
    for (const m of lines![line - 1].matchAll(word)) {
      if (line === def.line && m.index <= def.col) continue
      if (!inString(lines![line - 1], m.index)) return { ...def, line, col: m.index, len: name.length }
    }
  }
  return def
}

/** Turns the JSON into the lookup tables the views need. Occurrences that no longer fit the source are dropped. */
export function buildIndex(raw: RawIndex, source: string): Index {
  const files = raw.files
  const syms: Sym[] = raw.symbols.map((s, i) => ({ id: 's' + i, scip: s.id, name: s.name || s.id, kind: s.kind || 'symbol', def: settled(s.def, s.name ?? '', files[s.def.file]?.lines), body: s.body, refs: s.refs, impl: s.impl, on: s.on }))
  const occ: Map<number, Occ[]>[] = files.map(() => new Map())
  const defsIn: Sym[][] = files.map(() => [])
  const fits = (o: Pos) => {
    const text = files[o.file]?.lines[o.line - 1]
    return text != null && o.len > 0 && o.col >= 0 && o.col + o.len <= text.length
  }
  const put = (o: Pos, sym: string, role: Occ['role']) => {
    let list = occ[o.file].get(o.line)
    if (!list) occ[o.file].set(o.line, (list = []))
    list.push({ sym, role, start: o.col, end: o.col + o.len })
  }
  const kept: Sym[] = []
  for (const s of syms) {
    if (!fits(s.def)) continue // index is older than the source
    s.refs = s.refs.filter(fits)
    kept.push(s)
    defsIn[s.def.file].push(s)
    put(s.def, s.id, 'def')
    for (const r of s.refs) put(r, s.id, 'ref')
  }
  for (const m of occ) for (const list of m.values()) list.sort((a, b) => a.start - b.start)
  return {
    source,
    meta: raw.meta ?? {},
    files,
    syms: kept,
    byId: new Map(kept.map((s) => [s.id, s])),
    occ,
    defsIn,
    libs: raw.libs ?? [],
    libAt: files.map((f) => new Map((f.libs ?? []).map((row) => [row[0], row.slice(1)]))),
    graph: buildCallGraph(kept, files.length),
  }
}

async function fetchIndex(url: string): Promise<Index> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`${url} returned ${res.status}`)
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    throw new Error(`${url} is not JSON`)
  }
  if (!isRawIndex(raw)) throw new Error(`${url} is not an index written by scripts/build-index.mjs`)
  return buildIndex(raw, url)
}

/** The index named in the link; with none named, the local index if there is one, else the demo, else the sample. */
export async function loadIndex(data: string | null): Promise<Index> {
  if (data) return fetchIndex(data)
  for (const url of [LOCAL_INDEX, DEMO_INDEX]) {
    try {
      return await fetchIndex(url)
    } catch {
      /* not there: the next one */
    }
  }
  return fetchIndex(SAMPLE_INDEX)
}

/** An index the visitor picked from disk. It is read in the browser and goes nowhere else. */
export async function indexFromFile(file: File): Promise<Index> {
  let raw: unknown
  try {
    raw = JSON.parse(await file.text())
  } catch {
    throw new Error(`${file.name} is not JSON`)
  }
  if (!isRawIndex(raw)) throw new Error(`${file.name} is not an index written by scripts/build-index.mjs`)
  return buildIndex(raw, file.name)
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const dirName = (path: string) => (path.lastIndexOf('/') < 0 ? '' : path.slice(0, path.lastIndexOf('/')))
/** By its folder, or by what test runners look for in a file's name. */
export const isTestPath = (path: string) =>
  /(^|\/)(test|[\w-]*tests|integration[-_]test|androidTest|\w*Test|testFixtures|__tests\w*__|__mocks__|__fixtures__|fixtures|e2e|cypress|playwright)\/|\.(test|spec|e2e|cy|stories|bench)\.[mc]?[jt]sx?$|(^|\/)(test_[^/]*|[^/]*_test|conftest|tests?)\.py$/.test(path)

/** A file by its full path or by the end of it ("model/User.java"). -1 when none matches. */
export function findFile(index: Index, path: string): number {
  const exact = index.files.findIndex((f) => f.path === path)
  return exact >= 0 ? exact : index.files.findIndex((f) => f.path.endsWith('/' + path))
}

/** The symbol defined at "path:line" or "path:line:col". */
export function findSymbol(index: Index, place: string | null): Sym | null {
  const p = parsePlace(place)
  const file = p ? findFile(index, p.path) : -1
  if (!p || file < 0) return null
  return index.defsIn[file].find((s) => s.def.line === p.line && (p.col == null || s.def.col === p.col)) ?? null
}

/** With no files asked for: the three non-test files with the most threads touching them. */
export function defaultFiles(index: Index, count = 3): number[] {
  const score = index.files.map(() => 0)
  for (const s of index.syms)
    for (const r of s.refs) {
      score[r.file]++
      if (r.file !== s.def.file) score[s.def.file]++
    }
  const test = (i: number) => Number(isTestPath(index.files[i].path))
  return index.files
    .map((_, i) => i)
    .sort((x, y) => test(x) - test(y) || score[y] - score[x] || x - y)
    .slice(0, count)
    .sort((x, y) => x - y)
}
