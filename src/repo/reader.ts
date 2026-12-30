import type { Language, Parser } from 'web-tree-sitter'
import type { IndexMeta, Pos, RawIndex } from '../types'
import type { Setting } from './find-mod'
import { copy, Src, type FileIr, type Node, type TypeDecl } from './ir'
import { link } from './link'
import { linkModules } from './link-mod'
import type { Mod } from './mod-ir'
import { readJava } from './read-java'
import { readKotlin } from './read-kotlin'
import { readPy } from './read-py'
import { readTs } from './read-ts'

/** Goes up when the reader understands more, so an index kept from before is made again. */
export const VERSION = 2

/** TypeScript has two grammars: with JSX in it, `<T>x` means something else. */
export type Grammar = 'java' | 'kotlin' | 'typescript' | 'tsx' | 'python'
export const grammarOf = (path: string): Grammar => (/\.kt$/.test(path) ? 'kotlin' : /\.java$/.test(path) ? 'java' : /\.py$/.test(path) ? 'python' : /\.[mc]?ts$/.test(path) ? 'typescript' : 'tsx')

type Files<T> = { ir: T; lines: string[] }[]
type Part = Pick<RawIndex, 'files' | 'symbols' | 'libs'>
const bare = (files: Files<{ path: string }>): Part => ({ files: files.map((f) => ({ path: f.ir.path, lines: f.lines })), symbols: [], libs: [] })

/**
 * Takes files one at a time, in any order, and links them once they are all there. Java and Kotlin
 * find each other by package, the rest by file, so each kind has a linker of its own.
 */
export class Reader {
  private packaged: Files<FileIr> = []
  private modules: Files<Mod> = []
  private readonly parser: Parser
  private readonly grammars: Partial<Record<Grammar, Language>>
  constructor(parser: Parser, grammars: Partial<Record<Grammar, Language>>) {
    this.parser = parser
    this.grammars = grammars
  }

  /** How many functions are written in it. */
  add(path: string, source: string): number {
    const lines = source.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
    const text = lines.join('\n'), grammar = grammarOf(path)
    const read = <T,>(how: (path: string, src: Src, root: Node) => T, empty: T): T => {
      try {
        this.parser.setLanguage(this.grammars[grammar]!)
        const tree = this.parser.parse(text)!
        const root = copy(tree.walk())
        tree.delete()
        return how(path, new Src(text), root)
      } catch {
        // too deeply nested to walk (generated tables, usually): it is there to read, with nothing marked in it
        return empty
      }
    }
    if (grammar === 'java' || grammar === 'kotlin') {
      const ir = read<FileIr>(grammar === 'kotlin' ? readKotlin : readJava, { path, lang: grammar, pkg: '', imports: [], types: [], funs: [], fields: [], code: [] })
      this.packaged.push({ ir, lines })
      const count = (t: TypeDecl): number => t.funs.length + t.types.reduce((n, x) => n + count(x), 0)
      return ir.funs.length + ir.types.reduce((n, t) => n + count(t), 0)
    }
    const ir = read<Mod>(grammar === 'python' ? readPy : readTs, { path, lang: grammar === 'python' ? 'python' : 'ts', code: [], count: 0 })
    this.modules.push({ ir, lines })
    return ir.count
  }

  /** `settings` are the tsconfig.json and package.json files, which say where some imports lead. */
  finish(meta: IndexMeta, settings: Setting[] = []): { index: RawIndex } {
    const byPath = (a: { ir: { path: string } }, b: { ir: { path: string } }) => (a.ir.path < b.ir.path ? -1 : 1)
    this.packaged.sort(byPath)
    this.modules.sort(byPath)
    const ns = 'repomapo github . . '
    const makers: [Files<{ path: string }>, () => Part][] = [
      [this.packaged, () => link(this.packaged, {}, ns).index],
      [this.modules, () => linkModules(this.modules, settings, ns + 'modules/')],
    ]
    const failed: unknown[] = []
    const parts = makers
      .filter(([files]) => files.length)
      .map(([files, make]) => {
        try {
          return make()
        } catch (e) {
          failed.push(e)
          return bare(files)
        }
      })
    // half a map is better than none, but an empty one is not
    if (failed.length && failed.length === parts.length) throw failed[0]
    const whole = parts.length === 1 ? parts[0] : merge(parts)
    const stats = { symbols: whole.symbols.length, refs: whole.symbols.reduce((n, s) => n + s.refs.length, 0), files: whole.files.length, libs: whole.libs?.length ?? 0 }
    return { index: { meta: { tool: 'repomapo', toolVersion: String(VERSION), generated: new Date().toISOString(), ...meta, stats }, files: whole.files, symbols: whole.symbols, libs: whole.libs } }
  }
}

/** Files and libraries are named by their number, so those of the later parts move up. */
function merge(parts: Part[]): Part {
  const out: Required<Part> = { files: [], symbols: [], libs: [] }
  for (const p of parts) {
    const files = out.files.length, libs = out.libs.length
    const at = (o: Pos): Pos => ({ ...o, file: o.file + files })
    for (const f of p.files) out.files.push({ ...f, libs: f.libs?.map(([line, ...ids]) => [line, ...ids.map((i) => i + libs)]) })
    for (const s of p.symbols) out.symbols.push({ ...s, def: at(s.def), refs: s.refs.map(at) })
    for (const l of p.libs ?? []) out.libs.push(l)
  }
  return out
}
