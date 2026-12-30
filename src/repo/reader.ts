import type { Language, Parser } from 'web-tree-sitter'
import type { IndexMeta } from '../types'
import { copy, Src, type FileIr, type TypeDecl } from './ir'
import { link, type Linked } from './link'
import { readJava } from './read-java'
import { readKotlin } from './read-kotlin'

/** Goes up when the reader understands more, so an index kept from before is made again. */
export const VERSION = 1

export const langOf = (path: string): FileIr['lang'] => (path.endsWith('.kt') ? 'kotlin' : 'java')

/** Takes files one at a time, in any order, and links them once they are all there. */
export class Reader {
  private files: { ir: FileIr; lines: string[] }[] = []
  private readonly parser: Parser
  private readonly grammars: Partial<Record<FileIr['lang'], Language>>
  constructor(parser: Parser, grammars: Partial<Record<FileIr['lang'], Language>>) {
    this.parser = parser
    this.grammars = grammars
  }

  /** How many functions are written in it. */
  add(path: string, source: string): number {
    const lines = source.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
    const text = lines.join('\n'), lang = langOf(path)
    try {
      this.parser.setLanguage(this.grammars[lang]!)
      const tree = this.parser.parse(text)!
      const root = copy(tree.walk())
      tree.delete()
      const ir = (lang === 'kotlin' ? readKotlin : readJava)(path, new Src(text), root)
      this.files.push({ ir, lines })
      const count = (t: TypeDecl): number => t.funs.length + t.types.reduce((n, x) => n + count(x), 0)
      return ir.funs.length + ir.types.reduce((n, t) => n + count(t), 0)
    } catch {
      // too deeply nested to walk (generated tables, usually): it is there to read, with nothing marked in it
      this.files.push({ ir: { path, lang, pkg: '', imports: [], types: [], funs: [], fields: [], code: [] }, lines })
      return 0
    }
  }

  finish(meta: IndexMeta): Linked {
    this.files.sort((a, b) => (a.ir.path < b.ir.path ? -1 : 1))
    return link(this.files, { tool: 'repomapo', toolVersion: String(VERSION), generated: new Date().toISOString(), ...meta }, 'repomapo github . . ')
  }
}
