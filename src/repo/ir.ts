/**
 * What a source file says, in one shape for every language: the types and functions it declares and,
 * inside each function, only the expressions that can lead somewhere (names, calls, lambdas).
 * read-java.ts and read-kotlin.ts write it; link.ts finds out what each name means.
 */

/** Line from 1, column from 0, length. */
export type P = [number, number, number]
export type Body = [number, number, number, number]

export interface Ty {
  /** "Map.Entry" is two parts, each with its place. Empty when nothing is known by name (a function type). */
  parts: { n: string; p: P }[]
  args: Ty[]
  /** An array or vararg of this. */
  of?: Ty
}

export type Ex =
  | { k: 'name'; n: string; p: P }
  | { k: 'get'; o: Ex; n: string; p: P }
  /** `n` is called, on `o` or on whatever is around. */
  | { k: 'call'; o: Ex | null; n: string; p: P; args: Ex[] }
  | { k: 'new'; t: Ty; args: Ex[]; body: TypeDecl | null }
  /** `this(...)` or `super(...)` in a constructor. */
  | { k: 'self'; up: boolean; p: P; args: Ex[] }
  | { k: 'lam'; ps: Param[]; body: Ex[]; /** Takes an unnamed `it`. */ it: boolean }
  | { k: 'ref'; o: Ex | null; t: Ty | null; n: string; p: P }
  | { k: 'lit'; n: string }
  | { k: 'this'; label: string | null }
  | { k: 'super' }
  | { k: 'cast'; e: Ex | null; t: Ty }
  | { k: 'at'; o: Ex; i: Ex[] }
  /** Any of these, in order; its own type is that of the first `out` that has one. */
  | { k: 'all'; es: Ex[]; out: Ex[] }
  | { k: 'block'; es: Ex[] }
  | { k: 'var'; n: string; t: Ty | null; e: Ex | null }
  | { k: 'each'; n: string; t: Ty | null; e: Ex; body: Ex[] }
  | { k: 'type'; t: Ty }
  | { k: 'decl'; d: TypeDecl }
  | { k: 'fun'; d: FunDecl }

export interface Param {
  n: string
  t: Ty | null
  optional?: boolean
  rest?: boolean
}

export interface FieldDecl {
  n: string
  p: P
  body: Body
  kind: 'field' | 'property'
  t: Ty | null
  init: Ex | null
  notes: string[]
  /** Kotlin: the type it extends. */
  on?: Ty
  /** Written in the constructor's parameter list. */
  param?: boolean
}

export interface FunDecl {
  n: string
  p: P
  body: Body
  kind: 'method' | 'function' | 'constructor'
  tps: string[]
  params: Param[]
  ret: Ty | null
  /** Kotlin `= expression`: what it returns when no type is written. */
  gives: Ex | null
  code: Ex[]
  on?: Ty
}

export interface TypeDecl {
  n: string
  p: P
  body: Body
  kind: 'class' | 'interface' | 'enum' | 'object'
  tps: string[]
  supers: Ty[]
  fields: FieldDecl[]
  funs: FunDecl[]
  types: TypeDecl[]
  /** Initialisers, annotations, arguments to the supertype: code that sits in the type itself. */
  code: Ex[]
  notes: string[]
  /** Its members are reached through the type around it. */
  companion?: boolean
  record?: boolean
  /** The parameters of a Kotlin primary constructor. */
  ctor?: Param[]
}

export interface FileIr {
  path: string
  lang: 'java' | 'kotlin'
  pkg: string
  imports: { path: string; p: P; all: boolean; as: string; member: boolean }[]
  types: TypeDecl[]
  funs: FunDecl[]
  fields: FieldDecl[]
  code: Ex[]
}

// ---------- the syntax tree, as plain objects ----------

export interface Node {
  t: string
  f: string | null
  s: number
  e: number
  k: Node[]
}

/** The part of tree-sitter's cursor that is used, so that this file needs nothing from the package. */
export interface Cursor {
  nodeType: string
  nodeIsNamed: boolean
  currentFieldName: string | null
  startIndex: number
  endIndex: number
  gotoFirstChild(): boolean
  gotoNextSibling(): boolean
  gotoParent(): boolean
}

/** Asking the parser about each node is slow, so the tree is copied once. */
export function copy(c: Cursor): Node {
  const make = (): Node => ({ t: c.nodeType, f: c.currentFieldName, s: c.startIndex, e: c.endIndex, k: [] })
  const root = make()
  const stack = [root]
  if (!c.gotoFirstChild()) return root
  for (;;) {
    const up = stack[stack.length - 1]
    if (c.nodeIsNamed && !/comment$/.test(c.nodeType)) {
      const n = make()
      up.k.push(n)
      if (c.gotoFirstChild()) {
        stack.push(n)
        continue
      }
    }
    while (!c.gotoNextSibling()) {
      if (stack.length === 1 || !c.gotoParent()) return root
      stack.pop()
    }
  }
}

export class Src {
  readonly text: string
  private starts = [0]
  constructor(text: string) {
    this.text = text
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) this.starts.push(i + 1)
  }
  private line(at: number) {
    let a = 0, b = this.starts.length - 1
    while (a < b) {
      const m = (a + b + 1) >> 1
      if (this.starts[m] <= at) a = m
      else b = m - 1
    }
    return a
  }
  str = (n: Node) => this.text.slice(n.s, n.e)
  at = (n: Node): P => {
    const l = this.line(n.s)
    return [l + 1, n.s - this.starts[l], n.e - n.s]
  }
  span = (n: Node): Body => {
    const a = this.line(n.s), b = this.line(n.e)
    return [a + 1, n.s - this.starts[a], b + 1, n.e - this.starts[b]]
  }
}

export const field = (n: Node, f: string) => n.k.find((x) => x.f === f)
export const child = (n: Node, ...t: string[]) => n.k.find((x) => t.includes(x.t))
export const all = (es: Ex[], out: Ex[] = []): Ex => (es.length === 1 && out.length === 1 && out[0] === es[0] ? es[0] : { k: 'all', es, out })
